import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';

import { afterEach, describe, expect, test, vi } from 'vitest';
import { WebSocket, type RawData } from 'ws';

import { PROTOCOL_VERSION, type WireJson } from '@pialo/contracts';

import { utf8Bytes } from './wire-frame-budget.js';
import type { WsUpgradeTunnelAuth } from '../security/ws-upgrade-auth.js';
import { createPiWsServer, parseClientQuery, type PiRequestEnvelope } from './ws-server.js';

interface Harness {
  port: number;
  requests: PiRequestEnvelope[];
  gateway: ReturnType<typeof createPiWsServer>;
  server: http.Server;
}

const open: Array<{ server: http.Server; gateway: Harness['gateway'] }> = [];
const clients: WebSocket[] = [];

afterEach(async () => {
  vi.useRealTimers();
  for (const client of clients.splice(0)) client.terminate();
  for (const entry of open.splice(0)) {
    await entry.gateway.close();
    await new Promise<void>((resolve) => entry.server.close(() => resolve()));
  }
});

function reject(socket: Duplex | null | undefined, status: number, reason = 'denied') {
  if (!socket || socket.destroyed) return;
  socket.write(
    `HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
  );
  socket.destroy();
}

async function start(auth?: {
  enabled: boolean;
  ensureSessionToken: () => Promise<string | null>;
  tunnelAuthController?: WsUpgradeTunnelAuth | null;
}, overrides: {
  handleRequest?: (request: PiRequestEnvelope) => Promise<WireJson>;
  maxFrameBytes?: number;
  reconcileIntervalMs?: number;
  clientRetentionMs?: number;
  isRequestOriginAllowed?: () => Promise<boolean>;
} = {}): Promise<Harness> {
  const server = http.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  // SAFETY: a listening server always reports an address object here.
  const address = server.address() as AddressInfo;
  const requests: PiRequestEnvelope[] = [];
  const options: Parameters<typeof createPiWsServer>[0] = {
    server,
    uiAuthController: auth === undefined
      ? null
      : { enabled: auth.enabled, ensureSessionToken: () => auth.ensureSessionToken() },
    tunnelAuthController: auth?.tunnelAuthController ?? null,
    isRequestOriginAllowed: overrides.isRequestOriginAllowed ?? (async () => true),
    rejectWebSocketUpgrade: reject,
    welcome: () => ({ protocolVersion: PROTOCOL_VERSION, hostInstanceId: 'host-1', hostPlatform: 'linux', appVersion: 'test' }),
    handleRequest: overrides.handleRequest ?? (async (request) => {
      requests.push(request);
      return { echo: request.method };
    }),
    heartbeatIntervalMs: 60_000,
    reconcileIntervalMs: overrides.reconcileIntervalMs ?? 60_000,
    clientRetentionMs: overrides.clientRetentionMs ?? 50,
  };
  if (overrides.maxFrameBytes !== undefined) options.maxFrameBytes = overrides.maxFrameBytes;
  const gateway = createPiWsServer(options);
  open.push({ server, gateway });
  return { port: address.port, requests, gateway, server };
}

function collect(ws: WebSocket) {
  const queue: WireJson[] = [];
  const waiters: Array<(value: WireJson) => void> = [];
  ws.on('message', (data: RawData) => {
    const parsed: WireJson = JSON.parse(String(data));
    const waiter = waiters.shift();
    if (waiter) waiter(parsed);
    else queue.push(parsed);
  });
  ws.on('error', () => {});
  return (): Promise<WireJson> => {
    const queued = queue.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    return new Promise<WireJson>((resolve) => waiters.push(resolve));
  };
}

function connect(port: number, query = 'client=test&protocol=1', origin?: string) {
  const client = new WebSocket(`ws://127.0.0.1:${port}/api/pi/ws?${query}`, origin ? { origin } : undefined);
  clients.push(client);
  return client;
}

describe('client query', () => {
  test('parses a safe client key and a protocol version', () => {
    expect(parseClientQuery('/api/pi/ws?client=phone-1&protocol=1')).toEqual({
      clientKey: 'phone-1',
      protocolVersion: 1,
    });
    const anonymous = parseClientQuery('/api/pi/ws?client=bad%20key');
    expect(anonymous.clientKey.startsWith('anon-')).toBe(true);
    expect(anonymous.protocolVersion).toBe(PROTOCOL_VERSION);
    expect(parseClientQuery(undefined).protocolVersion).toBe(PROTOCOL_VERSION);
  });
});

describe('websocket gateway', () => {
  test('sends the welcome and answers a request', async () => {
    const { port, gateway, requests } = await start();
    const client = connect(port);
    const next = collect(client);
    expect(await next()).toMatchObject({
      channel: 'server.welcome',
      data: { protocolVersion: PROTOCOL_VERSION, hostPlatform: 'linux', appVersion: 'test' },
    });
    client.send(JSON.stringify({ id: 'r1', method: 'session.list', params: { directory: '/tmp' } }));
    expect(await next()).toEqual({ id: 'r1', ok: true, result: { echo: 'session.list' } });
    expect(requests).toHaveLength(1);
    expect(gateway.clientCount()).toBe(1);
  });

  test('marks only a connection with a browser origin or a UI session as interactive', async () => {
    const ask = async (port: number, clientKey: string, origin?: string): Promise<void> => {
      const client = connect(port, `client=${clientKey}&protocol=1`, origin);
      const next = collect(client);
      await next();
      client.send(JSON.stringify({ id: `r-${clientKey}`, method: 'session.list', params: {} }));
      await next();
    };
    const passwordless = await start();
    await ask(passwordless.port, 'script');
    await ask(passwordless.port, 'browser', 'http://localhost:5280');
    const guarded = await start({ enabled: true, ensureSessionToken: async () => 'ui-token' });
    await ask(guarded.port, 'paired');

    const interactiveOf = (requests: PiRequestEnvelope[], clientKey: string) => (
      requests.find((request) => request.clientKey === clientKey)?.interactive
    );
    expect(interactiveOf(passwordless.requests, 'script')).toBe(false);
    expect(interactiveOf(passwordless.requests, 'browser')).toBe(true);
    expect(interactiveOf(guarded.requests, 'paired')).toBe(true);
  });

  test('the same request id is replayed without running the handler twice', async () => {
    const { port, requests } = await start();
    const client = connect(port);
    const next = collect(client);
    await next();
    client.send(JSON.stringify({ id: 'same', method: 'session.list', params: {} }));
    expect(await next()).toEqual({ id: 'same', ok: true, result: { echo: 'session.list' } });
    client.send(JSON.stringify({ id: 'same', method: 'session.list', params: {} }));
    expect(await next()).toEqual({ id: 'same', ok: true, result: { echo: 'session.list' } });
    expect(requests).toHaveLength(1);
  });

  test('malformed and unknown frames get a typed error and the socket stays open', async () => {
    const { port } = await start();
    const client = connect(port);
    const next = collect(client);
    await next();
    client.send('not json');
    expect(await next()).toMatchObject({ id: '', ok: false, errorCode: 'FRAME_INVALID' });
    client.send(JSON.stringify({ id: 'u1', method: 'session.removed', params: {} }));
    expect(await next()).toMatchObject({ id: 'u1', ok: false, errorCode: 'UNKNOWN_METHOD' });
    client.send(JSON.stringify({ id: 'r1', method: 'session.list', params: {} }));
    expect(await next()).toMatchObject({ id: 'r1', ok: true });
  });

  test('ack and resume frames are silent', async () => {
    const { port } = await start();
    const client = connect(port);
    const next = collect(client);
    await next();
    client.send(JSON.stringify({ ack: ['r1'] }));
    client.send(JSON.stringify({ resume: ['r2'] }));
    client.send(JSON.stringify({ id: 'r3', method: 'session.list', params: {} }));
    expect(await next()).toMatchObject({ id: 'r3', ok: true });
  });

  test('a resumed request cannot run again after its namespace was reaped', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { port, requests, gateway, server } = await start(undefined, { clientRetentionMs: 1 });
    const incoming = new Promise<Duplex>((resolve) => server.once('connection', resolve));
    const first = connect(port);
    const next = collect(first);
    const request = { id: 'pending', method: 'session.prompt', params: { text: 'one turn' } };
    await next();
    first.send(JSON.stringify(request));
    await next();
    const socket = await incoming;
    const closedOnServer = new Promise<void>((resolve) => socket.once('close', () => resolve()));
    first.close();
    await closedOnServer;
    await vi.advanceTimersByTimeAsync(20);
    expect(gateway.clientCount()).toBe(0);
    const second = connect(port);
    const afterReconnect = collect(second);
    await afterReconnect();
    second.send(JSON.stringify({ resume: [request.id] }));
    second.send(JSON.stringify(request));
    expect(await afterReconnect()).toMatchObject({ id: request.id, ok: false, errorCode: 'REQUEST_REPLAY_UNRETAINED' });
    expect(requests).toHaveLength(1);
  });

  test('closing terminates a replaced peer even when its close handshake stalls', async () => {
    const { port, gateway } = await start();
    const first = connect(port);
    await collect(first)();
    first.pause();
    const second = connect(port);
    await collect(second)();
    await gateway.close();
    expect(gateway.clientCount()).toBe(0);
  }, 1000);

  test('a rejected upgrade never reaches the gateway', async () => {
    const { port, gateway } = await start({ enabled: true, ensureSessionToken: async () => null });
    const client = connect(port);
    const status = await new Promise<number>((resolve) => {
      client.on('unexpected-response', (_request, response) => resolve(response.statusCode ?? 0));
      client.on('error', () => {});
    });
    expect(status).toBe(401);
    expect(gateway.clientCount()).toBe(0);
  });

  test('a public upgrade without a tunnel session is rejected before the gateway', async () => {
    const tunnelAuthController = {
      classifyRequestScope: () => 'tunnel' as const,
      // SAFETY: the upgrade guard only checks that a tunnel session exists.
      getTunnelSessionFromRequest: () => null as never,
    };
    const { port, gateway } = await start({
      enabled: false,
      ensureSessionToken: async () => 'ui-token',
      tunnelAuthController,
    });
    const client = connect(port);
    const status = await new Promise<number>((resolve) => {
      client.on('unexpected-response', (_request, response) => resolve(response.statusCode ?? 0));
      client.on('error', () => {});
    });
    expect(status).toBe(401);
    expect(gateway.clientCount()).toBe(0);
  });

  test('a tunnel upgrade with a valid session reaches the gateway', async () => {
    const { port, gateway } = await start({
      enabled: false,
      ensureSessionToken: async () => 'ui-token',
      tunnelAuthController: {
        classifyRequestScope: () => 'tunnel',
        // SAFETY: the upgrade guard only checks that a tunnel session exists.
        getTunnelSessionFromRequest: () => ({ sessionId: 'tunnel-1' }) as never,
        bindTunnelSession: () => () => {},
      },
    });
    const client = connect(port);
    const next = collect(client);
    expect(await next()).toMatchObject({ channel: 'server.welcome' });
    expect(gateway.clientCount()).toBe(1);
  });

  test('close stops listening for upgrades and releases clients', async () => {
    const { port, gateway, server } = await start();
    const client = connect(port);
    const next = collect(client);
    await next();
    await gateway.close();
    expect(server.listenerCount('upgrade')).toBe(0);
    expect(gateway.clientCount()).toBe(0);
  });

  test('a closed connection stops watching its upgrade socket for drain', async () => {
    const { port, server } = await start();
    type DrainSocket = NodeJS.Socket & { listenerCount: (event: string) => number };
    const sockets: DrainSocket[] = [];
    server.on('connection', (socket) => {
      // SAFETY: the http server hands its own TCP socket to this event, which carries listenerCount.
      sockets.push(socket as DrainSocket);
    });
    const client = connect(port);
    const next = collect(client);
    await next();
    const watched = sockets.at(-1);
    expect(watched).toBeDefined();
    if (!watched) return;
    const before = watched.listenerCount('drain');
    expect(before).toBeGreaterThan(0);
    const socketClosed = new Promise<void>((resolve) => watched.once('close', resolve));
    client.close(1000);
    await socketClosed;
    expect(watched.listenerCount('drain')).toBe(before - 1);
  });

  test('pushes reach a connected client', async () => {
    const { port, gateway } = await start();
    const client = connect(port);
    const next = collect(client);
    await next();
    gateway.pushEvent({
      sessionId: 'session-1',
      event: { type: 'agent_start' },
    });
    expect(await next()).toMatchObject({
      channel: 'pi.event',
      data: { sessionId: 'session-1', event: { type: 'agent_start' } },
    });
    gateway.pushProviderLogin({
      loginId: 'login-1',
      provider: 'openai',
      method: 'api_key',
      status: 'pending',
    }, 'test');
    expect(await next()).toMatchObject({ channel: 'provider.login' });
    const browser = connect(port, 'client=browser&protocol=1', 'http://localhost:5280');
    const nextBrowser = collect(browser);
    await nextBrowser();
    gateway.pushProviderLogin({
      loginId: 'mcplogin-1',
      provider: 'mcp:session-1',
      method: 'oauth',
      status: 'pending',
      authUrl: 'https://example.test/oauth',
    }, '');
    expect(await nextBrowser()).toMatchObject({
      channel: 'provider.login',
      data: { loginId: 'mcplogin-1', provider: 'mcp:session-1' },
    });
  });

  test('a buffered connection receives its held snapshot before settlement after a drain check', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { port, gateway, server } = await start(undefined, { reconcileIntervalMs: 5 });
    const incoming = new Promise<Duplex>((resolve) => server.once('connection', resolve));
    const next = collect(connect(port));
    const socket = await incoming;
    await next();
    socket.cork();
    try {
      gateway.pushEvent({ sessionId: 'session-1', event: { type: 'agent_start' } });
      gateway.pushEvent({ sessionId: 'session-1', event: {
        type: 'tool_execution_update', toolCallId: 'call-1', toolName: 'read', args: {}, partialResult: {},
      } });
      expect(socket.writableLength).toBeGreaterThan(0);
      await vi.advanceTimersByTimeAsync(30);
      gateway.pushEvent({ sessionId: 'session-1', event: { type: 'agent_settled', terminal: null } });
    } finally {
      socket.uncork();
    }
    expect(await next()).toMatchObject({ data: { event: { type: 'agent_start' } } });
    expect(await next()).toMatchObject({ data: { event: { type: 'tool_execution_update' } } });
    expect(await next()).toMatchObject({ data: { event: { type: 'agent_settled' } } });
  }, 1000);
});

