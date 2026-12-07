import { loadVisualizationModuleDataUrls, type VisualizationShellAssets } from '@/lib/pi/visualize-assets';

import { buildStandaloneExportDocument } from './visualizationDocument';
import type { VisualizationThemePayload } from './visualizationTheme';

export type VizSpecifier = string;

const SCRIPT_BLOCK = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const VIZ_SPECIFIER = /^@pialo\/viz\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/;

const withoutCommentsOutsideScripts = (html: string): string => {
  let output = '';
  let cursor = 0;
  while (cursor < html.length) {
    const comment = html.indexOf('<!--', cursor);
    const script = html.indexOf('<script', cursor);
    if (comment === -1 && script === -1) {
      output += html.slice(cursor);
      break;
    }
    if (comment !== -1 && (script === -1 || comment < script)) {
      output += html.slice(cursor, comment);
      const end = html.indexOf('-->', comment + 4);
      cursor = end === -1 ? html.length : end + 3;
      continue;
    }
    const match = /<script\b([^>]*)>[\s\S]*?<\/script\s*>/i.exec(html.slice(script));
    if (match === null) {
      output += html.slice(cursor);
      break;
    }
    output += html.slice(cursor, script + match[0].length);
    cursor = script + match[0].length;
  }
  return output;
};

const isWordAt = (code: string, index: number, word: string): boolean => {
  if (!code.startsWith(word, index)) return false;
  const before = code[index - 1];
  const after = code[index + word.length];
  const wordChar = (character: string | undefined): boolean => character !== undefined && /[A-Za-z0-9_$]/.test(character);
  return !wordChar(before) && !wordChar(after);
};

const skipString = (code: string, index: number): number => {
  const quote = code[index];
  let cursor = index + 1;
  while (cursor < code.length) {
    if (code[cursor] === '\\') { cursor += 2; continue; }
    if (code[cursor] === quote) return cursor + 1;
    cursor += 1;
  }
  return cursor;
};

const skipTrivia = (code: string, index: number): number => {
  let cursor = index;
  while (cursor < code.length) {
    const character = code[cursor];
    if (/\s/.test(character)) { cursor += 1; continue; }
    if (character === '/' && code[cursor + 1] === '/') {
      const end = code.indexOf('\n', cursor);
      cursor = end === -1 ? code.length : end + 1;
      continue;
    }
    if (character === '/' && code[cursor + 1] === '*') {
      const end = code.indexOf('*/', cursor + 2);
      cursor = end === -1 ? code.length : end + 2;
      continue;
    }
    break;
  }
  return cursor;
};

const readQuoted = (code: string, index: number): { value: string; next: number } | null => {
  const quote = code[index];
  if (quote !== '"' && quote !== "'" && quote !== '`') return null;
  let cursor = index + 1;
  let value = '';
  while (cursor < code.length) {
    if (code[cursor] === '\\') { value += code.slice(cursor, cursor + 2); cursor += 2; continue; }
    if (code[cursor] === quote) return { value, next: cursor + 1 };
    value += code[cursor];
    cursor += 1;
  }
  return null;
};

const collectSpecifiersFromCode = (code: string, specifiers: string[], seen: Set<string>): void => {
  let cursor = 0;
  while (cursor < code.length) {
    const character = code[cursor];
    if (character === '"' || character === "'" || character === '`') { cursor = skipString(code, cursor); continue; }
    if (character === '/' && code[cursor + 1] === '/') {
      const end = code.indexOf('\n', cursor);
      cursor = end === -1 ? code.length : end + 1;
      continue;
    }
    if (character === '/' && code[cursor + 1] === '*') {
      const end = code.indexOf('*/', cursor + 2);
      cursor = end === -1 ? code.length : end + 2;
      continue;
    }
    const keyword = isWordAt(code, cursor, 'import') ? 'import' : isWordAt(code, cursor, 'export') ? 'export' : null;
    if (keyword === null) { cursor += 1; continue; }
    let next = skipTrivia(code, cursor + keyword.length);
    if (keyword === 'import' && code[next] === '.') { cursor = next + 1; continue; }
    if (keyword === 'import' && code[next] === '(') {
      next = skipTrivia(code, next + 1);
      const quoted = readQuoted(code, next);
      if (quoted !== null && VIZ_SPECIFIER.test(quoted.value) && !seen.has(quoted.value)) {
        seen.add(quoted.value);
        specifiers.push(quoted.value);
      }
      cursor = quoted === null ? next + 1 : quoted.next;
      continue;
    }
    const direct = readQuoted(code, next);
    if (direct !== null) {
      if (VIZ_SPECIFIER.test(direct.value) && !seen.has(direct.value)) {
        seen.add(direct.value);
        specifiers.push(direct.value);
      }
      cursor = direct.next;
      continue;
    }
    let scan = next;
    while (scan < code.length) {
      const current = code[scan];
      if (current === '"' || current === "'" || current === '`') { scan = skipString(code, scan); continue; }
      if (current === '/' && code[scan + 1] === '/') {
        const end = code.indexOf('\n', scan);
        scan = end === -1 ? code.length : end + 1;
        continue;
      }
      if (current === '/' && code[scan + 1] === '*') {
        const end = code.indexOf('*/', scan + 2);
        scan = end === -1 ? code.length : end + 2;
        continue;
      }
      if (isWordAt(code, scan, 'from')) {
        const quoted = readQuoted(code, skipTrivia(code, scan + 4));
        if (quoted !== null && VIZ_SPECIFIER.test(quoted.value) && !seen.has(quoted.value)) {
          seen.add(quoted.value);
          specifiers.push(quoted.value);
        }
        scan = quoted === null ? scan + 4 : quoted.next;
        break;
      }
      if (current === ';') { scan += 1; break; }
      scan += 1;
    }
    cursor = scan;
  }
};

export function collectUsedVizSpecifiers(fragment: string): VizSpecifier[] {
  const visible = withoutCommentsOutsideScripts(fragment);
  const specifiers: VizSpecifier[] = [];
  const seen = new Set<string>();
  for (const block of visible.matchAll(SCRIPT_BLOCK)) {
    const attributes = block[1] ?? '';
    if (/\bsrc\s*=/i.test(attributes)) continue;
    collectSpecifiersFromCode(block[2] ?? '', specifiers, seen);
  }
  return specifiers;
}

export interface SelfContainedExportInput {
  html: string;
  title: string;
  theme: VisualizationThemePayload;
  shell: VisualizationShellAssets;
  version: string;
  signal?: AbortSignal | undefined;
}

export async function buildSelfContainedExportDocument(input: SelfContainedExportInput): Promise<string> {
  const specifiers = collectUsedVizSpecifiers(input.html);
  const modules = await loadVisualizationModuleDataUrls(input.version, specifiers, input.signal);
  return buildStandaloneExportDocument({
    html: input.html,
    title: input.title,
    theme: input.theme,
    shell: input.shell,
    modules,
  });
}
