import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { CatalogRefreshResult } from '@pialo/contracts';

import { createMcpConfigRuntime } from './mcp-config.js';
import type { McpHost } from './mcp-host.js';
import { createMcpRoutes, publishMcpStatus } from './mcp-routes.js';
import { isRecord, isString } from '../shared/object-guards.js';

let root = '';
let project = '';
let agent = '';
let data = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-mcp-routes-'));
  project = path.join(root, 'project');
  agent = path.join(root, 'agent');
  data = path.join(root, 'data');
  fs.mkdirSync(path.join(project, '.pi'), { recursive: true });
  fs.mkdirSync(agent, { recursive: true });
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(
    path.join(agent, 'mcp.json'),
    `${JSON.stringify({ mcpServers: { docs: { command: 'node', args: ['docs.mjs'] } } }, null, 2)}\n`,
  );
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const routesFor = () => {
  const config = createMcpConfigRuntime({ dataDir: data, agentDir: agent, isProjectTrusted: () => true });
  const publishStatus = vi.fn();
  const publishCatalogChanged = vi.fn();
  const refreshCatalog = vi.fn(async (): Promise<CatalogRefreshResult> => ({ completed: [], deferred: [], failed: [] }));
  const host: McpHost = {
    factories: () => [],
    cachedToolsFor: () => [],
    signIn: async () => ({ started: true }),
    signOut: async () => ({ ok: true }),
    getServerLog: () => ({ lines: [] }),
    redact: (value: string) => value,
    replyPastedRedirectUrl: () => false,
    cancelLoginFlows: async () => ({ settled: true, timedOut: false, failed: 0 }),
    testServer: async () => { throw new Error('not used'); },
    invalidateServerCache: vi.fn(),
    invalidateDirectoryCache: vi.fn(),
  };
  const reloadDirectory = vi.fn(async () => {});
  const routes = createMcpRoutes({ config, host, refreshCatalog, publishCatalogChanged, publishStatus, reloadDirectory });
  return { routes, host, reloadDirectory, publishStatus, publishCatalogChanged, refreshCatalog };
};

describe('MCP route notifications', () => {
  test('a global switch publishes one global change without active directories', async () => {
    const { routes, publishStatus, publishCatalogChanged, refreshCatalog } = routesFor();
    const status = await routes.handleRequest('mcp.setServerEnabled', { name: 'docs', enabled: false }, 'client-1');

    expect(status).toMatchObject({ directory: null, servers: [{ name: 'docs', enabled: false }] });
    expect(publishCatalogChanged).toHaveBeenCalledTimes(1);
    expect(publishCatalogChanged).toHaveBeenCalledWith('global', null);
    expect(refreshCatalog).toHaveBeenCalledWith('global', null);
    expect(publishStatus).toHaveBeenCalledWith(null, expect.objectContaining({ directory: null }));
  });

  test('a project switch publishes that directory', async () => {
    const directory = fs.realpathSync(project);
    const { routes, publishCatalogChanged, refreshCatalog } = routesFor();
    const status = await routes.handleRequest('mcp.setServerEnabled', {
      scope: 'project',
      directory: project,
      name: 'docs',
      enabled: false,
    }, 'client-1');

    expect(status).toMatchObject({ directory });
    expect(publishCatalogChanged).toHaveBeenCalledWith('project', directory);
    expect(refreshCatalog).toHaveBeenCalledWith('project', directory);
  });

  test('a global switch rejects an unknown server', async () => {
    const { routes } = routesFor();
    await expect(routes.handleRequest(
      'mcp.setServerEnabled',
      { scope: 'global', name: 'missing', enabled: true },
      'client-1',
    )).rejects.toMatchObject({ code: 'MCP_CONFIG_INVALID' });
  });

  test('publishMcpStatus fans out to active linked worktrees sharing the same primary repo', () => {
    const repo = path.join(root, 'repo');
    const worktree = path.join(root, 'repo-wt');
    const other = path.join(root, 'other');
    fs.mkdirSync(repo, { recursive: true });
    fs.mkdirSync(other, { recursive: true });
    execFileSync('git', ['init'], { cwd: repo });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repo });
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n');
    execFileSync('git', ['add', 'README.md'], { cwd: repo });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo });
    execFileSync('git', ['worktree', 'add', '-b', 'wt', worktree], { cwd: repo });

    const realRepo = fs.realpathSync(repo);
    const realWorktree = fs.realpathSync(worktree);
    const realOther = fs.realpathSync(other);
    const config = createMcpConfigRuntime({ dataDir: data, agentDir: agent, isProjectTrusted: () => true });
    const pushes: Array<{ directory: string | null; enabled: boolean | undefined }> = [];
    const status = config.setServerEnabled(realRepo, 'docs', false);

    publishMcpStatus(
      (payload) => {
        if (isRecord(payload) && 'status' in payload && 'directory' in payload) {
          pushes.push({ directory: payload.directory, enabled: payload.status.servers[0]?.enabled });
        }
      },
      (active) => config.status(active),
      () => [realRepo, realWorktree, realOther],
      realRepo,
      status,
    );

    expect(pushes).toEqual([
      { directory: realRepo, enabled: false },
      { directory: realWorktree, enabled: false },
    ]);
  });

  test('publishMcpStatus emits the global snapshot before fanning out to active directories', () => {
    const repo = path.join(root, 'repo');
    fs.mkdirSync(repo, { recursive: true });
    const realRepo = fs.realpathSync(repo);
    const config = createMcpConfigRuntime({ dataDir: data, agentDir: agent, isProjectTrusted: () => true });
    const pushes: Array<string | null> = [];
    const globalStatus = config.status(undefined);

    publishMcpStatus(
      (payload) => {
        if (isRecord(payload) && 'directory' in payload && (payload.directory === null || isString(payload.directory))) {
          pushes.push(payload.directory);
        }
      },
      (active) => config.status(active),
      () => [realRepo],
      null,
      globalStatus,
    );

    expect(pushes).toEqual([null, realRepo]);
  });
});

describe('MCP catalog invalidation routes', () => {
  test('updating or removing a server invalidates its cached catalog', async () => {
    const { routes, host } = routesFor();
    await routes.handleRequest('mcp.updateServer', { scope: 'user', name: 'docs', config: { command: 'node', args: ['docs.mjs'], description: 'Docs' } }, 'client-1');
    expect(host.invalidateServerCache).toHaveBeenCalledWith('docs');
    await routes.handleRequest('mcp.removeServer', { scope: 'user', name: 'docs' }, 'client-1');
    expect(host.invalidateServerCache).toHaveBeenCalledTimes(2);
    expect(host.invalidateServerCache).toHaveBeenLastCalledWith('docs');
  });

  test('a reload invalidates the directory catalog before the sessions reload', async () => {
    const { routes, host, reloadDirectory } = routesFor();
    const calls: string[] = [];
    vi.mocked(host.invalidateDirectoryCache).mockImplementation((directory: string | null | undefined) => { calls.push(`invalidate:${String(directory)}`); });
    reloadDirectory.mockImplementation(async () => { calls.push('reload'); });
    await routes.handleRequest('mcp.reload', { directory: project }, 'client-1');
    expect(calls).toEqual([`invalidate:${project}`, 'reload']);
    calls.length = 0;
    await routes.handleRequest('mcp.reload', {}, 'client-1');
    expect(calls).toEqual(['invalidate:undefined']);
  });
});
