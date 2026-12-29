#!/usr/bin/env node
/**
 * Writes every logo and icon file of Pialo from the vector mark in
 * `scripts/brand/mark.mjs`.
 *
 * Usage:
 *   bun run brand:generate          write everything; on macOS also compile the app icon
 *   bun run brand:generate --check  fail if a generated text output is out of date
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

import { canaryImageOutputs } from './canary.mjs';
import { devTapeSvg } from './geometry.mjs';
import { MASTER_SIZE, appIconDocument, appIconLayers, logoPng, trayLogoPng } from './logo-source.mjs';
import { pialoFaviconSvg, pialoInlineSplashMarkup, pialoTileSvg, pialoUiMarkModule } from './mark.mjs';
import { composeOnSquare, encodeIco } from './raster.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const at = (...parts) => join(repoRoot, ...parts);

const ELECTRON_ICONS = at('packages/electron/resources/icons');
const CANARY_ICONS = at('packages/electron/resources/icons-canary');
const WEB_PUBLIC = at('packages/web/public');
const UI_MARK_FILE = at('packages/ui/src/components/ui/pialoMark.ts');

const TRANSPARENT = { r: 0, g: 0, b: 0, alpha: 0 };

const FLAT_MARK_START = '<!-- brand:flat-logo:start -->';
const FLAT_MARK_END = '<!-- brand:flat-logo:end -->';

const INLINE_LOGO_FILES = [
  'packages/web/index.html',
  'packages/electron/early-startup.mjs',
  'packages/web/server/lib/server-frame/static-routes-runtime.ts',
];

const replaceMarked = (source, file, markup) => {
  const start = source.indexOf(FLAT_MARK_START);
  const end = source.indexOf(FLAT_MARK_END);
  if (start < 0 || end < start) throw new Error(`${file}: missing ${FLAT_MARK_START} ... ${FLAT_MARK_END}`);
  return source.slice(0, start + FLAT_MARK_START.length) + markup + source.slice(end);
};

const textOutputs = () => {
  const inline = pialoInlineSplashMarkup();
  const outputs = new Map([
    [join(ELECTRON_ICONS, 'AppIcon.icon/icon.json'), `${JSON.stringify(appIconDocument(), null, 2)}\n`],
    [UI_MARK_FILE, pialoUiMarkModule()],
    [join(WEB_PUBLIC, 'favicon.svg'), pialoFaviconSvg()],
    [join(ELECTRON_ICONS, 'app-icon.svg'), pialoTileSvg({ size: 512, variant: 'light' })],
    [join(ELECTRON_ICONS, 'icon-win.svg'), pialoTileSvg({ size: 512, variant: 'light' })],
  ]);
  for (const file of INLINE_LOGO_FILES) {
    const path = at(file);
    outputs.set(path, replaceMarked(readFileSync(path, 'utf8'), file, inline));
  }
  return outputs;
};

const dataUri = (png) => `data:image/png;base64,${png.toString('base64')}`;

const imageSvgFromPng = (png, size) => (
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`
  + `<image width="${size}" height="${size}" href="${dataUri(png)}"/></svg>\n`
);

const logoOn = async (size, background = '#f5f7f6') => sharp(await logoPng(size, 'light'))
  .flatten({ background })
  .png()
  .toBuffer();

const logoWithTape = async (size) => {
  const tape = await sharp(Buffer.from(devTapeSvg({ size }))).png().toBuffer();
  return sharp(await logoPng(size, 'dark')).composite([{ input: tape }]).png().toBuffer();
};

const imageOutputs = async () => {
  const images = new Map();
  const put = (path, buffer) => images.set(path, buffer);

  for (const [name, png] of Object.entries(await appIconLayers())) {
    put(join(ELECTRON_ICONS, 'AppIcon.icon/Assets', name), png);
  }

  put(join(ELECTRON_ICONS, 'icon.png'), await logoPng(MASTER_SIZE, 'light'));
  put(join(ELECTRON_ICONS, 'app-icon.png'), await logoPng(512, 'light'));
  const icoEntries = async ({ tape }) => Promise.all([16, 20, 24, 32, 40, 48, 64, 128, 256].map(async (size) => ({
    size,
    png: tape ? await logoWithTape(size) : await logoPng(size, 'light'),
  })));
  put(join(ELECTRON_ICONS, 'icon.ico'), encodeIco(await icoEntries({ tape: false })));
  put(join(ELECTRON_ICONS, 'dev-icon.ico'), encodeIco(await icoEntries({ tape: true })));
  put(join(ELECTRON_ICONS, 'dev-icon-win.svg'), imageSvgFromPng(await logoWithTape(512), 512));

  put(join(ELECTRON_ICONS, 'tray/trayTemplate-idle.png'), await trayLogoPng(18));
  put(join(ELECTRON_ICONS, 'tray/trayTemplate-idle@2x.png'), await trayLogoPng(36));
  put(join(ELECTRON_ICONS, 'tray/trayTemplate-unseen.png'), await trayLogoPng(18));
  put(join(ELECTRON_ICONS, 'tray/trayTemplate-unseen@2x.png'), await trayLogoPng(36));

  put(join(WEB_PUBLIC, 'favicon-16.png'), await logoPng(16, 'light'));
  put(join(WEB_PUBLIC, 'favicon-32.png'), await logoPng(32, 'light'));
  put(join(WEB_PUBLIC, 'favicon.png'), await logoPng(64, 'light'));
  for (const size of [120, 152, 167, 180]) put(join(WEB_PUBLIC, `apple-touch-icon-${size}x${size}.png`), await logoOn(size));
  put(join(WEB_PUBLIC, 'apple-touch-icon.png'), await logoOn(180));
  for (const size of [192, 512]) {
    put(join(WEB_PUBLIC, `pwa-${size}.png`), await logoOn(size));
    put(join(WEB_PUBLIC, `pwa-maskable-${size}.png`), await composeOnSquare({
      png: await logoPng(Math.round(size * 0.8), 'light'),
      size,
      background: { r: 245, g: 247, b: 246, alpha: 1 },
    }));
  }
  put(join(WEB_PUBLIC, 'logo-dark-512x512.png'), await logoPng(512, 'dark'));
  put(join(WEB_PUBLIC, 'logo-light-512x512.png'), await logoPng(512, 'light'));
  put(join(WEB_PUBLIC, 'logo-dark-192x192.png'), await logoPng(192, 'dark'));
  put(join(WEB_PUBLIC, 'logo-light-192x192.png'), await logoPng(192, 'light'));
  put(at('docs/references/badges/pialo-logo-dark.png'), await logoPng(128, 'dark'));
  put(at('docs/references/badges/pialo-logo-light.png'), await logoPng(128, 'light'));

  return images;
};

const writeFile = (path, data) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
};

const check = () => {
  const stale = [...textOutputs()].filter(([path, text]) => !existsSync(path) || readFileSync(path, 'utf8') !== text);
  if (stale.length) {
    console.error(`Out of date, run \`bun run brand:generate\`:\n${stale.map(([path]) => `  ${relative(repoRoot, path)}`).join('\n')}`);
    process.exit(1);
  }
  console.log('Brand assets are up to date.');
};

const hasIconComposerTools = () => {
  if (process.platform !== 'darwin' || !existsSync(ICTOOL)) return false;
  try {
    execFileSync('xcrun', ['--find', 'actool'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

const generate = async () => {
  const assetsDir = join(ELECTRON_ICONS, 'AppIcon.icon/Assets');
  const layers = new Set(Object.keys(await appIconLayers()));
  if (existsSync(assetsDir)) {
    for (const name of readdirSync(assetsDir)) if (!layers.has(name)) rmSync(join(assetsDir, name));
  }
  for (const [path, text] of textOutputs()) writeFile(path, text);
  for (const [path, buffer] of await imageOutputs()) writeFile(path, buffer);
  console.log('Wrote brand assets.');

  execFileSync('bun', ['run', at('scripts/generate-icon-sprite.mjs')], { stdio: 'inherit' });

  if (hasIconComposerTools()) {
    execFileSync('node', [at('packages/electron/scripts/generate-macos-icon-assets.cjs')], { stdio: 'inherit' });
    writeFile(join(ELECTRON_ICONS, 'dev-icon.png'), await macDevDockIcon());
    console.log('Wrote dev-icon.png.');
    execFileSync('node', [at('packages/electron/scripts/generate-macos-icon-assets.cjs'), CANARY_ICONS], { stdio: 'inherit' });
    for (const [path, buffer] of await canaryImageOutputs({ iconsDir: CANARY_ICONS, releaseIconsDir: ELECTRON_ICONS, ictool: ICTOOL })) writeFile(path, buffer);
    console.log('Wrote the Canary icons.');
  } else {
    console.log('No Xcode 26 (actool and Icon Composer): Assets.car, icon.icns, dev-icon.png and the Canary icons were left as they are.');
  }
};

const ICTOOL = '/Applications/Xcode.app/Contents/Applications/Icon Composer.app/Contents/Executables/ictool';
const macDevDockIcon = async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pialo-dev-icon-'));
  try {
    const rendered = join(tmp, 'icon.png');
    execFileSync(ICTOOL, [
      join(ELECTRON_ICONS, 'AppIcon.icon'), '--export-image', '--output-file', rendered,
      '--platform', 'macOS', '--rendition', 'Dark', '--width', '1024', '--height', '1024', '--scale', '1',
    ]);
    const icon = await composeOnSquare({ png: readFileSync(rendered), size: 1024, background: TRANSPARENT, inset: 100 });
    const tape = await sharp(await sharp(Buffer.from(devTapeSvg())).png().toBuffer()).composite([{ input: icon, blend: 'dest-in' }]).png().toBuffer();
    return sharp(icon).composite([{ input: tape }]).png().toBuffer();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
};

export { textOutputs };

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) check();
  else await generate();
}
