import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDictationRuntime } from './runtime.js';

let modelsDir;
const runtimes = [];

beforeEach(async () => {
  modelsDir = await mkdtemp(path.join(os.tmpdir(), 'dictation-runtime-'));
});

afterEach(async () => {
  for (const runtime of runtimes.splice(0)) runtime.stop();
  await rm(modelsDir, { recursive: true, force: true });
});

function setup(options = {}) {
  const routes = new Map();
  const app = {
    post: (path, ...handlers) => routes.set(path, handlers.at(-1)),
    get: (path, handler) => routes.set(path, handler),
    delete: (path, handler) => routes.set(`DELETE ${path}`, handler),
  };
  const server = new EventEmitter();
  const rejectWebSocketUpgrade = vi.fn();
  const runtime = createDictationRuntime({
    app,
    server,
    express: { json: () => () => {} },
    tunnelAuthController: options.tunnelAuthController ?? null,
    isRequestOriginAllowed: options.isRequestOriginAllowed ?? (() => false),
    rejectWebSocketUpgrade,
    modelsDir,
  });
  runtimes.push(runtime);
  return { routes, server, rejectWebSocketUpgrade };
}

function response() {
  return {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    setHeader: vi.fn(),
    send: vi.fn(),
  };
}

describe('dictation runtime boundaries', () => {
  it('keeps rejection of missing, non-string and blank speech text', async () => {
    const { routes } = setup();
    const speak = routes.get('/api/dictation/tts/speak');
    for (const body of [null, undefined, false, 2, 'text', [], { text: '  ' }, { text: 42 }]) {
      const res = response();
      await speak({ body }, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: 'Text is required' });
    }
  });

  it('keeps inherited speech fields and arbitrary rejection messages', async () => {
    const { routes } = setup();
    const speak = routes.get('/api/dictation/tts/speak');
    for (const rejection of [{ message: 42 }, null, { message: '' }]) {
      const body = Object.create({
        text: 'inherited',
        get model() { throw rejection; },
      });
      const res = response();
      await speak({ body }, res);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({
        error: rejection?.message || 'Failed to synthesize speech',
      });
    }
  });

  it('reads status with unchecked query values without downloading models', async () => {
    const { routes } = setup();
    const res = response();
    await routes.get('/api/dictation/status')({
      query: { provider: 'openai-compatible', localModel: ['not-a-model'] },
    }, res);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'openai-compatible',
      available: true,
      models: expect.arrayContaining([expect.objectContaining({ installed: false })]),
    }));
  });

  it('keeps opaque-origin and refused-origin upgrade rejection', async () => {
    const { server, rejectWebSocketUpgrade } = setup();
    const socket = {};
    server.emit('upgrade', {
      url: '/api/dictation/ws', headers: { origin: 'null' },
    }, socket, Buffer.alloc(0));
    await vi.waitFor(() => {
      expect(rejectWebSocketUpgrade).toHaveBeenCalledWith(socket, 403, 'Invalid origin');
    });
    rejectWebSocketUpgrade.mockClear();
    server.emit('upgrade', {
      url: '/api/dictation/ws', headers: { origin: 'https://refused.example' },
    }, socket, Buffer.alloc(0));
    await vi.waitFor(() => {
      expect(rejectWebSocketUpgrade).toHaveBeenCalledWith(socket, 403, 'Invalid origin');
    });
  });

  it('requires a tunnel session for a dictation upgrade in the tunnel scope', async () => {
    const tunnelAuthController = {
      classifyRequestScope: () => 'tunnel',
      getTunnelSessionFromRequest: () => null,
    };
    const { server, rejectWebSocketUpgrade } = setup({ tunnelAuthController });
    const socket = {};
    server.emit('upgrade', {
      url: '/api/dictation/ws', headers: { origin: 'https://public.example' },
    }, socket, Buffer.alloc(0));
    await vi.waitFor(() => {
      expect(rejectWebSocketUpgrade).toHaveBeenCalledWith(socket, 401, 'Tunnel authentication required');
    });
  });

  it('binds tunnel lifetime on /api/dictation/ws and rejects tunnel stop races', async () => {
    const http = await import('node:http');
    const { WebSocket } = await import('ws');
    const server = http.createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    let scope = 'tunnel';
    let invalidate = null;
    const unbind = vi.fn();
    let rejectNext = false;
    const runtime = createDictationRuntime({
      app: { post: () => {}, get: () => {}, delete: () => {} },
      server,
      express: { json: () => () => {} },
      tunnelAuthController: {
        classifyRequestScope: () => scope,
        getTunnelSessionFromRequest: () => ({ sessionId: 'd-1' }),
        bindTunnelSession: (_req, onInvalidate) => {
          if (rejectNext) return null;
          invalidate = onInvalidate;
          return unbind;
        },
      },
      isRequestOriginAllowed: async () => {
        if (rejectNext) scope = 'local';
        return true;
      },
      rejectWebSocketUpgrade: (sock) => sock.destroy?.(),
      modelsDir,
    });
    runtimes.push(runtime);
    try {
      const port = server.address().port;
      const ws = new WebSocket(`ws://127.0.0.1:${port}/api/dictation/ws`, { origin: 'https://tunnel.example' });
      await new Promise((resolve) => ws.once('open', resolve));
      const closed = new Promise((resolve) => ws.once('close', (code) => resolve(code)));
      invalidate?.();
      expect(await closed).toBe(1008);
      await vi.waitFor(() => {
        expect(unbind).toHaveBeenCalledTimes(1);
      });

      rejectNext = true;
      const raced = new WebSocket(`ws://127.0.0.1:${port}/api/dictation/ws`, { origin: 'https://tunnel.example' });
      const racedClosed = new Promise((resolve) => raced.once('close', (code) => resolve(code)));
      expect(await racedClosed).toBe(1008);
    } finally {
      await new Promise((resolve) => server.close(() => resolve()));
    }
  });

  it('forwards acceptedLicense and download source from download route', async () => {
    const { routes } = setup();
    const download = routes.get('/api/dictation/models/:modelId/download');

    const refused = response();
    await download({ params: { modelId: 'supertonic-3' }, body: {} }, refused);
    expect(refused.status).toHaveBeenCalledWith(400);
    expect(refused.json).toHaveBeenCalledWith({
      error: 'Accept the Supertonic 3 license in Voice settings.',
    });

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    try {
      const accepted = response();
      await download({
        params: { modelId: 'supertonic-3' },
        body: { acceptedLicense: 'OpenRAIL-M-2022-08-18', source: 'modelscope' },
      }, accepted);
      expect(accepted.json).toHaveBeenCalledWith({ ok: true, installed: false });
      await vi.waitFor(() => {
        expect(fetchMock).toHaveBeenCalled();
      });
      expect(String(fetchMock.mock.calls[0][0])).toContain('https://modelscope.cn/');
    } finally {
      fetchMock.mockRestore();
    }
  });
});
