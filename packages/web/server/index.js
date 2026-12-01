import * as nodeModule from 'node:module';
import { existsSync } from 'node:fs';
import { widenThreadPool } from './lib/directory-reachability/thread-pool.js';

widenThreadPool();

nodeModule.setSourceMapsSupport?.(true, { nodeModules: true });

const sourceLoader = new URL('../scripts/register-server-sources.mjs', import.meta.url);
if (!process.versions.bun && existsSync(sourceLoader)) await import(sourceLoader.href);

const runtime = await import('./runtime.js');

export const {
  gracefulShutdown,
  restartPiHost,
  startWebUiServer,
  parseArgs,
} = runtime;
