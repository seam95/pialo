import { VIZ_MODULE_SPECIFIER } from '@pialo/contracts';
import { loadVisualizationModuleDataUrls, type VisualizationShellAssets } from '@/lib/pi/visualize-assets';

import { buildStandaloneExportDocument } from './visualizationDocument';
import type { VisualizationThemePayload } from './visualizationTheme';

const SCRIPT_BLOCK = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const VIZ_CHART_TAG = /<viz-chart(?=[\s/>])/i;
const CHARTS_SPECIFIER = '@pialo/viz/charts';
const RAW_TEXT_OPEN = /<(?:script|style|textarea)\b/i;
const RAW_TEXT_BLOCK = /<(script|style|textarea)\b[^>]*>[\s\S]*?<\/\1\s*>/iy;
const REGEX_KEYWORDS = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const CONTROL_KEYWORDS = new Set(['if', 'while', 'for', 'with']);

const skipComment = (html: string, open: number): number => {
  const after = open + 4;
  if (html.charAt(after) === '>') return after + 1;
  if (html.charAt(after) === '-' && html.charAt(after + 1) === '>') return after + 2;
  const ends: number[] = [];
  const normal = html.indexOf('-->', after);
  if (normal !== -1) ends.push(normal + 3);
  const bang = html.indexOf('--!>', after);
  if (bang !== -1) ends.push(bang + 4);
  return ends.length === 0 ? html.length : Math.min(...ends);
};

const withoutCommentsOutsideRawText = (html: string): string => {
  let output = '';
  let cursor = 0;
  while (cursor < html.length) {
    const comment = html.indexOf('<!--', cursor);
    const offset = html.slice(cursor).search(RAW_TEXT_OPEN);
    const element = offset === -1 ? -1 : cursor + offset;
    if (comment === -1 && element === -1) {
      output += html.slice(cursor);
      break;
    }
    if (comment !== -1 && (element === -1 || comment < element)) {
      output += html.slice(cursor, comment);
      cursor = skipComment(html, comment);
      continue;
    }
    RAW_TEXT_BLOCK.lastIndex = element;
    const block = RAW_TEXT_BLOCK.exec(html);
    if (block === null) {
      output += html.slice(cursor);
      break;
    }
    const end = element + block[0].length;
    output += html.slice(cursor, end);
    cursor = end;
  }
  return output;
};

const isWordChar = (character: string | undefined): boolean => character !== undefined && /[A-Za-z0-9_$]/.test(character);

const isWordAt = (code: string, index: number, word: string): boolean => {
  if (!code.startsWith(word, index)) return false;
  return !isWordChar(code[index - 1]) && !isWordChar(code[index + word.length]);
};

const isQuote = (character: string | undefined): boolean => character === '"' || character === "'" || character === '`';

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

const lineEnd = (code: string, index: number): number => {
  const end = code.indexOf('\n', index);
  return end === -1 ? code.length : end + 1;
};

const blockEnd = (code: string, index: number): number => {
  const end = code.indexOf('*/', index + 2);
  return end === -1 ? code.length : end + 2;
};

const skipRegex = (code: string, index: number): number => {
  let cursor = index + 1;
  let characterClass = false;
  while (cursor < code.length) {
    const character = code[cursor];
    if (character === '\n') return cursor;
    if (character === '\\') { cursor += 2; continue; }
    if (characterClass) characterClass = character !== ']';
    else if (character === '[') characterClass = true;
    else if (character === '/') {
      cursor += 1;
      while (isWordChar(code[cursor])) cursor += 1;
      return cursor;
    }
    cursor += 1;
  }
  return cursor;
};

const wordBefore = (code: string, index: number): string => {
  let start = index;
  while (start > 0 && isWordChar(code[start - 1])) start -= 1;
  return code.slice(start, index + 1);
};

const spaceBefore = (code: string, index: number): number => {
  let cursor = index;
  while (cursor >= 0 && /\s/.test(code[cursor])) cursor -= 1;
  return cursor;
};

const startsRegex = (code: string, index: number): boolean => {
  const before = spaceBefore(code, index - 1);
  const previous = code[before];
  if (previous === undefined) return true;
  if (previous === ']' || isQuote(previous)) return false;
  if (isWordChar(previous)) return REGEX_KEYWORDS.has(wordBefore(code, before));
  if (previous !== ')') return true;
  let depth = 0;
  for (let cursor = before; cursor >= 0; cursor -= 1) {
    if (code[cursor] === ')') depth += 1;
    else if (code[cursor] === '(') {
      depth -= 1;
      if (depth > 0) continue;
      const keywordAt = spaceBefore(code, cursor - 1);
      return keywordAt >= 0 && isWordChar(code[keywordAt]) && CONTROL_KEYWORDS.has(wordBefore(code, keywordAt));
    }
  }
  return false;
};

const skipExpression = (code: string, index: number): number => {
  let cursor = index;
  let depth = 0;
  while (cursor < code.length) {
    const literal = skipLiteral(code, cursor);
    if (literal !== null) { cursor = literal; continue; }
    const character = code[cursor];
    if (character === '{') depth += 1;
    else if (character === '}') {
      if (depth === 0) return cursor + 1;
      depth -= 1;
    }
    cursor += 1;
  }
  return cursor;
};

