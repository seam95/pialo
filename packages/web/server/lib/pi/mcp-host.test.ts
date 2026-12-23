import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { InlineExtension } from '@earendil-works/pi-coding-agent';
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext, ExtensionToolContext, RegisteredMcpServer, ToolCallEvent, ToolCallEventResult } from '@earendil-works/pi-coding-agent';

import { isJsonRpcRequest } from '@earendil-works/pi-mcp';
import { isString } from '../shared/object-guards.js';
import { createMcpConfigRuntime, fingerprintMcpEntry } from './mcp-config.js';
import { createMcpHost, createMcpLoginFlows, mcpReconnectTarget, normalizedServerConfig, redactMcpText, type McpHost } from './mcp-host.js';
import { computeMcpCatalogKey, isCwdDependentMcpConfig, resolveStdioStaticPlan } from './mcp-launch-config.js';
import { createMcpCatalogCache } from './mcp-catalog-cache.js';
import { FakeMcpServer, errorReply, standardServerScript, type McpScript } from './mcp-fake-stdio-server.js';

type ObjectExtension = Extract<InlineExtension, { factory: unknown }>;

function isObjectExtension(value: InlineExtension): value is ObjectExtension {
  return 'factory' in value;
}

/**
 * The two pending-namespace members the built-in mcp extension calls while a server with indirect tools connects.
 * Mirrors Pi's loader: the declaration stays until `ready` settles, and a rejected `ready` is consumed, since a
 * failed connect is an expected outcome in these tests and Pi's loader handles it the same way.
 */
