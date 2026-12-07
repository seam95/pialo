import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

import { VIZ_ASSETS_VERSION } from '@pialo/contracts';

import { registerVizAssetsRoutes } from './assets-routes.js';

const shellRuntime = 'export const shell = "runtime";\n';
const shellCss = '.viz-icon{width:1em;height:1em}\n';
const bridge = 'globalThis.pialo = Object.freeze({ standalone: true });\n';
const tailwind = 'console.log("tailwind");\n';

let root = '';
let distPath = '';
let deployedDistPath = '';
let apiOnlyServer: http.Server;
let deployedServer: http.Server;
let staleServer: http.Server;
let apiOnlyBase = '';
let deployedBase = '';
let staleBase = '';

const writeAssets = async (assetsRoot: string, marker: string): Promise<void> => {
  const directory = path.join(assetsRoot, 'viz-assets', VIZ_ASSETS_VERSION);
  await fs.promises.mkdir(directory, { recursive: true });
  await fs.promises.writeFile(path.join(directory, 'shell-runtime.js'), `${shellRuntime}// ${marker}\n`);
  await fs.promises.writeFile(path.join(directory, 'shell.css'), shellCss);
  await fs.promises.writeFile(path.join(directory, 'standalone-host-bridge.js'), bridge);
  await fs.promises.writeFile(path.join(directory, 'tailwind-browser.js'), tailwind);
};

const listen = async (app: ReturnType<typeof express>): Promise<{ server: http.Server; base: string }> => {
  const server = app.listen(0);
  await new Promise<void>((resolveListening) => server.once('listening', resolveListening));
  // SAFETY: app.listen(0) always reports an AddressInfo object once it is listening.
  const address = server.address() as AddressInfo;
  return { server, base: `http://127.0.0.1:${address.port}` };
};

beforeAll(async () => {
  root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'pialo-viz-assets-'));
  distPath = path.join(root, 'dist');
  deployedDistPath = path.join(root, 'resources-web-dist');
  await writeAssets(distPath, 'package-dist');
  await writeAssets(deployedDistPath, 'deployed-dist');

  const apiOnlyApp = express();
  registerVizAssetsRoutes(apiOnlyApp, { fs, path, env: {}, distPath });
  const apiOnly = await listen(apiOnlyApp);
  apiOnlyServer = apiOnly.server;
  apiOnlyBase = apiOnly.base;

  const deployedApp = express();
  registerVizAssetsRoutes(deployedApp, { fs, path, env: { PIALO_DIST_DIR: deployedDistPath }, distPath });
  const deployed = await listen(deployedApp);
  deployedServer = deployed.server;
  deployedBase = deployed.base;

  // A packaged desktop layout that predates the viz assets, as `electron:dev` leaves it.
  const staleDistPath = path.join(root, 'resources-web-dist-stale');
  await fs.promises.mkdir(staleDistPath, { recursive: true });
  const staleApp = express();
  registerVizAssetsRoutes(staleApp, { fs, path, env: { PIALO_DIST_DIR: staleDistPath }, distPath });
  const stale = await listen(staleApp);
  staleServer = stale.server;
  staleBase = stale.base;
});

afterAll(async () => {
  await new Promise<void>((resolveClose) => apiOnlyServer.close(() => resolveClose()));
  await new Promise<void>((resolveClose) => deployedServer.close(() => resolveClose()));
  await new Promise<void>((resolveClose) => staleServer.close(() => resolveClose()));
  await fs.promises.rm(root, { recursive: true, force: true });
});

const assetUrl = (base: string, asset: string): string => `${base}/api/viz-assets/${VIZ_ASSETS_VERSION}/${asset}`;

describe('viz asset routes', () => {
  it('serves the shell runtime as plain immutable JavaScript', async () => {
    const response = await fetch(assetUrl(apiOnlyBase, 'shell-runtime.js'));

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('javascript');
    expect(response.headers.get('cache-control')).toContain('immutable');
    expect(await response.text()).toBe(`${shellRuntime}// package-dist\n`);
  });

  it('serves every asset the visualization document needs', async () => {
    const expected = new Map([
      ['shell.css', 'text/css'],
      ['standalone-host-bridge.js', 'javascript'],
      ['tailwind-browser.js', 'javascript'],
    ]);
    for (const [asset, mime] of expected) {
      const response = await fetch(assetUrl(apiOnlyBase, asset));
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain(mime);
      expect(await response.text()).not.toBe('');
    }
  });

  it('prefers PIALO_DIST_DIR over the package dist directory', async () => {
    const response = await fetch(assetUrl(deployedBase, 'shell-runtime.js'));

    expect(response.status).toBe(200);
    expect(await response.text()).toContain('deployed-dist');
  });

  it('falls back to the package dist when the deployed directory has no viz assets', async () => {
    const response = await fetch(assetUrl(staleBase, 'shell-runtime.js'));

    expect(response.status).toBe(200);
    expect(await response.text()).toBe(`${shellRuntime}// package-dist\n`);
  });

  it('rejects path traversal and unknown assets', async () => {
    for (const asset of ['../package.json', '..%2f..%2fpackage.json', 'shell-runtime.js/../../package.json']) {
      const response = await fetch(assetUrl(apiOnlyBase, asset));
      expect([400, 404]).toContain(response.status);
    }
    const missing = await fetch(assetUrl(apiOnlyBase, 'chart.js'));
    expect(missing.status).toBe(404);
  });

  it('rejects an unknown asset version', async () => {
    const response = await fetch(`${apiOnlyBase}/api/viz-assets/9.9.9/shell-runtime.js`);
    expect(response.status).toBe(404);
  });
});
