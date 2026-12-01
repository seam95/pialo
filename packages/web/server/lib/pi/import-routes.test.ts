import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { CatalogRefreshResult, WireJson } from '@pialo/contracts';

import { isRecord, isString } from '../shared/object-guards.js';
import { createImportRoutes } from './import-routes.js';
import { createMcpConfigRuntime } from './mcp-config.js';
import { createProjectTrustRuntime } from './project-trust.js';
import type { GithubTransportPolicy } from './github-skill-source.js';
import { createSkillSourcesStore, type SkillSourcesStore } from './skill-sources-store.js';
import { discoverSkillCandidates, type SkillResourceInput } from './skills-governance.js';
import { createSkillsStore } from './skills-store.js';

let root = '';
let home = '';
let project = '';
let agent = '';
let data = '';

const writeSkill = (base: string, relative: string, name: string, body = 'Body.'): void => {
  const directory = path.join(base, relative);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(
    path.join(directory, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${name} description\n---\n\n${body}\n`,
  );
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-import-routes-'));
  home = path.join(root, 'home');
  project = path.join(root, 'project');
  agent = path.join(root, 'agent');
  data = path.join(root, 'data');
  writeSkill(home, '.claude/skills/review', 'review');
  writeSkill(home, '.codex/skills/deploy', 'deploy');
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(agent, { recursive: true });
  fs.mkdirSync(data, { recursive: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

interface TestScanView {
  scanId: string;
  candidates: Array<{ id: string; name: string }>;
}

const scanOf = (value: WireJson): TestScanView => {
  if (!isRecord(value) || !isString(value.scanId) || !Array.isArray(value.candidates)) {
    throw new Error('Unexpected scan result');
  }
  const candidates: Array<{ id: string; name: string }> = [];
  for (const candidate of value.candidates) {
    if (!isRecord(candidate)) continue;
    candidates.push({
      id: isString(candidate.id) ? candidate.id : '',
      name: isString(candidate.name) ? candidate.name : '',
    });
  }
  return { scanId: value.scanId, candidates };
};

interface SetupOptions {
  githubTransport?: GithubTransportPolicy;
  sourcesOverride?: SkillSourcesStore;
}

const setup = (options: SetupOptions = {}) => {
  const trust = createProjectTrustRuntime({ dataDir: data });
  const sources = createSkillSourcesStore({ dataDir: data });
  const skills = createSkillsStore({
    agentDir: agent,
    trust,
    sources,
    candidatesFor: (directory) => {
      const resources: SkillResourceInput[] = [];
      const skillsDirectory = path.join(agent, 'skills');
      if (fs.existsSync(skillsDirectory)) {
        for (const entry of fs.readdirSync(skillsDirectory, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const candidate = path.join(skillsDirectory, entry.name, 'SKILL.md');
          if (fs.existsSync(candidate)) {
            resources.push({
              path: candidate,
              enabled: true,
              metadata: { source: 'auto', scope: 'user', origin: 'top-level', baseDir: agent },
            });
          }
        }
      }
      return discoverSkillCandidates({ cwd: directory ?? agent, agentDir: agent, resources });
    },
  });
  const refresh = vi.fn(async (): Promise<CatalogRefreshResult> => ({ completed: [], deferred: [], failed: [] }));
  const published = vi.fn();
  const routeOptions: Parameters<typeof createImportRoutes>[0] = {
    agentDir: agent,
    home,
    trust,
    skills,
    sources: options.sourcesOverride ?? sources,
    mcp: createMcpConfigRuntime({ dataDir: data, agentDir: agent, isProjectTrusted: (directory) => trust.isPiResourceTrusted(directory) }),
    refreshCatalog: refresh,
    publishCatalogChanged: published,
  };
  if (options.githubTransport !== undefined) routeOptions.githubTransport = options.githubTransport;
  const routes = createImportRoutes(routeOptions);
  return { routes, trust, refresh, published, sources, skills };
};

describe('import routes', () => {
  test('scans supported tools and imports a selected user skill', async () => {
    const { routes, refresh, published } = setup();
    const scan = await routes.handleRequest('import.scanSkills', {});
    const candidates = scanOf(scan).candidates;
    const review = candidates.find((candidate) => candidate.name === 'review');
    expect(review).toBeDefined();

    const result = await routes.handleRequest('import.runSkills', {
      scanId: scanOf(scan).scanId,
      candidateIds: [review?.id ?? ''],
      scope: 'user',
    });
    expect(result).toMatchObject({
      imported: [{ name: 'review', scope: 'user' }],
      skipped: [],
      failed: [],
    });
    expect(fs.readFileSync(path.join(agent, 'skills', 'review', 'SKILL.md'), 'utf8')).toContain('review description');
    expect(refresh).toHaveBeenCalledWith('global', null);
    expect(published).toHaveBeenCalledWith('global', null);
  });

  test('imports a skill that is a top-level symlink without following links inside it', async () => {
    const library = path.join(root, 'library');
    writeSkill(library, 'linked', 'linked');
    fs.writeFileSync(path.join(library, 'linked', 'notes.txt'), 'inside');
    fs.writeFileSync(path.join(root, 'outside.txt'), 'outside');
    fs.symlinkSync(path.join(root, 'outside.txt'), path.join(library, 'linked', 'escape.txt'));
    fs.symlinkSync(path.join(library, 'linked'), path.join(home, '.claude/skills/linked'));

    const { routes } = setup();
    const scan = await routes.handleRequest('import.scanSkills', {});
    const entry = scanOf(scan).candidates.find((candidate) => candidate.name === 'linked');
    const result = await routes.handleRequest('import.runSkills', {
      scanId: scanOf(scan).scanId,
      candidateIds: [entry?.id ?? ''],
      scope: 'user',
    });
    expect(result).toMatchObject({ imported: [{ name: 'linked' }], skipped: [], failed: [] });
    expect(fs.readFileSync(path.join(agent, 'skills', 'linked', 'SKILL.md'), 'utf8')).toContain('linked description');
    expect(fs.readFileSync(path.join(agent, 'skills', 'linked', 'notes.txt'), 'utf8')).toBe('inside');
    expect(fs.existsSync(path.join(agent, 'skills', 'linked', 'escape.txt'))).toBe(false);
  });

  test('skips an existing target and reports a changed source', async () => {
    const { routes } = setup();
    writeSkill(agent, 'skills/review', 'review');
    const scan = await routes.handleRequest('import.scanSkills', {});
    const candidates = scanOf(scan).candidates;
    const review = candidates.find((candidate) => candidate.name === 'review');
    const deploy = candidates.find((candidate) => candidate.name === 'deploy');

    const result = await routes.handleRequest('import.runSkills', {
      scanId: scanOf(scan).scanId,
      candidateIds: [review?.id ?? '', deploy?.id ?? ''],
      scope: 'user',
    });
    expect(result).toMatchObject({
      skipped: [{ name: 'review' }],
      imported: [{ name: 'deploy' }],
    });

    const second = await routes.handleRequest('import.scanSkills', {});
    const secondCandidates = scanOf(second).candidates;
    const changed = secondCandidates.find((candidate) => candidate.name === 'review');
    fs.writeFileSync(
      path.join(home, '.claude/skills/review/SKILL.md'),
      '---\nname: review\ndescription: changed\n---\n\nChanged.\n',
    );
    const stale = await routes.handleRequest('import.runSkills', {
      scanId: scanOf(second).scanId,
      candidateIds: [changed?.id ?? ''],
      scope: 'user',
    });
    expect(stale).toMatchObject({ failed: [{ name: 'review' }] });
  });

  test('rejects a project import without trust and a scan from another client', async () => {
    const { routes, trust } = setup();
    writeSkill(project, '.claude/skills/project-skill', 'project-skill');
    const scan = await routes.handleRequest('import.scanSkills', { directory: project });
    const candidates = scanOf(scan).candidates;
    const entry = candidates.find((candidate) => candidate.name === 'project-skill');

    const blocked = await routes.handleRequest('import.runSkills', {
      scanId: scanOf(scan).scanId,
      candidateIds: [entry?.id ?? ''],
      scope: 'project',
      directory: project,
    });
    expect(blocked).toMatchObject({ failed: [{ name: 'project-skill' }] });

    trust.setPiResourceTrust(project, 'granted');
    const otherClient = await routes.handleRequest(
      'import.runSkills',
      { scanId: scanOf(scan).scanId, candidateIds: [entry?.id ?? ''], scope: 'project', directory: project },
      'another-client',
    );
    expect(otherClient).toMatchObject({ failed: [{ name: 'project-skill' }] });
  });

  test('rejects an attachment above the 2 MiB limit', async () => {
    fs.writeFileSync(path.join(home, '.claude/skills/review/big.bin'), Buffer.alloc(2 * 1024 * 1024 + 1));
    const { routes } = setup();
    const scan = await routes.handleRequest('import.scanSkills', {});
    const entry = scanOf(scan).candidates.find((candidate) => candidate.name === 'review');
    const result = await routes.handleRequest('import.runSkills', {
      scanId: scanOf(scan).scanId,
      candidateIds: [entry?.id ?? ''],
      scope: 'user',
    });
    expect(result).toMatchObject({ failed: [{ name: 'review' }] });
    expect(fs.existsSync(path.join(agent, 'skills', 'review'))).toBe(false);
  });

  test('rejects a project import from a scan without a project', async () => {
    const { routes, trust } = setup();
    trust.setPiResourceTrust(project, 'granted');
    const scan = await routes.handleRequest('import.scanSkills', {});
    const entry = scanOf(scan).candidates.find((candidate) => candidate.name === 'review');
    const result = await routes.handleRequest('import.runSkills', {
      scanId: scanOf(scan).scanId,
      candidateIds: [entry?.id ?? ''],
      scope: 'project',
      directory: project,
    });
    expect(result).toMatchObject({ failed: [{ name: 'review' }] });
  });

  test('scans and imports an external MCP server', async () => {
    fs.writeFileSync(path.join(home, '.claude.json'), `${JSON.stringify({
      mcpServers: { ext: { command: 'node', args: ['server.mjs'] } },
    }, null, 2)}\n`);
    const { routes, refresh } = setup();
    const scan = await routes.handleRequest('import.scanMcp', {});
    const entry = scanOf(scan).candidates.find((candidate) => candidate.name === 'ext');
    const result = await routes.handleRequest('import.runMcp', {
      scanId: scanOf(scan).scanId,
      candidateIds: [entry?.id ?? ''],
      scope: 'user',
    });
    expect(result).toMatchObject({ imported: [{ name: 'ext', scope: 'user' }], skipped: [], failed: [] });
    expect(fs.readFileSync(path.join(agent, 'mcp.json'), 'utf8')).toContain('server.mjs');
    expect(refresh).toHaveBeenCalledWith('global', null);
  });

  test('skips an existing MCP name and rejects project credentials', async () => {
    fs.writeFileSync(path.join(home, '.claude.json'), `${JSON.stringify({
      mcpServers: {
        ext: { command: 'node', args: ['server.mjs'] },
        secret: { command: 'node', args: ['x'], env: { TOKEN: 'plain' } },
      },
    }, null, 2)}\n`);
    fs.mkdirSync(path.join(project, '.pi'), { recursive: true });
    fs.writeFileSync(path.join(project, '.pi', 'mcp.json'), `${JSON.stringify({ mcpServers: { ext: { command: 'node' } } }, null, 2)}\n`);
    const { routes, trust } = setup();
    trust.setPiResourceTrust(project, 'granted');
    const scan = await routes.handleRequest('import.scanMcp', { directory: project });
    const candidates = scanOf(scan).candidates;
    const ext = candidates.find((candidate) => candidate.name === 'ext');
    const secret = candidates.find((candidate) => candidate.name === 'secret');
    const result = await routes.handleRequest('import.runMcp', {
      scanId: scanOf(scan).scanId,
      candidateIds: [ext?.id ?? '', secret?.id ?? ''],
      scope: 'project',
      directory: project,
    });
    expect(result).toMatchObject({
      skipped: [{ name: 'ext' }],
      failed: [{ name: 'secret' }],
    });
    expect(fs.readFileSync(path.join(project, '.pi', 'mcp.json'), 'utf8')).not.toContain('secret');
  });

  test('refuses a target directory that differs from the scan directory', async () => {
    const { routes } = setup();
    writeSkill(project, '.claude/skills/project-skill', 'project-skill');
    const scan = await routes.handleRequest('import.scanSkills', { directory: project });
    const candidates = scanOf(scan).candidates;
    const entry = candidates.find((candidate) => candidate.name === 'project-skill');
    const result = await routes.handleRequest('import.runSkills', {
      scanId: scanOf(scan).scanId,
      candidateIds: [entry?.id ?? ''],
      scope: 'project',
      directory: path.join(root, 'other'),
    });
    expect(result).toMatchObject({ failed: [{ name: 'project-skill' }] });
  });
});

interface GithubFixture {
  work: string;
  bare: string;
  transport: GithubTransportPolicy;
  publish: () => void;
}

const gitSync = (cwd: string, args: string[]): void => {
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

const createGithubFixture = (name: string): GithubFixture => {
  const work = path.join(root, `${name}-work`);
  const bare = path.join(root, `${name}.git`);
  fs.mkdirSync(work, { recursive: true });
  gitSync(work, ['init', '-b', 'main']);
  return {
    work,
    bare,
    transport: { cloneUrlFor: () => bare, configArgs: ['-c', 'protocol.file.allow=always'] },
    publish: () => {
      gitSync(work, ['add', '-A']);
      gitSync(work, ['commit', '-m', 'fixture']);
      if (fs.existsSync(bare)) {
        gitSync(work, ['push', bare, 'main']);
        return;
      }
      gitSync(root, ['clone', '--bare', work, bare]);
    },
  };
};

const writeRepoSkill = (work: string, relative: string, name: string, body = 'Body.'): void => {
  const directory = path.join(work, relative);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(
    path.join(directory, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${name} description\n---\n\n${body}\n`,
  );
};

interface GithubScanView {
  scanId: string;
  repository: string;
  ref: string;
  commit: string;
  discoveryMode: string;
  warnings: string[];
  candidates: Array<{ id: string; name: string; path: string; slug?: string }>;
}

const githubScanOf = (value: WireJson): GithubScanView => {
  if (!isRecord(value) || !isString(value.scanId) || !isString(value.repository) || !Array.isArray(value.candidates)) {
    throw new Error('Unexpected GitHub scan result');
  }
  const candidates: GithubScanView['candidates'] = [];
  for (const candidate of value.candidates) {
    if (!isRecord(candidate)) continue;
    const entry: GithubScanView['candidates'][number] = {
      id: isString(candidate.id) ? candidate.id : '',
      name: isString(candidate.name) ? candidate.name : '',
      path: isString(candidate.path) ? candidate.path : '',
    };
    if (isString(candidate.slug)) entry.slug = candidate.slug;
    candidates.push(entry);
  }
  return {
    scanId: value.scanId,
    repository: value.repository,
    ref: isString(value.ref) ? value.ref : '',
    commit: isString(value.commit) ? value.commit : '',
    discoveryMode: isString(value.discoveryMode) ? value.discoveryMode : '',
    warnings: Array.isArray(value.warnings) ? value.warnings.filter(isString) : [],
    candidates,
  };
};

describe('github skill import', () => {
  test('scans a repository, imports the selected skill and tracks its source', async () => {
    const fixture = createGithubFixture('acme');
    writeRepoSkill(fixture.work, 'skills/code-review', 'code-review', 'First version.');
    fixture.publish();
    const { routes, skills } = setup({ githubTransport: fixture.transport });
    try {
      const scan = githubScanOf(await routes.handleRequest('import.scanGithubSkills', { source: 'acme/skills' }));
      expect(scan).toMatchObject({ repository: 'acme/skills', ref: 'main', discoveryMode: 'scan' });
      expect(scan.commit).toMatch(/^[0-9a-f]{40}$/);
      const candidate = scan.candidates.find((entry) => entry.name === 'code-review');
      expect(candidate).toMatchObject({ path: 'skills/code-review', slug: 'code-review' });

      const result = await routes.handleRequest('import.runSkills', {
        scanId: scan.scanId,
        candidateIds: [candidate?.id ?? ''],
        scope: 'user',
      });
      expect(result).toMatchObject({ imported: [{ name: 'code-review', scope: 'user' }], skipped: [], failed: [] });
      expect(fs.readFileSync(path.join(agent, 'skills', 'code-review', 'SKILL.md'), 'utf8')).toContain('First version.');

      const snapshot = await skills.listManaged();
      const tracked = snapshot.skills.find((entry) => entry.id === 'user:skills/code-review/SKILL.md');
      expect(tracked?.origin).toMatchObject({
        kind: 'github',
        repository: 'acme/skills',
        ref: 'main',
        repoPath: 'skills/code-review',
        commit: scan.commit,
      });
      expect(snapshot.sourcesStatus).toBe('ok');

      const check = await routes.handleRequest('import.checkSkillUpdates', {});
      expect(check).toMatchObject({ sourcesStatus: 'ok', items: [{ status: 'up-to-date', currentCommit: scan.commit }] });
    } finally {
      routes.dispose();
    }
  }, 60_000);

  test('detects a local edit, then updates from the remote source on request', async () => {
    const fixture = createGithubFixture('acme');
    writeRepoSkill(fixture.work, 'skills/code-review', 'code-review', 'First version.');
    fixture.publish();
    const { routes } = setup({ githubTransport: fixture.transport });
    try {
      const scan = githubScanOf(await routes.handleRequest('import.scanGithubSkills', { source: 'acme/skills' }));
      const candidate = scan.candidates[0];
      await routes.handleRequest('import.runSkills', {
        scanId: scan.scanId,
        candidateIds: [candidate?.id ?? ''],
        scope: 'user',
      });

      writeRepoSkill(fixture.work, 'skills/code-review', 'code-review', 'Second version.');
      fixture.publish();
      const check = await routes.handleRequest('import.checkSkillUpdates', {});
      expect(check).toMatchObject({ items: [{ status: 'update-available' }] });

      fs.writeFileSync(
        path.join(agent, 'skills', 'code-review', 'SKILL.md'),
        '---\nname: code-review\ndescription: code-review description\n---\n\nLocal edit.\n',
      );
      const conflict = await routes.handleRequest('import.updateSkillFromSource', {
        id: 'user:skills/code-review/SKILL.md',
        scope: 'user',
      });
      expect(conflict).toMatchObject({ status: 'local-changes-conflict' });
      expect(fs.readFileSync(path.join(agent, 'skills', 'code-review', 'SKILL.md'), 'utf8')).toContain('Local edit.');

      const updated = await routes.handleRequest('import.updateSkillFromSource', {
        id: 'user:skills/code-review/SKILL.md',
        scope: 'user',
        overwriteLocalChanges: true,
      });
      expect(updated).toMatchObject({ status: 'updated' });
      expect(fs.readFileSync(path.join(agent, 'skills', 'code-review', 'SKILL.md'), 'utf8')).toContain('Second version.');

      const after = await routes.handleRequest('import.checkSkillUpdates', {});
      expect(after).toMatchObject({ items: [{ status: 'up-to-date' }] });
    } finally {
      routes.dispose();
    }
  }, 60_000);

  test('restores the previous skill when the source record cannot be written', async () => {
    const fixture = createGithubFixture('acme');
    writeRepoSkill(fixture.work, 'skills/code-review', 'code-review', 'First version.');
    fixture.publish();
    const sources = createSkillSourcesStore({ dataDir: data });
    let failWrites = false;
    const wrapped: SkillSourcesStore = {
      ...sources,
      upsert: async (input) => {
        if (failWrites) throw new Error('disk full');
        return sources.upsert(input);
      },
    };
    const { routes } = setup({ githubTransport: fixture.transport, sourcesOverride: wrapped });
    try {
      const scan = githubScanOf(await routes.handleRequest('import.scanGithubSkills', { source: 'acme/skills' }));
      await routes.handleRequest('import.runSkills', {
        scanId: scan.scanId,
        candidateIds: [scan.candidates[0]?.id ?? ''],
        scope: 'user',
      });

      writeRepoSkill(fixture.work, 'skills/code-review', 'code-review', 'Second version.');
      fixture.publish();
      failWrites = true;
      await expect(routes.handleRequest('import.updateSkillFromSource', {
        id: 'user:skills/code-review/SKILL.md',
        scope: 'user',
      })).rejects.toThrow(/disk full/);

      expect(fs.readFileSync(path.join(agent, 'skills', 'code-review', 'SKILL.md'), 'utf8')).toContain('First version.');
      expect(sources.lookup('user:skills/code-review/SKILL.md', null)?.commit).toBe(scan.commit);
    } finally {
      routes.dispose();
    }
  }, 60_000);

  test('keeps a failing repository from hiding another repository result', async () => {
    const good = createGithubFixture('good');
    writeRepoSkill(good.work, 'skills/alpha', 'alpha');
    good.publish();
    const bad = createGithubFixture('bad');
    writeRepoSkill(bad.work, 'skills/beta', 'beta');
    bad.publish();
    const transport: GithubTransportPolicy = {
      cloneUrlFor: (repository) => {
        if (repository === 'acme/good') return good.bare;
        if (repository === 'acme/bad') return bad.bare;
        return path.join(root, 'missing.git');
      },
      configArgs: ['-c', 'protocol.file.allow=always'],
    };
    const { routes } = setup({ githubTransport: transport });
    try {
      for (const source of ['acme/good', 'acme/bad']) {
        const scan = githubScanOf(await routes.handleRequest('import.scanGithubSkills', { source }));
        expect(scan.candidates).toHaveLength(1);
        const result = await routes.handleRequest('import.runSkills', {
          scanId: scan.scanId,
          candidateIds: [scan.candidates[0]?.id ?? ''],
          scope: 'user',
        });
        expect(result).toMatchObject({ imported: [{ scope: 'user' }] });
      }

      fs.rmSync(bad.bare, { recursive: true, force: true });
      const check = await routes.handleRequest('import.checkSkillUpdates', {});
      if (!isRecord(check) || !Array.isArray(check.items)) throw new Error('Unexpected update check');
      const items: Array<{ id: string; status: string }> = [];
      for (const item of check.items) {
        if (!isRecord(item) || !isString(item.id)) continue;
        items.push({ id: item.id, status: isString(item.status) ? item.status : '' });
      }
      const alpha = items.find((item) => item.id.includes('alpha'));
      const beta = items.find((item) => item.id.includes('beta'));
      expect(alpha?.status).toBe('up-to-date');
      expect(beta?.status).toBe('error');
    } finally {
      routes.dispose();
    }
  }, 60_000);
  test('imports a repository root skill as a single document', async () => {
    const fixture = createGithubFixture('root');
    writeRepoSkill(fixture.work, '', 'root-skill');
    fs.writeFileSync(path.join(fixture.work, 'notes.txt'), 'notes');
    fs.mkdirSync(path.join(fixture.work, 'src'), { recursive: true });
    fs.writeFileSync(path.join(fixture.work, 'src', 'unrelated.ts'), 'export {};');
    fixture.publish();
    const { routes } = setup({ githubTransport: fixture.transport });
    try {
      const scan = githubScanOf(await routes.handleRequest('import.scanGithubSkills', { source: 'acme/root' }));
      expect(scan.candidates[0]).toMatchObject({ path: '.', slug: 'root-skill' });
      const result = await routes.handleRequest('import.runSkills', {
        scanId: scan.scanId,
        candidateIds: [scan.candidates[0]?.id ?? ''],
        scope: 'user',
      });
      expect(result).toMatchObject({ imported: [{ name: 'root-skill' }] });
      expect(fs.readdirSync(path.join(agent, 'skills', 'root-skill'))).toEqual(['SKILL.md']);
    } finally {
      routes.dispose();
    }
  }, 60_000);

  test('reports up to date without overwriting a local edit when the remote did not move', async () => {
    const fixture = createGithubFixture('steady');
    writeRepoSkill(fixture.work, 'skills/code-review', 'code-review', 'First version.');
    fixture.publish();
    const { routes } = setup({ githubTransport: fixture.transport });
    try {
      const scan = githubScanOf(await routes.handleRequest('import.scanGithubSkills', { source: 'acme/steady' }));
      await routes.handleRequest('import.runSkills', {
        scanId: scan.scanId,
        candidateIds: [scan.candidates[0]?.id ?? ''],
        scope: 'user',
      });
      const target = path.join(agent, 'skills', 'code-review', 'SKILL.md');
      fs.writeFileSync(target, '---\nname: code-review\ndescription: code-review description\n---\n\nLocal edit.\n');

      const outcome = await routes.handleRequest('import.updateSkillFromSource', {
        id: 'user:skills/code-review/SKILL.md',
        scope: 'user',
      });
      expect(outcome).toMatchObject({ status: 'up-to-date' });
      expect(fs.readFileSync(target, 'utf8')).toContain('Local edit.');
    } finally {
      routes.dispose();
    }
  }, 60_000);

  test('rejects a scan that outlived its time to live', async () => {
    const { routes } = setup();
    const scan = scanOf(await routes.handleRequest('import.scanSkills', {}));
    const entry = scan.candidates.find((candidate) => candidate.name === 'review');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60 * 1000);
    try {
      const result = await routes.handleRequest('import.runSkills', {
        scanId: scan.scanId,
        candidateIds: [entry?.id ?? ''],
        scope: 'user',
      });
      expect(result).toMatchObject({ failed: [{ reason: expect.stringContaining('expired') }] });
      expect(fs.existsSync(path.join(agent, 'skills', 'review'))).toBe(false);
    } finally {
      clock.mockRestore();
    }
  });

});
