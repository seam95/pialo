import { realpathSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createServer as createViteServer } from 'vite';

const previewDirectory = path.dirname(fileURLToPath(import.meta.url));
const uiDirectory = path.resolve(previewDirectory, '../..');
const repoRoot = path.resolve(uiDirectory, '../..');

const findFreePort = () => new Promise((resolvePort, reject) => {
  const probe = createNetServer();
  probe.once('error', reject);
  probe.listen(0, 'localhost', () => {
    const port = probe.address()?.port ?? 0;
    probe.close((error) => {
      if (error) reject(error);
      else resolvePort(port);
    });
  });
});

export async function startDesignSystemServer({ logLevel = 'error', port } = {}) {
  const server = await createViteServer({
    configFile: false,
    root: previewDirectory,
    cacheDir: path.join(previewDirectory, 'node_modules/.vite'),
    logLevel,
    appType: 'spa',
    css: { postcss: repoRoot },
    resolve: {
      alias: [
        { find: '@pialo/contracts', replacement: path.join(repoRoot, 'packages/contracts/src') },
        { find: '@web', replacement: path.join(repoRoot, 'packages/web/src') },
        { find: '@', replacement: path.join(uiDirectory, 'src') },
      ],
    },
    server: {
      host: 'localhost',
      port: port ?? await findFreePort(),
      strictPort: true,
      fs: {
        allow: [
          repoRoot,
          realpathSync(path.join(repoRoot, 'node_modules')),
          realpathSync(path.join(uiDirectory, 'node_modules')),
        ],
      },
    },
  });

  try {
    await server.listen();
  } catch (error) {
    await server.close();
    throw error;
  }

  const url = server.resolvedUrls?.local?.[0];
  if (!url) {
    await server.close();
    throw new Error('Design system preview did not report a local URL');
  }

  return {
    url,
    async close() {
      server.httpServer?.closeAllConnections?.();
      await server.close();
    },
  };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  const server = await startDesignSystemServer({ logLevel: 'info' });
  console.log(`\nDesign system preview: ${server.url}\n`);
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    await server.close();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}