function rawFrames(ws: WebSocket): () => Promise<string> {
  const queue: string[] = [];
  const waiters: Array<(frame: string) => void> = [];
  ws.on('message', (data: RawData) => {
    const frame = String(data);
    const waiter = waiters.shift();
    if (waiter) waiter(frame);
    else queue.push(frame);
  });
  ws.on('error', () => {});
  return () => {
    const queued = queue.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    return new Promise<string>((resolve) => waiters.push(resolve));
  };
}

describe('outbound frame budget', () => {
  test('an oversized push is truncated instead of crossing the frame limit', async () => {
    const { port, gateway } = await start(undefined, { maxFrameBytes: 8192 });
    const client = connect(port);
    const next = rawFrames(client);
    await next();
    gateway.pushEvent({
      sessionId: 'session-1',
      event: {
        type: 'message_end',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: '\u0001'.repeat(20_000) }],
          api: 'openai-responses',
          provider: 'openai',
          model: 'test-model',
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: 'stop',
          timestamp: 1,
        },
      },
    });
    const frame = await next();
    expect(Buffer.byteLength(frame, 'utf8')).toBeLessThanOrEqual(8192);
    // SAFETY: the frame was built by this gateway from the pushed event above.
    const parsed = JSON.parse(frame) as { channel: string; data: { sessionId: string; event: { type: string; message: { content: Array<{ text: string }> } } } };
    expect(parsed.channel).toBe('pi.event');
    expect(parsed.data.sessionId).toBe('session-1');
    expect(parsed.data.event.type).toBe('message_end');
    expect(parsed.data.event.message.content[0]?.text).toContain('[truncated for wire transport]');
  });

  test('the terminal settlement still arrives after an oversized event', async () => {
    const { port, gateway } = await start(undefined, { maxFrameBytes: 2048 });
    const client = connect(port);
    const next = collect(client);
    await next();
    gateway.pushEvent({
      sessionId: 'session-1',
      event: {
        type: 'message_end',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'y'.repeat(20_000) }],
          api: 'openai-responses',
          provider: 'openai',
          model: 'test-model',
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: 'stop',
          timestamp: 1,
        },
      },
    });
    expect(await next()).toMatchObject({ channel: 'pi.event', data: { event: { type: 'message_end' } } });
    gateway.pushEvent({ sessionId: 'session-1', event: { type: 'agent_settled', terminal: null } });
    expect(await next()).toMatchObject({ channel: 'pi.event', data: { event: { type: 'agent_settled' } } });
  });

  test('an oversized error message is truncated to the frame budget', async () => {
    const { port } = await start(undefined, {
      maxFrameBytes: 2048,
      handleRequest: async () => { throw new Error('x'.repeat(10_000)); },
    });
    const client = connect(port);
    const next = collect(client);
    await next();
    client.send(JSON.stringify({ id: 'err-1', method: 'session.list', params: {} }));
    const response = await next();
    expect(response).toMatchObject({ id: 'err-1', ok: false });
    expect(utf8Bytes(JSON.stringify(response))).toBeLessThanOrEqual(2048);
  });

  test('an RPC result that cannot fit returns a typed, small error', async () => {
    const { port } = await start(undefined, {
      maxFrameBytes: 2048,
      handleRequest: async () => Object.fromEntries(
        Array.from({ length: 4000 }, (_, index) => [`key-${index}`, index]),
      ),
    });
    const client = connect(port);
    const next = collect(client);
    await next();
    client.send(JSON.stringify({ id: 'big-1', method: 'session.list', params: {} }));
    const response = await next();
    expect(response).toMatchObject({ id: 'big-1', ok: false, errorCode: 'INVALID_PARAMS' });
  });

  test('closes a tunnel-scoped /api/pi/ws socket when the tunnel session invalidates and rejects stop races', async () => {
    const invalidators: Array<() => void> = [];
    const unbind = vi.fn();
    const { port } = await start({
      enabled: false,
      ensureSessionToken: async () => null,
      tunnelAuthController: {
        classifyRequestScope: () => 'tunnel',
        // SAFETY: the upgrade guard only checks that a tunnel session exists.
        getTunnelSessionFromRequest: () => ({ sessionId: 's-1' } as never),
        bindTunnelSession: (_req, onInvalidate) => {
          invalidators.push(onInvalidate);
          return unbind;
        },
      },
    });
    const client = connect(port, 'client=tunnel-1&protocol=1', 'https://tunnel.example');
    const next = collect(client);
    await next();
    const closed = new Promise<number>((resolve) => client.once('close', (code) => resolve(code)));
    expect(invalidators).toHaveLength(1);
    invalidators[0]?.();
    await expect(closed).resolves.toBe(1008);
    expect(unbind).toHaveBeenCalledTimes(1);

    let scope: 'tunnel' | 'local' = 'tunnel';
    const raced = await start({
      enabled: false,
      ensureSessionToken: async () => null,
      tunnelAuthController: {
        classifyRequestScope: () => scope,
        // SAFETY: the upgrade guard only checks that a tunnel session exists.
        getTunnelSessionFromRequest: () => ({ sessionId: 's-2' } as never),
        bindTunnelSession: () => null,
      },
    }, {
      isRequestOriginAllowed: async () => {
        scope = 'local';
        return true;
      },
    });
    const racedClient = connect(raced.port, 'client=tunnel-race&protocol=1', 'https://tunnel.example');
    const racedClosed = new Promise<number>((resolve) => racedClient.once('close', (code) => resolve(code)));
    await expect(racedClosed).resolves.toBe(1008);
  });
});
