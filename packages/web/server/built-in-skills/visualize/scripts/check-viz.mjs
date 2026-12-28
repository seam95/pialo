import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MAX_BYTES = 1_000_000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const VIZ_ASSETS_VERSION = '1.2.1';
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE_MARKER = 'standalone-host-bridge';
const USAGE = [
  'check-viz --check <fragment.html> [--chart-state <config.json>] [--offline-only]',
  'check-viz --export <fragment.html> <out.html> [--offline-only]',
].join('\n');
const DOCUMENT_TAG = /<(!doctype\b|html\b|head\b|body\b|meta\b|base\b)/i;
const INERT_ELEMENTS = ['script', 'style', 'textarea', 'title', 'template'];
const BLOCKED = [
  [/\bfetch\s*\(/, 'a fetch call'],
  [/\bXMLHttpRequest\b/, 'an XMLHttpRequest'],
  [/\bnew\s+WebSocket\b|\bWebSocket\s*\(/, 'a WebSocket'],
];
const IMAGE_REFERENCE = /(["'`])((?:file:\/\/|\/(?!\/)|[A-Za-z]:[\\/])(?:(?!\1)[^<>\n])*?\.(?:png|jpe?g|gif|webp))\1|url\(\s*((?:file:\/\/|\/(?!\/)|[A-Za-z]:[\\/])[^"'`<>()\s]*?\.(?:png|jpe?g|gif|webp))\s*\)/gi;
const IMAGE_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const SCRIPT_BLOCK = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const MODULE_ATTRIBUTE = /\btype\s*=\s*["']?module\b/i;
const JSON_ATTRIBUTE = /\btype\s*=\s*["']?application\/json\b/i;
const VIZ_SPECIFIER = /^@pialo\/viz\/.+$/;
const SUPPORTED_VIZ_MODULES = new Set([
  '@pialo/viz/charts',
  '@pialo/viz/widgets/flame-chart',
  '@pialo/viz/widgets/waterfall',
  '@pialo/viz/widgets/stack-trace',
  '@pialo/viz/widgets/calendar',
  '@pialo/viz/tweak',
]);
const TAILWIND_THEME = [
  'background', 'foreground', 'muted', 'muted-foreground', 'card', 'card-foreground', 'border',
  'primary', 'primary-foreground', 'destructive', 'warning', 'success', 'info',
  'code-background', 'code-foreground', 'chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5', 'chart-6',
  'viz-series-1', 'viz-series-2', 'viz-series-3', 'viz-series-4', 'viz-series-5', 'viz-series-6',
].map((name) => `--color-${name}:var(--${name});`).join('');
const TAILWIND_CSS = `@import "tailwindcss";@theme inline{${TAILWIND_THEME}}`;

let temporarySequence = 0;

const fail = (message) => {
  console.error(`check-viz: ${message}`);
  process.exit(1);
};

const bytesOf = (file, kind = 'visualization') => {
  let stats;
  try {
    stats = fs.lstatSync(file);
  } catch {
    fail(`${file} does not exist`);
  }
  if (stats.isSymbolicLink()) fail(`${file} is a symbolic link`);
  if (!stats.isFile()) fail(`${file} is not a regular file`);
  const bytes = fs.readFileSync(file);
  if (bytes.length > MAX_BYTES) fail(`${file} is ${bytes.length} bytes; a ${kind} is limited to ${MAX_BYTES} bytes`);
  return bytes;
};

const textOf = (file, bytes) => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    fail(`${file} is not UTF-8 text`);
  }
};

const RAW_TEXT_OPEN = /<(?:script|style|textarea)(?=[\s/>])/i;
const RAW_TEXT_BLOCK = /<(script|style|textarea)(?=[\s/>])[^>]*>[\s\S]*?<\/\1\s*>/iy;
const REGEX_KEYWORDS = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const CONTROL_KEYWORDS = new Set(['if', 'while', 'for', 'with']);

const skipComment = (html, open) => {
  const after = open + 4;
  if (html.charAt(after) === '>') return after + 1;
  if (html.charAt(after) === '-' && html.charAt(after + 1) === '>') return after + 2;
  const ends = [];
  const normal = html.indexOf('-->', after);
  if (normal !== -1) ends.push(normal + 3);
  const bang = html.indexOf('--!>', after);
  if (bang !== -1) ends.push(bang + 4);
  return ends.length === 0 ? html.length : Math.min(...ends);
};

const withoutComments = (html) => {
  let output = '';
  let cursor = 0;
  for (;;) {
    const open = html.indexOf('<!--', cursor);
    if (open === -1) return output + html.slice(cursor);
    output += html.slice(cursor, open);
    cursor = skipComment(html, open);
  }
};

const templateEnd = (html, open) => {
  let depth = 1;
  let cursor = open + '<template'.length;
  while (cursor < html.length) {
    const next = html.indexOf('<', cursor);
    if (next === -1) return html.length;
    if (html.startsWith('<!--', next)) { cursor = skipComment(html, next); continue; }
    const closing = html.charAt(next + 1) === '/';
    const name = /^<\/?([a-z][a-z0-9-]*)/i.exec(html.slice(next, next + 32))?.[1]?.toLowerCase();
    if (name === undefined) { cursor = next + 1; continue; }
    const end = html.indexOf('>', next);
    if (end === -1) return html.length;
    if (name === 'template') {
      depth += closing ? -1 : 1;
      if (depth === 0) return end + 1;
    }
    cursor = end + 1;
  }
  return html.length;
};

const withoutInertMarkup = (html) => {
  let text = '';
  let cursor = 0;
  for (;;) {
    const open = /<(script|style|textarea|title|template)(?=[\s/>])/i.exec(html.slice(cursor));
    if (open === null) {
      text += html.slice(cursor);
      break;
    }
    const start = cursor + (open.index ?? 0);
    text += html.slice(cursor, start);
    const element = (open[1] ?? '').toLowerCase();
    const tagEnd = html.indexOf('>', start);
    if (tagEnd === -1) break;
    const closing = new RegExp(`</${element}\\s*>`, 'i').exec(html.slice(tagEnd));
    const close = element === 'template'
      ? templateEnd(html, start)
      : closing === null
        ? html.length
        : tagEnd + (closing.index ?? 0) + closing[0].length;
    if (close <= 0) break;
    cursor = close;
  }
  return withoutComments(text).replace(/"[^"\n]*"|'[^'\n]*'/g, '""');
};

const moduleOrScriptError = (code) => {
  const bun = globalThis.Bun;
  if (bun !== undefined && bun.Transpiler !== undefined) {
    try {
      new bun.Transpiler({ loader: 'js' }).transformSync(code);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }
  temporarySequence += 1;
  const file = path.join(os.tmpdir(), `pialo-check-viz-${process.pid}-${temporarySequence}.mjs`);
  fs.writeFileSync(file, code);
  try {
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    return result.status === 0 ? null : (result.stderr || result.stdout || 'syntax error').trim().split('\n').slice(0, 3).join(' ');
  } finally {
    fs.rmSync(file, { force: true });
  }
};

const scriptBlockError = (attributes, code) => {
  if (MODULE_ATTRIBUTE.test(attributes)) return moduleOrScriptError(code);
  const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attributes);
  if (type !== null && !/^(?:module|text\/javascript|application\/javascript)$/i.test(type[1])) return null;
  try {
    new vm.Script(code);
    return null;
  } catch (error) {
    if (/\b(import|export)\b/.test(code)) return moduleOrScriptError(code);
    return error instanceof Error ? error.message : String(error);
  }
};

const scriptBlocks = (html) => [...html.matchAll(SCRIPT_BLOCK)].map((match) => ({
  attributes: match[1] ?? '',
  code: match[2] ?? '',
}));

const inlineScripts = (visible) => scriptBlocks(visible).filter((block) => !/\bsrc\s*=/i.test(block.attributes));

const withoutCommentsOutsideRawText = (html) => {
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

const isWordChar = (character) => character !== undefined && /[A-Za-z0-9_$]/.test(character);

const isWordAt = (code, index, word) => {
  if (!code.startsWith(word, index)) return false;
  return !isWordChar(code[index - 1]) && !isWordChar(code[index + word.length]);
};

const isQuote = (character) => character === '"' || character === "'" || character === '`';

const skipString = (code, index) => {
  const quote = code[index];
  let cursor = index + 1;
  while (cursor < code.length) {
    if (code[cursor] === '\\') { cursor += 2; continue; }
    if (code[cursor] === quote) return cursor + 1;
    cursor += 1;
  }
  return cursor;
};

const lineEnd = (code, index) => {
  const end = code.indexOf('\n', index);
  return end === -1 ? code.length : end + 1;
};

const blockEnd = (code, index) => {
  const end = code.indexOf('*/', index + 2);
  return end === -1 ? code.length : end + 2;
};

const skipRegex = (code, index) => {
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

const wordBefore = (code, index) => {
  let start = index;
  while (start > 0 && isWordChar(code[start - 1])) start -= 1;
  return code.slice(start, index + 1);
};

const spaceBefore = (code, index) => {
  let cursor = index;
  while (cursor >= 0 && /\s/.test(code[cursor])) cursor -= 1;
  return cursor;
};

const startsRegex = (code, index) => {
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

const skipExpression = (code, index) => {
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

const scanTemplate = (code, index, onExpression) => {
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

const skipLiteral = (code, index) => {
  const character = code[index];
  if (character === '`') return scanTemplate(code, index, () => undefined);
  if (isQuote(character)) return skipString(code, index);
  if (character === '/') {
    if (code[index + 1] === '/') return lineEnd(code, index);
    if (code[index + 1] === '*') return blockEnd(code, index);
    if (startsRegex(code, index)) return skipRegex(code, index);
  }
  return null;
};

const skipTrivia = (code, index) => {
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

const readQuoted = (code, index) => {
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

const addSpecifier = (specifier, specifiers, seen) => {
  if (seen.has(specifier) || !VIZ_SPECIFIER.test(specifier)) return;
  seen.add(specifier);
  specifiers.push(specifier);
};

const clauseEnd = (code, from, endsAtLine, specifiers, seen) => {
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

const collectSpecifiersFromCode = (code, specifiers, seen) => {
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

const vizAssetName = (specifier) => `${specifier.slice('@pialo/viz/'.length).replace(/\//g, '-')}.js`;

const constructsTweak = (code) => {
  let cursor = 0;
  while (cursor < code.length) {
    const literal = skipLiteral(code, cursor);
    if (literal !== null) { cursor = literal; continue; }
    if (isWordAt(code, cursor, 'new') && isWordAt(code, skipTrivia(code, cursor + 3), 'Tweak')) return true;
    cursor += 1;
  }
  return false;
};

const namesTweak = (clause) => (clause.split(',').some((entry) => {
  const parts = entry.trim().split(/\s+as\s+/);
  return (parts[1] ?? parts[0] ?? '').trim() === 'Tweak';
}));

const importsNamedTweak = (code) => {
  for (const match of code.matchAll(/\bimport\s*\{([^}]*)\}\s*from\s*['"]@pialo\/viz\/tweak['"]/g)) {
    if (namesTweak(match[1] ?? '')) return true;
  }
  return false;
};

const checkModuleImports = (html, file) => {
  const scripts = inlineScripts(withoutCommentsOutsideRawText(html));
  const specifiers = [];
  const seen = new Set();
  for (const block of scripts) collectSpecifiersFromCode(block.code, specifiers, seen);
  for (const specifier of specifiers) {
    if (!SUPPORTED_VIZ_MODULES.has(specifier)) {
      fail(`${file} imports the unsupported visualization module "${specifier}"; supported: ${[...SUPPORTED_VIZ_MODULES].join(', ')}`);
    }
  }
  for (const block of scripts) {
    if (constructsTweak(block.code) && !importsNamedTweak(block.code)) {
      fail(`${file} calls "new Tweak" in a script that does not import it; add import { Tweak } from '@pialo/viz/tweak' to that script`);
    }
  }
  return specifiers;
};

const checkFragment = (file) => {
  const bytes = bytesOf(file);
  const html = textOf(file, bytes);

  const visible = withoutCommentsOutsideRawText(html);
  const documentTag = DOCUMENT_TAG.exec(withoutInertMarkup(visible));
  if (documentTag !== null) {
    fail(`${file} contains a document-level <${documentTag[1].toLowerCase()}> tag; write body markup only`);
  }

  for (const [pattern, label] of BLOCKED) {
    if (pattern.test(visible)) fail(`${file} contains ${label}; the sandbox frame blocks network access, so keep the data in the fragment`);
  }

  for (const block of inlineScripts(visible)) {
    if (block.code.trim() === '') continue;
    const error = scriptBlockError(block.attributes, block.code);
    if (error !== null) fail(`${file} has a <script> block that does not parse: ${error}`);
  }

  for (const match of visible.matchAll(IMAGE_REFERENCE)) {
    const reference = match[2] ?? match[3] ?? '';
    const source = imageSourceOf(reference);
    if (source === null) fail(`${file} references ${reference}, which is not a local file url`);
    if (!fs.existsSync(source)) fail(`${file} references the missing image ${reference}`);
    const stats = fs.lstatSync(source);
    if (stats.isSymbolicLink()) fail(`${file} references the symbolic link ${reference}`);
    if (!stats.isFile()) fail(`${file} references ${reference}, which is not a file`);
    if (stats.size > MAX_IMAGE_BYTES) fail(`${file} references ${reference}, which is larger than ${MAX_IMAGE_BYTES} bytes`);
  }

  return visible;
};

const loadValidator = async (moduleName = 'vizCharts') => {
  const candidates = [
    path.join(SCRIPT_DIR, 'chart-validator.generated.mjs'),
    path.resolve(SCRIPT_DIR, `../../../../../../packages/contracts/dist/${moduleName}.js`),
  ];
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    try {
      return await import(pathToFileURL(candidate).href);
    } catch (error) {
      fail(`cannot load the chart validator from ${candidate}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  fail('chart validation is unavailable; run "bun run build:contracts" or start the packaged app');
};

const VIZ_CHART_TAG = /<viz-chart(?=[\s/>])/gi;
const VIZ_CHART_CLOSE = /<\/viz-chart\s*>/gi;

const lastMatchIndex = (text, pattern) => {
  let last = -1;
  for (const match of text.matchAll(pattern)) last = match.index;
  return last;
};

const insideVizChart = (html, index) => {
  const before = html.slice(0, index);
  return lastMatchIndex(before, VIZ_CHART_TAG) > lastMatchIndex(before, VIZ_CHART_CLOSE);
};

const hasVizChart = (html) => lastMatchIndex(html, VIZ_CHART_TAG) !== -1 || /\bdata-viz-chart\b/.test(html);
const hasVizChartElement = (html) => /<viz-chart(?=[\s/>])/i.test(html);
const CHARTS_SPECIFIER = '@pialo/viz/charts';

const checkChartPayloads = (html, file, validator, chartStates) => {
  let count = 0;
  for (const match of html.matchAll(SCRIPT_BLOCK)) {
    const attributes = match[1] ?? '';
    const marked = /\bdata-viz-chart\b/.test(attributes);
    const nested = match.index !== undefined && insideVizChart(html, match.index);
    if (!marked && !nested) continue;
    if (!JSON_ATTRIBUTE.test(attributes)) {
      if (marked) fail(`${file}: data-viz-chart requires type="application/json"`);
      continue;
    }
    let payload;
    try {
      payload = JSON.parse(match[2] ?? '');
    } catch (error) {
      fail(`${file}: chart payload ${count}: ${error instanceof Error ? error.message : String(error)}`);
    }
    const result = validator.validateChartConfig(payload);
    if (!result.ok) fail(`${file}: chart payload ${count}: ${result.errors.join('; ')}`);
    count += 1;
  }
  for (const stateFile of chartStates) {
    const bytes = bytesOf(stateFile, 'chart state file');
    let payload;
    try {
      payload = JSON.parse(textOf(stateFile, bytes));
    } catch (error) {
      fail(`${stateFile}: ${error instanceof Error ? error.message : String(error)}`);
    }
    const result = validator.validateChartConfig(payload);
    if (!result.ok) fail(`${stateFile}: ${result.errors.join('; ')}`);
    count += 1;
  }
  if (count > 0) console.log(`check-viz: ${file} chart payloads: ${count}`);
};

const readAsset = (directory, name) => {
  if (directory === null) return null;
  for (const candidate of [path.join(directory, VIZ_ASSETS_VERSION, name), path.join(directory, name)]) {
    try {
      return fs.readFileSync(candidate, 'utf8');
    } catch {
      continue;
    }
  }
  return null;
};

const assetsDirectoryOf = () => {
  const candidates = process.env.PIALO_VIZ_ASSETS_DIR
    ? [process.env.PIALO_VIZ_ASSETS_DIR]
    : [
      ...(process.env.PIALO_DIST_DIR ? [path.join(process.env.PIALO_DIST_DIR, 'viz-assets')] : []),
      path.resolve(SCRIPT_DIR, '..', '..', '..', '..', 'dist', 'viz-assets'),
      path.resolve(SCRIPT_DIR, '..', '..', '..', '..', '..', 'dist', 'viz-assets'),
      path.resolve(SCRIPT_DIR, '..', '..', '..', 'web-dist', 'viz-assets'),
    ];
  for (const candidate of candidates) {
    const version = path.join(candidate, VIZ_ASSETS_VERSION);
    if (fs.existsSync(path.join(version, 'charts.js')) && fs.existsSync(path.join(version, 'shell.css')) && fs.existsSync(path.join(version, 'standalone-host-bridge.js'))) {
      return candidate;
    }
  }
  return null;
};

const imageSourceOf = (reference) => {
  if (!/^file:/i.test(reference)) return reference;
  try {
    return fileURLToPath(reference.replace(/^file:/i, 'file:'));
  } catch {
    return null;
  }
};

const inlineImages = (html) => html.replace(IMAGE_REFERENCE, (match, quote, quoted, bare) => {
  const source = imageSourceOf(quoted ?? bare);
  const mime = source === null ? undefined : IMAGE_MIME[path.extname(source).toLowerCase()];
  if (!mime) return match;
  const dataUrl = `data:${mime};base64,${fs.readFileSync(source).toString('base64')}`;
  return quote ? `${quote}${dataUrl}${quote}` : `url(${dataUrl})`;
});

const escapeHtml = (value) => value.replace(/[&<>"]/g, (character) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[character]
));

const escapeScriptText = (value) => value.replace(/</g, '\\u003c');

const escapeInlineScript = (value) => value.replace(/<\/script/gi, '<\\/script');

const escapeInlineStyle = (value) => value.replace(/<\/style/gi, '<\\/style');

const dataUrlOf = (source) => `data:text/javascript;base64,${Buffer.from(source, 'utf8').toString('base64')}`;

const checkScripts = async (html, offlineOnly) => {
  if (!/\b(?:src|Chart|d3|https?)\b|\/\//i.test(html)) return { html, scripts: [] };
  const { prepareVizScripts } = await loadValidator('vizScripts');
  const plan = prepareVizScripts(html, offlineOnly);
  if (!plan.ok) fail(plan.reason);
  return plan;
};

const downloadScript = async (script, signal, needsVizScriptOrigin) => {
  const response = await fetch(script.src, {
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', integrity: script.integrity, signal,
  });
  if (!response.ok || !/^(?:text|application)\/(?:x-)?(?:java|ecma)script\b/i.test(response.headers.get('content-type') ?? '')) {
    await response.body?.cancel();
    return null;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 2 * 1024 * 1024) return null;
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (needsVizScriptOrigin(bytes.toString())) return null;
  return size ? dataUrlOf(bytes) : null;
};

const exportDocument = async (file, output, offlineOnly) => {
  const html = inlineImages(checkFragment(file));
  const plan = await checkScripts(html, offlineOnly);
  const specifiers = checkModuleImports(html, file);
  if (hasVizChart(html)) {
    checkChartPayloads(html, file, await loadValidator(), []);
  }
  if (hasVizChartElement(html) && !specifiers.includes(CHARTS_SPECIFIER)) specifiers.push(CHARTS_SPECIFIER);
  const assets = assetsDirectoryOf();
  if (assets === null) {
    fail('cannot find the visualization assets; set PIALO_VIZ_ASSETS_DIR or build the web assets first');
  }
  const imports = {};
  for (const specifier of specifiers) {
    const source = readAsset(assets, vizAssetName(specifier));
    if (source === null) fail(`${file}: missing ${specifier}; expected ${vizAssetName(specifier)} under ${assets}`);
    imports[specifier] = dataUrlOf(source);
  }
  const shellCss = readAsset(assets, 'shell.css');
  const shellRuntime = readAsset(assets, 'shell-runtime.js');
  const bridge = readAsset(assets, 'standalone-host-bridge.js');
  const tailwind = readAsset(assets, 'tailwind-browser.js');
  if (shellCss === null || shellRuntime === null || bridge === null || tailwind === null) {
    fail('the visualization assets are incomplete; set PIALO_VIZ_ASSETS_DIR or rebuild the web assets');
  }
  const importmap = specifiers.length === 0
    ? ''
    : `<script type="importmap">${escapeScriptText(JSON.stringify({ imports }))}</script>`;
  let exported = { html, origins: [] };
  if (plan.scripts.length) {
    const { embedVizScripts, needsVizScriptOrigin } = await loadValidator('vizScripts');
    const deadline = AbortSignal.timeout(8000);
    const dataUrls = await Promise.all(plan.scripts.slice(0, 8).map((script) => downloadScript(script, deadline, needsVizScriptOrigin).catch(() => null)));
    exported = embedVizScripts(plan, dataUrls);
  }
  const scriptSources = exported.origins.map((origin) => ` ${origin}`).join('');
  const title = escapeHtml(path.basename(file, path.extname(file)));
  const document = [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="referrer" content="no-referrer">',
    '<meta http-equiv="x-dns-prefetch-control" content="off">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob: data:${scriptSources}; style-src 'unsafe-inline' blob: data:; img-src blob: data:; font-src blob: data:; media-src blob: data:; worker-src blob:; connect-src blob: data:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">`,
    `<title>${title}</title>`,
    importmap,
    `<style id="pialo-viz-shell">${escapeInlineStyle(shellCss)}</style>`,
    `<style type="text/tailwindcss">${TAILWIND_CSS}</style>`,
    `<script data-pialo-tailwind>${escapeInlineScript(tailwind)}</script>`,
    `<script data-pialo-bridge="${BRIDGE_MARKER}">${escapeInlineScript(bridge)}</script>`,
    `<script type="module">${escapeInlineScript(shellRuntime)}</script>`,
    ...(specifiers.includes(CHARTS_SPECIFIER) ? [`<script type="module">import "${CHARTS_SPECIFIER}";</script>`] : []),
    '</head>',
    '<body>',
    exported.html,
    '</body>',
    '</html>',
    '',
  ].join('\n');
  fs.writeFileSync(output, document, 'utf8');
  if (exported.origins.length) console.warn('check-viz: some scripts could not be embedded. The saved page needs an internet connection.');
  console.log(`check-viz: wrote ${output}`);
};

const main = async () => {
  const [command, ...rest] = process.argv.slice(2);
  const positional = [];
  let offlineOnly = /^(1|true)$/i.test(process.env.PIALO_VISUALIZE_OFFLINE_ONLY ?? '');
  const chartStates = [];
  for (let index = 0; index < rest.length; index += 1) {
    const argument = rest[index];
    if (argument === '--offline-only') {
      offlineOnly = true;
    } else if (argument === '--chart-state') {
      const value = rest[index + 1];
      if (value === undefined) fail(`${USAGE}\n--chart-state requires a file`);
      chartStates.push(value);
      index += 1;
    } else {
      positional.push(argument);
    }
  }

  if (command === '--check' && positional[0] !== undefined) {
    const file = positional[0];
    const html = checkFragment(file);
    await checkScripts(html, offlineOnly);
    checkModuleImports(html, file);
    if (hasVizChart(html) || chartStates.length > 0) {
      checkChartPayloads(html, file, await loadValidator(), chartStates);
    }
    console.log(`check-viz: ${file} is a valid fragment`);
  } else if (command === '--export' && positional[0] !== undefined && positional[1] !== undefined) {
    await exportDocument(positional[0], positional[1], offlineOnly);
  } else {
    fail(USAGE);
  }
};

await main();
