import path from 'node:path';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';

const here = path.dirname(fileURLToPath(import.meta.url));
const maxWorkers = Math.max(1, Math.min(4, availableParallelism() - 1));

export default defineConfig({
  resolve: {
    alias: [
      { find: 'bun:test', replacement: path.resolve(here, './test/bun-test-shim.ts') },
      { find: '@pialo/contracts', replacement: path.resolve(here, '../contracts/src') },
      { find: '@pialo/ui', replacement: path.resolve(here, '../ui/src') },
      { find: '@web', replacement: path.resolve(here, './src') },
      { find: /^@\//, replacement: `${path.resolve(here, '../ui/src')}/` },
    ],
  },
  test: {
    maxWorkers,
    include: [...configDefaults.include, '../ui/src/**/*.vitest.tsx'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    setupFiles: ['./test/isolated-data-dir.ts', './test/loopback-supertest.js'],
    env: {
      PIALO_ENTERPRISE_MODE: '',
      PIALO_RELAY_URL: '',
      PIALO_JEV_URL: '',
      PIALO_JEV_MODEL: '',
      PIALO_JEV_API_KEY: '',
      PIALO_VISUALIZE_OFFLINE_ONLY: '',
    },
  },
});
