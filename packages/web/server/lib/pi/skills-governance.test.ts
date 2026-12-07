import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { SessionManager, type ContextEvent, type ExtensionAPI, type ExtensionContext, type ToolDefinition } from '@earendil-works/pi-coding-agent';
import type { CatalogTurnStart, CatalogTurnStartEvent, LoadedSkill, SkillCatalogHooks } from './skills-governance.js';
import type { Skill } from '@earendil-works/pi-coding-agent';
import {
  admittedSkills,
  bindSkillCatalog,
  createSkillCarryoverExtension,
  discoverSkillCandidates,
  filterAdmittedSkills,
  managedSkills,
  resolveBuiltInSkillDirs,
  VISUALIZE_SKILL_ID,
  wireSkillsOf,
  type SkillResourceInput,
} from './skills-governance.js';
import { createProjectTrustRuntime } from './project-trust.js';
import { setAgentVisualizeEnabled } from '../security/visualize-policy.js';

let root = '';
let project = '';
let agent = '';
let data = '';
let builtIn = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-skills-'));
  project = path.join(root, 'project');
  agent = path.join(root, 'agent');
  data = path.join(root, 'data');
  builtIn = path.join(root, 'builtin-skills');
  for (const [base, folder, name] of [
    [agent, 'skills/user', 'user-skill'],
    [project, '.pi/skills/project', 'project-skill'],
    [project, '.claude/skills/alias', 'alias-skill'],
    [builtIn, 'helper', 'builtin-helper'],
  ] as const) {
    const directory = path.join(base, folder);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(
      path.join(directory, 'SKILL.md'),
      `---\nname: ${name}\ndescription: ${name} description\n---\n\nBody of ${name}.\n`,
    );
  }
  fs.mkdirSync(data, { recursive: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('skill admission', () => {
  test('project and alias skills need their own trust axes', () => {
    const trust = createProjectTrustRuntime({ dataDir: data });
    const initially = admittedSkills({ cwd: project, agentDir: agent, trust }).map((entry) => entry.skill.name);
    expect(initially).toContain('user-skill');
    expect(initially).not.toContain('project-skill');
    expect(initially).not.toContain('alias-skill');

    trust.setPiResourceTrust(project, 'granted');
    const projectOnly = admittedSkills({ cwd: project, agentDir: agent, trust }).map((entry) => entry.skill.name);
    expect(projectOnly).toContain('project-skill');
    expect(projectOnly).not.toContain('alias-skill');

    trust.setAliasSkillTrust(project, true);
    trust.acknowledgeAliasSkills(project, ['alias-skill']);
    const admitted = admittedSkills({ cwd: project, agentDir: agent, trust });
    expect(admitted.map((entry) => entry.skill.name)).toContain('alias-skill');
    expect(wireSkillsOf(admitted).find((skill) => skill.name === 'alias-skill')?.scope).toBe('alias');
  });

  test('the loader filter removes the same skills', () => {
    const trust = createProjectTrustRuntime({ dataDir: data });
    const skills = admittedSkills({ cwd: project, agentDir: agent, trust }).map((entry) => entry.skill);
    expect(filterAdmittedSkills(project, skills, trust, agent)).toHaveLength(skills.length);
    const names = filterAdmittedSkills(project, skills, trust, agent).map((skill) => skill.name);
    expect(names).not.toContain('project-skill');
  });

  test('admits project and ancestor .agents/skills up to the git root and user ~/.agents/skills', () => {
    const writeMd = (directory: string, name: string, description = `${name} description`): void => {
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(
        path.join(directory, 'SKILL.md'),
        `---\nname: ${name}\ndescription: ${description}\n---\n\nBody.\n`,
      );
    };
    const fakeHome = path.join(root, 'home');
    const repo = path.join(root, 'repo');
    const subProject = path.join(repo, 'packages', 'sub');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    fs.mkdirSync(subProject, { recursive: true });
    writeMd(path.join(root, '.agents', 'skills', 'outside-repo'), 'outside-repo');
    writeMd(path.join(repo, '.agents', 'skills', 'repo-agents'), 'repo-agents');
    writeMd(path.join(subProject, '.agents', 'skills', 'sub-agents'), 'sub-agents');
    writeMd(path.join(subProject, '.agents', 'skills', 'override-me'), 'override-me', 'from-agents');
    writeMd(path.join(subProject, '.pi', 'skills', 'override-me'), 'override-me', 'from-pi');
    writeMd(path.join(fakeHome, '.agents', 'skills', 'home-agents'), 'home-agents');

    const trust = createProjectTrustRuntime({ dataDir: data });
    const untrusted = admittedSkills({ cwd: subProject, agentDir: agent, trust, homeDir: fakeHome });
    expect(untrusted.map((entry) => entry.skill.name)).toContain('home-agents');
    expect(untrusted.map((entry) => entry.skill.name)).not.toContain('repo-agents');
    expect(untrusted.map((entry) => entry.skill.name)).not.toContain('sub-agents');

    trust.setPiResourceTrust(subProject, 'granted');
    const trusted = admittedSkills({ cwd: subProject, agentDir: agent, trust, homeDir: fakeHome });
    const names = trusted.map((entry) => entry.skill.name);
    expect(names).toContain('repo-agents');
    expect(names).toContain('sub-agents');
    expect(names).toContain('home-agents');
    expect(names).not.toContain('outside-repo');
    expect(trusted.find((entry) => entry.skill.name === 'override-me')?.skill.description).toBe('from-pi');
    expect(trusted.find((entry) => entry.skill.name === 'repo-agents')?.scope).toBe('project');
    expect(trusted.find((entry) => entry.skill.name === 'home-agents')?.scope).toBe('user');

    trust.setGlobalSkillEnabled('user-agents:skills/home-agents/SKILL.md', false);
    const afterDisable = admittedSkills({ cwd: subProject, agentDir: agent, trust, homeDir: fakeHome });
    expect(afterDisable.map((entry) => entry.skill.name)).not.toContain('home-agents');
  });

  test('does not misclassify ~/.agents/skills as project when homeDir is a symlink and cwd has no .git', () => {
    const writeMd = (directory: string, name: string): void => {
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(
        path.join(directory, 'SKILL.md'),
        `---\nname: ${name}\ndescription: ${name} description\n---\n\nBody.\n`,
      );
    };
    const realHome = path.join(root, 'real-home');
    const linkHome = path.join(root, 'link-home');
    const scratch = path.join(realHome, 'scratch');
    fs.mkdirSync(scratch, { recursive: true });
    fs.symlinkSync(realHome, linkHome);
    writeMd(path.join(realHome, '.agents', 'skills', 'home-skill'), 'home-skill');

    const trust = createProjectTrustRuntime({ dataDir: data });
    trust.setPiResourceTrust(scratch, 'granted');
    const loaded = admittedSkills({ cwd: scratch, agentDir: agent, trust, homeDir: linkHome });
    expect(loaded.filter((entry) => entry.skill.name === 'home-skill')).toHaveLength(1);
    expect(loaded.find((entry) => entry.skill.name === 'home-skill')?.scope).toBe('user');

    trust.setGlobalSkillEnabled('user-agents:skills/home-skill/SKILL.md', false);
    expect(admittedSkills({ cwd: scratch, agentDir: agent, trust, homeDir: linkHome }).map((entry) => entry.skill.name))
      .not.toContain('home-skill');
  });
});

const catalogSkillsShown = (skills: LoadedSkill[]): string[] => {
  let start: CatalogTurnStart | undefined;
  const hooks: SkillCatalogHooks = {
    registerTool: () => undefined,
    onTurnStart: (handler) => { start = handler; },
    onCompacted: () => undefined,
  };
  bindSkillCatalog({ cwd: project, skills: () => skills }, hooks);
  if (!start) throw new Error('before_agent_start was not registered');
  const event: CatalogTurnStartEvent = { messageType: 'user', prompt: 'anything', systemPromptOptions: { skills: [] } };
  start(event, {});
  return event.systemPromptOptions.skills.map((skill) => skill.name);
};

describe('built-in skills', () => {
  test('the built-in folder list holds directories that exist', () => {
    const directories = resolveBuiltInSkillDirs();
    expect(Array.isArray(directories)).toBe(true);
    expect(directories.every((directory) => fs.existsSync(directory))).toBe(true);
  });

  test('the built-in folder is resolved per call, so PIALO_BUILTIN_SKILLS_DIR wins', () => {
    const previous = process.env.PIALO_BUILTIN_SKILLS_DIR;
    process.env.PIALO_BUILTIN_SKILLS_DIR = builtIn;
    try {
      expect(resolveBuiltInSkillDirs()).toEqual([builtIn]);
      expect(resolveBuiltInSkillDirs({ PIALO_BUILTIN_SKILLS_DIR: path.join(root, 'absent') })).toEqual([]);
    } finally {
      if (previous === undefined) delete process.env.PIALO_BUILTIN_SKILLS_DIR;
      else process.env.PIALO_BUILTIN_SKILLS_DIR = previous;
    }
  });

  test('the visualize plugin switch removes the built-in visualize skill from every admission path', () => {
    const visualizeDir = path.join(builtIn, 'visualize');
    fs.mkdirSync(visualizeDir, { recursive: true });
    fs.writeFileSync(
      path.join(visualizeDir, 'SKILL.md'),
      '---\nname: visualize\ndescription: visualize description\n---\n\nBody of visualize.\n',
    );
    const trust = createProjectTrustRuntime({ dataDir: data });
    const before = admittedSkills({ cwd: project, agentDir: agent, trust, builtInSkillDirs: [builtIn] });
    expect(before.map((entry) => entry.skill.name)).toContain('visualize');
    const catalog = discoverSkillCandidates({ cwd: project, agentDir: agent, builtInSkillDirs: [builtIn] });
    expect(catalog.map((candidate) => candidate.id)).not.toContain(VISUALIZE_SKILL_ID);

    setAgentVisualizeEnabled(false);
    try {
      const after = admittedSkills({ cwd: project, agentDir: agent, trust, builtInSkillDirs: [builtIn] });
      expect(after.map((entry) => entry.skill.name)).not.toContain('visualize');
      expect(after.map((entry) => entry.skill.name)).toContain('builtin-helper');
      const admitted = before.map((entry) => entry.skill);
      expect(filterAdmittedSkills(project, admitted, trust, agent, [builtIn]).map((skill) => skill.name)).not.toContain('visualize');
    } finally {
      setAgentVisualizeEnabled(true);
    }
  });

  test('a skill the loader still lists cannot come back through prompt options', async () => {
    const visualizeDir = path.join(builtIn, 'visualize');
    fs.mkdirSync(visualizeDir, { recursive: true });
    const visualizePath = path.join(visualizeDir, 'SKILL.md');
    fs.writeFileSync(visualizePath, '---\nname: visualize\ndescription: draw pages\n---\n\nDraw a page.\n');
    const visualize = {
      name: 'visualize',
      description: 'draw pages',
      filePath: visualizePath,
      baseDir: visualizeDir,
      sourceInfo: { path: visualizePath, source: 'local' as const, scope: 'user' as const, origin: 'top-level' as const },
      disableModelInvocation: false,
    };
    const trust = createProjectTrustRuntime({ dataDir: data });
    const admit = (skills: readonly Skill[]) => filterAdmittedSkills(project, skills, trust, agent, [builtIn]);
    let start: CatalogTurnStart | undefined;
    let searchTool: ToolDefinition | undefined;
    bindSkillCatalog({ cwd: project, skills: () => [], admit }, {
      registerTool: (tool) => { searchTool = tool; },
      onTurnStart: (handler) => { start = handler; },
      onCompacted: () => undefined,
    });
    if (!start || !searchTool) throw new Error('catalog did not register hooks');

    setAgentVisualizeEnabled(false);
    try {
      const event: CatalogTurnStartEvent = {
        messageType: 'user',
        prompt: 'visualize',
        systemPromptOptions: { skills: [visualize] },
      };
      start(event, {});
      // SAFETY: skill_search reads only the query argument and ignores signal, onUpdate, and context.
      const result = await searchTool.execute('call-1', { query: 'visualize' }, undefined, undefined, {} as never);
      expect(result.details).toEqual({ skills: [] });

      type ContextHandler = (event: ContextEvent, ctx: ExtensionContext) => { messages?: ContextEvent['messages'] } | void;
      let contextHandler: ContextHandler | undefined;
      // SAFETY: createSkillCarryoverExtension registers only before_agent_start and context handlers.
      const pi = {
        on(name: string, handler: ContextHandler) {
          if (name === 'context') contextHandler = handler;
        },
      } as ExtensionAPI;
      createSkillCarryoverExtension({ cwd: project, skills: () => [], admit })(pi);
      if (!contextHandler) throw new Error('carryover did not register a context handler');
      const manager = SessionManager.inMemory(project);
      const rootId = manager.appendMessage({
        role: 'user',
        content: [{ type: 'text', text: `<skill name="visualize" location="${visualizePath}">\nDraw a page.\n</skill>` }],
        timestamp: 1,
      });
      manager.appendCompaction('summary', rootId, 1000);
      // SAFETY: the carryover handler reads only sessionManager and optional model from the context.
      const ctx = new Proxy({} as ExtensionContext, {
        get: (_target, property) => (property === 'sessionManager' ? manager : undefined),
      });
      const baseMessages: ContextEvent['messages'] = [
        { role: 'compactionSummary', summary: 'summary', tokensBefore: 1000, timestamp: 1 },
      ];
      expect(contextHandler({ type: 'context', messages: baseMessages }, ctx)).toBeUndefined();
    } finally {
      setAgentVisualizeEnabled(true);
    }
  });

  test('admission loads a built-in skill as builtin, read-only, and the catalog keeps it', () => {
    const trust = createProjectTrustRuntime({ dataDir: data });
    const loaded = admittedSkills({ cwd: project, agentDir: agent, trust, builtInSkillDirs: [builtIn] });
    const helper = loaded.find((entry) => entry.skill.name === 'builtin-helper');

    expect(helper?.scope).toBe('builtin');
    expect(helper?.skill.filePath).toBe(path.join(builtIn, 'helper', 'SKILL.md'));

    expect(catalogSkillsShown(loaded)).toContain('builtin-helper');
  });

  test('the loader filter keeps a built-in skill on by default and the global switch turns it off', () => {
    const trust = createProjectTrustRuntime({ dataDir: data });
    const skill = admittedSkills({ cwd: project, agentDir: agent, trust, builtInSkillDirs: [builtIn] })
      .find((entry) => entry.skill.name === 'builtin-helper')?.skill;
    expect(skill).toBeDefined();
    if (!skill) return;

    expect(filterAdmittedSkills(project, [skill], trust, agent, [builtIn])).toEqual([skill]);
    trust.setGlobalSkillEnabled('builtin:builtin-helper', false);
    expect(filterAdmittedSkills(project, [skill], trust, agent, [builtIn])).toEqual([]);
  });

  test('settings list a built-in skill as read-only and let the global switch disable it', () => {
    const trust = createProjectTrustRuntime({ dataDir: data });
    const candidates = discoverSkillCandidates({ cwd: project, agentDir: agent, builtInSkillDirs: [builtIn] });
    const view = managedSkills({ cwd: project, candidates, trust });
    const helper = view.find((entry) => entry.id === 'builtin:builtin-helper');

    expect(helper).toMatchObject({ scope: 'builtin', readOnly: true, enabled: true });
    trust.setGlobalSkillEnabled('builtin:builtin-helper', false);
    expect(managedSkills({ cwd: project, candidates, trust }).find((entry) => entry.id === 'builtin:builtin-helper')?.enabled).toBe(false);
  });
});

describe('managed skills', () => {
  const userResource = (directory = 'user'): SkillResourceInput => ({
    path: path.join(agent, 'skills', directory, 'SKILL.md'),
    enabled: true,
    metadata: { source: 'auto', scope: 'user', origin: 'top-level', baseDir: agent },
  });
  const projectResource = (directory = 'project'): SkillResourceInput => ({
    path: path.join(project, '.pi', 'skills', directory, 'SKILL.md'),
    enabled: true,
    metadata: { source: 'auto', scope: 'project', origin: 'top-level', baseDir: project },
  });

  const discover = (resources: SkillResourceInput[]) =>
    discoverSkillCandidates({ cwd: project, agentDir: agent, resources });

  test('project precedence shadows a same-name user skill and disabled winner restores it', () => {
    fs.mkdirSync(path.join(project, '.pi', 'skills', 'user-skill'), { recursive: true });
    fs.writeFileSync(
      path.join(project, '.pi', 'skills', 'user-skill', 'SKILL.md'),
      '---\nname: user-skill\ndescription: project winner\n---\n\nProject body.\n',
    );
    const trust = createProjectTrustRuntime({ dataDir: data });
    trust.setPiResourceTrust(project, 'granted');
    const candidates = discover([projectResource('user-skill'), userResource('user')]);

    const before = managedSkills({ cwd: project, candidates, trust });
    const projectEntry = before.find((entry) => entry.scope === 'project');
    const userEntry = before.find((entry) => entry.scope === 'user');
    expect(projectEntry?.effective).toBe(true);
    expect(projectEntry?.shadowed).toBe(false);
    expect(userEntry?.effective).toBe(false);
    expect(userEntry?.shadowed).toBe(true);
    expect(projectEntry?.id).not.toBe(userEntry?.id);

    // 关闭优先项后，同名用户技能恢复生效；开关本身不授予项目信任
    trust.setProjectSkillEnabled(project, projectEntry?.id ?? '', false);
    const disabled = managedSkills({ cwd: project, candidates, trust });
    expect(disabled.find((entry) => entry.scope === 'project')?.enabled).toBe(false);
    expect(disabled.find((entry) => entry.scope === 'user')?.effective).toBe(true);
    expect(disabled.find((entry) => entry.scope === 'user')?.shadowed).toBe(false);

    // 恢复继承后项目技能重新生效
    trust.setProjectSkillEnabled(project, projectEntry?.id ?? '', null);
    const restored = managedSkills({ cwd: project, candidates, trust });
    expect(restored.find((entry) => entry.scope === 'project')?.effective).toBe(true);
  });

  test('an untrusted project skill stays visible but cannot take effect', () => {
    const trust = createProjectTrustRuntime({ dataDir: data });
    const candidates = discover([projectResource('project'), userResource('user')]);
    const view = managedSkills({ cwd: project, candidates, trust });
    const entry = view.find((candidate) => candidate.scope === 'project');

    expect(entry?.admitted).toBe(false);
    expect(entry?.effective).toBe(false);
    trust.setProjectSkillEnabled(project, entry?.id ?? '', true);
    expect(managedSkills({ cwd: project, candidates, trust })
      .find((candidate) => candidate.scope === 'project')?.effective).toBe(false);
  });

  test('global defaults and project overrides follow the global switch', () => {
    const other = path.join(root, 'other');
    fs.mkdirSync(other, { recursive: true });
    const trust = createProjectTrustRuntime({ dataDir: data });
    const candidates = discover([userResource('user')]);
    const id = candidates[0]?.id ?? '';

    // 项目 A 保留旧版本写入的开启覆写，项目 B 关闭
    trust.setProjectSkillEnabled(project, id, true);
    trust.setProjectSkillEnabled(other, id, false);

    trust.setGlobalSkillEnabled(id, false);
    expect(managedSkills({ cwd: project, candidates, trust })[0]).toMatchObject({
      globalEnabled: false,
      enabled: false,
      projectOverride: true,
    });
    expect(managedSkills({ cwd: other, candidates, trust })[0]).toMatchObject({
      globalEnabled: false,
      enabled: false,
      projectOverride: false,
    });

    // 全局重开后只恢复原先开启的项目
    trust.setGlobalSkillEnabled(id, true);
    expect(managedSkills({ cwd: project, candidates, trust })[0]?.enabled).toBe(true);
    expect(managedSkills({ cwd: other, candidates, trust })[0]?.enabled).toBe(false);

    // 项目 A 恢复继承后跟随全局默认
    trust.setProjectSkillEnabled(project, id, null);
    const inherited = managedSkills({ cwd: project, candidates, trust })[0];
    expect(inherited?.globalEnabled).toBe(true);
    expect(inherited?.projectOverride).toBeNull();
    expect(inherited?.enabled).toBe(true);
  });

  test('a globally closed skill stays out of both projects and their session admission', () => {
    const other = path.join(root, 'other');
    fs.mkdirSync(other, { recursive: true });
    const trust = createProjectTrustRuntime({ dataDir: data });
    const candidates = discover([userResource('user')]);
    const id = candidates[0]?.id ?? '';
    const skill = candidates[0]?.skill;
    expect(skill).toBeDefined();
    if (!skill) return;

    trust.setProjectSkillEnabled(project, id, true);
    trust.setProjectSkillEnabled(other, id, false);
    trust.setGlobalSkillEnabled(id, false);

    for (const directory of [project, other]) {
      expect(managedSkills({ cwd: directory, candidates, trust }).find((entry) => entry.id === id)?.enabled).toBe(false);
      expect(filterAdmittedSkills(directory, [skill], trust, agent)).toEqual([]);
    }

    trust.setGlobalSkillEnabled(id, true);
    expect(filterAdmittedSkills(project, [skill], trust, agent)).toEqual([skill]);
    expect(filterAdmittedSkills(other, [skill], trust, agent)).toEqual([]);
  });

  test('a same-name project skill keeps its own switch while the shared name is off globally', () => {
    const writeSkill = (base: string, relative: string): void => {
      const directory = path.join(base, relative);
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(
        path.join(directory, 'SKILL.md'),
        '---\nname: dup\ndescription: duplicate skill\n---\n\nBody.\n',
      );
    };
    writeSkill(agent, 'skills/dup');
    writeSkill(project, '.pi/skills/dup');

    const trust = createProjectTrustRuntime({ dataDir: data });
    trust.setPiResourceTrust(project, 'granted');
    const candidates = discover([projectResource('dup'), userResource('dup')]);
    const userId = candidates.find((candidate) => candidate.scope === 'user')?.id ?? '';
    trust.setGlobalSkillEnabled(userId, false);

    const view = managedSkills({ cwd: project, candidates, trust });
    expect(view.find((entry) => entry.id === userId)?.enabled).toBe(false);
    expect(view.find((entry) => entry.scope === 'project')).toMatchObject({ enabled: true, effective: true });

    const admitted = admittedSkills({ cwd: project, agentDir: agent, trust });
    expect(admitted.find((entry) => entry.skill.name === 'dup')?.scope).toBe('project');
    expect(admitted.filter((entry) => entry.skill.name === 'dup')).toHaveLength(1);
  });

  test('alias skills stay read-only and need alias trust plus acknowledgement', () => {
    const trust = createProjectTrustRuntime({ dataDir: data });
    const aliasDirectory = path.join(project, '.claude', 'skills', 'alias-skill');
    const candidates = discoverSkillCandidates({
      cwd: project,
      agentDir: agent,
      resources: [],
      aliasDirectories: [path.dirname(aliasDirectory)],
    });
    const entry = candidates.find((candidate) => candidate.skill.name === 'alias-skill');
    expect(entry?.scope).toBe('alias');
    expect(entry?.readOnly).toBe(true);
    expect(managedSkills({ cwd: project, candidates, trust })
      .find((candidate) => candidate.id === entry?.id)?.effective).toBe(false);

    trust.setAliasSkillTrust(project, true);
    trust.acknowledgeAliasSkills(project, ['alias-skill']);
    expect(managedSkills({ cwd: project, candidates, trust })
      .find((candidate) => candidate.id === entry?.id)?.effective).toBe(true);
  });

  test('settings and session admission choose the same same-name winner', () => {
    const writeSkill = (base: string, relative: string): void => {
      const directory = path.join(base, relative);
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(
        path.join(directory, 'SKILL.md'),
        '---\nname: dup\ndescription: duplicate skill\n---\n\nBody.\n',
      );
    };
    writeSkill(agent, 'skills/dup');
    writeSkill(project, '.pi/skills/dup');

    const trust = createProjectTrustRuntime({ dataDir: data });
    trust.setPiResourceTrust(project, 'granted');
    const candidates = discover([projectResource('dup'), userResource('dup')]);
    const winner = managedSkills({ cwd: project, candidates, trust })
      .find((entry) => entry.name === 'dup' && entry.effective);
    expect(winner?.scope).toBe('project');

    const admitted = admittedSkills({ cwd: project, agentDir: agent, trust });
    expect(admitted.find((entry) => entry.skill.name === 'dup')?.scope).toBe('project');

    // 关闭优先项后，用户同名技能重新回到目录与会话准入结果
    const projectId = candidates.find((candidate) => candidate.scope === 'project')?.id ?? '';
    trust.setProjectSkillEnabled(project, projectId, false);
    const restored = admittedSkills({ cwd: project, agentDir: agent, trust });
    expect(restored.filter((entry) => entry.skill.name === 'dup')).toHaveLength(1);
    expect(restored.find((entry) => entry.skill.name === 'dup')?.scope).toBe('user');
  });

  test('a package skill follows its package switch and not a project override', () => {
    const packageRoot = path.join(root, 'pkg');
    fs.mkdirSync(path.join(packageRoot, 'skills', 'packaged'), { recursive: true });
    fs.writeFileSync(
      path.join(packageRoot, 'skills', 'packaged', 'SKILL.md'),
      '---\nname: packaged\ndescription: Packaged\n---\n\nPackage body.\n',
    );
    const trust = createProjectTrustRuntime({ dataDir: data });
    const candidates = discoverSkillCandidates({
      cwd: project,
      agentDir: agent,
      resources: [{
        path: path.join(packageRoot, 'skills', 'packaged', 'SKILL.md'),
        enabled: false,
        metadata: { source: 'npm:toolkit', scope: 'user', origin: 'package', packageRoot },
      }],
    });
    const id = candidates[0]?.id ?? '';
    trust.setProjectSkillEnabled(project, id, true);
    const entry = managedSkills({ cwd: project, candidates, trust })
      .find((candidate) => candidate.packageSource === 'npm:toolkit');
    expect(entry?.enabled).toBe(false);
    expect(entry?.effective).toBe(false);
  });

  test('a builtin skill follows the global switch and a package skill follows its package state', () => {
    const trust = createProjectTrustRuntime({ dataDir: data });
    const packageRoot = path.join(root, 'pkg');
    fs.mkdirSync(path.join(packageRoot, 'skills', 'packaged'), { recursive: true });
    fs.writeFileSync(
      path.join(packageRoot, 'skills', 'packaged', 'SKILL.md'),
      '---\nname: packaged\ndescription: Packaged skill\n---\n\nPackage body.\n',
    );
    const candidates = discoverSkillCandidates({
      cwd: project,
      agentDir: agent,
      resources: [
        {
          path: path.join(packageRoot, 'skills', 'packaged', 'SKILL.md'),
          enabled: false,
          metadata: { source: 'npm:toolkit', scope: 'user', origin: 'package', packageRoot },
        },
      ],
      skills: [
        {
          name: 'helper',
          description: 'Builtin helper',
          filePath: 'builtin:helper',
          baseDir: 'builtin:',
          sourceInfo: { path: 'builtin:helper', source: 'builtin', scope: 'temporary', origin: 'top-level' },
          disableModelInvocation: false,
        },
      ],
    });
    const view = managedSkills({ cwd: project, candidates, trust });
    const builtin = view.find((entry) => entry.id === 'builtin:helper');
    const packaged = view.find((entry) => entry.packageSource === 'npm:toolkit');
    expect(builtin?.readOnly).toBe(true);
    expect(builtin?.enabled).toBe(true);
    expect(packaged?.readOnly).toBe(true);
    expect(packaged?.enabled).toBe(false);

    trust.setGlobalSkillEnabled('builtin:helper', false);
    expect(managedSkills({ cwd: project, candidates, trust })
      .find((entry) => entry.id === 'builtin:helper')?.enabled).toBe(false);
  });
});

describe('skill catalog and carryover extensions', () => {
  test('catalog keeps package skills from prompt options, excludes disableModelInvocation, and supports CJK and 2-char search', async () => {
    let start: CatalogTurnStart | undefined;
    let searchTool: ToolDefinition | undefined;
    const hooks: SkillCatalogHooks = {
      registerTool: (tool) => { searchTool = tool; },
      onTurnStart: (handler) => { start = handler; },
      onCompacted: () => undefined,
    };
    const localSkills: LoadedSkill[] = [
      {
        scope: 'user',
        skill: {
          name: 'ui-guide',
          description: '前端界面规范与组件设计',
          filePath: path.join(agent, 'skills', 'ui-guide', 'SKILL.md'),
          baseDir: path.join(agent, 'skills', 'ui-guide'),
          sourceInfo: { path: path.join(agent, 'skills', 'ui-guide', 'SKILL.md'), source: 'local', scope: 'user', origin: 'top-level' },
          disableModelInvocation: false,
        },
      },
      {
        scope: 'user',
        skill: {
          name: 'manual-only',
          description: 'ui secret workflow',
          filePath: path.join(agent, 'skills', 'manual-only', 'SKILL.md'),
          baseDir: path.join(agent, 'skills', 'manual-only'),
          sourceInfo: { path: path.join(agent, 'skills', 'manual-only', 'SKILL.md'), source: 'local', scope: 'user', origin: 'top-level' },
          disableModelInvocation: true,
        },
      },
    ];
    const packageSkill = {
      name: 'pkg-skill',
      description: 'packaged helper for go services',
      filePath: path.join(root, 'pkg', 'skills', 'pkg-skill', 'SKILL.md'),
      baseDir: path.join(root, 'pkg', 'skills', 'pkg-skill'),
      sourceInfo: { path: path.join(root, 'pkg', 'skills', 'pkg-skill', 'SKILL.md'), source: 'npm:toolkit', scope: 'user' as const, origin: 'package' as const },
      disableModelInvocation: false,
    };

    bindSkillCatalog({ cwd: project, skills: () => localSkills }, hooks);
    if (!start || !searchTool) throw new Error('catalog did not register hooks');

    const event: CatalogTurnStartEvent = {
      messageType: 'user',
      prompt: 'ui',
      systemPromptOptions: { skills: [packageSkill] },
    };
    start(event, {});

    expect(event.systemPromptOptions.skills.map((skill) => skill.name)).toEqual(['ui-guide', 'pkg-skill']);
    expect(event.systemPromptOptions.skills.map((skill) => skill.name)).not.toContain('manual-only');

    const tool = searchTool;
    const runSearch = async (query: string) => {
      // SAFETY: skill_search reads only the query argument and ignores signal, onUpdate, and context.
      const result = await tool.execute('call-1', { query }, undefined, undefined, {} as never);
      return result.details;
    };
    expect(await runSearch('ui')).toEqual({ skills: ['ui-guide'] });
    expect(await runSearch('界面')).toEqual({ skills: ['ui-guide'] });
    expect(await runSearch('go')).toEqual({ skills: ['pkg-skill'] });
  });

  test('carryover detects expanded /skill blocks, reads current branch only, and does not duplicate injection', () => {
    const skillDir = path.join(agent, 'skills', 'carry-skill');
    fs.mkdirSync(skillDir, { recursive: true });
    const skillPath = path.join(skillDir, 'SKILL.md');
    fs.writeFileSync(skillPath, '---\nname: carry-skill\ndescription: carry me\n---\n\nRemember this rule.\n');

    const loaded: LoadedSkill[] = [{
      scope: 'user',
      skill: {
        name: 'carry-skill',
        description: 'carry me',
        filePath: skillPath,
        baseDir: skillDir,
        sourceInfo: { path: skillPath, source: 'local', scope: 'user', origin: 'top-level' },
        disableModelInvocation: false,
      },
    }];

    type ContextHandler = (event: ContextEvent, ctx: ExtensionContext) => { messages?: ContextEvent['messages'] } | void;
    let contextHandler: ContextHandler | undefined;
    // SAFETY: createSkillCarryoverExtension registers only before_agent_start and context handlers.
    const pi = {
      on(name: string, handler: ContextHandler) {
        if (name === 'context') contextHandler = handler;
      },
    } as ExtensionAPI;
    createSkillCarryoverExtension({ cwd: project, skills: () => loaded })(pi);
    if (!contextHandler) throw new Error('context handler was not registered');

    const manager = SessionManager.inMemory(project);
    const rootId = manager.appendMessage({
      role: 'user',
      content: [{ type: 'text', text: `<skill name="carry-skill" location="${skillPath}">\nRemember this rule.\n</skill>` }],
      timestamp: 1,
    });
    manager.appendCompaction('summary', rootId, 1000);
    // SAFETY: the carryover handler reads only sessionManager and optional model from the context.
    const ctx = new Proxy({} as ExtensionContext, {
      get: (_target, property) => (property === 'sessionManager' ? manager : undefined),
    });

    const baseMessages: ContextEvent['messages'] = [
      { role: 'compactionSummary', summary: 'summary', tokensBefore: 1000, timestamp: 1 },
    ];
    const injected = contextHandler({ type: 'context', messages: baseMessages }, ctx);
    expect(injected?.messages).toHaveLength(2);
    expect(injected?.messages?.[1]).toMatchObject({
      role: 'custom',
      customType: 'skill-carryover',
      content: expect.stringContaining('Remember this rule.'),
    });

    const secondPass = contextHandler({ type: 'context', messages: injected?.messages ?? baseMessages }, ctx);
    expect(secondPass).toBeUndefined();
  });
});
