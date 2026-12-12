import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { LATEST_PROTOCOL_VERSION, McpClient, STATELESS_PROTOCOL_VERSION, StdioTransport, isJsonRpcRequest, parseJsonRpcMessage } from '@earendil-works/pi-mcp';
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { deferred } from '../shared/deferred.js';
import { isRecord, isString } from '../shared/object-guards.js';
import { createMcpCatalogCache, type CachedMcpCatalogEntry, type McpCatalogCache } from './mcp-catalog-cache.js';
import { ECHO_TOOL, EXTRA_TOOL, FakeMcpServer, errorReply, initializeResult, requestsOf, reply, standardServerScript, statelessServerScript, type McpScript } from './mcp-fake-stdio-server.js';
import { LazyStdioTransport, type LazyStdioLifecycleEvent, type LazyStdioTransportOptions } from './mcp-lazy-stdio-transport.js';

const NOW = 1_700_000_000_000;

const cachedEntry = (overrides: Partial<CachedMcpCatalogEntry> = {}): CachedMcpCatalogEntry => ({
  key: 'catalog-key-1',
  serverName: 'echo',
  directory: '/project',
  configFingerprint: 'fingerprint-1',
  protocolVersion: LATEST_PROTOCOL_VERSION,
  serverInfo: { name: 'echo', version: '1.0.0' },
  capabilities: { tools: {} },
  instructions: 'Echoes its input.',
  tools: [ECHO_TOOL],
  cachedAt: NOW - 1000,
  lastVerifiedAt: NOW,
  lastUsedAt: NOW,
  ...overrides,
});

