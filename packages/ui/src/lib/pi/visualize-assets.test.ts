import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { configureRuntimeUrlResolver } from '@/lib/runtime-url';

import { loadVisualizationModuleDataUrls, loadVisualizationShellAssets } from './visualize-assets';

const VERSION = '1.0.0';
const FILES = new Map([
  ['shell.css', '.viz-shell{display:block}'],
  ['shell-runtime.js', 'globalThis.__shell = true;'],
  ['tailwind-browser.js', 'globalThis.__tailwind = true;'],
  ['standalone-host-bridge.js', 'globalThis.pialo = Object.freeze({ standalone: true });'],
  ['charts.js', 'export const chart = true;'],
  ['widgets-stack-trace.js', 'export const stackTrace = true;'],
]);

const hits = new Map<string, number>();
let server: http.Server;

beforeAll(async () => {
  server = http.createServer((request, response) => {
    const segments = (request.url ?? '').split('?')[0]?.split('/') ?? [];
    const version = segments.at(-2);
    const asset = segments.at(-1) ?? '';
    if (version !== VERSION) {
      response.writeHead(404).end('not found');
      return;
    }
    hits.set(asset, (hits.get(asset) ?? 0) + 1);
    const content = FILES.get(asset);
    if (!content) {
      response.writeHead(404).end('not found');
      return;
    }
    response.writeHead(200, { 'content-type': 'text/plain' }).end(content);
  });
  server.listen(0);
  await new Promise<void>((resolveListening) => server.once('listening', resolveListening));
  // SAFETY: server.listen(0) always reports an AddressInfo object once it is listening.
  const address = server.address() as AddressInfo;
  configureRuntimeUrlResolver({ apiBaseUrl: `http://127.0.0.1:${address.port}` });
});

afterAll(async () => {
  await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
});

describe('visualization asset loader', () => {
  test('loads the shell once per version and serves every document asset', async () => {
    hits.clear();
    const assets = await loadVisualizationShellAssets(VERSION);
    expect(assets).toEqual({
      css: FILES.get('shell.css'),
      runtime: FILES.get('shell-runtime.js'),
      tailwind: FILES.get('tailwind-browser.js'),
      bridge: FILES.get('standalone-host-bridge.js'),
    });

    const again = await loadVisualizationShellAssets(VERSION);
    expect(again).toBe(assets);
    expect([...hits.values()]).toEqual([1, 1, 1, 1]);
  });

  test('an aborted load rejects without dropping the shared cache', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(loadVisualizationShellAssets(VERSION, controller.signal)).rejects.toThrow('aborted');
    expect(await loadVisualizationShellAssets(VERSION)).toBeTruthy();
  });

  test('no modules means no request at all', async () => {
    hits.clear();
    expect(await loadVisualizationModuleDataUrls(VERSION, [])).toEqual({});
    expect(hits.size).toBe(0);
  });

  test('a module specifier becomes a data url keyed by its bare name', async () => {
    const urls = await loadVisualizationModuleDataUrls(VERSION, ['@pialo/viz/charts']);
    expect(Object.keys(urls)).toEqual(['@pialo/viz/charts']);
    expect((urls['@pialo/viz/charts'] ?? '').startsWith('data:text/javascript;base64,')).toBe(true);
    const encoded = (urls['@pialo/viz/charts'] ?? '').split(',').at(1) ?? '';
    expect(globalThis.atob(encoded)).toBe(FILES.get('charts.js'));
  });

  test('a module outside the published list is refused before any request', async () => {
    hits.clear();
    await expect(loadVisualizationModuleDataUrls(VERSION, ['@pialo/viz/widgets/unknown'])).rejects.toThrow('Unsupported visualization module');
    expect(hits.size).toBe(0);
  });

  test('a widget module loads under the asset name the contract publishes', async () => {
    const urls = await loadVisualizationModuleDataUrls(VERSION, ['@pialo/viz/widgets/stack-trace']);
    expect(Object.keys(urls)).toEqual(['@pialo/viz/widgets/stack-trace']);
    const encoded = (urls['@pialo/viz/widgets/stack-trace'] ?? '').split(',').at(-1) ?? '';
    expect(globalThis.atob(encoded)).toBe(FILES.get('widgets-stack-trace.js'));
  });

  test('unknown specifiers and missing assets fail loudly', async () => {
    await expect(loadVisualizationModuleDataUrls(VERSION, ['https://evil.example/module.js'])).rejects.toThrow('Unsupported visualization module');
    await expect(loadVisualizationShellAssets('9.9.9')).rejects.toThrow('404');
    expect(await loadVisualizationShellAssets(VERSION)).toBeTruthy();
  });
});
