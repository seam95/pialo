import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import type { WireJson } from '@pialo/contracts';

import { writeFileAtomicSync } from '../shared/atomic-write.js';
import {
  canonicalMcpJson,
  createMcpConfigRuntime,
  fingerprintMcpEntry,
  mcpTargetOf,
} from './mcp-config.js';

let root = '';
let project = '';
let agent = '';
let data = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-mcp-config-'));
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

const writeJson = (file: string, value: WireJson): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};

describe('MCP fingerprints', () => {
  test('canonical JSON ignores key order but preserves toolExposure order', () => {
    expect(canonicalMcpJson({ b: 1, a: 2 })).toBe(canonicalMcpJson({ a: 2, b: 1 }));
    expect(canonicalMcpJson({ toolExposure: { b: 'direct', a: 'hidden' } }))
      .not.toBe(canonicalMcpJson({ toolExposure: { a: 'hidden', b: 'direct' } }));
  });

  test('the target fingerprint ignores env and headers but changes with command, args or url', () => {
    const base = mcpTargetOf({ command: 'npx', args: ['server'], env: { TOKEN: 'a' } });
    expect(mcpTargetOf({ command: 'npx', args: ['server'], env: { TOKEN: 'b' } })).toBe(base);
    expect(mcpTargetOf({ command: 'npx', args: ['server', '--x'] })).not.toBe(base);
    expect(mcpTargetOf({ url: 'https://a.example/mcp', headers: { A: '1' } }))
      .toBe(mcpTargetOf({ url: 'https://a.example/mcp', headers: { A: '2' } }));
    expect(mcpTargetOf({ url: 'https://b.example/mcp' })).not.toBe(mcpTargetOf({ url: 'https://a.example/mcp' }));
  });

  test('the entry fingerprint is scoped to the server name', () => {
    const config = { command: 'npx', args: ['x'] };
    expect(fingerprintMcpEntry('a', config)).not.toBe(fingerprintMcpEntry('b', config));
  });
});