describe('lazy stdio MCP transport', () => {
  let dataDir = '';
  let events: LazyStdioLifecycleEvent[] = [];
  const servers: FakeMcpServer[] = [];
  const clients: McpClient[] = [];
  const transports: LazyStdioTransport[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-pi-lazy-stdio-'));
    events = [];
    servers.length = 0;
    clients.length = 0;
    transports.length = 0;
  });

  afterAll(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const cache = (entries: CachedMcpCatalogEntry[] = []): McpCatalogCache => {
    const catalog = createMcpCatalogCache({ dataDir, now: () => NOW });
    for (const entry of entries) catalog.set(entry);
    return catalog;
  };

  const build = (script: McpScript, overrides: Partial<LazyStdioTransportOptions> = {}, entries: CachedMcpCatalogEntry[] = []) => {
    const transport = new LazyStdioTransport({
      serverName: 'echo',
      directory: '/project',
      configFingerprint: 'fingerprint-1',
      catalogKey: 'catalog-key-1',
      isLocalCommand: true,
      catalogCache: cache(entries),
      createRealTransport: () => {
        const server = new FakeMcpServer(script);
        servers.push(server);
        return server;
      },
      idleTimeoutMs: 60_000,
      wakeTimeoutMs: 5_000,
      onLifecycle: (event) => events.push(event),
      ...overrides,
    });
    transports.push(transport);
    return transport;
  };

  const connect = async (transport: LazyStdioTransport, options: { protocol?: 'auto' } = {}) => {
    const client = new McpClient({ name: 'test', version: '1.0.0', requestTimeoutMs: 5_000, protocol: options.protocol ?? 'auto' });
    clients.push(client);
    await client.connect(transport);
    return client;
  };

  const phases = () => events.map((event) => event.phase);

  const readBack = (): CachedMcpCatalogEntry | null => createMcpCatalogCache({ dataDir, now: () => NOW }).get('catalog-key-1', 'local');

  afterEach(async () => {
    for (const client of clients) await client.close().catch(() => undefined);
    for (const transport of transports) await transport.close().catch(() => undefined);
    vi.useRealTimers();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test('extends StdioTransport and exposes the real stderr after a failed cold start', async () => {
    const transport = build((message, server) => {
      if (isJsonRpcRequest(message) && message.method === 'initialize') {
        server.stderr = 'Error: cannot find module "echo"';
        server.receive(parseJsonRpcMessage({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: 'boom' } }));
      }
      if (isJsonRpcRequest(message) && message.method === 'server/discover') {
        server.receive(parseJsonRpcMessage({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } }));
      }
    });
    expect(transport instanceof StdioTransport).toBe(true);
    await expect(connect(transport)).rejects.toThrow();
    expect(transport.stderr).toBe('Error: cannot find module "echo"');
  });

  test('a warm catalog answers the handshake without spawning and serves ping from the cache', async () => {
    const script = vi.fn<McpScript>(standardServerScript());
    const client = await connect(build(script, {}, [cachedEntry()]));
    expect(await client.listTools()).toEqual([ECHO_TOOL]);
    await client.ping();
    expect(script).not.toHaveBeenCalled();
    expect(servers).toHaveLength(0);
    expect(client.connectionState).toBe('connected');
    expect(client.serverInfo).toEqual({ name: 'echo', version: '1.0.0' });
    expect(client.instructions).toBe('Echoes its input.');
    expect(phases()).toEqual(['sleeping']);
  });

  test('a stateless server bypasses the cache on a cold start and when a stale entry exists', async () => {
    const cold = build(statelessServerScript);
    const client = await connect(cold);
    expect(client.protocolVersion).toBe(STATELESS_PROTOCOL_VERSION);
    expect(await client.listTools()).toEqual([ECHO_TOOL]);
    expect(readBack()).toBe(null);

    events = [];
    const warm = build(statelessServerScript, {}, [cachedEntry({ protocolVersion: STATELESS_PROTOCOL_VERSION })]);
    const second = await connect(warm);
    expect(second.protocolVersion).toBe(STATELESS_PROTOCOL_VERSION);
    expect(servers).toHaveLength(2);
    expect(phases()[0]).not.toBe('sleeping');
  });

  test('two parallel calls on a sleeping transport share one wake and return to their callers', async () => {
    const script = vi.fn<McpScript>(standardServerScript());
    const transport = build(script, {}, [cachedEntry()]);
    const client = await connect(transport);
    expect(servers).toHaveLength(0);

    const [first, second] = await Promise.all([
      client.callTool('echo', { n: 1 }),
      client.callTool('echo', { n: 2 }),
    ]);
    expect(servers).toHaveLength(1);
    expect(requestsOf(servers[0] ?? new FakeMcpServer(() => {}), 'initialize')).toHaveLength(1);
    expect(first.content).toEqual([{ type: 'text', text: 'n=1' }]);
    expect(second.content).toEqual([{ type: 'text', text: 'n=2' }]);
    expect(phases()).toEqual(['sleeping', 'waking', 'awake']);
  });

  test('a cancelled call reaches the real server with the internal request id, and an unanswered one still lets the server sleep', async () => {
    const script: McpScript = (message, server) => {
      if (isJsonRpcRequest(message) && message.method === 'tools/call') return;
      standardServerScript()(message, server);
    };
    const client = await connect(build(script, { idleTimeoutMs: 30 }, [cachedEntry()]));
    const controller = new AbortController();
    const call = client.callTool('echo', { n: 1 }, { signal: controller.signal, onProgress: () => {} });
    await vi.waitFor(() => expect(requestsOf(servers[0] ?? new FakeMcpServer(() => {}), 'tools/call')).toHaveLength(1));
    const realCall = requestsOf(servers[0] ?? new FakeMcpServer(() => {}), 'tools/call')[0];
    const internalId = realCall?.id;
    expect(internalId).toBeDefined();
    const token = realCall && isRecord(realCall.params) && isRecord(realCall.params._meta) ? realCall.params._meta.progressToken : undefined;
    controller.abort();
    await expect(call).rejects.toThrow();
    const cancelled = (servers[0]?.sent ?? []).find((message) => 'method' in message && message.method === 'notifications/cancelled');
    expect(cancelled).toMatchObject({ params: { requestId: internalId } });
    expect(token).toBeTypeOf('number');
    expect(token).not.toBe(internalId);
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ phase: 'sleeping' }));
    expect(servers[0]?.closed).toBe(true);
  });

  test('a call cancelled while the server is still waking is never sent to it', async () => {
    const client = await connect(build(standardServerScript({ hangInitialize: true }), {}, [cachedEntry()]));
    const controller = new AbortController();
    const call = client.callTool('echo', { n: 1 }, { signal: controller.signal });
    await vi.waitFor(() => expect(requestsOf(servers[0] ?? new FakeMcpServer(() => {}), 'initialize')).toHaveLength(1));
    controller.abort();
    await expect(call).rejects.toThrow();
    const initialize = requestsOf(servers[0] ?? new FakeMcpServer(() => {}), 'initialize')[0];
    reply(servers[0] ?? new FakeMcpServer(() => {}), initialize?.id ?? 0, initializeResult());
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ phase: 'awake' }));
    await client.ping();
    expect(requestsOf(servers[0] ?? new FakeMcpServer(() => {}), 'tools/call')).toHaveLength(0);
  });

  test('a wake that never answers initialize times out, drops the cached entry and closes until the client reconnects', async () => {
    const script = vi.fn<McpScript>(standardServerScript({ hangInitialize: true }));
    const client = await connect(build(script, { wakeTimeoutMs: 40 }, [cachedEntry()]));
    const settled = client.callTool('echo', { n: 1 }).catch((error: Error) => error.message);
    await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ phase: 'failed' })));
    expect(events.find((event) => event.phase === 'failed')).toMatchObject({ error: expect.stringContaining('did not start within 40ms') });
    expect(await settled).toMatch(/closed/i);
    expect(servers[0]?.closed).toBe(true);
    expect(phases()).toEqual(['sleeping', 'waking', 'failed', 'closed']);
    expect(readBack()).toBe(null);
  });

  test('a real transport that fails to start rejects the queued calls and returns to sleep with the cause', async () => {
    const client = await connect(build(standardServerScript(), {
      createRealTransport: () => { throw new Error('env command failed: token missing'); },
    }, [cachedEntry()]));
    const settled = client.callTool('echo', { n: 1 }).catch((error: Error) => error.message);
    await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ phase: 'failed', error: expect.stringContaining('env command failed: token missing') })));
    expect(await settled).toMatch(/did not start: env command failed/);
    expect(phases()).toEqual(['sleeping', 'waking', 'failed', 'sleeping']);
    expect(readBack()).not.toBe(null);
    expect(client.connectionState).toBe('connected');
  });

  test('a rejected handshake on wake drops the cached entry so the next call cold starts', async () => {
    let handshakes = 0;
    const script: McpScript = (message, server) => {
      if (isJsonRpcRequest(message) && message.method === 'initialize' && (handshakes += 1) === 1) {
        server.stderr = 'Error: unsupported protocol';
        errorReply(server, message.id, -32602, 'Unsupported protocol version');
        return;
      }
      standardServerScript()(message, server);
    };
    const client = await connect(build(script, {}, [cachedEntry()]));
    const first = client.callTool('echo', { n: 1 }).catch((error: Error) => error.message);
    await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ phase: 'failed' })));
    expect(events.find((event) => event.phase === 'failed')).toMatchObject({ error: expect.stringContaining('Unsupported protocol version') });
    await expect(first).resolves.toMatch(/closed/i);
    expect(readBack()).toBe(null);
    expect(events.at(-1)).toMatchObject({ phase: 'closed' });

    events = [];
    const cold = await connect(build(script));
    expect(await cold.listTools()).toEqual([ECHO_TOOL]);
    expect(servers).toHaveLength(2);
    expect(phases()[0]).toBe('waking');
    expect(readBack()).toMatchObject({ tools: [ECHO_TOOL] });
  });

  test('a wake handshake that answers with the stateless protocol is not cached', async () => {
    const script: McpScript = (message, server) => {
      if (isJsonRpcRequest(message) && message.method === 'initialize') {
        reply(server, message.id, { ...initializeResult(), protocolVersion: STATELESS_PROTOCOL_VERSION });
        return;
      }
      standardServerScript()(message, server);
    };
    const client = await connect(build(script, {}, [cachedEntry()]));
    const settled = client.callTool('echo', { n: 1 }).catch((error: Error) => error.message);
    await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ phase: 'failed', error: expect.stringContaining('stateless') })));
    await expect(settled).resolves.toMatch(/closed/i);
    expect(readBack()).toBe(null);
  });

  test('two listings in flight at once do not mix their pages into the cache', async () => {
    type Pending = { id: number | string; cursor: string | undefined; server: FakeMcpServer };
    const pending: Pending[] = [];
    const script: McpScript = (message, server) => {
      if (isJsonRpcRequest(message) && message.method === 'tools/list' && events.at(-1)?.phase === 'awake') {
        pending.push({ id: message.id, cursor: isRecord(message.params) && isString(message.params.cursor) ? message.params.cursor : undefined, server });
        return;
      }
      standardServerScript()(message, server);
    };
    const client = await connect(build(script, {}, [cachedEntry()]));
    await client.callTool('echo', { n: 1 });
    const first = client.listTools();
    const second = client.listTools();
    await vi.waitFor(() => expect(pending).toHaveLength(2));
    const answer = (request: Pending | undefined, result: Parameters<typeof reply>[2]) => {
      if (!request) throw new Error('no pending tools/list request');
      reply(request.server, request.id, result);
    };
    answer(pending[1], { tools: [ECHO_TOOL], nextCursor: 'p2' });
    answer(pending[0], { tools: [ECHO_TOOL], nextCursor: 'p2' });
    await vi.waitFor(() => expect(pending.filter((request) => request.cursor === 'p2')).toHaveLength(2));
    const secondPages = pending.filter((request) => request.cursor === 'p2');
    answer(secondPages[1], { tools: [EXTRA_TOOL] });
    answer(secondPages[0], { tools: [EXTRA_TOOL] });
    expect(await first).toEqual([ECHO_TOOL, EXTRA_TOOL]);
    expect(await second).toEqual([ECHO_TOOL, EXTRA_TOOL]);
    expect(readBack()?.tools).toEqual([ECHO_TOOL, EXTRA_TOOL]);
  });

  test('a reverse request from the server keeps the transport awake until it is answered', async () => {
    let askRoots: (() => void) | undefined;
    const answer = deferred<unknown>();
    const script: McpScript = (message, server) => {
      if (isJsonRpcRequest(message) && message.method === 'initialize') askRoots = () => server.receive(parseJsonRpcMessage({ jsonrpc: '2.0', id: 77, method: 'roots/list' }));
      standardServerScript()(message, server);
    };
    const client = await connect(build(script, { idleTimeoutMs: 30 }, [cachedEntry()]));
    const handler = vi.fn(() => answer.promise);
    client.setRequestHandler('roots/list', handler);
    await client.callTool('echo', { n: 1 });
    askRoots?.();
    await vi.waitFor(() => expect(handler).toHaveBeenCalledTimes(1));
    await client.ping();
    expect(servers[0]?.closed).toBe(false);
    expect(events.at(-1)).toMatchObject({ phase: 'awake' });
    answer.resolve({ roots: [] });
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ phase: 'sleeping' }));
    expect(servers[0]?.closed).toBe(true);
  });

  test('an idle transport sleeps without closing the client and wakes again, reporting changed tools', async () => {
    const pages = [[ECHO_TOOL, EXTRA_TOOL]];
    const transport = build(standardServerScript({ pages }), { idleTimeoutMs: 30 }, [cachedEntry()]);
    const client = await connect(transport);
    let closed = 0;
    client.onClose(() => { closed += 1; });
    const changes: unknown[] = [];
    client.onNotification('notifications/tools/list_changed', (params) => changes.push(params));
    await client.callTool('echo', { n: 1 });
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ phase: 'sleeping', tools: ['echo', 'extra'] }));
    expect(changes).toHaveLength(1);
    expect(servers).toHaveLength(1);
    expect(servers[0]?.closed).toBe(true);
    expect(client.connectionState).toBe('connected');
    expect(closed).toBe(0);

    const again = await client.callTool('echo', { n: 2 });
    expect(again.content).toEqual([{ type: 'text', text: 'n=2' }]);
    expect(servers).toHaveLength(2);
    expect(changes).toHaveLength(1);
    expect(await client.listTools()).toEqual([ECHO_TOOL, EXTRA_TOOL]);
    expect(readBack()).toMatchObject({ tools: [ECHO_TOOL, EXTRA_TOOL] });
  });

  test('a crash rejects the in-flight calls, a close during a wake leaves nothing behind', async () => {
    const transport = build((message, server) => standardServerScript({ slowCall: server === servers[0] })(message, server), {}, [cachedEntry()]);
    const client = await connect(transport);
    const call = client.callTool('echo', { n: 1 });
    await vi.waitFor(() => expect(requestsOf(servers[0] ?? new FakeMcpServer(() => {}), 'tools/call')).toHaveLength(1));
    servers[0]?.receive(parseJsonRpcMessage({ jsonrpc: '2.0', id: 999, method: 'ping' }));
    servers[0]?.emitClose();
    await expect(call).rejects.toThrow();
    const third = await client.callTool('echo', { n: 3 });
    expect(third).toMatchObject({ content: [{ type: 'text', text: 'n=3' }] });
    expect(servers).toHaveLength(2);

    events = [];
    const hanging = build(standardServerScript({ hangInitialize: true }), { wakeTimeoutMs: 5_000 }, [cachedEntry()]);
    const second = await connect(hanging);
    const during = second.callTool('echo', { n: 4 }).catch((error: Error) => error.message);
    await vi.waitFor(() => expect(phases()).toContain('waking'));
    await hanging.close();
    expect(await during).toMatch(/closed/i);
    expect(events.at(-1)).toMatchObject({ phase: 'closed' });
    expect(servers[2]?.closed).toBe(true);
  });

  test('a cold start merges the paged tool list into the cache and a later listing does not rewrite it', async () => {
    const script = standardServerScript({ pages: [[ECHO_TOOL], [EXTRA_TOOL]] });
    const client = await connect(build(script));
    expect(await client.listTools()).toEqual([ECHO_TOOL, EXTRA_TOOL]);
    const stored = () => readBack();
    expect(stored()).toMatchObject({
      key: 'catalog-key-1',
      serverName: 'echo',
      directory: '/project',
      configFingerprint: 'fingerprint-1',
      protocolVersion: LATEST_PROTOCOL_VERSION,
      serverInfo: { name: 'echo', version: '1.0.0' },
      instructions: 'Echoes its input.',
      tools: [ECHO_TOOL, EXTRA_TOOL],
    });
    const before = stored()?.cachedAt;
    expect(await client.listTools()).toEqual([ECHO_TOOL, EXTRA_TOOL]);
    expect(stored()?.cachedAt).toBe(before);
  });

  test('a stateless cold start is never reported as failed and never sleeps', async () => {
    const transport = build(statelessServerScript, { idleTimeoutMs: 30 });
    const client = await connect(transport);
    expect(await client.listTools()).toEqual([ECHO_TOOL]);
    await vi.advanceTimersByTimeAsync(200);
    expect(servers[0]?.closed).toBe(false);
    expect(events.at(-1)).toMatchObject({ phase: 'awake' });
    expect(phases()).not.toContain('failed');
    await transport.close();
    expect(phases()).not.toContain('failed');
    expect(phases().at(-1)).toBe('closed');
  });

  test('a crash while waking reports one failure with the stderr tail and drops the cached entry', async () => {
    const crashing: McpScript = (message, server) => {
      if (isJsonRpcRequest(message) && message.method === 'initialize') {
        server.stderr = 'Error: boom while starting';
        server.emitClose();
      }
    };
    const client = await connect(build(crashing, {}, [cachedEntry()]));
    const settled = client.callTool('echo', { n: 1 }).catch((error: Error) => error.message);
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ phase: 'closed' }));
    const failures = events.filter((event) => event.phase === 'failed');
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ error: expect.stringContaining('boom while starting') });
    expect(phases()).toEqual(['sleeping', 'waking', 'failed', 'closed']);
    expect(await settled).toMatch(/closed/i);
    expect(readBack()).toBe(null);
  });

  test('a null or empty nextCursor ends the listing', async () => {
    const paged: McpScript = (message, server) => {
      if (isJsonRpcRequest(message) && message.method === 'tools/list') {
        const second = isRecord(message.params) && message.params.cursor === 'p2';
        reply(server, message.id, { tools: second ? [EXTRA_TOOL] : [ECHO_TOOL], ...(second ? { nextCursor: '' } : { nextCursor: 'p2' }) });
        return;
      }
      standardServerScript()(message, server);
    };
    const cold = await connect(build(paged));
    expect(await cold.listTools()).toEqual([ECHO_TOOL, EXTRA_TOOL]);
    const ended: McpScript = (message, server) => {
      if (isJsonRpcRequest(message) && message.method === 'tools/list') {
        reply(server, message.id, { tools: [ECHO_TOOL, EXTRA_TOOL], nextCursor: null });
        return;
      }
      standardServerScript()(message, server);
    };
    const warm = await connect(build(ended, { wakeTimeoutMs: 200 }, [cachedEntry()]));
    expect(await warm.callTool('echo', { n: 1 })).toMatchObject({ content: [{ type: 'text', text: 'n=1' }] });
    expect(events).toContainEqual(expect.objectContaining({ phase: 'awake', tools: ['echo', 'extra'] }));
    expect(readBack()?.tools).toEqual([ECHO_TOOL, EXTRA_TOOL]);
  });
});
