import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createMcpConfigRuntime } from './mcp-config.js';
import { createMcpHost } from './mcp-host.js';

let root = '';
let project = '';
let agent = '';
let data = '';

const serverScript = `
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
        serverInfo: { name: 'zero-tools', version: '1.0.0' },
      },
    }) + '\\n');
  } else if (message.method === 'tools/list') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools: [] } }) + '\\n');
  }
});
`;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-mcp-test-'));
  project = path.join(root, 'project');
  agent = path.join(root, 'agent');
  data = path.join(root, 'data');
  fs.mkdirSync(path.join(project, '.pi'), { recursive: true });
  fs.mkdirSync(agent, { recursive: true });
  fs.mkdirSync(data, { recursive: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const setup = () => {
  const script = path.join(root, 'zero-tools.mjs');
  fs.writeFileSync(script, serverScript);
  fs.writeFileSync(path.join(agent, 'mcp.json'), `${JSON.stringify({
    mcpServers: {
      zero: { command: process.execPath, args: [script] },
    },
  }, null, 2)}\n`);
  const config = createMcpConfigRuntime({ dataDir: data, agentDir: agent, isProjectTrusted: () => true });
  const host = createMcpHost({
    config,
    isProjectTrusted: () => true,
    toolCallDialog: () => undefined,
    publishStatus: () => undefined,
    publishLogin: () => undefined,
    agentDir: agent,
    getGeneration: () => new Promise(() => {}),
  });
  return { config, host, script };
};

describe('MCP single-server probe', () => {
  test('connects a local stdio server with no tools and records the probe status', async () => {
    const { config, host } = setup();
    const entry = config.status(project).servers.find((server) => server.name === 'zero');
    expect(entry?.state).toBe('idle');
    expect(entry?.effectiveFingerprint).toBeDefined();

    const result = await host.testServer({
      scope: 'user',
      directory: project,
      name: 'zero',
      expectedFingerprint: entry?.effectiveFingerprint ?? '',
    });
    expect(result.ok).toBe(true);
    expect(result.status).toBe('ok');
    expect(result.toolCount).toBe(0);
    expect(result.tools).toEqual([]);
    expect(config.status(project).servers.find((server) => server.name === 'zero')?.state).toBe('connected');
  });

  test('probes an enabled user server without a project directly, records global status, and ignores untrusted project flag for user scope', async () => {
    const { script } = setup();
    fs.writeFileSync(path.join(agent, 'mcp.json'), `${JSON.stringify({
      mcpServers: { zero: { command: process.execPath, args: [script] } },
    }, null, 2)}\n`);
    const config = createMcpConfigRuntime({ dataDir: data, agentDir: agent, isProjectTrusted: () => false });
    const pushed: Array<string | null> = [];
    const host = createMcpHost({
      config,
      isProjectTrusted: () => false,
      toolCallDialog: () => undefined,
      publishStatus: (directory) => { pushed.push(directory); },
      publishLogin: () => undefined,
      agentDir: agent,
      getGeneration: () => new Promise(() => {}),
    });

    const withoutProject = config.status(undefined).servers.find((server) => server.name === 'zero');
    const direct = await host.testServer({
      scope: 'user',
      name: 'zero',
      expectedFingerprint: withoutProject?.effectiveFingerprint ?? '',
    });
    expect(direct.ok).toBe(true);
    expect(direct.directory).toBeNull();
    expect(config.status(undefined).servers.find((server) => server.name === 'zero')?.state).toBe('connected');
    expect(pushed).toEqual([null]);

    const inUntrusted = await host.testServer({
      scope: 'user',
      directory: project,
      name: 'zero',
      expectedFingerprint: withoutProject?.effectiveFingerprint ?? '',
    });
    expect(inUntrusted.ok).toBe(true);
  });

  test('rejects an untrusted project server probe and a scope mismatch', async () => {
    const { config, host, script } = setup();
    fs.mkdirSync(path.join(project, '.pi'), { recursive: true });
    fs.writeFileSync(path.join(project, '.pi', 'mcp.json'), `${JSON.stringify({
      mcpServers: { proj: { command: process.execPath, args: [script] } },
    }, null, 2)}\n`);

    const proj = config.status(project).servers.find((server) => server.name === 'proj');
    const mismatch = await host.testServer({
      scope: 'user',
      directory: project,
      name: 'proj',
      expectedFingerprint: proj?.effectiveFingerprint ?? '',
    });
    expect(mismatch.ok).toBe(false);
    expect(mismatch.error).toMatch(/scope/);

    const untrustedConfig = createMcpConfigRuntime({ dataDir: data, agentDir: agent, isProjectTrusted: () => false });
    const untrustedHost = createMcpHost({
      config: untrustedConfig,
      isProjectTrusted: () => false,
      toolCallDialog: () => undefined,
      publishStatus: () => undefined,
      publishLogin: () => undefined,
      agentDir: agent,
      getGeneration: () => new Promise(() => {}),
    });
    const untrusted = await untrustedHost.testServer({
      scope: 'project',
      directory: project,
      name: 'proj',
      expectedFingerprint: proj?.effectiveFingerprint ?? '',
    });
    expect(untrusted.ok).toBe(false);
    expect(untrusted.error).toBe('The project resources are not trusted');
  });

  test('refuses a changed fingerprint and a disabled server', async () => {
    const { host, config } = setup();
    const entry = config.status(project).servers.find((server) => server.name === 'zero');
    const changed = await host.testServer({
      scope: 'user',
      directory: project,
      name: 'zero',
      expectedFingerprint: 'wrong',
    });
    expect(changed.ok).toBe(false);

    config.setServerEnabled(project, 'zero', false);
    const disabled = await host.testServer({
      scope: 'user',
      directory: project,
      name: 'zero',
      expectedFingerprint: entry?.effectiveFingerprint ?? '',
    });
    expect(disabled.ok).toBe(false);
    expect(disabled.error).toBe('The server is disabled');
    expect(config.status(project).servers.find((server) => server.name === 'zero')?.state).toBe('disabled');
  });

  test('records failed probe details when a server fails to start', async () => {
    fs.writeFileSync(path.join(agent, 'mcp.json'), `${JSON.stringify({
      mcpServers: { broken: { command: process.execPath, args: ['-e', 'process.exit(1)'] } },
    }, null, 2)}\n`);
    const config = createMcpConfigRuntime({ dataDir: data, agentDir: agent, isProjectTrusted: () => true });
    const host = createMcpHost({
      config,
      isProjectTrusted: () => true,
      toolCallDialog: () => undefined,
      publishStatus: () => undefined,
      publishLogin: () => undefined,
      agentDir: agent,
      getGeneration: () => new Promise(() => {}),
    });
    const entry = config.status(undefined).servers.find((server) => server.name === 'broken');
    const result = await host.testServer({
      scope: 'user',
      name: 'broken',
      expectedFingerprint: entry?.effectiveFingerprint ?? '',
    });
    expect(result.ok).toBe(false);
    expect(config.status(undefined).servers.find((server) => server.name === 'broken')).toMatchObject({
      state: 'failed',
      detail: expect.any(String),
    });
  });
});
