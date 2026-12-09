import path from 'node:path';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';

import { VIZ_ASSETS_VERSION } from '../contracts/src/visualization';

const here = path.dirname(fileURLToPath(import.meta.url));
const uiRoot = path.resolve(here, '../ui');
const viteRoot = path.resolve(here);
const versionDirectory = VIZ_ASSETS_VERSION;
const SHELL_RUNTIME_BUDGET_BYTES = 512 * 1024;
const RELATIVE_IMPORT = /(?:^|[\s;])(?:import|export)\s*(?:[^'"]*?\bfrom\s*)?["'`]\.\.?\//m;

const uiRequire = createRequire(path.join(uiRoot, 'package.json'));

const staticAssets = (): Plugin => ({
  name: 'pialo-viz-static-assets',
  generateBundle() {
    const assets = new Map([
      ['shell.css', readFileSync(path.join(uiRoot, 'viz-runtime', 'shell.css'), 'utf8')],
      ['tailwind-browser.js', readFileSync(uiRequire.resolve('@tailwindcss/browser'), 'utf8')],
    ]);
    for (const [name, source] of assets) {
      this.emitFile({ type: 'asset', fileName: `${versionDirectory}/${name}`, source });
    }
  },
});

export const standaloneAssets = (): Plugin => ({
  name: 'pialo-viz-standalone-assets',
  generateBundle(_options, bundle) {
    for (const file of Object.values(bundle)) {
      if (file.type !== 'chunk') continue;
      if (!file.fileName.startsWith(`${versionDirectory}/`) || file.fileName.includes('chunk-')) {
        throw new Error(`viz-assets: ${file.fileName} is not a versioned single-file asset`);
      }
      if (file.imports.length > 0 || file.dynamicImports.length > 0) {
        throw new Error(`viz-assets: ${file.fileName} imports ${[...file.imports, ...file.dynamicImports].join(', ')}`);
      }
      if (RELATIVE_IMPORT.test(file.code)) {
        throw new Error(`viz-assets: ${file.fileName} keeps a relative import, which a data: importmap cannot resolve`);
      }
      if (file.fileName.endsWith('standalone-host-bridge.js') && file.exports.length > 0) {
        throw new Error(`viz-assets: standalone-host-bridge.js exports ${file.exports.join(', ')}`);
      }
      if (file.fileName.endsWith('shell-runtime.js') && file.code.length > SHELL_RUNTIME_BUDGET_BYTES) {
        throw new Error(`viz-assets: shell-runtime.js is ${file.code.length} bytes, over the ${SHELL_RUNTIME_BUDGET_BYTES}-byte budget`);
      }
    }
  },
});

export default defineConfig({
  root: viteRoot,
  resolve: {
    alias: [
      { find: '@pialo/contracts', replacement: path.resolve(here, '../contracts/src/vizCharts.ts') },
    ],
  },
  logLevel: 'warn',
  publicDir: false,
  build: {
    outDir: path.resolve(here, 'dist/viz-assets'),
    emptyOutDir: true,
    target: 'es2022',
    modulePreload: false,
    cssCodeSplit: false,
    minify: 'esbuild',
    reportCompressedSize: false,
    rollupOptions: {
      preserveEntrySignatures: 'strict',
      input: {
        charts: path.join(uiRoot, 'viz-runtime', 'charts', 'index.ts'),
        'shell-runtime': path.join(uiRoot, 'viz-runtime', 'shell-runtime.ts'),
        'standalone-host-bridge': path.join(uiRoot, 'viz-runtime', 'standalone-host-bridge.ts'),
        tweak: path.join(uiRoot, 'viz-runtime', 'tweak.ts'),
        'widgets-calendar': path.join(uiRoot, 'viz-runtime', 'widgets', 'calendar.ts'),
        'widgets-flame-chart': path.join(uiRoot, 'viz-runtime', 'widgets', 'flame-chart.ts'),
        'widgets-stack-trace': path.join(uiRoot, 'viz-runtime', 'widgets', 'stack-trace.ts'),
        'widgets-waterfall': path.join(uiRoot, 'viz-runtime', 'widgets', 'waterfall.ts'),
      },
      output: {
        format: 'es',
        entryFileNames: `${versionDirectory}/[name].js`,
        chunkFileNames: `${versionDirectory}/chunk-[name]-[hash].js`,
        assetFileNames: `${versionDirectory}/[name][extname]`,
      },
    },
  },
  plugins: [staticAssets(), standaloneAssets()],
});