describe('MCP config runtime', () => {
  test('project servers follow project trust directly without per-server approval', () => {
    writeJson(path.join(project, '.pi', 'mcp.json'), {
      mcpServers: {
        docs: { url: 'https://docs.example/mcp' },
      },
    });
    let trusted = true;
    const runtime = createMcpConfigRuntime({
      dataDir: data,
      agentDir: agent,
      isProjectTrusted: () => trusted,
    });
    const before = runtime.status(project);
    expect(before.servers).toHaveLength(1);
    expect(before.servers[0]?.state).toBe('idle');
    expect(runtime.enabledEntries(project, true).map((entry) => entry.name)).toEqual(['docs']);

    trusted = false;
    expect(runtime.status(project).servers).toHaveLength(0);
    expect(runtime.enabledEntries(project, false)).toHaveLength(0);
  });

  test('accepts a UTF-8 BOM and lists user servers without a directory', () => {
    fs.writeFileSync(
      path.join(agent, 'mcp.json'),
      `\uFEFF${JSON.stringify({ mcpServers: { bom: { command: 'node', args: ['server.mjs'] } } }, null, 2)}\n`,
    );
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent });
    const snapshot = runtime.status(undefined);
    expect(snapshot.directory).toBeNull();
    expect(snapshot.servers.map((server) => server.name)).toEqual(['bom']);
  });

  test('reports a broken user config and keeps healthy project entries', () => {
    writeJson(path.join(project, '.pi', 'mcp.json'), {
      mcpServers: { project: { command: 'node', args: ['project.mjs'] } },
    });
    fs.writeFileSync(path.join(agent, 'mcp.json'), '{ broken');
    const runtime = createMcpConfigRuntime({
      dataDir: data,
      agentDir: agent,
      isProjectTrusted: () => true,
    });
    const snapshot = runtime.status(project);
    expect(snapshot.servers.map((server) => server.name)).toEqual(['project']);
    expect(snapshot.configErrors).toHaveLength(1);
    expect(snapshot.configErrors?.[0]?.path).toBe(path.join(agent, 'mcp.json'));
    expect(() => runtime.getConfig('user', project)).toThrow(/not valid JSON/);
  });

  test('exposes effective fingerprints, value commands and granted tools', () => {
    writeJson(path.join(agent, 'mcp.json'), {
      mcpServers: { local: { command: 'node', args: ['server.mjs'], env: { TOKEN: '!secret-tool' } } },
    });
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent });
    const snapshot = runtime.status(project);
    const entry = snapshot.servers[0];
    expect(entry?.hasValueCommands).toBe(true);
    expect(entry?.effectiveFingerprint).toBe(fingerprintMcpEntry('local', {
      command: 'node',
      args: ['server.mjs'],
      env: { TOKEN: '!secret-tool' },
    }));
    const target = entry?.target ?? '';
    runtime.grantTool(project, 'local', target, 'read_file');
    expect(runtime.status(project).servers[0]?.grantedTools).toEqual(['read_file']);
  });

  test('a mutation checks the expected fingerprint and the grants file is private', () => {
    writeJson(path.join(agent, 'mcp.json'), {
      mcpServers: {
        local: { command: 'node', args: ['server.mjs'] },
      },
    });
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent });
    const status = runtime.status(project);
    const current = status.servers[0]?.fingerprint ?? '';
    expect(() => runtime.updateServer('user', project, 'local', { command: 'node', args: ['other.mjs'] }, 'wrong'))
      .toThrow(/changed before this write/);
    const updated = runtime.updateServer('user', project, 'local', { command: 'node', args: ['other.mjs'] }, current);
    expect(updated.status.servers[0]?.target).not.toBe(status.servers[0]?.target);

    runtime.setServerEnabled(project, 'local', false);
    const grantsPath = path.join(data, 'mcp-grants.json');
    expect(fs.statSync(grantsPath).mode & 0o777).toBe(0o600);
  });

  test('enabling a server writes an override and leaves mcp.json untouched', () => {
    writeJson(path.join(agent, 'mcp.json'), {
      mcpServers: {
        disabled: { command: 'node', args: ['server.mjs'], enabled: false },
      },
    });
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent });
    // 用户声明的 enabled: false 就是全局关闭，项目不能越过它
    expect(() => runtime.setServerEnabled(project, 'disabled', true)).toThrow(/disabled globally/);
    expect(runtime.status(project).servers[0]?.enabled).toBe(false);

    // 显式打开全局开关后，项目可以按自己的开关启用
    runtime.setServerEnabled(undefined, 'disabled', true);
    const snapshot = runtime.setServerEnabled(project, 'disabled', true);
    expect(snapshot.servers[0]?.enabled).toBe(true);
    const config = JSON.parse(fs.readFileSync(path.join(agent, 'mcp.json'), 'utf8'));
    expect(config.mcpServers.disabled.enabled).toBe(false);
  });

  test('a project entry that only overrides config follows the global switch', () => {
    writeJson(path.join(agent, 'mcp.json'), {
      mcpServers: { shared: { command: 'node', args: ['shared.mjs'] } },
    });
    writeJson(path.join(project, '.pi', 'mcp.json'), {
      mcpServers: { shared: { env: { PROJECT: '1' } } },
    });
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent, isProjectTrusted: () => true });
    const initial = runtime.status(project).servers.find((server) => server.name === 'shared');
    expect(initial).toMatchObject({ scope: 'project', enabled: true, globalEnabled: true });

    runtime.setServerEnabled(undefined, 'shared', false);
    const closed = runtime.status(project).servers.find((server) => server.name === 'shared');
    expect(closed).toMatchObject({ enabled: false, globalEnabled: false, state: 'disabled' });
    expect(runtime.enabledEntries(project, true)).toHaveLength(0);

    // 全局重开后回到项目默认
    runtime.setServerEnabled(undefined, 'shared', true);
    const reopened = runtime.status(project).servers.find((server) => server.name === 'shared');
    expect(reopened).toMatchObject({ enabled: true, globalEnabled: true, state: 'idle' });
  });

  test('a project server with its own connection config ignores the user global switch', () => {
    writeJson(path.join(agent, 'mcp.json'), {
      mcpServers: { shared: { command: 'node', args: ['user.mjs'] } },
    });
    writeJson(path.join(project, '.pi', 'mcp.json'), {
      mcpServers: { shared: { command: 'node', args: ['project.mjs'] } },
    });
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent, isProjectTrusted: () => true });
    runtime.setServerEnabled(undefined, 'shared', false);

    const projectEntry = runtime.status(project).servers.find((server) => server.name === 'shared');
    expect(projectEntry).toMatchObject({ scope: 'project', enabled: true, globalEnabled: true });
    expect(projectEntry?.source).toBe(fs.realpathSync(path.join(project, '.pi', 'mcp.json')));
    expect(runtime.status(undefined).servers[0]).toMatchObject({ scope: 'user', enabled: false });
  });

  test('a project declaration and its override survive a global reopen', () => {
    writeJson(path.join(agent, 'mcp.json'), {
      mcpServers: { shared: { command: 'node', args: ['shared.mjs'] } },
    });
    writeJson(path.join(project, '.pi', 'mcp.json'), {
      mcpServers: { shared: { env: { PROJECT: '1' }, enabled: false } },
    });
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent, isProjectTrusted: () => true });

    runtime.setServerEnabled(undefined, 'shared', false);
    expect(() => runtime.setServerEnabled(project, 'shared', true)).toThrow(/disabled globally/);

    runtime.setServerEnabled(undefined, 'shared', true);
    expect(runtime.status(project).servers[0]?.enabled).toBe(false);
    // 目录开关优先于项目声明自身的 enabled
    expect(runtime.setServerEnabled(project, 'shared', true).servers[0]?.enabled).toBe(true);
  });

  test('a global request needs an existing user server', () => {
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent });
    expect(() => runtime.setServerEnabled(undefined, 'missing', false)).toThrow(/Unknown MCP server/);
    expect(() => runtime.setServerEnabled(project, 'missing', true)).toThrow(/Unknown MCP server/);
  });

  test('writes and removes user servers without a directory and honors a global disable', () => {
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent });
    runtime.addServer('user', undefined, 'global-one', { command: 'node', args: ['server.mjs'] });
    expect(runtime.status(undefined).servers.map((server) => server.name)).toContain('global-one');
    runtime.setServerEnabled(undefined, 'global-one', false);
    expect(runtime.status(undefined).servers.find((server) => server.name === 'global-one')?.enabled).toBe(false);
    expect(runtime.status(project).servers.find((server) => server.name === 'global-one')?.enabled).toBe(false);
    runtime.removeServer('user', undefined, 'global-one');
    expect(runtime.status(undefined).servers).toHaveLength(0);
  });

  test('tool grants are bound to the command target and omit stale targets from status', () => {
    const configPath = path.join(agent, 'mcp.json');
    writeJson(configPath, {
      mcpServers: {
        writer: { command: 'node', args: ['writer.mjs'] },
      },
    });
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent });
    const target = mcpTargetOf({ command: 'node', args: ['writer.mjs'] });
    runtime.grantTool(project, 'writer', target, 'write');
    expect(runtime.isToolGranted(project, 'writer', target, 'write')).toBe(true);
    expect(runtime.isToolGranted(project, 'writer', 'other-target', 'write')).toBe(false);
    expect(runtime.status(project).servers[0]?.grantedTools).toEqual(['write']);

    writeJson(configPath, {
      mcpServers: {
        writer: { command: 'node', args: ['other-writer.mjs'] },
      },
    });
    expect(runtime.status(project).servers[0]?.grantedTools).toBeUndefined();
  });

  test('enabled user-scope servers are immediately usable across projects', () => {
    writeJson(path.join(agent, 'mcp.json'), {
      mcpServers: {
        globalwriter: { command: 'node', args: ['writer.mjs'] },
      },
    });
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent });
    const before = runtime.status(project);
    expect(before.servers[0]?.scope).toBe('user');
    expect(before.servers[0]?.state).toBe('idle');
    expect(runtime.enabledEntries(project, false).map((entry) => entry.name)).toEqual(['globalwriter']);
  });

  test('a cached connected state is pruned when the server disappears from the config', () => {
    writeJson(path.join(agent, 'mcp.json'), {
      mcpServers: {
        gone: { command: 'node', args: ['server.mjs'] },
      },
    });
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent });
    runtime.noteConnected(project, [{ name: 'gone' }]);
    expect(runtime.status(project).servers[0]?.state).toBe('connected');
    writeJson(path.join(agent, 'mcp.json'), { mcpServers: {} });
    expect(runtime.status(project).servers).toHaveLength(0);
    writeJson(path.join(agent, 'mcp.json'), {
      mcpServers: {
        gone: { command: 'node', args: ['server.mjs'] },
      },
    });
    expect(runtime.status(project).servers[0]?.state).toBe('idle');
  });

  test('a disabled server shows disabled even when a connected state is cached', () => {
    writeJson(path.join(agent, 'mcp.json'), {
      mcpServers: {
        toggled: { command: 'node', args: ['server.mjs'] },
      },
    });
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent });
    runtime.noteConnected(project, [{ name: 'toggled' }]);
    runtime.setServerEnabled(project, 'toggled', false);
    expect(runtime.status(project).servers[0]?.state).toBe('disabled');
    runtime.setServerEnabled(project, 'toggled', true);
    expect(runtime.status(project).servers[0]?.state).toBe('idle');
  });

  test('reads a legacy grants file containing approvals and shares overrides and tool grants across linked worktrees', () => {
    const repo = path.join(root, 'repo');
    const worktree = path.join(root, 'repo-wt');
    fs.mkdirSync(repo, { recursive: true });
    execFileSync('git', ['init'], { cwd: repo });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repo });
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    execFileSync('git', ['add', 'README.md'], { cwd: repo });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo });
    execFileSync('git', ['worktree', 'add', '-b', 'wt', worktree], { cwd: repo });

    const realRepo = fs.realpathSync(repo);
    const target = mcpTargetOf({ command: 'node', args: ['server.mjs'] });
    writeJson(path.join(agent, 'mcp.json'), {
      mcpServers: {
        shared: { command: 'node', args: ['server.mjs'] },
      },
    });
    writeJson(path.join(data, 'mcp-grants.json'), {
      version: 1,
      directories: {
        [realRepo]: {
          approvals: { 'user:shared': 'old-fingerprint' },
          toolGrants: { shared: { target, tools: ['write'] } },
          overrides: { shared: { enabled: false } },
        },
      },
      globalOverrides: {},
    });

    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent });
    expect(runtime.status(worktree).servers[0]).toMatchObject({
      enabled: false,
      state: 'disabled',
      grantedTools: ['write'],
    });
    expect(runtime.isToolGranted(worktree, 'shared', target, 'write')).toBe(true);

    runtime.setServerEnabled(repo, 'shared', true);
    expect(runtime.status(worktree).servers[0]).toMatchObject({
      enabled: true,
      state: 'idle',
    });

    runtime.revokeToolGrants(repo, 'shared');
    expect(runtime.isToolGranted(worktree, 'shared', target, 'write')).toBe(false);
    expect(runtime.status(worktree).servers[0]?.grantedTools).toBeUndefined();
  });

  test('the display label of an HTTP server keeps its origin and path but not its credentials', () => {
    writeJson(path.join(agent, 'mcp.json'), {
      mcpServers: { docs: { url: 'https://user:secret@docs.example/mcp?token=abc#frag' } },
    });
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent });
    expect(runtime.status(project).servers[0]?.targetLabel).toBe('https://docs.example/mcp');
  });

  test('a symlinked grants file is refused', () => {
    const target = path.join(root, 'outside.json');
    writeFileAtomicSync(target, '{"version":1,"directories":{}}\n');
    fs.symlinkSync(target, path.join(data, 'mcp-grants.json'));
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent });
    expect(() => runtime.status(project)).toThrow(/regular file, not a symlink/);
  });

  test('a project entry in .agents overrides the same name from the legacy .pi config', () => {
    writeJson(path.join(project, '.pi', 'mcp.json'), {
      mcpServers: {
        docs: { command: 'node', args: ['legacy.mjs'] },
        kept: { command: 'node', args: ['kept.mjs'] },
      },
    });
    writeJson(path.join(project, '.agents', 'mcp.json'), {
      mcpServers: { docs: { command: 'node', args: ['agents.mjs'] } },
    });
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent, isProjectTrusted: () => true });
    const snapshot = runtime.status(project);
    expect(snapshot.servers.map((server) => server.name).sort()).toEqual(['docs', 'kept']);
    const docs = snapshot.servers.find((server) => server.name === 'docs');
    expect(docs?.targetLabel).toContain('agents.mjs');
    expect(docs?.source).toBe(fs.realpathSync(path.join(project, '.agents', 'mcp.json')));
  });

  test('a new project server is written to .agents and a legacy name still conflicts', () => {
    writeJson(path.join(project, '.pi', 'mcp.json'), {
      mcpServers: { legacy: { command: 'node', args: ['legacy.mjs'] } },
    });
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent, isProjectTrusted: () => true });
    runtime.addServer('project', project, 'fresh', { command: 'node', args: ['fresh.mjs'] });
    const agents = JSON.parse(fs.readFileSync(path.join(project, '.agents', 'mcp.json'), 'utf8'));
    expect(Object.keys(agents.mcpServers)).toEqual(['fresh']);
    expect(() => runtime.addServer('project', project, 'legacy', { command: 'node' }))
      .toThrow(/already exists/);
  });

  test('editing a legacy project entry moves it to .agents and leaves its neighbours', () => {
    writeJson(path.join(project, '.pi', 'mcp.json'), {
      mcpServers: {
        legacy: { command: 'node', args: ['legacy.mjs'] },
        other: { command: 'node', args: ['other.mjs'] },
      },
    });
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent, isProjectTrusted: () => true });
    const fingerprint = runtime.status(project).servers.find((server) => server.name === 'legacy')?.fingerprint;
    runtime.updateServer('project', project, 'legacy', { command: 'node', args: ['migrated.mjs'] }, fingerprint);

    const agents = JSON.parse(fs.readFileSync(path.join(project, '.agents', 'mcp.json'), 'utf8'));
    expect(agents.mcpServers.legacy).toEqual({ command: 'node', args: ['migrated.mjs'] });
    const legacy = JSON.parse(fs.readFileSync(path.join(project, '.pi', 'mcp.json'), 'utf8'));
    expect(legacy.mcpServers.legacy).toBeUndefined();
    expect(legacy.mcpServers.other).toEqual({ command: 'node', args: ['other.mjs'] });
  });

  test('removing a project server clears the name from both config files', () => {
    writeJson(path.join(project, '.pi', 'mcp.json'), {
      mcpServers: { shared: { command: 'node', args: ['legacy.mjs'] } },
    });
    writeJson(path.join(project, '.agents', 'mcp.json'), {
      mcpServers: {
        shared: { command: 'node', args: ['agents.mjs'] },
        solo: { command: 'node', args: ['solo.mjs'] },
      },
    });
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent, isProjectTrusted: () => true });
    const fingerprint = runtime.status(project).servers.find((server) => server.name === 'shared')?.fingerprint;
    runtime.removeServer('project', project, 'shared', fingerprint);

    const legacy = JSON.parse(fs.readFileSync(path.join(project, '.pi', 'mcp.json'), 'utf8'));
    const agents = JSON.parse(fs.readFileSync(path.join(project, '.agents', 'mcp.json'), 'utf8'));
    expect(legacy.mcpServers.shared).toBeUndefined();
    expect(agents.mcpServers.shared).toBeUndefined();
    expect(agents.mcpServers.solo).toEqual({ command: 'node', args: ['solo.mjs'] });
  });

  test('a broken legacy config does not block writes to .agents', () => {
    fs.writeFileSync(path.join(project, '.pi', 'mcp.json'), '{ broken');
    writeJson(path.join(project, '.agents', 'mcp.json'), {
      mcpServers: { fresh: { command: 'node', args: ['fresh.mjs'] } },
    });
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent, isProjectTrusted: () => true });
    expect(runtime.status(project).configErrors).toHaveLength(1);

    runtime.addServer('project', project, 'added', { command: 'node', args: ['added.mjs'] });
    expect(runtime.getConfig('project', project).exists).toBe(true);

    const fingerprint = runtime.status(project).servers.find((server) => server.name === 'fresh')?.fingerprint;
    runtime.removeServer('project', project, 'fresh', fingerprint);
    const agents = JSON.parse(fs.readFileSync(path.join(project, '.agents', 'mcp.json'), 'utf8'));
    expect(agents.mcpServers.fresh).toBeUndefined();
    expect(agents.mcpServers.added).toEqual({ command: 'node', args: ['added.mjs'] });
    expect(fs.readFileSync(path.join(project, '.pi', 'mcp.json'), 'utf8')).toBe('{ broken');
  });

  test('reading the project config for the editor shows both files and points writes at .agents', () => {
    writeJson(path.join(project, '.pi', 'mcp.json'), {
      mcpServers: { legacy: { command: 'node', args: ['legacy.mjs'] } },
    });
    writeJson(path.join(project, '.agents', 'mcp.json'), {
      mcpServers: { fresh: { command: 'node', args: ['fresh.mjs'] } },
    });
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent, isProjectTrusted: () => true });
    const result = runtime.getConfig('project', project);
    expect(result.path).toBe(fs.realpathSync(path.join(project, '.agents', 'mcp.json')));
    expect(result.raw).toHaveProperty('mcpServers.fresh');
    expect(result.raw).toHaveProperty('mcpServers.legacy');
  });

  test('records per-scope status and invalidates cached status across directories on user-scope writes', () => {
    writeJson(path.join(agent, 'mcp.json'), {
      mcpServers: { docs: { command: 'node', args: ['v1.mjs'] } },
    });
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent });
    expect(runtime.status(undefined).servers[0]?.state).toBe('idle');
    expect(runtime.status(project).servers[0]?.state).toBe('idle');

    runtime.recordStatus(null, 'docs', { state: 'connected', tools: ['search', 'fetch'] });
    runtime.recordStatus(project, 'docs', { state: 'failed', tools: [], detail: 'connection refused' });
    expect(runtime.status(undefined).servers[0]).toMatchObject({ state: 'connected', tools: ['search', 'fetch'] });
    expect(runtime.status(project).servers[0]).toMatchObject({ state: 'failed', detail: 'connection refused' });

    const fingerprint = runtime.status(undefined).servers[0]?.fingerprint;
    runtime.updateServer('user', undefined, 'docs', { command: 'node', args: ['v2.mjs'] }, fingerprint);
    expect(runtime.status(undefined).servers[0]?.state).toBe('idle');
    expect(runtime.status(project).servers[0]?.state).toBe('idle');
    expect(runtime.status(project).servers[0]?.detail).toBeUndefined();
  });

  test('keeps temporary toggles in memory without touching mcp-grants.json and clears them on restart or persistent write', () => {
    writeJson(path.join(agent, 'mcp.json'), {
      mcpServers: { docs: { command: 'node', args: ['v1.mjs'] } },
    });
    const grantsFile = path.join(data, 'mcp-grants.json');
    const runtime = createMcpConfigRuntime({ dataDir: data, agentDir: agent, isProjectTrusted: () => true });

    const tempGlobal = runtime.setServerEnabled(undefined, 'docs', false, 'global', true);
    expect(tempGlobal.servers[0]).toMatchObject({ name: 'docs', enabled: false, temporary: true });
    expect(fs.existsSync(grantsFile)).toBe(false);

    expect(() => runtime.setServerEnabled(project, 'docs', true, 'project', true)).toThrow('The server is disabled globally');

    const restarted = createMcpConfigRuntime({ dataDir: data, agentDir: agent, isProjectTrusted: () => true });
    expect(restarted.status(undefined).servers[0]).toMatchObject({ name: 'docs', enabled: true });
    expect(restarted.status(undefined).servers[0]?.temporary).toBeUndefined();

    const tempProject = runtime.setServerEnabled(undefined, 'docs', true, 'global', true);
    expect(tempProject.servers[0]).toMatchObject({ name: 'docs', enabled: true, temporary: true });
    const scopedTemp = runtime.setServerEnabled(project, 'docs', false, 'project', true);
    expect(scopedTemp.servers[0]).toMatchObject({ name: 'docs', enabled: false, temporary: true });
    expect(fs.existsSync(grantsFile)).toBe(false);

    const persisted = runtime.setServerEnabled(project, 'docs', true, 'project', false);
    expect(persisted.servers[0]).toMatchObject({ name: 'docs', enabled: true, temporary: true });
    expect(fs.existsSync(grantsFile)).toBe(true);

    const persistedGlobal = runtime.setServerEnabled(undefined, 'docs', true, 'global', false);
    expect(persistedGlobal.servers[0]?.temporary).toBeUndefined();
    expect(runtime.status(project).servers[0]?.temporary).toBeUndefined();
  });
});