function pendingNamespaceApi() {
  const pending = new Map<string, { namespace: { name: string }; ready: Promise<unknown> }>();
  return {
    registerPendingNamespace: (namespace: { name: string }, ready: Promise<unknown>) => {
      const entry = { namespace, ready: ready.then(() => undefined) };
      const name = namespace.name;
      pending.set(name, entry);
      const end = () => {
        if (pending.get(name) === entry) pending.delete(name);
      };
      entry.ready.then(end, end);
    },
    getPendingNamespaces: () => [...pending.values()],
  };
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

type ToolCallHandler = (event: ToolCallEvent, ctx: ExtensionContext) => Promise<ToolCallEventResult | void> | ToolCallEventResult | void;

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
    toolCallDialog: () => ({
      selectForToolCall: decision,
      selectForToolCallWithReason: async () => ({ choice: await decision() }),
    }),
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

const contextOf = (hasUI = true): ExtensionContext => {
  // SAFETY: only hasUI is provided so both interactive and headless calls exercise the tool_call hook.
  return { hasUI } as ExtensionContext;
};

describe('MCP call admission', () => {
  test('admits write tools without asking for interactive approval, including headless calls', async () => {
    const decision = vi.fn(() => Promise.reject(new Error('MCP write tool must not ask for approval')));
    const { call } = sessionHostFor(decision);

    expect(await call(
      { type: 'tool_call', toolName: 'mcp__fixture__update', toolCallId: 'call-1', input: {} },
      contextOf(true),
    )).toBeUndefined();
    expect(await call(
      { type: 'tool_call', toolName: 'mcp__fixture__update', toolCallId: 'call-headless', input: {} },
      contextOf(false),
    )).toBeUndefined();
    expect(decision).not.toHaveBeenCalled();
  });

  test('refuses calls when the MCP server is disabled or unavailable', async () => {
    const decision = vi.fn(() => Promise.reject(new Error('MCP call must not ask for approval')));
    const { config, call } = sessionHostFor(decision);

    config.setServerEnabled(undefined, 'fixture', false, 'global');
    expect(await call(
      { type: 'tool_call', toolName: 'mcp__fixture__update', toolCallId: 'call-disabled', input: {} },
      contextOf(),
    )).toEqual({ block: true, reason: 'MCP server is disabled' });
    expect(await call(
      { type: 'tool_call', toolName: 'mcp__unknown__update', toolCallId: 'call-missing', input: {} },
      contextOf(),
    )).toEqual({ block: true, reason: 'MCP server is not available' });
    expect(decision).not.toHaveBeenCalled();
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
      toolCallDialog: () => ({
        selectForToolCall: () => Promise.reject(new Error('must not ask for approval')),
        selectForToolCallWithReason: () => Promise.reject(new Error('must not ask for approval')),
      }),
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
      ...pendingNamespaceApi(),
    });
    mcpExtension.factory(pi);
    expect(config.status(root).servers.find((server) => server.name === 'docs')?.state).toBe('idle');

    // SAFETY: session_start reads only cwd and ui.notify from the extension context.
    const startCtx = Object.assign({} as ExtensionContext, { cwd: root, ui: { notify: () => {} } });
    void handlers.get('session_start')?.({}, startCtx);

    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const current = config.status(root).servers.find((server) => server.name === 'docs');
      if (current?.state === 'connected' && current.tools?.length === 2) break;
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

const ECHO_SCRIPT = `
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.method === 'initialize') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: {
      protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'echo', version: '1.0.0' },
    } }) + '\\n');
  } else if (message.method === 'tools/list') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: {
      tools: [{ name: 'search', description: 'Search docs', inputSchema: { type: 'object', properties: {} } }],
    } }) + '\\n');
  }
});
`;
const STATELESS_SCRIPT = `
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.method === 'initialize') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: -32600, message: 'stateless only' } }) + '\\n');
  } else if (message.method === 'server/discover') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: {
      supportedVersions: ['2026-07-28'], capabilities: { tools: {} }, serverInfo: { name: 'stateless', version: '0.0.1' },
    } }) + '\\n');
  } else if (message.method === 'tools/list') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools: [] } }) + '\\n');
  }
});
`;
const SEARCH_TOOL = { name: 'search', description: 'Search docs', inputSchema: { type: 'object', properties: {} } };

type ToolDefinition = Parameters<ExtensionAPI['registerTool']>[0];
type CommandOptions = Parameters<ExtensionAPI['registerCommand']>[1];
type LifecycleEvent = { type?: string; servers?: RegisteredMcpServer[] };
type LifecycleHandler = (event: LifecycleEvent, ctx: ExtensionContext) => Promise<void> | void;
type ProbeServerConfig = { command: string; args?: string[]; cwd?: string; env?: Record<string, string> } | { url: string };
type McpConfig = ReturnType<typeof createMcpConfigRuntime>;

function bindMcp(host: McpHost, config: McpConfig, sessionId: string, directory: string) {
  const handlers = new Map<string, LifecycleHandler[]>();
  const registered: ToolDefinition[] = [];
  const commands = new Map<string, CommandOptions>();
  // SAFETY: only the extension surface these builtin extensions call during startup, tool calls and shutdown is exercised.
  const pi = Object.assign({} as ExtensionAPI, {
    on: (name: string, handler: LifecycleHandler) => { handlers.set(name, [...(handlers.get(name) ?? []), handler]); },
    registerTool: (definition: ToolDefinition) => { registered.push(definition); },
    registerToolRenderer: () => {},
    registerMessageRenderer: () => {},
    registerShortcut: () => {},
    registerFlag: () => {},
    getFlag: () => undefined,
    ...pendingNamespaceApi(),
    registerCommand: (name: string, options: CommandOptions) => { commands.set(name, options); },
    getMcpServers: () => [],
    getAllTools: () => registered,
    getActiveTools: () => [],
    setActiveTools: () => {},
    appendEntry: () => {},
    sendUserMessage: () => {},
    executeCommand: async () => {},
    getSessionState: () => ({}),
    setSessionState: () => {},
    events: { on: () => () => {} },
  });
  const extensions = host.factories(sessionId, directory).filter(isObjectExtension);
  if (!extensions.some((entry) => entry.name === 'mcp')) throw new Error('mcp extension factory is missing');
  for (const extension of extensions) extension.factory(pi);
  // SAFETY: session_start and session_shutdown read only cwd and ui.notify from the extension context.
  const ctx = Object.assign({} as ExtensionContext, { cwd: directory, ui: { notify: () => {} } });
  // SAFETY: the built-in reconnect handler reads only cwd and ui from the command context.
  const commandCtx = Object.assign({} as ExtensionCommandContext, { cwd: directory, ui: { notify: () => {} } });
  return {
    registered,
    commands,
    commandCtx,
    start: () => Promise.all((handlers.get('session_start') ?? []).map((handler) => handler({}, ctx))),
    shutdown: () => Promise.all((handlers.get('session_shutdown') ?? []).map((handler) => handler({}, ctx))),
    emit: (name: string, event: LifecycleEvent) => Promise.all((handlers.get(name) ?? []).map((handler) => handler(event, ctx))),
    toolNames: () => registered.map((tool) => tool.name),
    call: (name: string, args: Parameters<ToolDefinition['execute']>[1]) => {
      const tool = registered.find((entry) => entry.name === name);
      if (tool === undefined) throw new Error(`tool ${name} is not registered`);
      // SAFETY: the MCP tool execute path reads only the call id and parameters.
      return tool.execute('call-1', args, undefined, undefined, {} as ExtensionToolContext);
    },
    docsState: () => {
      const entry = config.status(directory).servers.find((server) => server.name === 'docs');
      return entry === undefined ? null : { state: entry.state, tools: entry.tools ?? [], detail: entry.detail };
    },
  };
}

function writeGlobalConfig(servers: Record<string, ProbeServerConfig>): void {
  fs.writeFileSync(path.join(agentDir, 'mcp.json'), `${JSON.stringify({ mcpServers: servers }, null, 2)}\n`);
}

type CatalogKey = { key: string; entry: NonNullable<ReturnType<McpConfig['userEntryOf']>> };

function catalogKeyOf(name: string, config: McpConfig, scope: 'user' | 'project', directory: string): CatalogKey {
  const entry = scope === 'user' ? config.userEntryOf(name) : config.enabledEntries(directory, true).find((candidate) => candidate.name === name && candidate.scope === 'project') ?? null;
  if (entry === undefined || entry === null) throw new Error(`server ${name} is not configured`);
  const normalized = normalizedServerConfig(name, entry.config);
  if (!('command' in normalized) || !isString(normalized.command)) throw new Error(`server ${name} is not a stdio server`);
  const stdioConfig = {
    command: normalized.command,
    args: Array.isArray(normalized.args) ? normalized.args.filter(isString) : undefined,
    cwd: isString(normalized.cwd) ? normalized.cwd : undefined,
  };
  const plan = resolveStdioStaticPlan({ name, config: normalized, baseCwd: fs.realpathSync(directory) });
  const resolvedCwd = scope === 'user' && !isCwdDependentMcpConfig(stdioConfig)
    ? (stdioConfig.cwd !== undefined && stdioConfig.cwd.trim().length > 0 ? plan.cwd : '')
    : plan.cwd;
  return { key: computeMcpCatalogKey({ serverName: name, configFingerprint: plan.configFingerprint, resolvedCwd, staticEnvHash: plan.staticEnvHash }), entry };
}

function warmCache(name: string, config: McpConfig, baseCwd: string): string {
  const { key, entry } = catalogKeyOf(name, config, 'user', baseCwd);
  const now = Date.now();
  createMcpCatalogCache({ dataDir }).set({
    key,
    serverName: name,
    directory: baseCwd,
    configFingerprint: fingerprintMcpEntry(entry.name, entry.config),
    protocolVersion: '2024-11-05',
    serverInfo: { name: 'echo', version: '1.0.0' },
    capabilities: { tools: {} },
    tools: [SEARCH_TOOL],
    cachedAt: now,
    lastVerifiedAt: now,
    lastUsedAt: now,
  });
  return key;
}

function probeHost(config: McpConfig) {
  return createMcpHost({
    config,
    agentDir,
    dataDir,
    isProjectTrusted: () => true,
    toolCallDialog: () => undefined,
    publishStatus: () => {},
    publishLogin: () => {},
    getGeneration: async () => {
      throw new Error('the model runtime is not used when factories are built');
    },
  });
}

function lazyHost(config: McpConfig, options: { idleTimeoutMs?: number; script?: McpScript; onState?: (state: string, detail: string | undefined) => void } = {}) {
  const spawns: FakeMcpServer[] = [];
  const host = createMcpHost({
    ...({
      config,
      agentDir,
      dataDir,
      isProjectTrusted: () => true,
      toolCallDialog: () => undefined,
      publishLogin: () => {},
      getGeneration: async () => {
        throw new Error('the model runtime is not used when factories are built');
      },
    }),
    publishStatus: (_directory, snapshot) => {
      const server = snapshot.servers.find((entry) => entry.name === 'docs');
      if (server) options.onState?.(server.state, server.detail);
    },
    stdioIdleTimeoutMs: options.idleTimeoutMs ?? 3_600_000,
    createStdioTransport: () => {
      const server = new FakeMcpServer(options.script ?? standardServerScript({ pages: [[SEARCH_TOOL]] }));
      spawns.push(server);
      return server;
    },
  });
  return { host, spawns };
}

describe('MCP on-demand stdio launch', () => {
  test('a successful stdio probe warms the catalog cache unless the server is stateless or global with a relative cwd', async () => {
    const script = path.join(root, 'echo-tools.mjs');
    fs.writeFileSync(script, ECHO_SCRIPT);
    const stateless = path.join(root, 'stateless.mjs');
    fs.writeFileSync(stateless, STATELESS_SCRIPT);
    const subDir = path.join(agentDir, 'sub');
    fs.mkdirSync(subDir, { recursive: true });
    writeGlobalConfig({
      fixed: { command: process.execPath, args: [script], cwd: os.tmpdir() },
      shared: { command: process.execPath, args: [script] },
      relative: { command: process.execPath, args: [script], cwd: './sub' },
      stateless: { command: process.execPath, args: [stateless], cwd: os.tmpdir() },
    });
    const config = createMcpConfigRuntime({ dataDir, agentDir, isProjectTrusted: () => true });
    const host = probeHost(config);
    const stored: string[] = [];
    for (const name of ['fixed', 'shared', 'relative', 'stateless']) {
      const { key, entry } = catalogKeyOf(name, config, 'user', agentDir);
      const result = await host.testServer({ scope: 'user', name, expectedFingerprint: fingerprintMcpEntry(entry.name, entry.config) });
      expect(result.ok, `${name}: ${result.error ?? ''}`).toBe(true);
      if (createMcpCatalogCache({ dataDir }).get(key, 'local') !== null) stored.push(name);
    }
    expect(stored).toEqual(['fixed', 'shared']);
  });

  test('a global stdio server without a relative cwd shares one warm catalog across different project directories', async () => {
    const projectA = path.join(root, 'project-a');
    const projectB = path.join(root, 'project-b');
    fs.mkdirSync(projectA, { recursive: true });
    fs.mkdirSync(projectB, { recursive: true });
    const script = path.join(root, 'echo-tools.mjs');
    fs.writeFileSync(script, ECHO_SCRIPT);
    writeGlobalConfig({ docs: { command: process.execPath, args: [script] } });
    const config = createMcpConfigRuntime({ dataDir, agentDir, isProjectTrusted: () => true });
    const { host, spawns } = lazyHost(config);

    const first = bindMcp(host, config, 'session-a', projectA);
    await first.start();
    await vi.waitFor(() => expect(first.toolNames()).toContain('mcp__docs__search'));
    expect(spawns).toHaveLength(1);

    const second = bindMcp(host, config, 'session-b', projectB);
    await second.start();
    await vi.waitFor(() => expect(second.toolNames()).toContain('mcp__docs__search'));
    expect(spawns).toHaveLength(1);

    expect(host.cachedToolsFor(projectB)).toEqual([
      expect.objectContaining({
        name: 'mcp__docs__search',
        exposure: 'deferred',
        namespace: { name: 'mcp__docs', aliases: ['docs'] },
      }),
    ]);

    await first.shutdown();
    await second.shutdown();
  });

  test('a warm catalog loads the server without a process, a tool call wakes it, and idle puts it back to sleep', async () => {
    writeGlobalConfig({ docs: { command: 'node', args: ['echo.mjs'], cwd: root } });
    const config = createMcpConfigRuntime({ dataDir, agentDir, isProjectTrusted: () => true });
    warmCache('docs', config, root);
    const { host, spawns } = lazyHost(config, { idleTimeoutMs: 80 });
    const bound = bindMcp(host, config, 'session-1', root);
    await bound.start();
    await vi.waitFor(() => expect(bound.toolNames()).toContain('mcp__docs__search'));
    expect(spawns).toHaveLength(0);
    expect(bound.docsState()).toMatchObject({ state: 'idle', tools: ['search'] });

    const result = await bound.call('mcp__docs__search', {});
    expect(result.content).toEqual([{ type: 'text', text: 'n=undefined' }]);
    expect(spawns).toHaveLength(1);
    expect(bound.docsState()).toMatchObject({ state: 'connected' });
    await vi.waitFor(() => expect(bound.docsState()).toMatchObject({ state: 'idle', tools: ['search'] }));
    expect(spawns[0]?.closed).toBe(true);
    await bound.shutdown();
  });

  test('one awake session keeps a shared server connected while another sleeps, and closing leaves nothing behind', async () => {
    writeGlobalConfig({ docs: { command: 'node', args: ['echo.mjs'], cwd: root } });
    const config = createMcpConfigRuntime({ dataDir, agentDir, isProjectTrusted: () => true });
    warmCache('docs', config, root);
    const { host, spawns } = lazyHost(config, { idleTimeoutMs: 2_000 });
    const first = bindMcp(host, config, 'session-a', root);
    const second = bindMcp(host, config, 'session-b', root);
    await first.start();
    await second.start();
    await vi.waitFor(() => expect(second.toolNames()).toContain('mcp__docs__search'));
    expect(spawns).toHaveLength(0);
    await first.call('mcp__docs__search', {});
    expect(spawns).toHaveLength(1);
    expect(first.docsState()).toMatchObject({ state: 'connected', tools: ['search'] });

    await second.shutdown();
    expect(first.docsState()).toMatchObject({ state: 'connected', tools: ['search'] });
    await first.shutdown();
    expect(first.docsState()).toMatchObject({ state: 'idle', tools: ['search'] });
  });

  test('invalidating a server drops its catalog entries and ignores state from its retired instances', async () => {
    const script = path.join(root, 'echo-tools.mjs');
    fs.writeFileSync(script, ECHO_SCRIPT);
    writeGlobalConfig({ docs: { command: process.execPath, args: [script], cwd: root } });
    const config = createMcpConfigRuntime({ dataDir, agentDir, isProjectTrusted: () => true });
    const key = warmCache('docs', config, root);
    const { host, spawns } = lazyHost(config, { idleTimeoutMs: 80 });
    const stale = bindMcp(host, config, 'session-1', root);
    await stale.start();
    await vi.waitFor(() => expect(stale.toolNames()).toContain('mcp__docs__search'));
    await stale.call('mcp__docs__search', {});
    await vi.waitFor(() => expect(stale.docsState()).toMatchObject({ state: 'idle', tools: ['search'] }));

    host.invalidateServerCache('docs');
    expect(createMcpCatalogCache({ dataDir }).get(key, 'local')).toBe(null);
    expect(stale.docsState()).toEqual({ state: 'idle', tools: ['search'], detail: undefined });
    const { entry } = catalogKeyOf('docs', config, 'user', root);
    const probe = await host.testServer({ scope: 'user', name: 'docs', expectedFingerprint: fingerprintMcpEntry(entry.name, entry.config) });
    expect(probe.ok, probe.error ?? '').toBe(true);
    const current = bindMcp(host, config, 'session-2', root);
    await current.start();
    await vi.waitFor(() => expect(current.toolNames()).toContain('mcp__docs__search'));
    expect(spawns).toHaveLength(2);
    await vi.waitFor(() => expect(current.docsState()).toEqual({ state: 'idle', tools: ['search'], detail: undefined }));

    await stale.call('mcp__docs__search', {});
    expect(spawns).toHaveLength(3);
    expect(current.docsState()).toEqual({ state: 'idle', tools: ['search'], detail: undefined });
    spawns[2]?.emitClose();
    expect(current.docsState()).toEqual({ state: 'idle', tools: ['search'], detail: undefined });
    await stale.shutdown();
    await current.shutdown();
    expect(current.docsState()).toMatchObject({ state: 'idle', tools: ['search'] });
  });

  test('a directory reload also drops the global server entries warmed by a probe', async () => {
    const script = path.join(root, 'echo-tools.mjs');
    fs.writeFileSync(script, ECHO_SCRIPT);
    writeGlobalConfig({ docs: { command: process.execPath, args: [script], cwd: root } });
    const config = createMcpConfigRuntime({ dataDir, agentDir, isProjectTrusted: () => true });
    const host = probeHost(config);
    const { key, entry } = catalogKeyOf('docs', config, 'user', agentDir);
    const probe = await host.testServer({ scope: 'user', name: 'docs', expectedFingerprint: fingerprintMcpEntry(entry.name, entry.config) });
    expect(probe.ok, probe.error ?? '').toBe(true);
    expect(createMcpCatalogCache({ dataDir }).get(key, 'local')).toMatchObject({ directory: '' });
    host.invalidateDirectoryCache(root);
    expect(createMcpCatalogCache({ dataDir }).get(key, 'local')).toBe(null);
  });

  test('a server registry change keeps a sleeping server idle and marks a server without instances connected', async () => {
    writeGlobalConfig({ docs: { command: 'node', args: ['echo.mjs'], cwd: root }, remote: { url: 'http://127.0.0.1:9/mcp' } });
    const config = createMcpConfigRuntime({ dataDir, agentDir, isProjectTrusted: () => true });
    warmCache('docs', config, root);
    const { host, spawns } = lazyHost(config);
    const bound = bindMcp(host, config, 'session-1', root);
    await bound.start();
    await vi.waitFor(() => expect(bound.toolNames()).toContain('mcp__docs__search'));
    await bound.emit('mcp_servers_change', { type: 'mcp_servers_change', servers: [{ name: 'docs', config: { command: 'node' }, extensionPath: 'builtin' }] });
    expect(bound.docsState()).toMatchObject({ state: 'idle', tools: ['search'] });
    expect(spawns).toHaveLength(0);

    config.recordStatus(root, 'remote', { state: 'connecting', tools: [] });
    bound.registered.push({ name: 'mcp__remote__lookup', label: 'lookup', description: 'Lookup', parameters: [], execute: async () => ({ content: [], details: {} }) });
    await bound.emit('mcp_servers_change', { type: 'mcp_servers_change', servers: [{ name: 'remote', config: { url: 'http://127.0.0.1:9/mcp' }, extensionPath: 'builtin' }] });
    expect(config.status(root).servers.find((server) => server.name === 'remote')).toMatchObject({ state: 'connected' });
    await bound.shutdown();
  });

  test('a cold start whose handshake is rejected shows the failure once the client gives up', async () => {
    writeGlobalConfig({ docs: { command: 'node', args: ['failing.mjs'], cwd: root } });
    const config = createMcpConfigRuntime({ dataDir, agentDir, isProjectTrusted: () => true });
    const rejecting: McpScript = (message, server) => {
      if (isJsonRpcRequest(message) && message.method === 'initialize') errorReply(server, message.id, -32602, 'Unsupported protocol version');
      else if (isJsonRpcRequest(message) && message.method === 'server/discover') errorReply(server, message.id, -32601, 'Method not found');
    };
    const states: string[] = [];
    const { host } = lazyHost(config, { script: rejecting, onState: (state) => states.push(state) });
    const bound = bindMcp(host, config, 'session-1', root);
    await bound.start();
    await vi.waitFor(() => expect(bound.docsState()).toMatchObject({ state: 'failed', detail: expect.stringContaining('Unsupported protocol version') }), { timeout: 4_000 });
    expect(states).toContain('connecting');
    expect(states).not.toContain('connected');
    await bound.shutdown();
  });

  test('the /mcp reconnect command clears the server catalog before the built-in handler runs', async () => {
    writeGlobalConfig({ docs: { command: 'node', args: ['echo.mjs'], cwd: root } });
    const config = createMcpConfigRuntime({ dataDir, agentDir, isProjectTrusted: () => true });
    warmCache('docs', config, root);
    const { host, spawns } = lazyHost(config);
    const bound = bindMcp(host, config, 'session-1', root);
    await bound.start();
    await vi.waitFor(() => expect(bound.toolNames()).toContain('mcp__docs__search'));
    const command = bound.commands.get('mcp');
    if (command === undefined) throw new Error('the mcp command is not registered');

    await command.handler('reconnect docs', bound.commandCtx);
    await vi.waitFor(() => expect(spawns.length).toBeGreaterThanOrEqual(1));
    await bound.shutdown();
  });

  test('only an exact reconnect with one server name targets a server', () => {
    expect(mcpReconnectTarget('reconnect docs')).toBe('docs');
    expect(mcpReconnectTarget('  reconnect   docs ')).toBe('docs');
    expect(mcpReconnectTarget('reconnect')).toBeUndefined();
    expect(mcpReconnectTarget('reconnect docs extra')).toBeUndefined();
    expect(mcpReconnectTarget('login docs')).toBeUndefined();
  });

  test('a project server probe warms the catalog with the project directory', async () => {
    const project = path.join(root, 'project');
    fs.mkdirSync(path.join(project, '.agents'), { recursive: true });
    fs.writeFileSync(path.join(project, 'echo-tools.mjs'), ECHO_SCRIPT);
    fs.writeFileSync(path.join(project, '.agents', 'mcp.json'), `${JSON.stringify({ mcpServers: { docs: { command: process.execPath, args: ['echo-tools.mjs'] } } }, null, 2)}\n`);
    const config = createMcpConfigRuntime({ dataDir, agentDir, isProjectTrusted: () => true });
    const host = probeHost(config);
    const { key, entry } = catalogKeyOf('docs', config, 'project', project);
    const result = await host.testServer({ scope: 'project', directory: project, name: 'docs', expectedFingerprint: fingerprintMcpEntry(entry.name, entry.config) });
    expect(result.ok, result.error ?? '').toBe(true);
    expect(createMcpCatalogCache({ dataDir }).get(key, 'local')).toMatchObject({ serverName: 'docs', tools: [SEARCH_TOOL] });
  });

  test('a warm catalog with a dynamic environment variable runs no shell until the first tool call', async () => {
    const marker = path.join(root, 'marker');
    const script = path.join(root, 'echo-tools.mjs');
    fs.writeFileSync(script, ECHO_SCRIPT);
    writeGlobalConfig({ docs: { command: process.execPath, args: [script], cwd: root, env: { TOKEN: `!${process.execPath} -e ${JSON.stringify(`require('node:fs').writeFileSync(${JSON.stringify(marker)}, '')`)} && echo token-value` } } });
    const config = createMcpConfigRuntime({ dataDir, agentDir, isProjectTrusted: () => true });
    warmCache('docs', config, root);
    const { host, spawns } = lazyHost(config);
    const bound = bindMcp(host, config, 'session-1', root);
    await bound.start();
    await vi.waitFor(() => expect(bound.toolNames()).toContain('mcp__docs__search'));
    expect(fs.existsSync(marker)).toBe(false);
    await bound.call('mcp__docs__search', {});
    await vi.waitFor(() => expect(fs.existsSync(marker)).toBe(true));
    expect(spawns).toHaveLength(1);
    expect(bound.docsState()).toMatchObject({ state: 'connected' });
    await bound.shutdown();
  });
});
