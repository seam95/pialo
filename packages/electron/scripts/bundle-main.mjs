import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toOneByteSource } from '../../web/scripts/one-byte-source.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const updaterE2eBuild = process.env.PIALO_UPDATER_E2E_BUILD === '1';

const result = await Bun.build({
  entrypoints: [
    path.join(root, 'entry.mjs'),
    path.join(root, 'main.mjs'),
    path.join(root, 'early-startup.mjs'),
  ],
  outdir: path.join(root, 'dist-bundle'),
  target: 'node',
  format: 'esm',
  external: [
    'electron',
    '@pialo/web',
    '@pialo/web/*',
    'bun-pty',
    'node-pty',
    'zod',
    './main.mjs',
    './early-startup.mjs',
  ],
  minify: false,
  sourcemap: 'none',
  naming: '[name].mjs',
  define: {
    __PIALO_UPDATER_E2E_BUILD__: updaterE2eBuild ? 'true' : 'false',
  },
});

if (!result.success) {
  for (const msg of result.logs) console.error(msg);
  process.exit(1);
}

for (const name of ['entry', 'main', 'early-startup']) {
  const file = path.join(root, 'dist-bundle', `${name}.mjs`);
  const source = readFileSync(file, 'utf8');
  const result = toOneByteSource(source);
  if (result === null) {
    console.warn(`[electron] ${name}.mjs keeps its wide characters`);
  } else if (result.replacements.length > 0) {
    writeFileSync(file, result.code);
  }
}

console.log(`[electron] main process bundled -> dist-bundle/{entry,main,early-startup}.mjs (updater E2E=${updaterE2eBuild})`);
