import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createProjectConfigRuntime } from '../projects/project-config.js';
import { createProjectIdFromPath } from '../projects/project-id.js';
import { worktreeTeardownOf } from '../projects/worktree-setup.js';
import { cleanupIntegratedWorktree } from './integrate-cleanup.js';
import { computeIntegratePlan, integrateWorktreeCommits } from './service.js';

const roots: string[] = [];
const previousDataDir = process.env.PIALO_DATA_DIR;
const previousTmpDir = process.env.PIALO_INTEGRATE_TMP_DIR;

afterEach(() => {
  if (previousDataDir === undefined) delete process.env.PIALO_DATA_DIR;
  else process.env.PIALO_DATA_DIR = previousDataDir;
  if (previousTmpDir === undefined) delete process.env.PIALO_INTEGRATE_TMP_DIR;
  else process.env.PIALO_INTEGRATE_TMP_DIR = previousTmpDir;
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

const createRepo = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-cleanup-'));
  roots.push(root);
  process.env.PIALO_DATA_DIR = path.join(root, 'data');
  process.env.PIALO_INTEGRATE_TMP_DIR = path.join(root, 'integrate-tmp');
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'test@example.test');
  git(repo, 'config', 'user.name', 'Test');
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n');
  fs.writeFileSync(path.join(repo, 'file.txt'), 'base\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'base');
  return { root, repo };
};

const addWorktree = (root: string, repo: string, name: string, branch: string) => {
  const target = path.join(root, name);
  git(repo, 'worktree', 'add', '-q', '-b', branch, target);
  return target;
};

const commitInWorktree = (worktree: string, content: string, message: string) => {
  fs.writeFileSync(path.join(worktree, 'file.txt'), content);
  git(worktree, 'add', '.');
  git(worktree, 'commit', '-q', '-m', message);
};

const integrateAll = async (repo: string, sourceBranch: string, targetBranch: string) => {
  const plan = await computeIntegratePlan({ repoRoot: repo, sourceBranch, targetBranch });
  return integrateWorktreeCommits(plan, {});
};

const createSessionManager = () => {
  let sessions: Array<{ sessionId: string; directory: string }> = [];
  const moved: Array<{ sessionId: string; sourceDirectory: string; destinationDirectory: string }> = [];
  return {
    moved,
    setSessions: (next: Array<{ sessionId: string; directory: string }>) => {
      sessions = next;
    },
    listSessionsUnderRoots: async (candidateRoots: string[]) => sessions.filter((session) => candidateRoots.some(
      (root) => session.directory === root || session.directory.startsWith(`${root}${path.sep}`),
    )),
    relocateSessionDirectory: async (input: {
      sessionId: string;
      sourceDirectory: string;
      destinationDirectory: string;
    }) => {
      moved.push(input);
      sessions = sessions.map((session) => (
        session.sessionId === input.sessionId ? { ...session, directory: input.destinationDirectory } : session
      ));
      return { sessionId: input.sessionId, from: input.sourceDirectory, to: input.destinationDirectory };
    },
  };
};

const cleanupDependencies = (overrides: Partial<Parameters<typeof cleanupIntegratedWorktree>[1]> = {}) => ({
  sessionManager: createSessionManager(),
  readTeardownCommand: async () => undefined,
  projectRoots: () => [],
  isCheckoutBusy: () => false,
  ...overrides,
});

describe('integrated worktree cleanup', () => {
  it('removes a clean integrated worktree, runs teardown, moves sessions back and deletes the branch', async () => {
    const { root, repo } = createRepo();
    const worktree = addWorktree(root, repo, 'feature', 'feature');
    commitInWorktree(worktree, 'feature\n', 'feature change');
    await integrateAll(repo, 'feature', 'main');
    fs.mkdirSync(path.join(worktree, 'node_modules'));
    fs.mkdirSync(path.join(worktree, 'sub'));
    fs.mkdirSync(path.join(repo, 'sub'));

    const sessionManager = createSessionManager();
    sessionManager.setSessions([{ sessionId: 'ses_1', directory: path.join(worktree, 'sub') }]);
    const teardownLog = path.join(root, 'teardown.log');
    const readTeardownCommand = vi.fn(async () => `printf teardown > "${teardownLog}"`);

    const result = await cleanupIntegratedWorktree({
      sourceWorktreePath: worktree,
      sourceBranch: 'feature',
      targetBranch: 'main',
    }, cleanupDependencies({ sessionManager, readTeardownCommand }));

    expect(result).toEqual({
      status: 'removed',
      directory: worktree,
      branch: 'feature',
      branchDeleted: true,
      relocatedSessionIds: ['ses_1'],
    });
    expect(fs.existsSync(worktree)).toBe(false);
    expect(readTeardownCommand).toHaveBeenCalledWith(expect.any(String), expect.any(String));
    expect(fs.readFileSync(teardownLog, 'utf8')).toBe('teardown');
    expect(sessionManager.moved).toEqual([{
      sessionId: 'ses_1',
      sourceDirectory: path.join(worktree, 'sub'),
      destinationDirectory: path.join(fs.realpathSync(repo), 'sub'),
    }]);
    expect(git(repo, 'branch', '--list', 'feature')).toBe('');
  });

  it('keeps a branch that is the remote default and still reports the worktree removed', async () => {
    const { root, repo } = createRepo();
    git(repo, 'remote', 'add', 'origin', 'https://example.test/repo.git');
    git(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/feature');
    const worktree = addWorktree(root, repo, 'feature', 'feature');
    commitInWorktree(worktree, 'feature\n', 'feature change');
    await integrateAll(repo, 'feature', 'main');

    const result = await cleanupIntegratedWorktree({
      sourceWorktreePath: worktree,
      sourceBranch: 'feature',
      targetBranch: 'main',
    }, cleanupDependencies());

    expect(result).toMatchObject({ status: 'removed', branchDeleted: false });
    expect(git(repo, 'branch', '--list', 'feature')).toContain('feature');
  });

  it('removes a clean worktree that contains an initialized, clean submodule', async () => {
    const { root, repo } = createRepo();
    const library = path.join(root, 'library');
    fs.mkdirSync(library);
    git(library, 'init', '-q', '-b', 'main');
    git(library, 'config', 'user.email', 'test@example.test');
    git(library, 'config', 'user.name', 'Test');
    fs.writeFileSync(path.join(library, 'index.txt'), 'library\n');
    git(library, 'add', '.');
    git(library, 'commit', '-q', '-m', 'library');
    const worktree = addWorktree(root, repo, 'feature', 'feature');
    git(worktree, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', library, 'modules/library');
    git(worktree, 'commit', '-q', '-m', 'add submodule');
    await integrateAll(repo, 'feature', 'main');

    const result = await cleanupIntegratedWorktree({
      sourceWorktreePath: worktree,
      sourceBranch: 'feature',
      targetBranch: 'main',
    }, cleanupDependencies());

    expect(result).toMatchObject({ status: 'removed', branchDeleted: true });
    expect(fs.existsSync(worktree)).toBe(false);
  });

  it('skips the primary worktree and configured project roots', async () => {
    const { root, repo } = createRepo();
    const worktree = addWorktree(root, repo, 'feature', 'feature');
    commitInWorktree(worktree, 'feature\n', 'feature change');
    await integrateAll(repo, 'feature', 'main');

    const primary = await cleanupIntegratedWorktree({
      sourceWorktreePath: repo,
      sourceBranch: 'main',
      targetBranch: 'main',
    }, cleanupDependencies());
    expect(primary).toMatchObject({ status: 'skipped', reason: 'primary_worktree' });

    fs.mkdirSync(path.join(worktree, 'app'));
    const protectedRoot = await cleanupIntegratedWorktree({
      sourceWorktreePath: worktree,
      sourceBranch: 'feature',
      targetBranch: 'main',
    }, cleanupDependencies({ projectRoots: () => [path.join(worktree, 'app')] }));
    expect(protectedRoot).toMatchObject({ status: 'skipped', reason: 'protected_project_root' });
    expect(fs.existsSync(worktree)).toBe(true);
  });

  it('skips a locked worktree', async () => {
    const { root, repo } = createRepo();
    const worktree = addWorktree(root, repo, 'feature', 'feature');
    commitInWorktree(worktree, 'feature\n', 'feature change');
    await integrateAll(repo, 'feature', 'main');
    git(repo, 'worktree', 'lock', worktree);

    const result = await cleanupIntegratedWorktree({
      sourceWorktreePath: worktree,
      sourceBranch: 'feature',
      targetBranch: 'main',
    }, cleanupDependencies());

    expect(result).toMatchObject({ status: 'skipped', reason: 'not_registered_or_locked' });
    expect(fs.existsSync(worktree)).toBe(true);
  });

  it('skips dirty changes and unintegrated commits', async () => {
    const { root, repo } = createRepo();
    const worktree = addWorktree(root, repo, 'feature', 'feature');
    commitInWorktree(worktree, 'feature\n', 'feature change');

    const unmerged = await cleanupIntegratedWorktree({
      sourceWorktreePath: worktree,
      sourceBranch: 'feature',
      targetBranch: 'main',
    }, cleanupDependencies());
    expect(unmerged).toMatchObject({ status: 'skipped', reason: 'unmerged_commits' });

    await integrateAll(repo, 'feature', 'main');
    fs.writeFileSync(path.join(worktree, 'dirty.txt'), 'dirty\n');
    const dirty = await cleanupIntegratedWorktree({
      sourceWorktreePath: worktree,
      sourceBranch: 'feature',
      targetBranch: 'main',
    }, cleanupDependencies());
    expect(dirty).toMatchObject({ status: 'skipped', reason: 'dirty_working_tree' });
    expect(fs.existsSync(worktree)).toBe(true);
  });

  it('skips a checkout with active sessions', async () => {
    const { root, repo } = createRepo();
    const worktree = addWorktree(root, repo, 'feature', 'feature');
    commitInWorktree(worktree, 'feature\n', 'feature change');
    await integrateAll(repo, 'feature', 'main');

    const result = await cleanupIntegratedWorktree({
      sourceWorktreePath: worktree,
      sourceBranch: 'feature',
      targetBranch: 'main',
    }, cleanupDependencies({ isCheckoutBusy: () => true }));

    expect(result).toMatchObject({ status: 'skipped', reason: 'active_sessions' });
    expect(fs.existsSync(worktree)).toBe(true);
  });

  it('fails without removing the worktree when sessions cannot move out', async () => {
    const { root, repo } = createRepo();
    const worktree = addWorktree(root, repo, 'feature', 'feature');
    commitInWorktree(worktree, 'feature\n', 'feature change');
    await integrateAll(repo, 'feature', 'main');
    const sessionManager = createSessionManager();
    sessionManager.setSessions([{ sessionId: 'ses_1', directory: worktree }]);
    sessionManager.relocateSessionDirectory = async () => {
      throw new Error('relocation refused');
    };

    const result = await cleanupIntegratedWorktree({
      sourceWorktreePath: worktree,
      sourceBranch: 'feature',
      targetBranch: 'main',
    }, cleanupDependencies({ sessionManager }));

    expect(result).toEqual({ status: 'failed', directory: worktree, message: 'relocation refused' });
    expect(fs.existsSync(worktree)).toBe(true);
  });
});


describe('integrated worktree cleanup with the project setup', () => {
  it('finds the personal setup by path-derived project id and runs the teardown command', async () => {
    const { root, repo } = createRepo();
    const worktree = addWorktree(root, repo, 'feature', 'feature');
    commitInWorktree(worktree, 'feature\n', 'feature change');
    await integrateAll(repo, 'feature', 'main');
    const projectPath = fs.realpathSync(repo);
    const projectID = createProjectIdFromPath(projectPath);
    expect(projectID.startsWith('path_')).toBe(true);
    const projectsDir = path.join(root, 'projects');
    fs.mkdirSync(projectsDir, { recursive: true });
    const teardownLog = path.join(root, 'teardown-project.log');
    fs.writeFileSync(path.join(projectsDir, `${projectID}.json`), JSON.stringify({
      projectPath,
      teardownWorktree: [`printf teardown > "${teardownLog}"`],
    }));
    const projectConfig = createProjectConfigRuntime({
      fsPromises: fs.promises,
      path,
      projectsDirPath: projectsDir,
      createTaskID: () => 'task-1',
    });
    const seen: Array<{ projectID: string; projectPath: string }> = [];

    const result = await cleanupIntegratedWorktree({
      sourceWorktreePath: worktree,
      sourceBranch: 'feature',
      targetBranch: 'main',
    }, cleanupDependencies({
      readTeardownCommand: async (id, projectPathOfCall) => {
        seen.push({ projectID: id, projectPath: projectPathOfCall });
        return worktreeTeardownOf(await projectConfig.readProjectSetup(id), projectPathOfCall) || undefined;
      },
    }));

    expect(result).toMatchObject({ status: 'removed', branchDeleted: true });
    expect(seen).toEqual([{ projectID, projectPath }]);
    expect(fs.readFileSync(teardownLog, 'utf8')).toBe('teardown');
  });

  it('treats a project root reached through a symlinked path as protected', async () => {
    const { root, repo } = createRepo();
    const worktree = addWorktree(root, repo, 'feature', 'feature');
    commitInWorktree(worktree, 'feature\n', 'feature change');
    await integrateAll(repo, 'feature', 'main');
    fs.mkdirSync(path.join(worktree, 'app'));
    const symlinkedRoot = path.join(root, 'project-link');
    fs.symlinkSync(worktree, symlinkedRoot, 'dir');

    const result = await cleanupIntegratedWorktree({
      sourceWorktreePath: worktree,
      sourceBranch: 'feature',
      targetBranch: 'main',
    }, cleanupDependencies({ projectRoots: () => [path.join(symlinkedRoot, 'app')] }));

    expect(result).toMatchObject({ status: 'skipped', reason: 'protected_project_root' });
    expect(fs.existsSync(worktree)).toBe(true);
  });

  it('skips a worktree that moved to a detached HEAD', async () => {
    const { root, repo } = createRepo();
    const worktree = addWorktree(root, repo, 'feature', 'feature');
    commitInWorktree(worktree, 'feature\n', 'feature change');
    await integrateAll(repo, 'feature', 'main');
    git(worktree, 'checkout', '-q', '--detach');

    const result = await cleanupIntegratedWorktree({
      sourceWorktreePath: worktree,
      sourceBranch: 'feature',
      targetBranch: 'main',
    }, cleanupDependencies());

    expect(result).toMatchObject({ status: 'skipped', reason: 'branch_mismatch' });
    expect(fs.existsSync(worktree)).toBe(true);
  });
});
