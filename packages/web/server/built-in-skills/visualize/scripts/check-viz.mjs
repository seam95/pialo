import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MAX_BYTES = 1_000_000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const VIZ_ASSETS_VERSION = '1.0.0';
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE_MARKER = 'standalone-host-bridge';
const USAGE = [
  'check-viz --check <fragment.html> [--chart-state <config.json>]',
  'check-viz --export <fragment.html> <out.html>',
].join('\n');
const DOCUMENT_TAG = /<(!doctype\b|html\b|head\b|body\b)/i;
const INERT_ELEMENTS = ['script', 'style', 'textarea', 'title', 'template'];
const BLOCKED = [
  [/\bfetch\s*\(/, 'a fetch call'],
  [/\bXMLHttpRequest\b/, 'an XMLHttpRequest'],
  [/\bnew\s+WebSocket\b|\bWebSocket\s*\(/, 'a WebSocket'],
  [/<script\b[^>]*\bsrc\s*=/i, 'an external script source'],
];
const IMAGE_REFERENCE = /(["'`])((?:file:\/\/|\/(?!\/)|[A-Za-z]:[\\/])(?:(?!\1)[^<>\n])*?\.(?:png|jpe?g|gif|webp))\1|url\(\s*((?:file:\/\/|\/(?!\/)|[A-Za-z]:[\\/])[^"'`<>()\s]*?\.(?:png|jpe?g|gif|webp))\s*\)/gi;
const IMAGE_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const SCRIPT_BLOCK = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const MODULE_ATTRIBUTE = /\btype\s*=\s*["']?module\b/i;
const JSON_ATTRIBUTE = /\btype\s*=\s*["']?application\/json\b/i;
const VIZ_SPECIFIER = /^@pialo\/viz\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/;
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

const withoutInertMarkup = (html) => {
  let text = html.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  for (const element of INERT_ELEMENTS) {
    text = text.replace(new RegExp(`<${element}\\b[^>]*>[\\s\\S]*?<\\/${element}\\s*>`, 'gi'), '');
  }
  return text.replace(/"[^"\n]*"|'[^'\n]*'/g, '""');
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

const withoutCommentsOutsideScripts = (html) => {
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

const isWordAt = (code, index, word) => {
  if (!code.startsWith(word, index)) return false;
  const before = code[index - 1];
  const after = code[index + word.length];
  const wordChar = (character) => character !== undefined && /[A-Za-z0-9_$]/.test(character);
  return !wordChar(before) && !wordChar(after);
};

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

const skipTrivia = (code, index) => {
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

const readQuoted = (code, index) => {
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

const collectSpecifiersFromCode = (code, specifiers, seen) => {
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

const collectVizSpecifiers = (html) => {
  const visible = withoutCommentsOutsideScripts(html);
  const specifiers = [];
  const seen = new Set();
  for (const match of visible.matchAll(SCRIPT_BLOCK)) {
    const attributes = match[1] ?? '';
    if (/\bsrc\s*=/i.test(attributes)) continue;
    collectSpecifiersFromCode(match[2] ?? '', specifiers, seen);
  }
  return specifiers;
};

const vizAssetName = (specifier) => `${specifier.slice('@pialo/viz/'.length).replace(/\//g, '-')}.js`;

const checkModuleImports = (html, file) => {
  for (const specifier of collectVizSpecifiers(html)) {
    if (!SUPPORTED_VIZ_MODULES.has(specifier)) {
      fail(`${file} imports the unsupported visualization module "${specifier}"; supported: ${[...SUPPORTED_VIZ_MODULES].join(', ')}`);
    }
  }
};

const checkFragment = (file) => {
  const bytes = bytesOf(file);
  const html = textOf(file, bytes);

  const visible = withoutCommentsOutsideScripts(html);
  const documentTag = DOCUMENT_TAG.exec(withoutInertMarkup(visible));
  if (documentTag !== null) {
    fail(`${file} contains a document-level <${documentTag[1].toLowerCase()}> tag; write body markup only`);
  }

  for (const [pattern, label] of BLOCKED) {
    if (pattern.test(visible)) fail(`${file} contains ${label}; the sandbox frame blocks network access, so keep the data in the fragment`);
  }

  for (const block of scriptBlocks(visible)) {
    if (/\bsrc\s*=/i.test(block.attributes)) continue;
    if (block.code.trim() === '') continue;
    const error = scriptBlockError(block.attributes, block.code);
    if (error !== null) fail(`${file} has a <script> block that does not parse: ${error}`);
  }

  for (const match of visible.matchAll(IMAGE_REFERENCE)) {
    const source = match[2] ?? match[3] ?? '';
    if (!fs.existsSync(source)) fail(`${file} references the missing image ${source}`);
    const stats = fs.lstatSync(source);
    if (stats.isSymbolicLink()) fail(`${file} references the symbolic link ${source}`);
    if (stats.size > MAX_IMAGE_BYTES) fail(`${file} references ${source}, which is larger than ${MAX_IMAGE_BYTES} bytes`);
  }

  return visible;
};

const loadValidator = async () => {
  const candidates = [
    path.join(SCRIPT_DIR, 'chart-validator.generated.mjs'),
    path.resolve(SCRIPT_DIR, '../../../../../../packages/contracts/dist/vizCharts.js'),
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

const insideVizChart = (html, index) => {
  const before = html.slice(0, index);
  return before.lastIndexOf('<viz-chart') > before.lastIndexOf('</viz-chart');
};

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
  const candidates = [];
  if (process.env.PIALO_VIZ_ASSETS_DIR) candidates.push(process.env.PIALO_VIZ_ASSETS_DIR);
  if (process.env.PIALO_DIST_DIR) candidates.push(path.join(process.env.PIALO_DIST_DIR, 'viz-assets'));
  candidates.push(path.resolve(SCRIPT_DIR, '..', '..', '..', '..', 'dist', 'viz-assets'));
  candidates.push(path.resolve(SCRIPT_DIR, '..', '..', '..', 'web-dist', 'viz-assets'));
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
};

const inlineImages = (html) => html.replace(IMAGE_REFERENCE, (match, quote, quoted, bare) => {
  const source = quoted ?? bare;
  const mime = IMAGE_MIME[path.extname(source).toLowerCase()];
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

const exportDocument = async (file, output) => {
  const html = inlineImages(checkFragment(file));
  checkModuleImports(html, file);
  if (/<viz-chart\b/i.test(html) || /\bdata-viz-chart\b/.test(html)) {
    checkChartPayloads(html, file, await loadValidator(), []);
  }
  const assets = assetsDirectoryOf();
  if (assets === null) {
    fail('cannot find the visualization assets; set PIALO_VIZ_ASSETS_DIR or build the web assets first');
  }
  const specifiers = collectVizSpecifiers(html);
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
  const title = escapeHtml(path.basename(file, path.extname(file)));
  const document = [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="referrer" content="no-referrer">',
    '<meta http-equiv="x-dns-prefetch-control" content="off">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\' blob: data:; style-src \'unsafe-inline\' blob: data:; img-src blob: data:; font-src blob: data:; media-src blob: data:; worker-src blob:; connect-src blob: data:; frame-src \'none\'; object-src \'none\'; base-uri \'none\'; form-action \'none\'">',
    `<title>${title}</title>`,
    importmap,
    `<style id="pialo-viz-shell">${escapeInlineStyle(shellCss)}</style>`,
    `<style type="text/tailwindcss">${TAILWIND_CSS}</style>`,
    `<script data-pialo-tailwind>${escapeInlineScript(tailwind)}</script>`,
    `<script data-pialo-bridge="${BRIDGE_MARKER}">${escapeInlineScript(bridge)}</script>`,
    `<script type="module">${escapeInlineScript(shellRuntime)}</script>`,
    '</head>',
    '<body>',
    html,
    '</body>',
    '</html>',
    '',
  ].join('\n');
  fs.writeFileSync(output, document, 'utf8');
  console.log(`check-viz: wrote ${output}`);
};

const main = async () => {
  const [command, ...rest] = process.argv.slice(2);
  const positional = [];
  const chartStates = [];
  for (let index = 0; index < rest.length; index += 1) {
    const argument = rest[index];
    if (argument === '--chart-state') {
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
    checkModuleImports(html, file);
    if (/<viz-chart\b/i.test(html) || /\bdata-viz-chart\b/.test(html) || chartStates.length > 0) {
      checkChartPayloads(html, file, await loadValidator(), chartStates);
    }
    console.log(`check-viz: ${file} is a valid fragment`);
  } else if (command === '--export' && positional[0] !== undefined && positional[1] !== undefined) {
    await exportDocument(positional[0], positional[1]);
  } else {
    fail(USAGE);
  }
};

await main();
