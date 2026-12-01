import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createProjectTrustRuntime } from './project-trust.js';
import { createSkillSourcesStore, type SkillSourcesStore } from './skill-sources-store.js';
import { discoverSkillCandidates, type SkillCandidate } from './skills-governance.js';
import { createSkillsStore } from './skills-store.js';

let root = '';
let project = '';
let agent = '';
let data = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-skills-store-'));
  project = path.join(root, 'project');
  agent = path.join(root, 'agent');
  data = path.join(root, 'data');
  const write = (base: string, relative: string, name: string, body = 'Body.'): void => {
    const directory = path.join(base, relative);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(
      path.join(directory, 'SKILL.md'),
      `---\nname: ${name}\ndescription: ${name} description\n---\n\n${body}\n`,
    );
  };
  write(agent, 'skills/user-skill', 'user-skill');
  write(project, '.pi/skills/project-skill', 'project-skill');
  fs.mkdirSync(data, { recursive: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const skillResources = (root: string, scope: 'user' | 'project', baseDir: string) => {
  const skillsDirectory = path.join(root, 'skills');
  if (!fs.existsSync(skillsDirectory)) return [];
  return fs.readdirSync(skillsDirectory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
    .map((entry) => path.join(skillsDirectory, entry.name, 'SKILL.md'))
    .filter((candidate) => fs.existsSync(candidate))
    .map((candidate) => ({
      path: candidate,
      enabled: true,
      metadata: { source: 'auto', scope, origin: 'top-level' as const, baseDir },
    }));
};

const candidatesFor = (directory?: string): SkillCandidate[] => {
  const resources = [
    ...skillResources(agent, 'user', agent),
    ...(directory === undefined ? [] : skillResources(path.join(directory, '.pi'), 'project', directory)),
  ];
  return discoverSkillCandidates({ cwd: directory ?? agent, agentDir: agent, resources });
};

const store = (sources?: SkillSourcesStore) => {
  const trust = createProjectTrustRuntime({ dataDir: data });
  const options: Parameters<typeof createSkillsStore>[0] = { agentDir: agent, trust, candidatesFor };
  if (sources !== undefined) options.sources = sources;
  return { trust, skills: createSkillsStore(options) };
};

describe('skills store', () => {
  test('removes a skill even when the source record store is unreadable', async () => {
    fs.writeFileSync(path.join(data, 'skill-sources.json'), '{ broken');
    const sources = createSkillSourcesStore({ dataDir: data });
    const { skills } = store(sources);
    const entry = (await skills.listManaged()).skills.find((candidate) => candidate.name === 'user-skill');
    const target = path.join(agent, 'skills', 'user-skill', 'SKILL.md');

    await skills.remove({ id: entry?.id ?? '', expectedMtimeMs: fs.statSync(target).mtimeMs });
    expect(fs.existsSync(path.dirname(target))).toBe(false);
  });

  test('removes the attachments of a skill together with its document', async () => {
    const sources = createSkillSourcesStore({ dataDir: data });
    const { skills } = store(sources);
    const entry = (await skills.listManaged()).skills.find((candidate) => candidate.name === 'user-skill');
    const directory = path.join(agent, 'skills', 'user-skill');
    fs.mkdirSync(path.join(directory, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(directory, 'scripts', 'run.sh'), 'echo hi');

    await skills.remove({ id: entry?.id ?? '', expectedMtimeMs: fs.statSync(path.join(directory, 'SKILL.md')).mtimeMs });
    expect(fs.existsSync(directory)).toBe(false);
  });

  test('reads a managed skill with its edit version', async () => {
    const { skills } = store();
    const snapshot = await skills.listManaged(project);
    const entry = snapshot.skills.find((candidate) => candidate.name === 'user-skill');
    expect(entry?.readOnly).toBe(false);

    const document = await skills.read({ id: entry?.id ?? '', directory: project });
    expect(document.content).toContain('name: user-skill');
    expect(document.metadata.mtimeMs).toBeGreaterThan(0);
    expect(document.metadata.scope).toBe('user');
    expect(document.metadata.path).toBe(path.join(agent, 'skills', 'user-skill', 'SKILL.md'));
  });

  test('creates a user skill and refuses a duplicate name', async () => {
    const { skills } = store();
    const created = await skills.save({
      mode: 'create',
      scope: 'user',
      name: 'review',
      content: '---\nname: review\ndescription: Review changes\n---\n\nReview the diff.\n',
    });
    expect(created.document.id).toBe('user:skills/review/SKILL.md');
    expect(fs.readFileSync(path.join(agent, 'skills', 'review', 'SKILL.md'), 'utf8')).toContain('Review the diff.');

    await expect(skills.save({
      mode: 'create',
      scope: 'user',
      name: 'review',
      content: '---\nname: review\ndescription: Duplicate\n---\n\nOther.\n',
    })).rejects.toThrow(/already exists/);
  });

  test('keeps unknown frontmatter when an edit writes the content back', async () => {
    const { skills } = store();
    const snapshot = await skills.listManaged(project);
    const entry = snapshot.skills.find((candidate) => candidate.name === 'user-skill');
    const original = await skills.read({ id: entry?.id ?? '', directory: project });
    const edited = original.content
      .replace('description: user-skill description', 'description: user-skill description\ncustom-key: keep-me')
      .replace('Body.', 'Edited body.');

    await skills.save({
      mode: 'edit',
      id: entry?.id ?? '',
      directory: project,
      content: edited,
      expectedMtimeMs: original.metadata.mtimeMs,
    });
    const reread = await skills.read({ id: entry?.id ?? '', directory: project });
    expect(reread.content).toContain('custom-key: keep-me');
    expect(reread.content).toContain('Edited body.');
  });

  test('enforces the 128 KiB document bound before writing', async () => {
    const { skills } = store();
    const limit = 128 * 1024;
    const prefix = '---\nname: big\ndescription: Big\n---\n\n';
    const exact = prefix + 'x'.repeat(limit - Buffer.byteLength(prefix));
    expect(Buffer.byteLength(exact)).toBe(limit);
    await expect(skills.save({ mode: 'create', scope: 'user', name: 'big', content: exact })).resolves.toBeDefined();
    await expect(skills.save({
      mode: 'create',
      scope: 'user',
      name: 'too-big',
      content: `${prefix}${'x'.repeat(limit)}`,
    })).rejects.toThrow(/128 KiB/);
  });

  test('rejects a stale edit version and leaves the file intact', async () => {
    const { skills } = store();
    const snapshot = await skills.listManaged(project);
    const entry = snapshot.skills.find((candidate) => candidate.name === 'user-skill');
    const original = await skills.read({ id: entry?.id ?? '', directory: project });

    await expect(skills.save({
      mode: 'edit',
      id: entry?.id ?? '',
      directory: project,
      content: '---\nname: user-skill\ndescription: Changed\n---\n\nNew.\n',
      expectedMtimeMs: original.metadata.mtimeMs - 1,
    })).rejects.toMatchObject({ code: 'SESSION_CONFLICT' });
    expect(fs.readFileSync(original.metadata.path, 'utf8')).toBe(original.content);
  });

  test('refuses read-only resources and unknown ids', async () => {
    const trust = createProjectTrustRuntime({ dataDir: data });
    const packageRoot = path.join(root, 'pkg');
    fs.mkdirSync(path.join(packageRoot, 'skills', 'packaged'), { recursive: true });
    fs.writeFileSync(
      path.join(packageRoot, 'skills', 'packaged', 'SKILL.md'),
      '---\nname: packaged\ndescription: Packaged\n---\n\nPackage body.\n',
    );
    const skills = createSkillsStore({
      agentDir: agent,
      trust,
      candidatesFor: () => discoverSkillCandidates({
        cwd: project,
        agentDir: agent,
        resources: [{
          path: path.join(packageRoot, 'skills', 'packaged', 'SKILL.md'),
          enabled: true,
          metadata: { source: 'npm:toolkit', scope: 'user', origin: 'package', packageRoot },
        }],
      }),
    });
    const packaged = (await skills.listManaged(project)).skills[0];
    expect(packaged?.readOnly).toBe(true);
    expect((await skills.read({ id: packaged?.id ?? '', directory: project })).content).toContain('Package body.');

    await expect(skills.save({
      mode: 'edit',
      id: packaged?.id ?? '',
      directory: project,
      content: 'changed',
      expectedMtimeMs: 1,
    })).rejects.toThrow(/read-only/);
    await expect(skills.remove({ id: packaged?.id ?? '', directory: project, expectedMtimeMs: 1 }))
      .rejects.toThrow(/read-only/);
    await expect(skills.read({ id: 'user:skills/missing/SKILL.md', directory: project }))
      .rejects.toThrow(/Unknown skill/);
  });

  test('a project switch cannot reopen a globally closed skill', async () => {
    const { trust, skills } = store();
    const id = 'user:skills/user-skill/SKILL.md';
    trust.setGlobalSkillEnabled(id, false);
    // 旧版本写入的开启覆写保留，但不再让技能生效
    trust.setProjectSkillEnabled(project, id, true);

    await expect(skills.setEnabled({ id, scope: 'project', directory: project, enabled: true }))
      .rejects.toThrow(/globally/);

    const entry = (await skills.listManaged(project)).skills.find((candidate) => candidate.id === id);
    expect(entry).toMatchObject({ enabled: false, globalEnabled: false, projectOverride: true });
  });

  test('a project enable clears the override of a globally open skill', async () => {
    const { trust, skills } = store();
    for (const id of ['user:skills/user-skill/SKILL.md', 'builtin:todos']) {
      trust.setProjectSkillEnabled(project, id, false);

      const enabled = await skills.setEnabled({ id, scope: 'project', directory: project, enabled: true });
      expect(enabled.skills.find((candidate) => candidate.id === id))
        .toMatchObject({ enabled: true, projectOverride: null });

      // 全局关闭后跟随全局状态，重新开启后回到项目默认
      trust.setGlobalSkillEnabled(id, false);
      expect((await skills.listManaged(project)).skills.find((candidate) => candidate.id === id)?.enabled).toBe(false);
      trust.setGlobalSkillEnabled(id, true);

      // 旧的 null 请求继续表示重置偏好
      trust.setProjectSkillEnabled(project, id, false);
      const reset = await skills.setEnabled({ id, scope: 'project', directory: project, enabled: null });
      expect(reset.skills.find((candidate) => candidate.id === id)?.projectOverride).toBeNull();
    }
  });

  test('refuses a project write after its trust is revoked', async () => {
    const { trust, skills } = store();
    trust.setPiResourceTrust(project, 'granted');
    const snapshot = await skills.listManaged(project);
    const entry = snapshot.skills.find((candidate) => candidate.name === 'project-skill');

    trust.setPiResourceTrust(project, 'untrusted');
    await expect(skills.save({
      mode: 'edit',
      id: entry?.id ?? '',
      directory: project,
      content: '---\nname: project-skill\ndescription: Changed\n---\n\nNew.\n',
      expectedMtimeMs: (await skills.read({ id: entry?.id ?? '', directory: project })).metadata.mtimeMs,
    })).rejects.toThrow(/trusted/);
  });

  test('refuses a symlinked skill directory', async () => {
    const outside = path.join(root, 'outside-skill');
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(
      path.join(outside, 'SKILL.md'),
      '---\nname: linked\ndescription: Linked\n---\n\nOutside.\n',
    );
    fs.symlinkSync(outside, path.join(agent, 'skills', 'linked'));

    const { skills } = store();
    const entry = (await skills.listManaged(project)).skills.find((candidate) => candidate.name === 'linked');
    expect(entry?.readOnly).toBe(false);
    await expect(skills.read({ id: entry?.id ?? '', directory: project }))
      .rejects.toThrow(/symbolic link/);
  });

  test('removes a skill only with the current version', async () => {
    const { skills } = store();
    const snapshot = await skills.listManaged(project);
    const entry = snapshot.skills.find((candidate) => candidate.name === 'user-skill');
    const original = await skills.read({ id: entry?.id ?? '', directory: project });

    await expect(skills.remove({
      id: entry?.id ?? '',
      directory: project,
      expectedMtimeMs: original.metadata.mtimeMs - 1,
    })).rejects.toMatchObject({ code: 'SESSION_CONFLICT' });

    await skills.remove({
      id: entry?.id ?? '',
      directory: project,
      expectedMtimeMs: original.metadata.mtimeMs,
    });
    expect(fs.existsSync(original.metadata.path)).toBe(false);
    expect((await skills.listManaged(project)).skills.some((candidate) => candidate.id === entry?.id)).toBe(false);
  });
});
