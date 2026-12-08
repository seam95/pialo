import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import '../git/service.js';
import { integrateGit, provideIntegrateGitPort } from '../git/integrate-git-port.js';
import { carryWorkingTreeChanges, WorktreeCarryError } from './worktree-carry.js';

const roots: string[] = [];
const realPort = integrateGit();

afterEach(() => {
  provideIntegrateGitPort(realPort);
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

const createRepo = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-carry-'));
  roots.push(root);
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'test@example.test');
  git(repo, 'config', 'user.name', 'Test');
  fs.writeFileSync(path.join(repo, 'file.txt'), 'base\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'base');
  const commit = git(repo, 'rev-parse', 'HEAD');
  const worktree = path.join(root, 'feature');
  git(repo, 'worktree', 'add', '-q', '-b', 'feature', worktree);
  return { root, repo, worktree, commit };
};

describe('carrying uncommitted changes into a worktree', () => {
  it('moves tracked and untracked changes into the target and leaves the source clean', async () => {
    const { repo, worktree, commit } = createRepo();
    fs.writeFileSync(path.join(repo, 'file.txt'), 'changed\n');
    fs.writeFileSync(path.join(repo, 'added.txt'), 'new file\n');

    await expect(carryWorkingTreeChanges({
      sourceDirectory: repo,
      targetDirectory: worktree,
      expectedBaseCommit: commit,
    })).resolves.toEqual({ carried: true });

    expect(fs.readFileSync(path.join(worktree, 'file.txt'), 'utf8')).toBe('changed\n');
    expect(fs.readFileSync(path.join(worktree, 'added.txt'), 'utf8')).toBe('new file\n');
    expect(fs.readFileSync(path.join(repo, 'file.txt'), 'utf8')).toBe('base\n');
    expect(fs.existsSync(path.join(repo, 'added.txt'))).toBe(false);
    expect(git(repo, 'stash', 'list')).toBe('');
  });

  it('keeps a user stash that exists beside the carry marker', async () => {
    const { repo, worktree, commit } = createRepo();
    fs.writeFileSync(path.join(repo, 'file.txt'), 'older change\n');
    git(repo, 'stash', 'push', '-m', 'user stash');
    fs.writeFileSync(path.join(repo, 'file.txt'), 'newer change\n');

    await carryWorkingTreeChanges({
      sourceDirectory: repo,
      targetDirectory: worktree,
      expectedBaseCommit: commit,
    });

    expect(git(repo, 'stash', 'list')).toContain('user stash');
    expect(git(repo, 'stash', 'list')).not.toContain('pialo-carry:');
    expect(fs.readFileSync(path.join(worktree, 'file.txt'), 'utf8')).toBe('newer change\n');
  });

  it('cleans the target before falling back to an unindexed apply', async () => {
    const { repo, worktree, commit } = createRepo();
    fs.writeFileSync(path.join(repo, 'file.txt'), 'carried\n');
    fs.writeFileSync(path.join(worktree, 'file.txt'), 'local target change\n');
    git(worktree, 'add', 'file.txt');

    await expect(carryWorkingTreeChanges({
      sourceDirectory: repo,
      targetDirectory: worktree,
      expectedBaseCommit: commit,
    })).resolves.toEqual({ carried: true });

    expect(fs.readFileSync(path.join(worktree, 'file.txt'), 'utf8')).toBe('carried\n');
    expect(git(worktree, 'status', '--porcelain')).toBe('M file.txt');
    expect(git(repo, 'stash', 'list')).toBe('');
  });

  it('restores the source and keeps the stash when both applies fail', async () => {
    const { repo, worktree, commit } = createRepo();
    fs.writeFileSync(path.join(repo, 'file.txt'), 'carried\n');
    let targetAttempts = 0;
    provideIntegrateGitPort({
      ...realPort,
      run: async (cwd, args, options) => {
        if (path.resolve(cwd) === path.resolve(worktree) && args[0] === 'stash' && args[1] === 'apply') {
          targetAttempts += 1;
          return { success: false, exitCode: 1, stdout: '', stderr: 'apply failed' };
        }
        return realPort.run(cwd, args, options);
      },
    });

    let error: WorktreeCarryError | undefined;
    try {
      await carryWorkingTreeChanges({
        sourceDirectory: repo,
        targetDirectory: worktree,
        expectedBaseCommit: commit,
      });
    } catch (failure) {
      if (failure instanceof WorktreeCarryError) error = failure;
    }

    expect(targetAttempts).toBe(2);
    expect(error).toBeInstanceOf(WorktreeCarryError);
    expect(error?.stashSha).toBeUndefined();
    expect(fs.readFileSync(path.join(repo, 'file.txt'), 'utf8')).toBe('carried\n');
    expect(git(repo, 'stash', 'list')).toBe('');
  });

  it('keeps the stash and reports its sha when the source cannot be restored either', async () => {
    const { repo, worktree, commit } = createRepo();
    fs.writeFileSync(path.join(repo, 'file.txt'), 'carried\n');
    provideIntegrateGitPort({
      ...realPort,
      run: async (cwd, args, options) => {
        if ((path.resolve(cwd) === path.resolve(worktree) || path.resolve(cwd) === path.resolve(repo))
          && args[0] === 'stash' && args[1] === 'apply') {
          return { success: false, exitCode: 1, stdout: '', stderr: 'apply failed' };
        }
        return realPort.run(cwd, args, options);
      },
    });

    let error: WorktreeCarryError | undefined;
    try {
      await carryWorkingTreeChanges({
        sourceDirectory: repo,
        targetDirectory: worktree,
        expectedBaseCommit: commit,
      });
    } catch (failure) {
      if (failure instanceof WorktreeCarryError) error = failure;
    }

    expect(error).toBeInstanceOf(WorktreeCarryError);
    const stashSha = error?.stashSha;
    expect(stashSha).toMatch(/^[0-9a-f]{40}$/);
    expect(git(repo, 'stash', 'list', '--format=%H')).toContain(stashSha ?? '');
    expect(error?.message).toContain(stashSha ?? '');
  });

  it('returns not carried when the source is already clean', async () => {
    const { repo, worktree, commit } = createRepo();

    await expect(carryWorkingTreeChanges({
      sourceDirectory: repo,
      targetDirectory: worktree,
      expectedBaseCommit: commit,
    })).resolves.toEqual({ carried: false });
  });

  it('refuses a target worktree that starts at a different commit', async () => {
    const { root, repo } = createRepo();
    fs.writeFileSync(path.join(repo, 'file.txt'), 'carried\n');
    const firstCommit = git(repo, 'rev-parse', 'HEAD');
    const other = path.join(root, 'other');
    git(repo, 'worktree', 'add', '-q', '-b', 'other', other, firstCommit);
    fs.writeFileSync(path.join(other, 'file.txt'), 'other\n');
    git(other, 'commit', '-q', '-am', 'move on');

    await expect(carryWorkingTreeChanges({
      sourceDirectory: repo,
      targetDirectory: other,
      expectedBaseCommit: firstCommit,
    })).rejects.toThrow(/different commit/);
    expect(fs.readFileSync(path.join(repo, 'file.txt'), 'utf8')).toBe('carried\n');
    expect(git(repo, 'stash', 'list')).toBe('');
  });

  it('restores a failed carry with the staged index intact', async () => {
    const { repo, worktree, commit } = createRepo();
    fs.writeFileSync(path.join(repo, 'file.txt'), 'staged change\n');
    git(repo, 'add', 'file.txt');
    provideIntegrateGitPort({
      ...realPort,
      run: async (cwd, args, options) => {
        if ((path.resolve(cwd) === path.resolve(worktree) || path.resolve(cwd) === path.resolve(repo))
          && args[0] === 'stash' && args[1] === 'apply' && !args.includes('--index')) {
          return { success: false, exitCode: 1, stdout: '', stderr: 'apply failed' };
        }
        if (path.resolve(cwd) === path.resolve(worktree) && args[0] === 'stash' && args[1] === 'apply') {
          return { success: false, exitCode: 1, stdout: '', stderr: 'apply failed' };
        }
        return realPort.run(cwd, args, options);
      },
    });

    await expect(carryWorkingTreeChanges({
      sourceDirectory: repo,
      targetDirectory: worktree,
      expectedBaseCommit: commit,
    })).rejects.toThrow(/restored in the original checkout/);
    expect(git(repo, 'diff', '--cached', '--name-only')).toBe('file.txt');
    expect(git(repo, 'stash', 'list')).toBe('');
  });

  it('refuses a source that moved past the expected base commit', async () => {
    const { repo, worktree, commit } = createRepo();
    fs.writeFileSync(path.join(repo, 'next.txt'), 'next\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'next');

    await expect(carryWorkingTreeChanges({
      sourceDirectory: repo,
      targetDirectory: worktree,
      expectedBaseCommit: commit,
    })).rejects.toThrow(/moved past the base commit/);
  });

  it('refuses an unborn checkout, a pending merge and dirty submodules', async () => {
    const { root, repo, worktree, commit } = createRepo();
    fs.writeFileSync(path.join(repo, 'file.txt'), 'carried\n');

    const empty = path.join(root, 'empty');
    fs.mkdirSync(empty);
    git(empty, 'init', '-q');
    await expect(carryWorkingTreeChanges({
      sourceDirectory: empty,
      targetDirectory: worktree,
      expectedBaseCommit: commit,
    })).rejects.toThrow(/no commit yet/);

    fs.writeFileSync(await gitPath(repo, 'MERGE_HEAD'), `${commit}\n`);
    await expect(carryWorkingTreeChanges({
      sourceDirectory: repo,
      targetDirectory: worktree,
      expectedBaseCommit: commit,
    })).rejects.toThrow(/git operation in progress/);
    fs.rmSync(await gitPath(repo, 'MERGE_HEAD'));

    const library = path.join(root, 'library');
    fs.mkdirSync(library);
    git(library, 'init', '-q', '-b', 'main');
    git(library, 'config', 'user.email', 'test@example.test');
    git(library, 'config', 'user.name', 'Test');
    fs.writeFileSync(path.join(library, 'index.txt'), 'library\n');
    git(library, 'add', '.');
    git(library, 'commit', '-q', '-m', 'library');
    git(repo, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', library, 'modules/library');
    git(repo, 'commit', '-q', '-m', 'add submodule');
    const submoduleHead = git(repo, 'rev-parse', 'HEAD');
    git(worktree, 'reset', '-q', '--hard', submoduleHead);
    git(worktree, '-c', 'protocol.file.allow=always', 'submodule', 'update', '-q', '--init');
    fs.writeFileSync(path.join(repo, 'modules', 'library', 'index.txt'), 'dirty\n');

    await expect(carryWorkingTreeChanges({
      sourceDirectory: repo,
      targetDirectory: worktree,
      expectedBaseCommit: git(repo, 'rev-parse', 'HEAD'),
    })).rejects.toThrow(/submodule has uncommitted changes/);
  });
});

const gitPath = async (cwd: string, name: string): Promise<string> => {
  const value = git(cwd, 'rev-parse', '--git-path', name);
  return path.resolve(cwd, value);
};
