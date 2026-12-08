import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  abortIntegrate,
  continueIntegrate,
  createWorktree,
  getWorktrees,
  integrateWorktreeCommits,
  listIntegrateStates,
} from './service.js';
import { readIntegrateCheckoutMarker } from './integrate-checkouts.js';

const roots = [];
const previousTmpDir = process.env.PIALO_INTEGRATE_TMP_DIR;
afterEach(async () => {
  if (previousTmpDir === undefined) delete process.env.PIALO_INTEGRATE_TMP_DIR;
  else process.env.PIALO_INTEGRATE_TMP_DIR = previousTmpDir;
  for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true });
});

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

const createRepo = async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-integrate-'));
  roots.push(root);
  const repo = path.join(root, 'repo');
  await fs.mkdir(repo);
  process.env.PIALO_INTEGRATE_TMP_DIR = path.join(root, 'integrate-tmp');
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'test@example.test');
  git(repo, 'config', 'user.name', 'Test');
  await fs.writeFile(path.join(repo, 'file.txt'), 'base\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'base');
  git(repo, 'branch', 'target');
  git(repo, 'checkout', '-q', '-b', 'feature');
  await fs.writeFile(path.join(repo, 'file.txt'), 'base\nfeature\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'feature change');
  const commits = git(repo, 'rev-list', '--reverse', 'target..feature').split('\n').filter(Boolean);
  git(repo, 'checkout', '-q', 'target');
  return { root, repo, commits };
};

const createSessionManager = () => {
  const moved = [];
  const relocatedIds = new Set();
  return {
    moved,
    listSessionsUnderRoots: async (candidateRoots) => (relocatedIds.has('session-1')
      ? []
      : candidateRoots.flatMap((directory) => [{ sessionId: 'session-1', directory }])),
    relocateSessionDirectory: async (input) => {
      moved.push(input);
      relocatedIds.add(input.sessionId);
      return { sessionId: input.sessionId, from: input.sourceDirectory, to: input.destinationDirectory };
    },
  };
};

describe('worktree integration', () => {
  it('publishes the target branch from a detached checkout and removes it', async () => {
    const { repo, commits } = await createRepo();
    const sessions = createSessionManager();

    const result = await integrateWorktreeCommits({
      repoRoot: repo,
      sourceBranch: 'feature',
      targetBranch: 'target',
      commits,
    }, { sessionManager: sessions, projectRoot: repo });

    expect(result.kind).toBe('success');
    expect(git(repo, 'show', 'target:file.txt')).toBe('base\nfeature');
    expect(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('target');
    expect(sessions.moved).toHaveLength(1);
    expect(sessions.moved[0]?.destinationDirectory).toBe(repo);
    expect(await listIntegrateStates({ repoRoot: repo })).toEqual({ states: [] });

    const worktrees = await getWorktrees(repo);
    expect(worktrees.some((worktree) => worktree.path.includes('tr-integrate-'))).toBe(false);
  });

  it('refuses to integrate when another checkout of the target branch has local changes', async () => {
    const { root, repo, commits } = await createRepo();
    const worktree = path.join(root, 'target-worktree');
    git(repo, 'checkout', '-q', 'main');
    git(repo, 'worktree', 'add', '-q', worktree, 'target');
    await fs.writeFile(path.join(worktree, 'file.txt'), 'local edit\n');

    await expect(integrateWorktreeCommits({
      repoRoot: repo,
      sourceBranch: 'feature',
      targetBranch: 'target',
      commits,
    })).rejects.toThrow(/local changes/i);

    expect(await fs.readFile(path.join(worktree, 'file.txt'), 'utf8')).toBe('local edit\n');
    expect(git(repo, 'show', 'target:file.txt')).toBe('base');
  });

  it('persists a conflict, hides the checkout and aborts without moving the branch', async () => {
    const { root, repo, commits } = await createRepo();
    git(repo, 'checkout', '-q', 'target');
    await fs.writeFile(path.join(repo, 'file.txt'), 'target change\n');
    git(repo, 'commit', '-q', '-am', 'target change');
    git(repo, 'checkout', '-q', 'main');
    const targetBefore = git(repo, 'rev-parse', 'target');

    const result = await integrateWorktreeCommits({
      repoRoot: repo,
      sourceBranch: 'feature',
      targetBranch: 'target',
      commits,
    });
    expect(result.kind).toBe('conflict');
    if (result.kind !== 'conflict') throw new Error('expected a conflict');

    const states = await listIntegrateStates({ repoRoot: repo });
    expect(states.states).toHaveLength(1);
    expect(states.states[0]?.state.tempWorktreePath).toBe(result.state.tempWorktreePath);
    expect(git(repo, 'rev-parse', 'target')).toBe(targetBefore);
    expect((await getWorktrees(repo)).some((worktree) => worktree.path === result.state.tempWorktreePath)).toBe(false);

    const sessions = createSessionManager();
    await abortIntegrate(result.state, { sessionManager: sessions, projectRoot: repo });
    expect(sessions.moved).toHaveLength(1);
    await expect(fs.stat(result.state.tempWorktreePath)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await listIntegrateStates({ repoRoot: repo })).toEqual({ states: [] });
    expect(git(repo, 'rev-parse', 'target')).toBe(targetBefore);
    expect(root).toBeTruthy();
  });

  it('continues a resolved conflict and moves the target once', async () => {
    const { repo, commits } = await createRepo();
    git(repo, 'checkout', '-q', 'target');
    await fs.writeFile(path.join(repo, 'file.txt'), 'target change\n');
    git(repo, 'commit', '-q', '-am', 'target change');
    git(repo, 'checkout', '-q', 'main');

    const result = await integrateWorktreeCommits({
      repoRoot: repo,
      sourceBranch: 'feature',
      targetBranch: 'target',
      commits,
    });
    if (result.kind !== 'conflict') throw new Error('expected a conflict');

    await fs.writeFile(path.join(result.state.tempWorktreePath, 'file.txt'), 'resolved\n');
    git(result.state.tempWorktreePath, 'add', 'file.txt');

    const continued = await continueIntegrate(result.state);
    expect(continued.kind).toBe('success');
    expect(git(repo, 'show', 'target:file.txt')).toBe('resolved');
    await expect(fs.stat(result.state.tempWorktreePath)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await listIntegrateStates({ repoRoot: repo })).toEqual({ states: [] });
  });

  it('rejects continueIntegrate when the user aborts a second-commit conflict in a multi-commit run', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-integrate-multi-'));
    roots.push(root);
    const repo = path.join(root, 'repo');
    await fs.mkdir(repo);
    process.env.PIALO_INTEGRATE_TMP_DIR = path.join(root, 'integrate-tmp');
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.email', 'test@example.test');
    git(repo, 'config', 'user.name', 'Test');
    await fs.writeFile(path.join(repo, 'a.txt'), 'base-a\n');
    await fs.writeFile(path.join(repo, 'b.txt'), 'base-b\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'base');
    git(repo, 'branch', 'target');

    git(repo, 'checkout', '-q', 'target');
    await fs.writeFile(path.join(repo, 'b.txt'), 'target-b\n');
    git(repo, 'commit', '-q', '-am', 'target edits b');

    git(repo, 'checkout', '-q', '-b', 'feature', 'main');
    await fs.writeFile(path.join(repo, 'a.txt'), 'feature-a\n');
    git(repo, 'commit', '-q', '-am', 'commit 1 on a');
    await fs.writeFile(path.join(repo, 'b.txt'), 'feature-b\n');
    git(repo, 'commit', '-q', '-am', 'commit 2 on b');
    const commits = git(repo, 'rev-list', '--reverse', 'target..feature').split('\n').filter(Boolean);
    expect(commits).toHaveLength(2);
    git(repo, 'checkout', '-q', 'target');

    const result = await integrateWorktreeCommits({
      repoRoot: repo,
      sourceBranch: 'feature',
      targetBranch: 'target',
      commits,
    });
    expect(result.kind).toBe('conflict');
    if (result.kind !== 'conflict') throw new Error('expected a conflict');
    expect(result.state.currentCommit).toBe(commits[1]);
    expect(result.state.conflictBaseSha).toBeTruthy();

    git(result.state.tempWorktreePath, 'cherry-pick', '--abort');
    await expect(continueIntegrate(result.state)).rejects.toThrow(
      'Cherry-pick is not in progress and the conflict commit was not committed',
    );
    await abortIntegrate(result.state);
  });

  it('persists the cleanup choice on the conflict marker and inherits it on continue', async () => {
    const { root, repo, commits } = await createRepo();
    git(repo, 'checkout', '-q', 'target');
    await fs.writeFile(path.join(repo, 'file.txt'), 'target change\n');
    git(repo, 'commit', '-q', '-am', 'target change');
    git(repo, 'checkout', '-q', 'feature');
    const sourceWorktreePath = path.join(root, 'feature');

    const result = await integrateWorktreeCommits({
      repoRoot: repo,
      sourceBranch: 'feature',
      targetBranch: 'target',
      commits,
    }, { cleanupSourceWorktree: true, sourceWorktreePath });
    expect(result.kind).toBe('conflict');
    if (result.kind !== 'conflict') throw new Error('expected a conflict');

    const marker = await readIntegrateCheckoutMarker(result.state.tempWorktreePath);
    expect(marker?.cleanupSourceWorktree).toBe(true);
    expect(marker?.sourceWorktreePath).toBe(sourceWorktreePath);
    expect(marker?.state?.cleanupSourceWorktree).toBe(true);
    expect(marker?.state?.sourceWorktreePath).toBe(sourceWorktreePath);

    await fs.writeFile(path.join(result.state.tempWorktreePath, 'file.txt'), 'resolved\n');
    git(result.state.tempWorktreePath, 'add', 'file.txt');
    const continued = await continueIntegrate(result.state);
    expect(continued.kind).toBe('success');
    expect(continued.cleanupSourceWorktree).toBe(true);
    expect(continued.sourceWorktreePath).toBe(sourceWorktreePath);
  });

  it('lets continue turn off a cleanup choice persisted on the conflict marker', async () => {
    const { root, repo, commits } = await createRepo();
    git(repo, 'checkout', '-q', 'target');
    await fs.writeFile(path.join(repo, 'file.txt'), 'target change\n');
    git(repo, 'commit', '-q', '-am', 'target change');
    git(repo, 'checkout', '-q', 'feature');
    const sourceWorktreePath = path.join(root, 'feature');

    const result = await integrateWorktreeCommits({
      repoRoot: repo,
      sourceBranch: 'feature',
      targetBranch: 'target',
      commits,
    }, { cleanupSourceWorktree: true, sourceWorktreePath });
    expect(result.kind).toBe('conflict');
    if (result.kind !== 'conflict') throw new Error('expected a conflict');
    const markerBefore = await readIntegrateCheckoutMarker(result.state.tempWorktreePath);
    expect(markerBefore?.cleanupSourceWorktree).toBe(true);

    await fs.writeFile(path.join(result.state.tempWorktreePath, 'file.txt'), 'resolved\n');
    git(result.state.tempWorktreePath, 'add', 'file.txt');
    const continued = await continueIntegrate(result.state, { cleanupSourceWorktree: false });
    expect(continued.kind).toBe('success');
    expect(continued.cleanupSourceWorktree).toBe(false);
  });

  it('createWorktree with skipFetch creates the branch offline and records its parent', async () => {
    const { root, repo } = await createRepo();
    const previousDataDir = process.env.PIALO_DATA_DIR;
    process.env.PIALO_DATA_DIR = path.join(root, 'data');
    try {
      git(repo, 'remote', 'add', 'origin', 'https://unreachable.invalid/repo.git');
      git(repo, 'update-ref', 'refs/remotes/origin/feature', 'refs/heads/feature');
      const created = await createWorktree(repo, {
        mode: 'new',
        branchName: 'offline-feature',
        startRef: 'origin/feature',
        skipFetch: true,
      });
      expect(created.sourceFetchFailed).toBeUndefined();
      expect(created.branch).toBe('offline-feature');
      expect(git(repo, 'config', '--get', 'branch.offline-feature.gh-merge-base')).toBe('feature');
    } finally {
      if (previousDataDir === undefined) delete process.env.PIALO_DATA_DIR;
      else process.env.PIALO_DATA_DIR = previousDataDir;
    }
  });

  it('runNonInteractive merges buildGitEnv with GIT_EDITOR=true', async () => {
    const { integrateGit } = await import('./integrate-git-port.js');
    const { repo } = await createRepo();
    const res = await integrateGit().runNonInteractive(repo, [
      '-c',
      'alias.envcheck=!printf "%s|%s" "$GIT_EDITOR" "$GIT_TERMINAL_PROMPT"',
      'envcheck',
    ]);
    expect(res.stdout?.trim()).toBe('true|0');
  });
});
