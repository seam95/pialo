import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toOneByteSource } from '../../web/scripts/one-byte-source.mjs';
import { serverBuildHash } from './server-build-hash.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const updaterE2eBuild = process.env.PIALO_UPDATER_E2E_BUILD === '1';

const buildOptions = {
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
    './service.mjs',
  ],
  minify: false,
  sourcemap: 'none',
  naming: '[name].mjs',
  define: {
    __PIALO_UPDATER_E2E_BUILD__: updaterE2eBuild ? 'true' : 'false',
  },
};

const builds = await Promise.all([
  Bun.build({
    ...buildOptions,
    entrypoints: [
      path.join(root, 'entry.mjs'),
      path.join(root, 'main.mjs'),
      path.join(root, 'early-startup.mjs'),
    ],
  }),
  Bun.build({
    ...buildOptions,
    entrypoints: [path.join(root, 'server-service', 'service.mjs')],
  }),
]);

const failed = builds.find((build) => !build.success);
if (failed) {
  for (const msg of failed.logs) console.error(msg);
  process.exit(1);
}

for (const name of ['entry', 'main', 'early-startup', 'service']) {
  const file = path.join(root, 'dist-bundle', `${name}.mjs`);
  const source = readFileSync(file, 'utf8');
  const converted = toOneByteSource(source);
  if (converted === null) {
    console.warn(`[electron] ${name}.mjs keeps its wide characters`);
  } else if (converted.replacements.length > 0) {
    writeFileSync(file, converted.code);
  }
}

const server = await serverBuildHash({
  roots: [
    path.resolve(root, '../web/build/server'),
    path.resolve(root, '../contracts/dist'),
  ],
  files: [path.resolve(root, '../../bun.lock')],
});
writeFileSync(path.join(root, 'dist-bundle', 'server-build.json'), `${JSON.stringify({ server })}\n`);

console.log(`[electron] main process bundled -> dist-bundle/{entry,main,early-startup,service}.mjs (server=${server}, updater E2E=${updaterE2eBuild})`);
