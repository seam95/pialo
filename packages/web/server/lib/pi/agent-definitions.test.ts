import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import type { AgentDefinition, AgentDefinitionsSnapshot, AgentDefinitionFields, SaveAgentDefinitionInput } from '@pialo/contracts';

import { createAgentDefinitions, resolveAgentDefinition } from './agent-definitions.js';
import { createProjectTrustRuntime } from './project-trust.js';

let root = '';
let agent = '';
let project = '';
let data = '';
let trust: ReturnType<typeof createProjectTrustRuntime>;
let store: ReturnType<typeof createAgentDefinitions>;

const write = (file: string, content: string): string => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return content;
};

const definition = (name: string, prompt: string, extra = ''): string =>
  `---\nname: ${name}\ndescription: ${name} description\n${extra}---\n\n${prompt}\n`;

const versionOf = (file: string): string => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

const promptOf = (snapshot: AgentDefinitionsSnapshot, name: string): string | undefined => {
  const resolved = resolveAgentDefinition(snapshot, name);
  return 'definition' in resolved ? resolved.definition.prompt : undefined;
};

const fileVersion = (definition: AgentDefinition): string => {
  if (definition.version === null) throw new Error(`${definition.name} has no file version`);
  return definition.version;
};

const personal = (name: string): string => path.join(agent, 'agents', `${name}.md`);

const fields = (name: string, prompt: string, extra: Partial<AgentDefinitionFields> = {}): AgentDefinitionFields => ({
  name,
  description: `${name} description`,
  prompt,
  ...extra,
});