const scanTemplate = (code: string, index: number, onExpression: (start: number, end: number) => void): number => {
  let cursor = index + 1;
  while (cursor < code.length) {
    if (code[cursor] === '\\') { cursor += 2; continue; }
    if (code[cursor] === '`') return cursor + 1;
    if (code[cursor] === '$' && code[cursor + 1] === '{') {
      const start = cursor + 2;
      const end = skipExpression(code, start);
      onExpression(start, end - 1);
      cursor = end;
      continue;
    }
    cursor += 1;
  }
  return cursor;
};

const skipTemplate = (code: string, index: number): number => scanTemplate(code, index, () => undefined);

const skipLiteral = (code: string, index: number): number | null => {
  const character = code[index];
  if (character === '`') return skipTemplate(code, index);
  if (isQuote(character)) return skipString(code, index);
  if (character === '/') {
    if (code[index + 1] === '/') return lineEnd(code, index);
    if (code[index + 1] === '*') return blockEnd(code, index);
    if (startsRegex(code, index)) return skipRegex(code, index);
  }
  return null;
};

const skipTrivia = (code: string, index: number): number => {
  let cursor = index;
  while (cursor < code.length) {
    const character = code[cursor];
    if (/\s/.test(character)) { cursor += 1; continue; }
    if (character === '/' && code[cursor + 1] === '/') { cursor = lineEnd(code, cursor); continue; }
    if (character === '/' && code[cursor + 1] === '*') { cursor = blockEnd(code, cursor); continue; }
    break;
  }
  return cursor;
};

const readQuoted = (code: string, index: number): { value: string; next: number } | null => {
  const quote = code[index];
  if (!isQuote(quote)) return null;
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

const addSpecifier = (specifier: string, specifiers: string[], seen: Set<string>): void => {
  if (seen.has(specifier) || !VIZ_MODULE_SPECIFIER.test(specifier)) return;
  seen.add(specifier);
  specifiers.push(specifier);
};

const clauseEnd = (code: string, from: number, endsAtLine: boolean, specifiers: string[], seen: Set<string>): number => {
  let cursor = from;
  let depth = 0;
  while (cursor < code.length) {
    const literal = skipLiteral(code, cursor);
    if (literal !== null) { cursor = literal; continue; }
    const character = code[cursor];
    if (character === '{') depth += 1;
    else if (character === '}') depth = Math.max(0, depth - 1);
    else if (depth === 0) {
      if (character === ';') return cursor + 1;
      if (character === '\n' && endsAtLine && !isWordAt(code, skipTrivia(code, cursor + 1), 'from')) return cursor;
      if (isWordAt(code, cursor, 'from')) {
        const quoted = readQuoted(code, skipTrivia(code, cursor + 4));
        if (quoted !== null) addSpecifier(quoted.value, specifiers, seen);
        return quoted === null ? cursor + 4 : quoted.next;
      }
    }
    if (isWordAt(code, cursor, 'import')) return cursor;
    cursor += 1;
  }
  return cursor;
};

const collectSpecifiersFromCode = (code: string, specifiers: string[], seen: Set<string>): void => {
  let cursor = 0;
  while (cursor < code.length) {
    if (code[cursor] === '`') {
      cursor = scanTemplate(code, cursor, (start, end) => {
        collectSpecifiersFromCode(code.slice(start, end), specifiers, seen);
      });
      continue;
    }
    const literal = skipLiteral(code, cursor);
    if (literal !== null) { cursor = literal; continue; }
    const keyword = isWordAt(code, cursor, 'import') ? 'import' : isWordAt(code, cursor, 'export') ? 'export' : null;
    if (keyword === null) { cursor += 1; continue; }
    let next = skipTrivia(code, cursor + keyword.length);
    if (keyword === 'import' && code[next] === '.') { cursor = next + 1; continue; }
    if (keyword === 'import' && code[next] === '(') {
      next = skipTrivia(code, next + 1);
      const quoted = readQuoted(code, next);
      if (quoted !== null) addSpecifier(quoted.value, specifiers, seen);
      cursor = quoted === null ? next + 1 : quoted.next;
      continue;
    }
    const direct = readQuoted(code, next);
    if (direct !== null) {
      addSpecifier(direct.value, specifiers, seen);
      cursor = direct.next;
      continue;
    }
    cursor = clauseEnd(code, next, keyword === 'export', specifiers, seen);
  }
};

export function collectUsedVizSpecifiers(fragment: string): string[] {
  const visible = withoutCommentsOutsideRawText(fragment);
  const specifiers: string[] = [];
  const seen = new Set<string>();
  for (const block of visible.matchAll(SCRIPT_BLOCK)) {
    const attributes = block[1] ?? '';
    if (/\bsrc\s*=/i.test(attributes)) continue;
    collectSpecifiersFromCode(block[2] ?? '', specifiers, seen);
  }
  if (VIZ_CHART_TAG.test(visible) && !seen.has(CHARTS_SPECIFIER)) specifiers.push(CHARTS_SPECIFIER);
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
