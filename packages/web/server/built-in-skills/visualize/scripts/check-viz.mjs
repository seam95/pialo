import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const MAX_BYTES = 1_000_000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const VIZ_ASSETS_VERSION = '1.0.0';
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE_MARKER = 'standalone-host-bridge';
const FALLBACK_BRIDGE = 'globalThis.pialo = Object.freeze({ standalone: true });';
const USAGE = [
  'check-viz --check <fragment.html>',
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

let temporarySequence = 0;

const fail = (message) => {
  console.error(`check-viz: ${message}`);
  process.exit(1);
};

const bytesOf = (file) => {
  let stats;
  try {
    stats = fs.lstatSync(file);
  } catch {
    fail(`${file} does not exist`);
  }
  if (stats.isSymbolicLink()) fail(`${file} is a symbolic link`);
  if (!stats.isFile()) fail(`${file} is not a regular file`);
  const bytes = fs.readFileSync(file);
  if (bytes.length > MAX_BYTES) fail(`${file} is ${bytes.length} bytes; a visualization is limited to ${MAX_BYTES} bytes`);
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
  if (/\btype\s*=\s*["']?module/i.test(attributes)) return moduleOrScriptError(code);
  try {
    new vm.Script(code);
    return null;
  } catch (error) {
    if (/\b(import|export)\b/.test(code)) return moduleOrScriptError(code);
    return error instanceof Error ? error.message : String(error);
  }
};

const checkFragment = (file) => {
  const bytes = bytesOf(file);
  const html = textOf(file, bytes);

  const documentTag = DOCUMENT_TAG.exec(withoutInertMarkup(html));
  if (documentTag !== null) {
    fail(`${file} contains a document-level <${documentTag[1].toLowerCase()}> tag; write body markup only`);
  }

  for (const [pattern, label] of BLOCKED) {
    if (pattern.test(html)) fail(`${file} contains ${label}; the sandbox frame blocks network access, so keep the data in the fragment`);
  }

  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attributes = match[1] ?? '';
    const code = match[2] ?? '';
    if (/\bsrc\s*=/i.test(attributes)) continue;
    if (code.trim() === '') continue;
    const error = scriptBlockError(attributes, code);
    if (error !== null) fail(`${file} has a <script> block that does not parse: ${error}`);
  }

  for (const match of html.matchAll(IMAGE_REFERENCE)) {
    const source = match[2] ?? match[3] ?? '';
    if (!fs.existsSync(source)) fail(`${file} references the missing image ${source}`);
    const stats = fs.lstatSync(source);
    if (stats.isSymbolicLink()) fail(`${file} references the symbolic link ${source}`);
    if (stats.size > MAX_IMAGE_BYTES) fail(`${file} references ${source}, which is larger than ${MAX_IMAGE_BYTES} bytes`);
  }

  return html;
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

const TAILWIND_THEME = [
  'background', 'foreground', 'muted', 'muted-foreground', 'card', 'card-foreground', 'border',
  'primary', 'primary-foreground', 'destructive', 'warning', 'success', 'info',
  'code-background', 'code-foreground', 'chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5', 'chart-6',
].map((name) => `--color-${name}:var(--${name});`).join('');

const TAILWIND_CSS = `@import "tailwindcss";@theme inline{${TAILWIND_THEME}}`;

const exportDocument = (file, output) => {
  const html = inlineImages(checkFragment(file));
  const assets = assetsDirectoryOf();
  const shellCss = readAsset(assets, 'shell.css') ?? '';
  const shellRuntime = readAsset(assets, 'shell-runtime.js') ?? '';
  const bridge = readAsset(assets, 'standalone-host-bridge.js') ?? FALLBACK_BRIDGE;
  const tailwind = readAsset(assets, 'tailwind-browser.js') ?? '';
  const title = escapeHtml(path.basename(file, path.extname(file)));
  const document = [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="referrer" content="no-referrer">',
    '<meta http-equiv="x-dns-prefetch-control" content="off">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data: blob:; media-src data: blob:; connect-src \'none\'; frame-src \'none\'; object-src \'none\'; base-uri \'none\'; form-action \'none\'">',
    `<title>${title}</title>`,
    `<style id="pialo-viz-shell">${shellCss}</style>`,
    `<style type="text/tailwindcss">${TAILWIND_CSS}</style>`,
    tailwind === '' ? '' : `<script data-pialo-tailwind>${tailwind}</script>`,
    `<script data-pialo-bridge="${BRIDGE_MARKER}">${bridge}</script>`,
    shellRuntime === '' ? '' : `<script type="module">${shellRuntime}</script>`,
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

const [command, ...rest] = process.argv.slice(2);

if (command === '--check' && rest[0] !== undefined) {
  checkFragment(rest[0]);
  console.log(`check-viz: ${rest[0]} is a valid fragment`);
} else if (command === '--export' && rest[0] !== undefined && rest[1] !== undefined) {
  exportDocument(rest[0], rest[1]);
} else {
  fail(USAGE);
}
