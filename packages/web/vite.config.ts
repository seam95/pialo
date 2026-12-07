import { build, defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, realpathSync } from 'node:fs';
import { VitePWA } from 'vite-plugin-pwa';
import { cacheReactBabel } from './vite-react-babel-cache';
import { localeSlicesPlugins } from './vite-locale-slices';
import { oneByteChunksPlugin } from './vite-one-byte-chunks';
import { preloadAppGraph } from './vite-preload-app-graph';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VIZ_ASSETS_VERSION_DIRECTORY = /^\d+\.\d+\.\d+$/;
const VIZ_ASSET_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:js|css)$/;
const packageJson = JSON.parse(readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8'));
const pwaDevEnabled = process.env.PIALO_DISABLE_PWA_DEV !== '1';
const reactScanToggle = (process.env.VITE_ENABLE_REACT_SCAN ?? '').toLowerCase();
const enableReactScan = reactScanToggle === '1' || reactScanToggle === 'true' || reactScanToggle === 'on' || reactScanToggle === 'yes';
const themeDirectory = path.resolve(__dirname, '../ui/src/lib/theme/themes');

const reactBabel = { plugins: ['babel-plugin-react-compiler'] };

const aliases = [
  { find: '@pialo/contracts', replacement: path.resolve(__dirname, '../contracts/src') },
  { find: '@pialo/ui', replacement: path.resolve(__dirname, '../ui/src') },
  { find: '@web', replacement: path.resolve(__dirname, './src') },
  { find: '@', replacement: path.resolve(__dirname, '../ui/src') },
];

const vizAssetsDevPlugin = (): Plugin => ({
  name: 'pialo-viz-assets-dev',
  apply: 'serve',
  configureServer(server) {
    const outputDirectory = path.resolve(__dirname, 'dist/viz-assets');
    const configFile = path.resolve(__dirname, 'vite.viz-assets.config.ts');
    let built: Promise<void> | null = null;
    const ensureBuilt = (): Promise<void> => {
      built ??= build({ configFile, mode: 'development', logLevel: 'warn' })
        .then(() => undefined)
        .catch((error: unknown) => {
          built = null;
          throw error;
        });
      return built;
    };

    server.middlewares.use('/api/viz-assets', async (req, res) => {
      let match: RegExpExecArray | null = null;
      try {
        match = /^\/([^/]+)\/([^/]+)$/.exec(decodeURI(req.url ?? ''));
      } catch {
        match = null;
      }
      const version = match?.[1];
      const asset = match?.[2];
      if (version === undefined || asset === undefined || !VIZ_ASSETS_VERSION_DIRECTORY.test(version) || !VIZ_ASSET_FILE.test(asset)) {
        res.statusCode = 400;
        res.end('Invalid viz asset path');
        return;
      }
      try {
        await ensureBuilt();
        const bytes = readFileSync(path.join(outputDirectory, version, asset));
        res.setHeader('Content-Type', asset.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.end(bytes);
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
          res.statusCode = 404;
          res.end('Visualization asset not found');
          return;
        }
        server.config.logger.error(`viz-assets build failed: ${error instanceof Error ? error.message : String(error)}`);
        res.statusCode = 500;
        res.end('Visualization assets are unavailable');
      }
    });
  },
});

const themeJsonHmrPlugin = () => ({
  name: 'pialo-theme-json-hmr',
  handleHotUpdate({ file, server }: { file: string; server: { ws: { send: (payload: unknown) => void } } }) {
    if (!file.startsWith(`${themeDirectory}${path.sep}`) || path.extname(file) !== '.json') {
      return;
    }

    try {
      server.ws.send({
        type: 'custom',
        event: 'pialo:theme-updated',
        data: JSON.parse(readFileSync(file, 'utf-8')),
      });
      return [];
    } catch {
      return [];
    }
  },
});

export default defineConfig({
  root: path.resolve(__dirname, '.'),
  cacheDir: process.env.PIALO_VITE_CACHE_DIR || undefined,
  plugins: [
    ...cacheReactBabel(react({ babel: reactBabel }), {
      directory: path.join(os.homedir(), '.cache', 'pialo', 'react-babel'),
      root: realpathSync(path.resolve(__dirname, '../..')),
      setup: reactBabel,
    }),
    {
      name: 'inject-react-scan-script',
      transformIndexHtml() {
        if (!enableReactScan) {
          return;
        }
        return [
          {
            tag: 'script',
            attrs: {
              crossorigin: 'anonymous',
              src: '//unpkg.com/react-scan/dist/auto.global.js',
            },
            injectTo: 'head-prepend',
          },
        ];
      },
    },
    themeJsonHmrPlugin(),
    vizAssetsDevPlugin(),
    ...localeSlicesPlugins(),
    oneByteChunksPlugin(),
    preloadAppGraph({
      appModule: path.resolve(__dirname, '../ui/src/main.tsx'),
      document: 'index.html',
      protocols: ['pialo-ui:'],
    }),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      injectRegister: false,
      manifest: false,
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,ttf,otf,eot,wasm}'],
        rollupFormat: 'iife',
        injectionPoint: undefined,
      },
      devOptions: {
        enabled: pwaDevEnabled,
        type: 'module',
      },
    }),
  ],
  resolve: {
    alias: aliases,
  },
  worker: {
    format: 'es',
  },
  define: {
    'process.env': {},
    global: 'globalThis',
    __APP_VERSION__: JSON.stringify(packageJson.version),
  },
  optimizeDeps: {
  },
  server: {
    port: 5280,
    proxy: {
      '/auth': {
        target: `http://127.0.0.1:${process.env.PIALO_PORT || 3101}`,
        changeOrigin: true,
      },
      '/health': {
        target: `http://127.0.0.1:${process.env.PIALO_PORT || 3101}`,
        changeOrigin: true,
      },
      '/api': {
        target: `http://127.0.0.1:${process.env.PIALO_PORT || 3101}`,
        changeOrigin: true,
        ws: true,
      },
    },
  },
  build: {
    outDir: path.resolve(__dirname, 'dist'),
    emptyOutDir: true,
    chunkSizeWarningLimit: 500,
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'index.html'),
        mobile: path.resolve(__dirname, 'mobile.html'),
      },
      external: ['node:child_process', 'node:fs', 'node:path', 'node:url'],
      output: {
        manualChunks(id) {
          if (id.includes('vite/preload-helper') || id.includes('vite/modulepreload-polyfill')) {
            return 'vendor-vite-runtime';
          }
          if (!id.includes('node_modules')) return undefined;
          if (id.endsWith('.css')) return undefined;

          const lastNodeModules = id.lastIndexOf('node_modules/');
          const match = id.slice(lastNodeModules + 'node_modules/'.length);
          if (!match) return undefined;

          const segments = match.split('/');
          const packageName = match.startsWith('@') ? `${segments[0]}/${segments[1]}` : segments[0];

          if (
            packageName === '@shikijs/langs' ||
            packageName === '@shikijs/themes' ||
            packageName === '@codemirror/legacy-modes'
          ) {
            return undefined;
          }

          if (packageName === '@pierre/diffs' || packageName === '@pierre/highlights') {
            return undefined;
          }

          if (packageName === 'react' || packageName === 'react-dom') return 'vendor-react';
          if (packageName === 'zustand' || packageName === 'zustand/middleware') return 'vendor-zustand';

          if (packageName.includes('remark') || packageName.includes('rehype') || packageName === 'react-markdown') return 'vendor-markdown';
          if (packageName === '@base-ui/react' || packageName.startsWith('@base-ui')) return 'vendor-base-ui';

          const sanitized = packageName.replace(/^@/, '').replace(/\//g, '-');
          return `vendor-${sanitized}`;
        },
      },
    },
  },
});
