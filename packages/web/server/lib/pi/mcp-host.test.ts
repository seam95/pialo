import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import type { InlineExtension } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI, ExtensionContext, ToolCallEvent, ToolCallEventResult } from '@earendil-works/pi-coding-agent';

import { createMcpConfigRuntime } from './mcp-config.js';
import { createMcpHost, createMcpLoginFlows, redactMcpText } from './mcp-host.js';

type ObjectExtension = Extract<InlineExtension, { factory: unknown }>;

function isObjectExtension(value: InlineExtension): value is ObjectExtension {
  return 'factory' in value;
}

let root = '';
let agentDir = '';
let dataDir = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-mcp-host-'));
  agentDir = path.join(root, 'agent');
  dataDir = path.join(root, 'data');
  fs.mkdirSync(agentDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function createHost() {
  const config = createMcpConfigRuntime({
    dataDir,
    agentDir,
    isProjectTrusted: () => false,
  });
  return createMcpHost({
    config,
    agentDir,
    isProjectTrusted: () => false,
    toolCallDialog: () => undefined,
    publishStatus: () => {},
    publishLogin: () => {},
    getGeneration: async () => {
      throw new Error('the model runtime is not used when factories are built');
    },
  });
}

describe('McpHost factories', () => {
  test('leaves codemode to the wiring, which mounts it after the tool gates', () => {
    const names = createHost().factories('session-1', root).filter(isObjectExtension).map((factory) => factory.name);
    expect(names).not.toContain('codemode');
  });

  test('mcp stays mounted while tool-search follows its resource switch', () => {
    const config = createMcpConfigRuntime({ dataDir, agentDir, isProjectTrusted: () => false });
    const host = (isResourceEnabled: (id: string) => boolean) => createMcpHost({
      config,
      agentDir,
      isProjectTrusted: () => false,
      isResourceEnabled,
      toolCallDialog: () => undefined,
      publishStatus: () => {},
      publishLogin: () => {},
      getGeneration: async () => {
        throw new Error('the model runtime is not used when factories are built');
      },
    }).factories('session-1', root).filter(isObjectExtension).map((factory) => factory.name);

    expect(host(() => false)).toContain('mcp');
    expect(host(() => false)).not.toContain('tool-search');
    expect(host(() => true)).toEqual(expect.arrayContaining(['mcp', 'tool-search']));
  });
});

type ToolCallHandler = (event: ToolCallEvent, ctx: ExtensionContext) => Promise<ToolCallEventResult | void>;

function sessionHostFor(decision: () => Promise<string>) {
  fs.writeFileSync(
    path.join(agentDir, 'mcp.json'),
    `${JSON.stringify({ mcpServers: { fixture: { command: 'node' } } }, null, 2)}\n`,
  );
  const config = createMcpConfigRuntime({ dataDir, agentDir, isProjectTrusted: () => false });
  const listeners = new Map<string, ToolCallHandler>();
  // SAFETY: only the handler registration and tool-list calls reach this stand-in extension API.
  const pi = new Proxy({} as ExtensionAPI, {
    get: (_target, property) => {
      if (property === 'on') return (name: string, handler: ToolCallHandler) => { listeners.set(name, handler); };
      if (property === 'getAllTools') return () => [
        { name: 'read_mcp_resource', annotations: { readOnlyHint: true } },
        { name: 'mcp__fixture__update' },
      ];
      return undefined;
    },
  });
  const host = createMcpHost({
    config,
    agentDir,
    isProjectTrusted: () => false,
    toolCallDialog: () => ({ selectForToolCall: decision }),
    publishStatus: () => {},
    publishLogin: () => {},
    getGeneration: async () => {
      throw new Error('the model runtime is not used when factories are built');
    },
  });
  const factory = host.factories('session-1', root)
    .filter(isObjectExtension)
    .find((entry) => entry.name === 'pialo-mcp-session-host');
  if (factory === undefined) throw new Error('session host factory is missing');
  factory.factory(pi);
  const call = listeners.get('tool_call');
  if (call === undefined) throw new Error('tool_call handler is missing');
  return { config, call };
}

const contextOf = (): ExtensionContext => {
  // SAFETY: the host reads only hasUI and signal from the extension context.
  return { hasUI: true } as ExtensionContext;
};

describe('MCP call admission', () => {
  test('a call is refused when its server is disabled while the approval waits', async () => {
    let resolveDecision: (value: string) => void = () => {};
    const decision = new Promise<string>((resolve) => { resolveDecision = resolve; });
    const { config, call } = sessionHostFor(() => decision);

    const pending = call(
      { type: 'tool_call', toolName: 'mcp__fixture__update', toolCallId: 'call-1', input: {} },
      contextOf(),
    );
    config.setServerEnabled(undefined, 'fixture', false, 'global');
    resolveDecision('Allow once');

    expect(await pending).toEqual({ block: true, reason: 'MCP server is disabled' });
  });

  test('a resource read on an approved server is admitted for its named server', async () => {
    const { call } = sessionHostFor(() => Promise.reject(new Error('a resource read must not ask for approval')));

    const result = await call(
      { type: 'tool_call', toolName: 'read_mcp_resource', toolCallId: 'call-2', input: { server: 'fixture', uri: 'file:///x' } },
      contextOf(),
    );

    expect(result).toBeUndefined();
  });

  test('admits tools and tracks connectivity for hyphenated MCP server names', async () => {
    fs.writeFileSync(
      path.join(agentDir, 'mcp.json'),
      `${JSON.stringify({ mcpServers: { 'ide-tools': { command: 'node' } } }, null, 2)}\n`,
    );
    const config = createMcpConfigRuntime({ dataDir, agentDir, isProjectTrusted: () => false });
    let call: ToolCallHandler | undefined;
    let onServersChange: ((event: { servers: { name: string }[] }) => void) | undefined;
    let onSessionStart: (() => void) | undefined;
    const activated: string[][] = [];
    // SAFETY: only the handler registration and tool-list calls reach this stand-in extension API.
    const pi = new Proxy({} as ExtensionAPI, {
      get: (_target, property) => {
        if (property === 'on') {
          return (name: string, handler: ToolCallHandler & ((event: { servers: { name: string }[] }) => void) & (() => void)) => {
            if (name === 'tool_call') call = handler;
            if (name === 'mcp_servers_change') onServersChange = handler;
            if (name === 'session_start') onSessionStart = handler;
          };
        }
        if (property === 'getAllTools') return () => [
          { name: 'mcp__ide_tools__read', annotations: { readOnlyHint: true }, namespace: { name: 'mcp__ide_tools', aliases: ['ide-tools'] } },
          { name: 'mcp__ide_tools__edit', namespace: { name: 'mcp__ide_tools', aliases: ['ide-tools'] } },
        ];
        if (property === 'getActiveTools') return () => ['read'];
        if (property === 'setActiveTools') return (names: string[]) => { activated.push(names); };
        return undefined;
      },
    });
    const host = createMcpHost({
      config,
      agentDir,
      isProjectTrusted: () => false,
      isResourceEnabled: (id) => id !== 'builtin:tool-search',
      toolCallDialog: () => ({ selectForToolCall: async () => 'Allow once' }),
      publishStatus: () => {},
      publishLogin: () => {},
      getGeneration: async () => {
        throw new Error('the model runtime is not used when factories are built');
      },
    });
    const factory = host.factories('session-1', root)
      .filter(isObjectExtension)
      .find((entry) => entry.name === 'pialo-mcp-session-host');
    if (factory === undefined) throw new Error('session host factory is missing');
    factory.factory(pi);
    if (call === undefined) throw new Error('tool_call handler is missing');

    expect(await call(
      { type: 'tool_call', toolName: 'mcp__ide_tools__read', toolCallId: 'call-read', input: {} },
      contextOf(),
    )).toBeUndefined();
    expect(await call(
      { type: 'tool_call', toolName: 'mcp__ide_tools__edit', toolCallId: 'call-edit', input: {} },
      contextOf(),
    )).toBeUndefined();

    onServersChange?.({ servers: [{ name: 'ide-tools' }] });
    expect(config.status(root).servers.find((server) => server.name === 'ide-tools')).toMatchObject({
      state: 'connected',
      tools: ['read', 'edit'],
    });

    onSessionStart?.();
    expect(activated).toEqual([]);
  });

  test('records connected state and active tools when the built-in mcp extension registers tools', async () => {
    const script = path.join(root, 'echo-tools.mjs');
    fs.writeFileSync(script, `
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.method === 'initialize') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: message.id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'echo', version: '1.0.0' },
      },
    }) + '\\n');
  } else if (message.method === 'tools/list') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: message.id,
      result: {
        tools: [
          { name: 'search', description: 'Search docs', inputSchema: { type: 'object', properties: {} } },
          { name: 'fetch', description: 'Fetch doc', inputSchema: { type: 'object', properties: {} } },
        ],
      },
    }) + '\\n');
  }
});
`);
    fs.writeFileSync(
      path.join(agentDir, 'mcp.json'),
      `${JSON.stringify({ mcpServers: { docs: { command: process.execPath, args: [script] } } }, null, 2)}\n`,
    );
    const config = createMcpConfigRuntime({ dataDir, agentDir, isProjectTrusted: () => true });
    const published: Array<{ directory: string | null; state: string | undefined; tools: string[] | undefined }> = [];
    const host = createMcpHost({
      config,
      agentDir,
      isProjectTrusted: () => true,
      toolCallDialog: () => undefined,
      publishStatus: (directory, snapshot) => {
        const entry = snapshot.servers.find((server) => server.name === 'docs');
        published.push({ directory, state: entry?.state, tools: entry?.tools });
      },
      publishLogin: () => {},
      getGeneration: async () => {
        throw new Error('the model runtime is not used when factories are built');
      },
    });
    const mcpExtension = host.factories('session-1', root)
      .filter(isObjectExtension)
      .find((entry) => entry.name === 'mcp');
    if (mcpExtension === undefined) throw new Error('mcp extension factory is missing');

    type LifecycleHandler = (event: Record<string, never>, ctx: ExtensionContext) => Promise<void> | void;
    const handlers = new Map<string, LifecycleHandler>();
    const registered: Array<{ name: string; exposure?: string }> = [];
    // SAFETY: only the extension surface used by createMcpExtension during startup and shutdown is exercised.
    const pi = Object.assign({} as ExtensionAPI, {
      on: (name: string, handler: LifecycleHandler) => { handlers.set(name, handler); },
      registerTool: (definition: { name: string; exposure?: string }) => { registered.push(definition); },
      registerToolRenderer: () => {},
      registerCommand: () => {},
      getMcpServers: () => [],
      getAllTools: () => registered,
      getActiveTools: () => [],
      setActiveTools: () => {},
    });
    mcpExtension.factory(pi);
    expect(config.status(root).servers.find((server) => server.name === 'docs')?.state).toBe('idle');

    // SAFETY: session_start reads only cwd and ui.notify from the extension context.
    const startCtx = Object.assign({} as ExtensionContext, { cwd: root, ui: { notify: () => {} } });
    void handlers.get('session_start')?.({}, startCtx);

    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const current = config.status(root).servers.find((server) => server.name === 'docs');
      if (current?.state === 'connected') break;
      await sleep(25);
    }

    try {
      expect(config.status(root).servers.find((server) => server.name === 'docs')).toMatchObject({
        state: 'connected',
        tools: ['search', 'fetch'],
      });
      expect(published.some((event) => event.state === 'connected' && event.tools?.length === 2)).toBe(true);
    } finally {
      await handlers.get('session_shutdown')?.({}, startCtx);
    }
  });
});

