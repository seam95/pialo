import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import {
  parsePublicGithubSkillSource,
  scanGithubSkillWorkspace,
  type GithubTransportPolicy,
} from './github-skill-source.js';

let root = '';
let work = '';
let bare = '';

const git = (cwd: string, args: string[]): void => {
  execFileSync('git', args, {
    cwd,
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
    stdio: 'pipe',
  });
};

const writeSkill = (relative: string, name: string, body = 'Body.'): void => {
  const directory = path.join(work, relative);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(
    path.join(directory, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${name} description\n---\n\n${body}\n`,
  );
};

const publish = (): GitFixture => {
  git(work, ['add', '-A']);
  git(work, ['commit', '-m', 'fixture']);
  fs.rmSync(bare, { recursive: true, force: true });
  git(root, ['clone', '--bare', work, bare]);
  const transport: GithubTransportPolicy = {
    cloneUrlFor: () => bare,
    configArgs: ['-c', 'protocol.file.allow=always'],
  };
  return { transport };
};

interface GitFixture {
  transport: GithubTransportPolicy;
}

const scan = async (source: string, fixture: GitFixture) => scanGithubSkillWorkspace({
  source,
  options: { agentDir: path.join(root, 'agent'), transport: fixture.transport },
});

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-gh-test-'));
  work = path.join(root, 'work');
  bare = path.join(root, 'repo.git');
  fs.mkdirSync(work, { recursive: true });
  fs.mkdirSync(path.join(root, 'agent'), { recursive: true });
  git(work, ['init', '-b', 'main']);
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('parsePublicGithubSkillSource', () => {
  test('accepts the documented public GitHub address forms', () => {
    expect(parsePublicGithubSkillSource('acme/skills')).toEqual({
      repository: 'acme/skills',
      ref: null,
      subpath: null,
      cloneUrl: 'https://github.com/acme/skills.git',
      treeRefSegments: null,
    });
    expect(parsePublicGithubSkillSource('acme/skills#release-1')).toMatchObject({
      repository: 'acme/skills',
      ref: 'release-1',
      subpath: null,
    });
    expect(parsePublicGithubSkillSource('acme/skills@v1.2.0')).toMatchObject({ ref: 'v1.2.0' });
    expect(parsePublicGithubSkillSource('https://github.com/acme/skills')).toMatchObject({
      repository: 'acme/skills',
      ref: null,
      subpath: null,
    });
    expect(parsePublicGithubSkillSource('https://www.github.com/acme/skills.git/')).toMatchObject({
      repository: 'acme/skills',
      ref: null,
    });
    expect(parsePublicGithubSkillSource('https://github.com/acme/skills#main')).toMatchObject({
      repository: 'acme/skills',
      ref: 'main',
    });
    expect(parsePublicGithubSkillSource('https://www.github.com/acme/skills#release-2')).toMatchObject({
      repository: 'acme/skills',
      ref: 'release-2',
    });
    expect(parsePublicGithubSkillSource('https://github.com/acme/skills/tree/main')).toMatchObject({
      ref: 'main',
      subpath: null,
    });
    expect(parsePublicGithubSkillSource('https://github.com/acme/skills/tree/main/skills/review')).toMatchObject({
      ref: 'main',
      subpath: 'skills/review',
      treeRefSegments: ['main', 'skills', 'review'],
    });
    expect(parsePublicGithubSkillSource('https://github.com/acme/skills/blob/main/skills/review/SKILL.md')).toMatchObject({
      ref: 'main',
      subpath: 'skills/review',
    });
    expect(parsePublicGithubSkillSource('https://github.com/acme/skills/blob/main/SKILL.md')).toMatchObject({
      ref: 'main',
      subpath: null,
    });
    expect(parsePublicGithubSkillSource('  https://GitHub.com/ACME/skills  ')).toMatchObject({
      repository: 'ACME/skills',
      ref: null,
    });
  });

  test('rejects credentials, other hosts, other protocols and traversal', () => {
    const rejected = [
      'http://github.com/acme/skills',
      'ssh://git@github.com/acme/skills',
      'git@github.com:acme/skills.git',
      'file:///tmp/skills',
      'https://gitlab.com/acme/skills',
      'https://github.com.evil.test/acme/skills',
      'https://user:secret@github.com/acme/skills',
      'https://github.com/acme/skills?token=1',
      'acme/../skills',
      'acme/skills#-main',
      'acme/skills#main..next',
      'acme/skills#main//next',
      'acme/skills#next.lock',
      'https://github.com/acme/skills/tree/main/%2e%2e/secrets',
      'https://github.com/acme/skills/tree/main/a//b',
      'https://github.com/acme/skills/blob/main/skills/review/README.md',
      'https://github.com/acme/skills/releases',
      '',
    ];
    for (const input of rejected) {
      expect(() => parsePublicGithubSkillSource(input), input).toThrow();
    }
  });
});

describe('scanGithubSkillWorkspace', () => {
  test('discovers skills from marketplace.json and groups them by plugin', async () => {
    writeSkill('plugins/review/skills/code-review', 'code-review');
    writeSkill('plugins/review/custom/extra-skill', 'extra-skill');
    writeSkill('plugins/review', 'review-root');
    writeSkill('plugins/deploy/skills/ship', 'ship');
    fs.mkdirSync(path.join(work, '.claude-plugin'), { recursive: true });
    fs.writeFileSync(
      path.join(work, '.claude-plugin/marketplace.json'),
      JSON.stringify({
        metadata: { pluginRoot: 'plugins' },
        plugins: [
          { name: 'review-suite', source: 'review', skills: ['./skills', './custom'] },
          { name: 'remote-suite', source: { source: 'github', repo: 'other/repo' } },
          { name: 'deploy-suite', source: 'deploy' },
        ],
      }),
    );
    const fixture = publish();

    const workspace = await scan('acme/skills', fixture);
    try {
      expect(workspace.discoveryMode).toBe('marketplace');
      expect(workspace.repository).toBe('acme/skills');
      expect(workspace.ref).toBe('main');
      expect(workspace.commit).toMatch(/^[0-9a-f]{40}$/);
      expect(workspace.candidates.map((candidate) => candidate.name).sort()).toEqual([
        'code-review',
        'extra-skill',
        'review-root',
        'ship',
      ]);
      expect(workspace.candidates.every((candidate) => candidate.pluginName !== undefined)).toBe(true);
      expect(workspace.warnings.join(' ')).toContain('remote-suite');
      expect(workspace.candidates.every((candidate) => candidate.alreadyExists === false)).toBe(true);
    } finally {
      fs.rmSync(workspace.tempDir, { recursive: true, force: true });
    }
  });

  test('falls back to scanning SKILL.md files when the manifest is broken', async () => {
    writeSkill('skills/code-review', 'code-review');
    writeSkill('nested/tools/deploy', 'deploy');
    fs.mkdirSync(path.join(work, '.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(work, '.claude-plugin/marketplace.json'), '{ not json');
    const fixture = publish();

    const workspace = await scan('acme/skills', fixture);
    try {
      expect(workspace.discoveryMode).toBe('scan');
      expect(workspace.candidates.map((candidate) => candidate.name).sort()).toEqual(['code-review', 'deploy']);
      expect(workspace.warnings.join(' ')).toContain('marketplace.json');
    } finally {
      fs.rmSync(workspace.tempDir, { recursive: true, force: true });
    }
  });

  test('keeps the repository root skill as a single document and skips symlinks', async () => {
    writeSkill('', 'root-skill');
    fs.writeFileSync(path.join(work, 'NOTES.md'), 'notes');
    if (process.platform !== 'win32') {
      fs.symlinkSync(path.join(work, 'NOTES.md'), path.join(work, 'linked.md'));
    }
    const fixture = publish();

    const workspace = await scan('acme/skills', fixture);
    try {
      expect(workspace.candidates).toHaveLength(1);
      expect(workspace.candidates[0]).toMatchObject({ name: 'root-skill', repoPath: '.' });
    } finally {
      fs.rmSync(workspace.tempDir, { recursive: true, force: true });
    }
  });

  test('limits discovery to the requested subpath and resolves a branch name with slashes', async () => {
    writeSkill('skills/review', 'code-review');
    writeSkill('other/hidden', 'hidden');
    const fixture = publish();
    git(work, ['checkout', '-b', 'release/1.0']);
    git(work, ['push', bare, 'release/1.0']);
    git(work, ['checkout', 'main']);

    const scoped = await scan('https://github.com/acme/skills/tree/main/skills', fixture);
    try {
      expect(scoped.candidates.map((candidate) => candidate.name)).toEqual(['code-review']);
      expect(scoped.subpath).toBe('skills');
    } finally {
      fs.rmSync(scoped.tempDir, { recursive: true, force: true });
    }

    const slashed = await scan('https://github.com/acme/skills/tree/release/1.0/skills', fixture);
    try {
      expect(slashed.ref).toBe('release/1.0');
      expect(slashed.subpath).toBe('skills');
      expect(slashed.candidates.map((candidate) => candidate.name)).toEqual(['code-review']);
    } finally {
      fs.rmSync(slashed.tempDir, { recursive: true, force: true });
    }
  }, 60_000);

  test('marks an existing target directory and truncates beyond 128 candidates', async () => {
    for (let index = 0; index < 131; index += 1) {
      writeSkill(`skills/skill-${String(index).padStart(3, '0')}`, `skill-${String(index).padStart(3, '0')}`);
    }
    const fixture = publish();
    const agentDir = path.join(root, 'agent');
    fs.mkdirSync(path.join(agentDir, 'skills', 'skill-000'), { recursive: true });

    const workspace = await scan('acme/skills', fixture);
    try {
      expect(workspace.totalCount).toBe(131);
      expect(workspace.truncated).toBe(true);
      expect(workspace.candidates).toHaveLength(128);
      expect(workspace.candidates.find((candidate) => candidate.slug === 'skill-000')?.alreadyExists).toBe(true);
    } finally {
      fs.rmSync(workspace.tempDir, { recursive: true, force: true });
    }
  }, 120_000);

  test('reports a missing branch without leaving a workspace behind', async () => {
    writeSkill('skills/review', 'code-review');
    const fixture = publish();
    await expect(scan('acme/skills#missing', fixture)).rejects.toThrow(/branch or tag/i);
  });
});
