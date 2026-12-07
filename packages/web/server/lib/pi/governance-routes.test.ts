import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { CatalogRefreshResult, WireJson } from '@pialo/contracts';
import { DELEGATION_PLUGIN_ID, SUBAGENTS_PLUGIN_ID, SUBSESSIONS_PLUGIN_ID, TOOL_SEARCH_PLUGIN_ID } from '@pialo/contracts';

import { isRecord, isString } from '../shared/object-guards.js';

import { createCatalogResources } from './catalog-resources.js';
import type { PackagesCatalogRuntime } from './packages-catalog.js';
import { createPackagesCatalogRuntime } from './packages-catalog.js';
import { createProjectTrustRuntime } from './project-trust.js';
import { createGovernanceRoutes } from './governance-routes.js';
import type { SessionTreeRuntime } from './session-tree.js';

let root = '';
let project = '';
let agent = '';
let data = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-governance-'));
  project = path.join(root, 'project');
  agent = path.join(root, 'agent');
  data = path.join(root, 'data');
  fs.mkdirSync(path.join(agent, 'skills', 'user-skill'), { recursive: true });
  fs.writeFileSync(
    path.join(agent, 'skills', 'user-skill', 'SKILL.md'),
    '---\nname: user-skill\ndescription: User skill\n---\n\nBody.\n',
  );
  fs.mkdirSync(path.join(project, '.pi', 'skills', 'project-skill'), { recursive: true });
  fs.writeFileSync(
    path.join(project, '.pi', 'skills', 'project-skill', 'SKILL.md'),
    '---\nname: project-skill\ndescription: Project skill\n---\n\nBody.\n',
  );
  fs.mkdirSync(path.join(agent, 'prompts'), { recursive: true });
  fs.writeFileSync(path.join(agent, 'prompts', 'review.md'), '---\ndescription: Review\n---\n\nReview.\n');
  fs.mkdirSync(data, { recursive: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const fakePackages = (resources: Awaited<ReturnType<PackagesCatalogRuntime['resolveResources']>>): PackagesCatalogRuntime => ({
  record: () => undefined,
  list: async () => ({ packages: [], extensions: [], skills: [], prompts: [], themes: [], installFailures: [] }),
  setEnabled: async () => ({ packages: [], extensions: [], skills: [], prompts: [], themes: [], installFailures: [] }),
  install: async () => ({ packages: [], extensions: [], skills: [], prompts: [], themes: [], installFailures: [] }),
  remove: async () => ({ packages: [], extensions: [], skills: [], prompts: [], themes: [], installFailures: [] }),
  update: async () => ({ packages: [], extensions: [], skills: [], prompts: [], themes: [], installFailures: [] }),
  setResourceEnabled: async () => ({ packages: [], extensions: [], skills: [], prompts: [], themes: [], installFailures: [] }),
  checkUpdates: async () => ({ updates: [], checkedAt: 0, fromCache: false, offline: false }),
  isDelegationEnabled: () => true,
  settingsFor: () => { throw new Error('not used'); },
  resolveResources: async (directory) => (directory === undefined
    ? { ...resources, skills: resources.skills.filter((entry) => entry.metadata.scope !== 'project') }
    : resources),
});

const routesFor = (tree?: SessionTreeRuntime) => {
  const trust = createProjectTrustRuntime({ dataDir: data });
  const resources = {
    skills: [
      {
        path: path.join(agent, 'skills', 'user-skill', 'SKILL.md'),
        enabled: true,
        metadata: { source: 'auto', scope: 'user' as const, origin: 'top-level' as const, baseDir: agent },
      },
      {
        path: path.join(project, '.pi', 'skills', 'project-skill', 'SKILL.md'),
        enabled: true,
        metadata: { source: 'auto', scope: 'project' as const, origin: 'top-level' as const, baseDir: project },
      },
    ],
    prompts: [],
    themes: [],
    extensions: [],
  };
  const packages = fakePackages(resources);
  const catalog = createCatalogResources({ agentDir: agent, dataDir: data, trust, packages });
  const refresh = vi.fn(async (): Promise<CatalogRefreshResult> => ({ completed: [], deferred: [], failed: [] }));
  const published = vi.fn();
  const publishMcpStatus = vi.fn();
  const reloadDirectory = vi.fn(async () => undefined);
  const routes = createGovernanceRoutes({
    trust,
    packages,
    catalog,
    // SAFETY: these catalog tests never dispatch a session-tree method.
    tree: tree ?? (Object.create(null) as SessionTreeRuntime),
    agentDir: agent,
    reloadDirectory,
    refreshCatalog: refresh,
    publishCatalogChanged: published,
    publishMcpStatus,
  });
  return { routes, trust, refresh, published, publishMcpStatus, reloadDirectory };
};

describe('governance routes catalog methods', () => {
  const skillsOf = (snapshot: WireJson): Array<{ id: string; scope: string; enabled: boolean }> => {
    if (!isRecord(snapshot) || !Array.isArray(snapshot.skills)) throw new Error('The snapshot has no skills');
    return snapshot.skills.map((entry) => {
      if (!isRecord(entry) || !isString(entry.id) || !isString(entry.scope)) {
        throw new Error('Unexpected skill entry');
      }
      return { id: entry.id, scope: entry.scope, enabled: entry.enabled === true };
    });
  };

  test('lists managed skills without a project and applies a global switch', async () => {
    const { routes, refresh, published } = routesFor();
    const listed = await routes.handleRequest('skills.listManaged', {});
    expect(listed).toMatchObject({ directory: null });
    const id = 'user:skills/user-skill/SKILL.md';
    const skills = skillsOf(listed);
    expect(skills).toEqual(expect.arrayContaining([expect.objectContaining({ id, scope: 'user' })]));
    expect(skills.some((skill) => skill.id === 'builtin:visualize')).toBe(false);

    const switched = await routes.handleRequest('skills.setEnabled', { id, scope: 'global', enabled: false });
    expect(skillsOf(switched)).toEqual(expect.arrayContaining([expect.objectContaining({ id, enabled: false })]));
    expect(refresh).toHaveBeenCalledWith('global', null);
    expect(published).toHaveBeenCalledWith('global', null);
  });

  test('skills.list returns effective user, trusted project, and enabled package skills while omitting shadowed and disabled entries', async () => {
    const trust = createProjectTrustRuntime({ dataDir: data });
    const realProject = fs.realpathSync(project);
    const pkgRoot = path.join(root, 'pkg');
    fs.mkdirSync(path.join(realProject, '.agents', 'skills', 'user-skill'), { recursive: true });
    fs.writeFileSync(
      path.join(realProject, '.agents', 'skills', 'user-skill', 'SKILL.md'),
      '---\nname: user-skill\ndescription: Project shadow winner\n---\n\nBody.\n',
    );
    fs.mkdirSync(path.join(pkgRoot, 'skills', 'pkg-skill'), { recursive: true });
    fs.writeFileSync(
      path.join(pkgRoot, 'skills', 'pkg-skill', 'SKILL.md'),
      '---\nname: pkg-skill\ndescription: Package skill\n---\n\nBody.\n',
    );
    const packages = fakePackages({
      skills: [
        {
          path: path.join(agent, 'skills', 'user-skill', 'SKILL.md'),
          enabled: true,
          metadata: { source: 'auto', scope: 'user', origin: 'top-level', baseDir: agent },
        },
        {
          path: path.join(realProject, '.pi', 'skills', 'project-skill', 'SKILL.md'),
          enabled: true,
          metadata: { source: 'auto', scope: 'project', origin: 'top-level', baseDir: realProject },
        },
        {
          path: path.join(realProject, '.agents', 'skills', 'user-skill', 'SKILL.md'),
          enabled: true,
          metadata: { source: 'auto', scope: 'project', origin: 'top-level', baseDir: path.join(realProject, '.agents') },
        },
        {
          path: path.join(pkgRoot, 'skills', 'pkg-skill', 'SKILL.md'),
          enabled: true,
          metadata: { source: 'npm:demo', scope: 'user', origin: 'package', packageRoot: pkgRoot },
        },
      ],
      prompts: [],
      themes: [],
      extensions: [],
    });
    const catalog = createCatalogResources({ agentDir: agent, dataDir: data, trust, packages });
    const routes = createGovernanceRoutes({
      trust,
      packages,
      catalog,
      // SAFETY: these catalog tests never dispatch a session-tree method.
      tree: Object.create(null) as SessionTreeRuntime,
      agentDir: agent,
      refreshCatalog: vi.fn(async (): Promise<CatalogRefreshResult> => ({ completed: [], deferred: [], failed: [] })),
      publishCatalogChanged: vi.fn(),
    });

    const untrusted = await routes.handleRequest('skills.list', { directory: project });
    if (!isRecord(untrusted) || !Array.isArray(untrusted.skills)) throw new Error('Expected skills array');
    expect(untrusted.skills.map((entry) => (isRecord(entry) ? entry.name : null))).toContain('pkg-skill');
    expect(untrusted.skills.map((entry) => (isRecord(entry) ? entry.name : null))).not.toContain('project-skill');

    trust.setPiResourceTrust(project, 'granted');
    const trusted = await routes.handleRequest('skills.list', { directory: project });
    if (!isRecord(trusted) || !Array.isArray(trusted.skills)) throw new Error('Expected skills array');
    const matchedUserSkills = trusted.skills.filter((entry) => isRecord(entry) && entry.name === 'user-skill');
    expect(matchedUserSkills).toHaveLength(1);
    expect(matchedUserSkills[0]).toMatchObject({ scope: 'project', description: 'Project shadow winner' });
    expect(trusted.skills.map((entry) => (isRecord(entry) ? entry.name : null))).toContain('project-skill');

    trust.setPackageEnabled('npm:demo', false);
    const afterDisable = await routes.handleRequest('skills.list', { directory: project });
    if (!isRecord(afterDisable) || !Array.isArray(afterDisable.skills)) throw new Error('Expected skills array');
    expect(afterDisable.skills.map((entry) => (isRecord(entry) ? entry.name : null))).not.toContain('pkg-skill');
  });

  test('lists and switches the built-in subagents plugin without a project', async () => {
    const trust = createProjectTrustRuntime({ dataDir: data });
    const packages = createPackagesCatalogRuntime({ agentDir: agent, trust });
    const catalog = createCatalogResources({ agentDir: agent, dataDir: data, trust, packages });
    const published = vi.fn();
    const routes = createGovernanceRoutes({
      trust,
      packages,
      catalog,
      // SAFETY: this test never dispatches a session-tree method.
      tree: Object.create(null) as SessionTreeRuntime,
      agentDir: agent,
      refreshCatalog: vi.fn(async (): Promise<CatalogRefreshResult> => ({ completed: [], deferred: [], failed: [] })),
      publishCatalogChanged: published,
    });

    const listed = await routes.handleRequest('packages.list', {});
    if (!isRecord(listed) || !Array.isArray(listed.extensions)) throw new Error('The catalog has no extensions');
    expect(listed.extensions.filter((entry) => isRecord(entry) && entry.id === DELEGATION_PLUGIN_ID)).toEqual([
      expect.objectContaining({ enabled: true, activationState: 'enabled' }),
    ]);

    const switched = await routes.handleRequest('packages.setResourceEnabled', {
      id: DELEGATION_PLUGIN_ID,
      scope: 'user',
      enabled: false,
    });
    if (!isRecord(switched) || !Array.isArray(switched.extensions)) throw new Error('The catalog has no extensions');
    expect(switched.extensions.filter((entry) => isRecord(entry) && entry.id === DELEGATION_PLUGIN_ID)).toEqual([
      expect.objectContaining({ enabled: false, activationState: 'disabled' }),
    ]);
    expect(published).not.toHaveBeenCalled();
  });

  test('package mutations publish catalog.changed for their scope', async () => {
    const { routes, published } = routesFor();

    await routes.handleRequest('packages.setEnabled', { source: 'npm:foo', enabled: false });
    expect(published).toHaveBeenLastCalledWith('global', null);
    await routes.handleRequest('packages.setResourceEnabled', { id: TOOL_SEARCH_PLUGIN_ID, scope: 'user', enabled: false });
    expect(published).toHaveBeenLastCalledWith('global', null);
    await routes.handleRequest('packages.setResourceEnabled', { id: 'extension:/me/local.ts', scope: 'user', enabled: false });
    expect(published).toHaveBeenLastCalledWith('global', null);
    await routes.handleRequest('packages.setResourceEnabled', { id: 'extension:/me/local.ts', scope: 'project', directory: project, enabled: false });
    expect(published).toHaveBeenLastCalledWith('project', project);
    await routes.handleRequest('packages.install', { scope: 'project', directory: project, source: 'npm:foo' });
    expect(published).toHaveBeenLastCalledWith('project', project);
    await routes.handleRequest('packages.remove', { scope: 'user', source: 'npm:foo' });
    expect(published).toHaveBeenLastCalledWith('global', null);
    await routes.handleRequest('packages.update', { scope: 'project', directory: project, source: 'npm:foo' });
    expect(published).toHaveBeenLastCalledWith('project', project);
    expect(published).toHaveBeenCalledTimes(7);

    for (const id of [SUBAGENTS_PLUGIN_ID, SUBSESSIONS_PLUGIN_ID]) {
      await routes.handleRequest('packages.setResourceEnabled', { id, scope: 'user', enabled: false });
    }
    expect(published).toHaveBeenCalledTimes(7);
  });

  test('lists agent definitions without a project and saves only into a trusted project', async () => {
    const { routes, trust, refresh, published } = routesFor();
    const listed = await routes.handleRequest('agents.list', {});
    if (!isRecord(listed) || !Array.isArray(listed.definitions)) throw new Error('The snapshot has no definitions');
    expect(listed).toMatchObject({ directory: null, projectTrusted: false, diagnostics: [] });
    expect(listed.definitions.filter((entry) => isRecord(entry) && entry.name === 'worker')).toEqual([
      expect.objectContaining({ source: 'builtin:worker', scope: 'builtin', effective: true }),
    ]);

    const definition = { name: 'auditor', description: 'Audits changes', prompt: 'Audit.' };
    await expect(routes.handleRequest('agents.save', { scope: 'project', directory: project, definition }))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    expect(fs.existsSync(path.join(project, '.agents'))).toBe(false);

    trust.setPiResourceTrust(project, 'granted');
    const saved = await routes.handleRequest('agents.save', { scope: 'project', directory: project, definition });
    expect(saved).toMatchObject({
      definition: { source: 'project:.agents/agents/auditor.md', name: 'auditor', prompt: 'Audit.', effective: true },
      snapshot: { directory: fs.realpathSync(project), projectTrusted: true },
    });
    expect(fs.readFileSync(path.join(project, '.agents', 'agents', 'auditor.md'), 'utf8')).toContain('Audit.');
    // 角色在父会话下一回合生效，保存不重载会话
    expect(refresh).not.toHaveBeenCalled();
    expect(published).toHaveBeenCalledWith('project', fs.realpathSync(project));

    await expect(routes.handleRequest('agents.save', { scope: 'user', definition: { ...definition, name: 'not a slug' } }))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(routes.handleRequest('agents.list', { directory: project })).resolves.toMatchObject({
      directory: fs.realpathSync(project),
      projectTrusted: true,
    });

    const removed = await routes.handleRequest('agents.remove', {
      scope: 'project',
      directory: project,
      sourceName: 'auditor',
      expectedVersion: createHash('sha256').update(fs.readFileSync(path.join(project, '.agents', 'agents', 'auditor.md'))).digest('hex'),
    });
    expect(removed).toMatchObject({ removed: true, snapshot: { directory: fs.realpathSync(project), projectTrusted: true } });
    expect(fs.existsSync(path.join(project, '.agents', 'agents', 'auditor.md'))).toBe(false);
    expect(published).toHaveBeenLastCalledWith('project', fs.realpathSync(project));
    await expect(routes.handleRequest('agents.remove', { scope: 'user', sourceName: 'auditor', expectedVersion: '0'.repeat(64) }))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });

  test('a project save refreshes only that project', async () => {
    const { routes, trust, refresh, published } = routesFor();
    trust.setPiResourceTrust(project, 'granted');
    const saved = await routes.handleRequest('skills.save', {
      mode: 'create',
      scope: 'project',
      directory: project,
      name: 'new-skill',
      content: '---\nname: new-skill\ndescription: New\n---\n\nNew.\n',
    });
    expect(saved).toMatchObject({ document: { id: 'project:.pi/skills/new-skill/SKILL.md' } });
    expect(refresh).toHaveBeenCalledWith('project', fs.realpathSync(project));
    expect(published).toHaveBeenCalledWith('project', fs.realpathSync(project));
  });

  test('a user prompt save refreshes every affected directory', async () => {
    const { routes, refresh } = routesFor();
    const saved = await routes.handleRequest('prompts.save', {
      mode: 'create',
      scope: 'user',
      name: 'explain',
      content: '---\ndescription: Explain\n---\n\nExplain.\n',
    });
    expect(saved).toMatchObject({ document: { id: 'user:prompts/explain.md' } });
    expect(refresh).toHaveBeenCalledWith('global', null);
  });

  test('rejects an unknown skill id and an invalid project remove scope', async () => {
    const { routes } = routesFor();
    await expect(routes.handleRequest('skills.read', { id: 'user:skills/missing/SKILL.md', directory: project }))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(routes.handleRequest('skills.save', {
      mode: 'create',
      scope: 'project',
      name: 'blocked',
      content: 'body',
    })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });

  test('passes the fork directory and title to the tree', async () => {
    const fork = vi.fn(async () => ({ session: { sessionId: 'fork-1' } }));
    // SAFETY: only session.fork is exercised, and the route calls nothing else on the tree.
    const tree = { fork } as SessionTreeRuntime;
    const { routes } = routesFor(tree);

    await expect(routes.handleRequest('session.fork', {
      sessionId: 'source-1',
      entryId: 'entry-1',
      directory: project,
      title: 'Custom direction',
    })).resolves.toEqual({ session: { sessionId: 'fork-1' } });

    expect(fork).toHaveBeenCalledWith('source-1', 'entry-1', {
      directory: project,
      title: 'Custom direction',
    });
  });

  test('publishes MCP status and catalog changes after updating project Pi resource trust', async () => {
    const { routes, published, publishMcpStatus, reloadDirectory } = routesFor();
    const realProject = fs.realpathSync(project);

    const summary = await routes.handleRequest('project.setPiResourceTrust', {
      directory: project,
      trust: 'granted',
    });

    expect(summary).toMatchObject({ directory: realProject, piResourceTrust: 'granted' });
    expect(reloadDirectory).toHaveBeenCalledWith(realProject);
    expect(publishMcpStatus).toHaveBeenCalledWith(realProject);
    expect(published).toHaveBeenCalledWith('project', realProject);
  });
});