describe('MCP log redaction', () => {
  test('hides authorization headers, tokens and long base64 payloads', () => {
    const redacted = redactMcpText([
      'Authorization: Bearer abcdefghijklmnop',
      'api_key=sk-secret-value',
      `payload ${'A'.repeat(600)}`,
    ].join('\n'));
    expect(redacted).not.toContain('abcdefghijklmnop');
    expect(redacted).not.toContain('sk-secret-value');
    expect(redacted).not.toContain('A'.repeat(600));
    expect(redacted).toContain('[redacted]');
  });
});

describe('MCP login flows', () => {
  test('cancelling answers a waiting input and closes it once', async () => {
    const flows = createMcpLoginFlows();
    const answers: (string | undefined)[] = [];
    flows.trackInput('login-1', (value) => answers.push(value));

    const outcome = await flows.cancelAll(100);

    expect(outcome).toEqual({ settled: true, timedOut: false, failed: 0 });
    expect(answers).toEqual([undefined]);
    expect(flows.reply('login-1', 'http://127.0.0.1/callback')).toBe(false);
  });

  test('a pasted redirect URL answers that flow and leaves the rest waiting', async () => {
    const flows = createMcpLoginFlows();
    const first: (string | undefined)[] = [];
    const second: (string | undefined)[] = [];
    flows.trackInput('login-1', (value) => first.push(value));
    flows.trackInput('login-2', (value) => second.push(value));

    expect(flows.reply('login-1', 'http://127.0.0.1/callback')).toBe(true);
    expect(flows.reply('login-1', 'http://127.0.0.1/callback')).toBe(false);
    expect(first).toEqual(['http://127.0.0.1/callback']);
    expect(second).toEqual([]);

    await flows.cancelAll(100);
    expect(second).toEqual([undefined]);
  });

  test('channels of the same server name cannot sign in twice at once', () => {
    const flows = createMcpLoginFlows();
    const release = flows.begin('server');
    expect(() => flows.begin('server')).toThrow(/already runs/);
    release();
    const next = flows.begin('server');
    next();
  });

  test('cancellation waits for a running sign-in up to the bound', async () => {
    const flows = createMcpLoginFlows();
    const release = flows.begin('server');
    const run = (async () => {
      await sleep(30);
      release();
    })();

    expect(await flows.cancelAll(5)).toEqual({ settled: false, timedOut: true, failed: 0 });
    await run;
    expect(await flows.cancelAll(100)).toEqual({ settled: true, timedOut: false, failed: 0 });
  });

  test('shutdown signals preparing runs and declines late input and new runs', async () => {
    const flows = createMcpLoginFlows();
    let cancelled = false;
    const release = flows.begin('server', () => { cancelled = true; });
    const stopping = flows.cancelAll(100);
    expect(cancelled).toBe(true);
    const answers: (string | undefined)[] = [];
    flows.trackInput('late', (value) => answers.push(value));
    expect(answers).toEqual([undefined]);
    expect(() => flows.begin('another')).toThrow(/shutting down/);
    release();
    expect(await stopping).toEqual({ settled: true, timedOut: false, failed: 0 });
  });
});