const currentVersion = async (name: string, directory?: string): Promise<string> => {
  const entry = (await store.load(directory)).definitions.find((candidate) => candidate.name === name && candidate.effective);
  if (!entry?.version) throw new Error(`No file-backed definition for ${name}`);
  return entry.version;
};

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tr-agent-definitions-')));
  agent = path.join(root, 'agent');
  project = path.join(root, 'project');
  data = path.join(root, 'data');
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(project, { recursive: true });
  trust = createProjectTrustRuntime({ dataDir: data });
  store = createAgentDefinitions({ agentDir: agent, dataDir: data, trust });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('agent definitions', () => {
  test('role precedence and diagnostics are deterministic', async () => {
    write(personal('General-purpose'), definition('General-purpose', 'PERSONAL'));
    write(path.join(project, '.pi', 'agents', 'General-purpose.md'), definition('General-purpose', 'PI_AGENTS'));
    write(path.join(project, '.agents', 'agents', 'General-purpose.md'), definition('General-purpose', 'DOT_AGENTS'));

    // 未受信任的项目不读取项目文件，个人定义命中
    const untrusted = await store.load(project);
    expect(untrusted).toMatchObject({ directory: project, projectTrusted: false, diagnostics: [] });
    expect(promptOf(untrusted, 'General-purpose')).toBe('PERSONAL');
    expect(untrusted.definitions.some((entry) => entry.scope === 'project')).toBe(false);

    // 受信任时 .agents/agents 优先于 .pi/agents，再到个人和内置
    trust.setPiResourceTrust(project, 'granted');
    const trusted = await store.load(project);
    expect(trusted.projectTrusted).toBe(true);
    expect(trusted.definitions.filter((entry) => entry.name === 'General-purpose').map((entry) => [entry.source, entry.effective])).toEqual([
      ['project:.agents/agents/General-purpose.md', true],
      ['project:.pi/agents/General-purpose.md', false],
      ['user:agents/General-purpose.md', false],
      ['builtin:General-purpose', false],
    ]);
    expect(promptOf(trusted, 'General-purpose')).toBe('DOT_AGENTS');
    fs.rmSync(path.join(project, '.agents', 'agents', 'General-purpose.md'));
    expect(promptOf(await store.load(project), 'General-purpose')).toBe('PI_AGENTS');
    fs.rmSync(path.join(project, '.pi', 'agents', 'General-purpose.md'));
    expect(promptOf(await store.load(project), 'General-purpose')).toBe('PERSONAL');
    fs.rmSync(personal('General-purpose'));
    const builtin = resolveAgentDefinition(await store.load(project), 'General-purpose');
    expect(builtin).toEqual({ definition: expect.objectContaining({ scope: 'builtin', source: 'builtin:General-purpose', version: null }) });

    // 只读是宿主按角色名定的，快照带上这个事实，设置页不用再抄一份名单
    write(personal('reviewer'), definition('reviewer', 'MY REVIEWER'));
    const readOnlyFlags = (await store.load()).definitions
    .filter((entry) => entry.name === 'reviewer' || entry.name === 'General-purpose')
    .map((entry) => [entry.source, entry.readOnly]);
    expect(readOnlyFlags).toEqual(expect.arrayContaining([
      ['builtin:General-purpose', false],
      ['builtin:reviewer', true],
      ['user:agents/reviewer.md', true],
    ]));
    fs.rmSync(personal('reviewer'));

    // 旧纯 Markdown 文件按文件名加载，正文是提示词
    write(personal('legacy-scout'), 'Legacy body.\n');
    expect(resolveAgentDefinition(await store.load(), 'legacy-scout')).toEqual({
      definition: expect.objectContaining({
        source: 'user:agents/legacy-scout.md',
        name: 'legacy-scout',
        path: personal('legacy-scout'),
        description: '',
        prompt: 'Legacy body.',
        version: versionOf(personal('legacy-scout')),
        effective: true,
      }),
    });

    // 未知角色与空目录是可读的结果
    expect(resolveAgentDefinition(await store.load(), 'missing')).toEqual({ error: expect.stringContaining('missing') });
    expect(await store.load()).toMatchObject({ directory: null, diagnostics: [] });

    // 高优先级文件无效时给出诊断，请求不回退到低优先级定义
    write(path.join(project, '.agents', 'agents', 'General-purpose.md'), '---\nname: General-purpose\nmax_turns: ten\n---\n\nBroken.\n');
    write(path.join(project, '.pi', 'agents', 'bad-tools.md'), '---\nname: bad-tools\ntools: 5\n---\n\nBody.\n');
    write(path.join(project, '.pi', 'agents', 'bad-yaml.md'), '---\nname: [unterminated\n---\n\nBody.\n');
    const broken = await store.load(project);
    expect(broken.diagnostics.map((entry) => [entry.source, entry.name])).toEqual(expect.arrayContaining([
      ['project:.agents/agents/General-purpose.md', 'General-purpose'],
      ['project:.pi/agents/bad-tools.md', 'bad-tools'],
      ['project:.pi/agents/bad-yaml.md', 'bad-yaml'],
    ]));
    expect(broken.diagnostics.find((entry) => entry.name === 'General-purpose')?.reason).toMatch(/max_turns/);
    expect(broken.diagnostics.find((entry) => entry.name === 'bad-tools')?.reason).toMatch(/tools/);
    expect(broken.diagnostics.every((entry) => entry.reason.length > 0 && entry.file.length > 0)).toBe(true);
    expect(resolveAgentDefinition(broken, 'General-purpose')).toEqual({ error: expect.stringContaining('project:.agents/agents/General-purpose.md') });
    expect(resolveAgentDefinition(broken, 'bad-tools')).toEqual({ error: expect.stringContaining('tools') });
    expect(broken.definitions.some((entry) => entry.name === 'bad-tools' || entry.name === 'bad-yaml')).toBe(false);

    // 低优先级文件无效时，高优先级的有效定义照常生效
    write(path.join(project, '.agents', 'agents', 'General-purpose.md'), definition('General-purpose', 'VALID_OVERRIDE'));
    const recovered = await store.load(project);
    expect(recovered.diagnostics.some((entry) => entry.name === 'General-purpose')).toBe(false);
    expect(promptOf(recovered, 'General-purpose')).toBe('VALID_OVERRIDE');
  });

  test('unreadable and linked files are reported instead of loaded', async () => {
    fs.mkdirSync(path.join(agent, 'agents', 'folder.md'), { recursive: true });
    const outside = path.join(root, 'outside.md');
    write(outside, definition('linked', 'OUTSIDE'));
    fs.mkdirSync(path.join(agent, 'agents'), { recursive: true });
    fs.symlinkSync(outside, personal('linked'));
    fs.mkdirSync(path.join(project, '.agents'), { recursive: true });
    fs.symlinkSync(path.join(root, 'outside-dir'), path.join(project, '.agents', 'agents'));
    fs.mkdirSync(path.join(root, 'outside-dir'), { recursive: true });
    write(path.join(root, 'outside-dir', 'escaped.md'), definition('escaped', 'ESCAPED'));
    trust.setPiResourceTrust(project, 'granted');

    const snapshot = await store.load(project);
    const locations = snapshot.diagnostics.map((entry) => entry.name || entry.file);
    expect(locations).toEqual(['folder', 'linked', '.agents/agents']);
    expect(snapshot.definitions.some((entry) => ['linked', 'escaped', 'folder'].includes(entry.name))).toBe(false);
    expect(promptOf(snapshot, 'linked')).toBeUndefined();
    // 未受信任的项目不触碰链接目录，个人目录的诊断仍在
    trust.setPiResourceTrust(project, 'untrusted');
    expect((await store.load(project)).diagnostics.map((entry) => entry.name || entry.file)).toEqual(['folder', 'linked']);
  });

  test('save refuses a changed version and leaves both edits recoverable', async () => {
    // 新建：原子写入个人目录，返回内容版本
    const created = await store.save({
      scope: 'user',
      definition: fields('auditor', 'AUDIT', { model: 'fixture/child', thinking: 'high', tools: ['read', 'grep'], maxTurns: 3 }),
    });
    expect(created).toMatchObject({
      source: 'user:agents/auditor.md',
      scope: 'user',
      file: 'agents/auditor.md',
      name: 'auditor',
      model: 'fixture/child',
      thinking: 'high',
      tools: ['read', 'grep'],
      maxTurns: 3,
      effective: true,
    });
    expect(created.version).toBe(versionOf(personal('auditor')));
    const onDisk = fs.readFileSync(personal('auditor'), 'utf8');
    expect(onDisk).toMatch(/^---\nname: auditor\n/);
    expect(onDisk).toContain('model: fixture/child');
    expect(onDisk).toContain('max_turns: 3');
    expect(onDisk).toContain('tools:');
    expect(onDisk.trimEnd().endsWith('AUDIT')).toBe(true);
    expect(fs.readdirSync(path.dirname(personal('auditor'))).filter((name) => !name.endsWith('.md'))).toEqual([]);

    // 空选择写进文件并读回：角色没有工具，不是继承全部工具
    const emptyTools = await store.save({
      scope: 'user',
      sourceName: 'auditor',
      expectedVersion: await currentVersion('auditor'),
      definition: fields('auditor', 'AUDIT', { tools: [] }),
    });
    expect(emptyTools.tools).toEqual([]);
    expect(fs.readFileSync(personal('auditor'), 'utf8')).toContain('tools: []');
    expect(promptOf(await store.load(), 'auditor')).toBe('AUDIT');
    expect((await store.load()).definitions.find((entry) => entry.name === 'auditor')?.tools).toEqual([]);
    write(personal('auditor'), definition('auditor', 'AUDIT', 'tools:\n  - read\n  - grep\n'));
    expect((await store.load()).definitions.find((entry) => entry.name === 'auditor')?.tools).toEqual(['read', 'grep']);

    // 外部编辑后用旧版本保存：冲突，磁盘保留外部版，服务端内容可重新读取
    const external = definition('auditor', 'EXTERNAL EDIT');
    write(personal('auditor'), external);
    const draft = fields('auditor', 'MY DRAFT', { model: 'fixture/child', thinking: 'high', tools: ['read', 'grep'], maxTurns: 3 });
    const stale: SaveAgentDefinitionInput = {
      scope: 'user',
      sourceName: 'auditor',
      expectedVersion: fileVersion(emptyTools),
      definition: draft,
    };
    await expect(store.save(stale)).rejects.toMatchObject({ code: 'SESSION_CONFLICT' });
    expect(fs.readFileSync(personal('auditor'), 'utf8')).toBe(external);
    expect(promptOf(await store.load(), 'auditor')).toBe('EXTERNAL EDIT');
    // 用当前版本保存则成功
    const saved = await store.save({ ...stale, expectedVersion: await currentVersion('auditor') });
    expect(saved.prompt).toBe('MY DRAFT');

    // 新建时名字已被占用：冲突，原文件不变
    const before = fs.readFileSync(personal('auditor'), 'utf8');
    await expect(store.save({ scope: 'user', definition: fields('auditor', 'OVERWRITE') }))
      .rejects.toMatchObject({ code: 'SESSION_CONFLICT' });
    expect(fs.readFileSync(personal('auditor'), 'utf8')).toBe(before);

    // 编辑缺少版本或版本不匹配来源：拒绝
    await expect(store.save({ scope: 'user', sourceName: 'auditor', definition: draft }))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(store.save({ scope: 'user', sourceName: 'missing', expectedVersion: '0'.repeat(64), definition: draft }))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    // 无效输入：名字、轮数、思考级别
    await expect(store.save({ scope: 'user', definition: fields('../escape', 'x') }))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(store.save({ scope: 'user', definition: fields('limited', 'x', { maxTurns: 0 }) }))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    expect(fs.existsSync(path.join(agent, 'agents', 'escape.md'))).toBe(false);

    // 重命名：旧文件消失，只有新名字生效
    const renamed = await store.save({
      scope: 'user',
      sourceName: 'auditor',
      expectedVersion: await currentVersion('auditor'),
      definition: fields('inspector', 'MY DRAFT'),
    });
    expect(renamed).toMatchObject({ source: 'user:agents/inspector.md', name: 'inspector', prompt: 'MY DRAFT' });
    expect(fs.existsSync(personal('auditor'))).toBe(false);
    const afterRename = await store.load();
    expect('definition' in resolveAgentDefinition(afterRename, 'auditor')).toBe(false);
    expect(promptOf(afterRename, 'inspector')).toBe('MY DRAFT');

    // 重命名到已占用的名字：冲突，旧文件保留，目标不被覆盖
    const taken = write(personal('taken'), definition('taken', 'TAKEN'));
    await expect(store.save({
      scope: 'user',
      sourceName: 'inspector',
      expectedVersion: await currentVersion('inspector'),
      definition: fields('taken', 'MY DRAFT'),
    })).rejects.toMatchObject({ code: 'SESSION_CONFLICT' });
    expect(fs.readFileSync(personal('inspector'), 'utf8')).toContain('MY DRAFT');
    expect(fs.readFileSync(personal('taken'), 'utf8')).toBe(taken);

    // 来源文件在读取后消失：业务错误，不新建文件
    fs.rmSync(personal('inspector'));
    await expect(store.save({
      scope: 'user',
      sourceName: 'inspector',
      expectedVersion: versionOf(personal('taken')),
      definition: fields('inspector', 'LATE'),
    })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    expect(fs.existsSync(personal('inspector'))).toBe(false);
  });

  test('save keeps each scope to its own directory and refuses symlink escapes', async () => {
    write(personal('scout-auditor'), definition('scout-auditor', 'PERSONAL'));

    // 项目写入需要目录与信任
    await expect(store.save({ scope: 'project', definition: fields('auditor', 'x') }))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(store.save({ scope: 'project', directory: project, definition: fields('auditor', 'x') }))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    expect(fs.existsSync(path.join(project, '.agents'))).toBe(false);

    trust.setPiResourceTrust(project, 'granted');
    const projectFile = path.join(project, '.agents', 'agents', 'auditor.md');
    const created = await store.save({ scope: 'project', directory: project, definition: fields('auditor', 'PROJECT') });
    expect(created).toMatchObject({ source: 'project:.agents/agents/auditor.md', file: '.agents/agents/auditor.md', scope: 'project' });
    expect(fs.existsSync(projectFile)).toBe(true);
    // 项目定义覆盖个人同名定义
    expect(promptOf(await store.load(project), 'auditor')).toBe('PROJECT');
    expect(promptOf(await store.load(), 'auditor')).toBeUndefined();

    // 编辑写回文件原来的目录
    write(path.join(project, '.pi', 'agents', 'helper.md'), definition('helper', 'OLD HELPER'));
    const edited = await store.save({
      scope: 'project',
      directory: project,
      sourceName: 'helper',
      expectedVersion: await currentVersion('helper', project),
      definition: fields('helper', 'NEW HELPER'),
    });
    expect(edited.source).toBe('project:.pi/agents/helper.md');
    expect(fs.existsSync(path.join(project, '.agents', 'agents', 'helper.md'))).toBe(false);

    // 跨目录重命名被拒绝：个人角色不能经项目保存改名或移动
    const personalVersion = await currentVersion('scout-auditor');
    await expect(store.save({
      scope: 'project',
      directory: project,
      sourceName: 'scout-auditor',
      expectedVersion: personalVersion,
      definition: fields('moved', 'MOVED'),
    })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    expect(versionOf(personal('scout-auditor'))).toBe(personalVersion);
    expect(fs.existsSync(path.join(project, '.agents', 'agents', 'moved.md'))).toBe(false);
    // 内置角色没有文件，保存不会创建同名文件
    await expect(store.save({
      scope: 'user',
      sourceName: 'reviewer',
      expectedVersion: '0'.repeat(64),
      definition: fields('reviewer', 'REWRITTEN'),
    })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    expect(fs.existsSync(personal('reviewer'))).toBe(false);

    // 链接目录不能把写入引出受管目录
    const outsideAgents = path.join(root, 'outside-agents');
    fs.mkdirSync(outsideAgents);
    fs.rmSync(path.join(project, '.agents', 'agents'), { recursive: true });
    fs.symlinkSync(outsideAgents, path.join(project, '.agents', 'agents'));
    await expect(store.save({ scope: 'project', directory: project, definition: fields('escape', 'x') }))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    expect(fs.readdirSync(outsideAgents)).toEqual([]);
    // 链接文件不能把编辑写到别处
    fs.symlinkSync(personal('scout-auditor'), path.join(agent, 'agents', 'alias.md'));
    const target = versionOf(personal('scout-auditor'));
    await expect(store.save({
      scope: 'user',
      sourceName: 'alias',
      expectedVersion: target,
      definition: fields('alias', 'THROUGH LINK'),
    })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    expect(versionOf(personal('scout-auditor'))).toBe(target);
  });

  test('editing a role whose filename differs only in case updates it without conflict or data loss', async () => {
    const mixedCaseFile = path.join(agent, 'agents', 'CaseRole.md');
    write(mixedCaseFile, definition('caserole', 'ORIGINAL PROMPT'));
    const version = await currentVersion('caserole');

    const saved = await store.save({
      scope: 'user',
      sourceName: 'caserole',
      expectedVersion: version,
      definition: fields('caserole', 'UPDATED PROMPT'),
    });
    expect(saved).toMatchObject({ source: 'user:agents/caserole.md', name: 'caserole', prompt: 'UPDATED PROMPT' });
    expect(fs.existsSync(personal('caserole'))).toBe(true);
    expect(promptOf(await store.load(), 'caserole')).toBe('UPDATED PROMPT');

    const caseRenamed = await store.save({
      scope: 'user',
      sourceName: 'caserole',
      expectedVersion: fileVersion(saved),
      definition: fields('CaseRole', 'RENAMED CASE PROMPT'),
    });
    expect(caseRenamed).toMatchObject({ source: 'user:agents/CaseRole.md', name: 'CaseRole', prompt: 'RENAMED CASE PROMPT' });
    expect(fs.existsSync(mixedCaseFile)).toBe(true);
    expect(promptOf(await store.load(), 'CaseRole')).toBe('RENAMED CASE PROMPT');
    expect(fs.readdirSync(path.join(agent, 'agents')).filter((name) => name.endsWith('.md'))).toEqual(['CaseRole.md']);
  });

  test('remove deletes the file of its own scope after a version check and keeps everything else', async () => {
    write(personal('reviewer'), definition('reviewer', 'MY REVIEWER'));
    write(personal('helper'), definition('helper', 'HELPER'));
    const reviewerVersion = versionOf(personal('reviewer'));

    await expect(store.remove({ scope: 'project', sourceName: 'reviewer', expectedVersion: reviewerVersion }))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(store.remove({ scope: 'user', sourceName: 'missing', expectedVersion: '0'.repeat(64) }))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(store.remove({ scope: 'user', sourceName: 'reviewer', expectedVersion: '0'.repeat(64) }))
      .rejects.toMatchObject({ code: 'SESSION_CONFLICT' });
    expect(fs.readFileSync(personal('reviewer'), 'utf8')).toContain('MY REVIEWER');

    write(personal('reviewer'), definition('reviewer', 'EXTERNAL EDIT'));
    await expect(store.remove({ scope: 'user', sourceName: 'reviewer', expectedVersion: reviewerVersion }))
      .rejects.toMatchObject({ code: 'SESSION_CONFLICT' });
    expect(fs.readFileSync(personal('reviewer'), 'utf8')).toContain('EXTERNAL EDIT');

    const snapshot = await store.remove({
      scope: 'user',
      sourceName: 'reviewer',
      expectedVersion: versionOf(personal('reviewer')),
    });
    expect(fs.existsSync(personal('reviewer'))).toBe(false);
    expect(fs.readFileSync(personal('helper'), 'utf8')).toContain('HELPER');
    // 删掉覆盖后，内置的 reviewer 重新生效
    const restored = snapshot.definitions.find((entry) => entry.name === 'reviewer');
    expect(restored).toMatchObject({ source: 'builtin:reviewer', scope: 'builtin', effective: true });

    trust.setPiResourceTrust(project, 'granted');
    const projectFile = path.join(project, '.agents', 'agents', 'auditor.md');
    write(projectFile, definition('auditor', 'PROJECT AUDITOR'));
    write(personal('auditor'), definition('auditor', 'PERSONAL AUDITOR'));
    await store.remove({ scope: 'project', directory: project, sourceName: 'auditor', expectedVersion: versionOf(projectFile) });
    expect(fs.existsSync(projectFile)).toBe(false);
    expect(fs.readFileSync(personal('auditor'), 'utf8')).toContain('PERSONAL AUDITOR');
    await expect(store.remove({
      scope: 'project',
      directory: project,
      sourceName: 'auditor',
      expectedVersion: versionOf(personal('auditor')),
    })).rejects.toMatchObject({ code: 'INVALID_PARAMS' });

    const outside = path.join(root, 'outside.md');
    write(outside, definition('linked', 'OUTSIDE'));
    fs.symlinkSync(outside, personal('linked'));
    await expect(store.remove({ scope: 'user', sourceName: 'linked', expectedVersion: versionOf(outside) }))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    expect(fs.readFileSync(outside, 'utf8')).toContain('OUTSIDE');
  });
});
