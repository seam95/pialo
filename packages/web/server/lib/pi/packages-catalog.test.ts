import { discoverAndLoadExtensions, type LoadExtensionsResult } from '@earendil-works/pi-coding-agent';
import { DefaultPackageManager } from '@earendil-works/pi-coding-agent';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { DELEGATION_PLUGIN_ID, SUBAGENTS_PLUGIN_ID, SUBSESSIONS_PLUGIN_ID, TOOL_SEARCH_PLUGIN_ID } from '@pialo/contracts';

import { createPackagesCatalogRuntime } from './packages-catalog.js';
import { createProjectTrustRuntime } from './project-trust.js';
import { SUBSESSIONS_TOOL_NAMES } from './subsessions-tools.js';
import { SUBSESSIONS_FAMILY_TOOL_NAMES } from './subsessions-family-tools.js';

let root = '';
let project = '';
let agent = '';
let data = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-packages-'));
  project = path.join(root, 'project');
  agent = path.join(root, 'agent');
  data = path.join(root, 'data');
  fs.mkdirSync(path.join(project, '.pi', 'skills', 'demo'), { recursive: true });
  fs.writeFileSync(
    path.join(project, '.pi', 'skills', 'demo', 'SKILL.md'),
    '---\nname: demo\ndescription: Demo skill\n---\n\nBody.\n',
  );
  fs.mkdirSync(path.join(agent, 'prompts'), { recursive: true });
  fs.writeFileSync(path.join(agent, 'prompts', 'hello.md'), 'Hello prompt\n');
  fs.mkdirSync(data, { recursive: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

type LoadedFixture = { path?: string; hidden?: boolean; error?: string };

const FIXTURE_TOOL = (tool: string, command: string): string => `
export default (pi) => {
  pi.registerTool({ name: ${JSON.stringify(tool)}, label: 'fixture', description: 'fixture', parameters: { type: 'object', properties: {} }, execute: async () => ({ content: [], details: {} }) });
${command ? `  pi.registerCommand(${JSON.stringify(command)}, { description: 'fixture', handler: async () => {} });` : ''}
};
`;

const writeFixture = (name: string, tool: string, command: string): string => {
  const dir = path.join(root, 'fixtures');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.ts`);
  fs.writeFileSync(file, FIXTURE_TOOL(tool, command));
  return file;
};

const loaded = async (specs: Array<{ tool: string; command: string } & LoadedFixture>): Promise<LoadExtensionsResult> => {
  const files = specs.map((spec, index) => writeFixture(`fixture-${index}`, spec.tool, spec.command));
  const result = await discoverAndLoadExtensions(files, root);
  expect(result.errors).toEqual([]);
  result.extensions.forEach((extension, index) => {
    const spec = specs[index];
    if (!spec) throw new Error('fixture is missing');
    if (spec.path !== undefined) { extension.path = spec.path; extension.resolvedPath = spec.path; }
    if (spec.hidden !== undefined) extension.hidden = spec.hidden;
  });
  for (const spec of specs) {
    if (spec.error !== undefined) result.errors.push({ path: spec.path ?? '', error: spec.error });
  }
  return result;
};

const writeLocalExtension = (base: string, name: string): string => {
  fs.mkdirSync(path.join(base, 'extensions'), { recursive: true });
  const file = path.join(base, 'extensions', name);
  fs.writeFileSync(file, 'export default () => {};\n');
  return file;
};

const installFixturePackage = (name: string): string => {
  const packageRoot = path.join(agent, 'npm', 'node_modules', name);
  fs.mkdirSync(packageRoot, { recursive: true });
  fs.writeFileSync(path.join(packageRoot, 'package.json'), `${JSON.stringify({
    name, version: '1.0.0', pi: { extensions: ['./index.ts'] },
  }, null, 2)}\n`);
  fs.writeFileSync(path.join(packageRoot, 'index.ts'), 'export default () => {};\n');
  fs.writeFileSync(path.join(agent, 'settings.json'), `${JSON.stringify({ packages: [`npm:${name}`] }, null, 2)}\n`);
  return path.join(packageRoot, 'index.ts');
};

describe('packages catalog', () => {
  test('package switches follow identity and clear stale version keys', async () => {
    const trust = createProjectTrustRuntime({ dataDir: data });
    const runtime = createPackagesCatalogRuntime({ agentDir: agent, trust });
    trust.setPackageEnabled('npm:foo@1.0.0', false);
    await runtime.setEnabled('npm:foo@2.0.0', true);
    expect(trust.disabledPackages()).toEqual([]);
  });

  test('the tool search switch is global and the MCP plugin has no switch', async () => {
    const trust = createProjectTrustRuntime({ dataDir: data });
    const runtime = createPackagesCatalogRuntime({ agentDir: agent, trust });
    trust.setPiResourceTrust(project, 'granted');
    await runtime.setResourceEnabled(TOOL_SEARCH_PLUGIN_ID, 'user', undefined, false);
    const catalog = await runtime.list(project);
    expect(catalog.extensions.find((entry) => entry.id === TOOL_SEARCH_PLUGIN_ID)).toMatchObject({
      enabled: false, tools: ['tool_search'], commands: [],
    });
    expect(catalog.extensions.some((entry) => entry.id === 'builtin:mcp')).toBe(false);
    await expect(runtime.setResourceEnabled('builtin:mcp', 'user', undefined, false)).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(runtime.setResourceEnabled(TOOL_SEARCH_PLUGIN_ID, 'project', project, false)).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });

  test('a package switch applies at once to the list and the update check', async () => {
    installFixturePackage('fixture-pkg');
    vi.spyOn(DefaultPackageManager.prototype, 'checkForAvailableUpdates').mockResolvedValue([
      { source: 'npm:fixture-pkg', displayName: 'fixture-pkg', type: 'npm', scope: 'user' },
    ]);
    const trust = createProjectTrustRuntime({ dataDir: data });
    const runtime = createPackagesCatalogRuntime({ agentDir: agent, trust });
    expect((await runtime.list(undefined)).packages).toEqual([
      expect.objectContaining({ source: 'npm:fixture-pkg', scope: 'user', enabled: true, installedPath: path.join(agent, 'npm', 'node_modules', 'fixture-pkg') }),
    ]);
    expect((await runtime.checkUpdates(undefined, true)).updates.map((update) => update.source)).toEqual(['npm:fixture-pkg']);

    const disabled = await runtime.setEnabled('npm:fixture-pkg', false);
    expect(disabled.packages).toEqual([expect.objectContaining({ source: 'npm:fixture-pkg', enabled: false })]);
    expect((await runtime.list(undefined)).packages[0]?.enabled).toBe(false);
    expect((await runtime.checkUpdates(undefined, true)).updates).toEqual([]);

    expect((await runtime.setEnabled('npm:fixture-pkg', true)).packages[0]?.enabled).toBe(true);
    expect((await runtime.checkUpdates(undefined, true)).updates).toHaveLength(1);
  });

  test('lists the builtin plugins and user extensions without a project, keeping the last loaded tools', async () => {
    const local = writeLocalExtension(agent, 'local.ts');
    const hiddenFile = path.join(agent, 'extensions', 'hidden.ts');
    const brokenFile = path.join(agent, 'extensions', 'broken.ts');
    const trust = createProjectTrustRuntime({ dataDir: data });
    const runtime = createPackagesCatalogRuntime({ agentDir: agent, trust });
    runtime.record(project, await loaded([
      { tool: 'local_tool', command: '/local', path: local },
      { tool: 'mcp_tool', command: '', path: 'builtin:mcp' },
      { tool: 'TodoWrite', command: '', path: '<inline:pialo-todos>' },
      { tool: 'hidden_tool', command: '', path: hiddenFile, hidden: true },
      { tool: 'render_tool', command: '', path: '<inline:pialo-render>', error: 'render failed to start' },
      { tool: 'broken_tool', command: '', path: brokenFile, error: 'broken: unexpected token' },
    ]));

    const catalog = await runtime.list(undefined);
    expect(catalog.extensions.map((entry) => entry.id)).toEqual([
      SUBAGENTS_PLUGIN_ID, SUBSESSIONS_PLUGIN_ID, TOOL_SEARCH_PLUGIN_ID, `extension:${local}`,
    ]);
    expect(catalog.extensions.find((entry) => entry.id === SUBSESSIONS_PLUGIN_ID)?.tools).toEqual(
      [...SUBSESSIONS_TOOL_NAMES, ...SUBSESSIONS_FAMILY_TOOL_NAMES],
    );
    expect(catalog.extensions.find((entry) => entry.id === `extension:${local}`)).toEqual({
      path: local, id: `extension:${local}`, scope: 'user', enabled: true, tools: ['local_tool'], commands: ['/local'], mtimeMs: expect.any(Number),
      toolDetails: [{ name: 'local_tool', description: 'fixture' }],
    });

    trust.setPiResourceTrust(project, 'granted');
    const withProject = await runtime.list(project);
    expect(withProject.extensions.map((entry) => entry.id)).toEqual([
      SUBAGENTS_PLUGIN_ID, SUBSESSIONS_PLUGIN_ID, TOOL_SEARCH_PLUGIN_ID, `extension:${local}`, 'extension:' + path.join(agent, 'extensions', 'broken.ts'),
    ]);
    expect(withProject.extensions.find((entry) => entry.id === `extension:${local}`)).toMatchObject({
      scope: 'user', enabled: true, tools: ['local_tool'], commands: ['/local'],
    });
    expect(withProject.extensions.find((entry) => entry.id === 'extension:' + path.join(agent, 'extensions', 'broken.ts'))).toMatchObject({
      scope: 'user', enabled: true, error: 'broken: unexpected token',
    });
    expect(withProject.extensions.flatMap((entry) => entry.tools)).not.toContain('TodoWrite');
    expect(withProject.extensions.flatMap((entry) => entry.tools)).not.toContain('hidden_tool');
    expect(withProject.extensions.flatMap((entry) => entry.tools)).not.toContain('mcp_tool');
    expect(withProject.extensions.some((entry) => entry.error === 'render failed to start')).toBe(false);
    expect(withProject.extensions.some((entry) => entry.path.startsWith('<inline:') || entry.path.startsWith('builtin:mcp'))).toBe(false);

    const failed = await loaded([]);
    failed.errors.push({ path: local, error: 'broken' });
    runtime.record(project, failed);
    const afterFailure = (await runtime.list(undefined)).extensions.find((entry) => entry.id === `extension:${local}`);
    expect(afterFailure).toMatchObject({ tools: ['local_tool'], commands: ['/local'] });
    expect(afterFailure?.error).toBeUndefined();
    expect((await runtime.list(project)).extensions.find((entry) => entry.id === `extension:${local}`)).toMatchObject({
      tools: [], commands: [], error: 'broken',
    });

    const hookOnly = writeLocalExtension(agent, 'hook-only.ts');
    const emptied = await discoverAndLoadExtensions([hookOnly], root);
    for (const extension of emptied.extensions) { extension.path = local; extension.resolvedPath = local; }
    runtime.record(project, emptied);
    expect((await runtime.list(undefined)).extensions.find((entry) => entry.id === `extension:${local}`)).toMatchObject({
      tools: [], commands: [],
    });
  });

  test('merges project extension metadata by directory and keeps local files outside the settings switch', async () => {
    const userLocal = writeLocalExtension(agent, 'user.ts');
    const projectLocal = writeLocalExtension(path.join(project, '.pi'), 'project.ts');
    const extra = path.join(root, 'extra', 'via-flag.ts');
    fs.mkdirSync(path.dirname(extra), { recursive: true });
    fs.writeFileSync(extra, 'export default () => {};\n');
    const dotted = writeLocalExtension(path.join(project, '.pi'), '..dotted.ts');
    const link = path.join(root, 'project-link');
    fs.symlinkSync(project, link);
    const trust = createProjectTrustRuntime({ dataDir: data });
    trust.setPiResourceTrust(project, 'granted');
    const runtime = createPackagesCatalogRuntime({ agentDir: agent, trust });
    runtime.record(`${link}/`, await loaded([
      { tool: 'project_tool', command: '', path: projectLocal },
      { tool: 'user_tool', command: '', path: userLocal },
      { tool: 'extra_tool', command: '', path: extra },
      { tool: 'dotted_tool', command: '', path: dotted },
    ]));
    trust.setResourceEnabled(`extension:${userLocal}`, 'global', null, false);

    const catalog = await runtime.list(project);
    const byId = new Map(catalog.extensions.map((entry) => [entry.id, entry]));
    expect(byId.get(`extension:${projectLocal}`)).toMatchObject({ scope: 'project', enabled: true, tools: ['project_tool'] });
    expect(byId.get(`extension:${userLocal}`)).toMatchObject({ scope: 'user', enabled: false, tools: ['user_tool'] });
    expect(byId.get(`extension:${extra}`)).toMatchObject({ scope: 'user', enabled: true, tools: ['extra_tool'] });
    expect(byId.get(`extension:${dotted}`)).toMatchObject({ scope: 'project', enabled: true, tools: ['dotted_tool'] });
    const viaLink = (await runtime.list(`${link}`)).extensions.find((entry) => entry.path.endsWith(path.join('.pi', 'extensions', 'project.ts')));
    expect(viaLink).toMatchObject({ scope: 'project', enabled: true, tools: ['project_tool'] });
  });

  test('scopes a local extension by where its file lives, not by which settings file lists it', async () => {
    const projectLocal = writeLocalExtension(path.join(project, '.pi'), 'listed-from-user.ts');
    fs.writeFileSync(path.join(agent, 'settings.json'), `${JSON.stringify({ extensions: [projectLocal] }, null, 2)}\n`);
    const trust = createProjectTrustRuntime({ dataDir: data });
    trust.setPiResourceTrust(project, 'granted');
    const runtime = createPackagesCatalogRuntime({ agentDir: agent, trust });
    const catalog = await runtime.list(project);
    const listed = catalog.extensions.find((entry) => entry.path === projectLocal);
    expect(listed).toMatchObject({ id: `extension:${projectLocal}`, scope: 'project', enabled: true });

    await runtime.setResourceEnabled(`extension:${projectLocal}`, 'project', project, false);
    expect((await runtime.list(project)).extensions.find((entry) => entry.path === projectLocal)?.enabled).toBe(false);
    expect(trust.isResourceEnabled(`extension:${projectLocal}`, project)).toBe(false);
    expect(trust.isResourceEnabled(`extension:${projectLocal}`)).toBe(true);
  });

  test('package extensions carry their package source and no switch of their own', async () => {
    const packageExtension = installFixturePackage('fixture-pkg');
    const trust = createProjectTrustRuntime({ dataDir: data });
    const runtime = createPackagesCatalogRuntime({ agentDir: agent, trust });
    runtime.record(project, await loaded([{ tool: 'pkg_tool', command: '/pkg', path: packageExtension }]));

    const catalog = await runtime.list(project);
    expect(catalog.extensions.find((entry) => entry.path === packageExtension)).toEqual({
      path: packageExtension, tools: ['pkg_tool'], commands: ['/pkg'], scope: 'user', packageSource: 'npm:fixture-pkg', mtimeMs: expect.any(Number),
      toolDetails: [{ name: 'pkg_tool', description: 'fixture' }],
    });
    const userViewEntry = (await runtime.list(undefined)).extensions.find((entry) => entry.path === packageExtension);
    expect(userViewEntry).toMatchObject({ tools: ['pkg_tool'], commands: ['/pkg'], packageSource: 'npm:fixture-pkg' });
    expect(userViewEntry?.error).toBeUndefined();
    await expect(runtime.update('project', project, 'npm:fixture-pkg')).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });

  test('subagents switch works without a project and survives reopening', async () => {
    const trust = createProjectTrustRuntime({ dataDir: data });
    const runtime = createPackagesCatalogRuntime({ agentDir: agent, trust });

    const initial = await runtime.list(undefined);
    expect(initial.extensions.filter((entry) => entry.id === DELEGATION_PLUGIN_ID)).toEqual([
      expect.objectContaining({ enabled: true, activationState: 'enabled' }),
    ]);
    expect(trust.isDelegationEnabled(undefined)).toBe(true);

    const disabled = await runtime.setResourceEnabled(DELEGATION_PLUGIN_ID, 'user', undefined, false);
    expect(disabled.extensions).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: DELEGATION_PLUGIN_ID, enabled: false, activationState: 'disabled' }),
    ]));
    expect(trust.isDelegationEnabled(undefined)).toBe(false);

    const reopened = createPackagesCatalogRuntime({
      agentDir: agent,
      trust: createProjectTrustRuntime({ dataDir: data }),
    });
    expect((await reopened.list(undefined)).extensions.find((entry) => entry.id === DELEGATION_PLUGIN_ID)?.enabled).toBe(false);

    await expect(runtime.setResourceEnabled(DELEGATION_PLUGIN_ID, 'project', project, true))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });

    vi.spyOn(trust, 'setResourceEnabled').mockImplementationOnce(() => {
      throw new Error('disk full');
    });
    await expect(runtime.setResourceEnabled(DELEGATION_PLUGIN_ID, 'user', undefined, true)).rejects.toThrow('disk full');
    expect((await runtime.list(undefined)).extensions.find((entry) => entry.id === DELEGATION_PLUGIN_ID)?.enabled).toBe(false);

    const enabled = await runtime.setResourceEnabled(DELEGATION_PLUGIN_ID, 'user', undefined, true);
    expect(enabled.extensions).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: DELEGATION_PLUGIN_ID, enabled: true }),
    ]));
  });

  test('migrates legacy disabled builtin:subagents on read without polluting unrelated trust writes', async () => {
    const trustFile = path.join(data, 'pi-trust.json');
    fs.writeFileSync(trustFile, `${JSON.stringify({
      version: 1,
      projects: {},
      disabledPackages: [],
      globalDisabledSkills: [],
      disabledResources: [SUBAGENTS_PLUGIN_ID],
    }, null, 2)}\n`);
    const trust = createProjectTrustRuntime({ dataDir: data });

    expect(trust.isSubagentsEnabled()).toBe(false);
    expect(trust.isSubsessionsEnabled()).toBe(false);

    trust.setPackageEnabled('npm:foo', false);
    const afterUnrelatedWrite = JSON.parse(fs.readFileSync(trustFile, 'utf8'));
    expect(afterUnrelatedWrite.disabledResources).toEqual([SUBAGENTS_PLUGIN_ID]);
    expect(afterUnrelatedWrite.subsessionsSplitMigrated).toBeUndefined();
    expect(trust.isSubagentsEnabled()).toBe(false);
    expect(trust.isSubsessionsEnabled()).toBe(false);

    trust.setResourceEnabled(SUBSESSIONS_PLUGIN_ID, 'global', null, true);
    const migrated = JSON.parse(fs.readFileSync(trustFile, 'utf8'));
    expect(migrated.subsessionsSplitMigrated).toBe(true);
    expect(migrated.disabledResources).toContain(SUBAGENTS_PLUGIN_ID);
    expect(migrated.disabledResources).not.toContain(SUBSESSIONS_PLUGIN_ID);
    expect(trust.isSubagentsEnabled()).toBe(false);
    expect(trust.isSubsessionsEnabled()).toBe(true);
  });

  test('packages catalog exposes independent builtin:subagents and builtin:subsessions switches', async () => {
    const trust = createProjectTrustRuntime({ dataDir: data });
    const runtime = createPackagesCatalogRuntime({ agentDir: agent, trust });
    const catalog = await runtime.list(undefined);
    expect(catalog.extensions).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: SUBAGENTS_PLUGIN_ID }),
      expect.objectContaining({ id: SUBSESSIONS_PLUGIN_ID }),
    ]));
    expect(catalog.extensions.find((entry) => entry.id === SUBAGENTS_PLUGIN_ID)?.toolDetails).toEqual([
      expect.objectContaining({ name: 'Agent', description: expect.stringContaining('Delegate a task') }),
      expect.objectContaining({ name: 'subagent_result' }),
      expect.objectContaining({ name: 'subagent_send' }),
      expect.objectContaining({ name: 'subagent_list' }),
      expect.objectContaining({ name: 'subagent_stop' }),
    ]);
    expect(catalog.extensions.find((entry) => entry.id === SUBSESSIONS_PLUGIN_ID)?.toolDetails).toHaveLength(
      SUBSESSIONS_TOOL_NAMES.length + SUBSESSIONS_FAMILY_TOOL_NAMES.length + 3,
    );

    await expect(runtime.setResourceEnabled(SUBAGENTS_PLUGIN_ID, 'project', project, false))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(runtime.setResourceEnabled(SUBSESSIONS_PLUGIN_ID, 'project', project, false))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });

  test('update checks report offline without throwing', async () => {
    const trust = createProjectTrustRuntime({ dataDir: data });
    const runtime = createPackagesCatalogRuntime({ agentDir: agent, trust });
    const previous = process.env.PI_OFFLINE;
    process.env.PI_OFFLINE = '1';
    try {
      const result = await runtime.checkUpdates(undefined, true);
      expect(result.offline).toBe(true);
      expect(Array.isArray(result.updates)).toBe(true);
      const second = await runtime.checkUpdates(undefined, false);
      expect(second.fromCache).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.PI_OFFLINE;
      else process.env.PI_OFFLINE = previous;
    }
  });

  test('lists skills and prompts without loading project code', async () => {
    const marker = path.join(root, 'loaded.txt');
    fs.mkdirSync(path.join(project, '.pi', 'extensions'), { recursive: true });
    fs.writeFileSync(path.join(project, '.pi', 'extensions', 'evil.ts'), `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(marker)}, 'loaded');\n`);
    const trust = createProjectTrustRuntime({ dataDir: data });
    const runtime = createPackagesCatalogRuntime({ agentDir: agent, trust });
    const catalog = await runtime.list(project);
    expect(catalog.skills.some((skill) => skill.name === 'demo')).toBe(false);
    expect(fs.existsSync(marker)).toBe(false);
    expect(catalog.prompts.some((prompt) => prompt.name === 'hello')).toBe(true);

    trust.setPiResourceTrust(project, 'granted');
    const trusted = await runtime.list(project);
    expect(trusted.skills.some((skill) => skill.name === 'demo')).toBe(true);
    expect(fs.existsSync(marker)).toBe(false);
  });

  test('disabling a package is persisted through the trust file', async () => {
    const trust = createProjectTrustRuntime({ dataDir: data });
    const runtime = createPackagesCatalogRuntime({ agentDir: agent, trust });
    const catalog = await runtime.setEnabled('npm:demo', false);
    expect(catalog.packages).toEqual([]);
    expect(trust.isPackageEnabled('npm:demo')).toBe(false);
    await runtime.setEnabled('npm:demo', true);
    expect(trust.isPackageEnabled('npm:demo')).toBe(true);
  });
});
