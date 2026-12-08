import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { integrateGit } from '../git/integrate-git-port.js';

export interface CarryWorkingTreeChangesInput {
  sourceDirectory: string;
  targetDirectory: string;
  expectedBaseCommit: string;
}

export interface CarryWorkingTreeChangesResult {
  carried: boolean;
}

export class WorktreeCarryError extends Error {
  readonly stashSha: string | undefined;

  constructor(message: string, stashSha?: string) {
    super(message);
    this.name = 'WorktreeCarryError';
    this.stashSha = stashSha;
  }
}

const CARRY_MARKER_PREFIX = 'pialo-carry:';
const repositoryLocks = new Map<string, Promise<void>>();

const withRepositoryLock = async <Result>(commonDirectory: string, action: () => Promise<Result>): Promise<Result> => {
  const previous = repositoryLocks.get(commonDirectory) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queued = previous.then(() => current);
  repositoryLocks.set(commonDirectory, queued);
  await previous;
  try {
    return await action();
  } finally {
    release();
    if (repositoryLocks.get(commonDirectory) === queued) repositoryLocks.delete(commonDirectory);
  }
};

const gitFailure = (stderr: string, fallback: string) => (stderr.trim() === '' ? fallback : stderr.trim());

const requireOutput = async (cwd: string, args: string[], message: string): Promise<string> => {
  const port = integrateGit();
  const result = await port.run(cwd, args);
  if (!port.ok(result)) throw new WorktreeCarryError(gitFailure(port.stderr(result), message));
  return port.stdout(result);
};

const headOf = async (directory: string): Promise<string> => {
  const port = integrateGit();
  const result = await port.run(directory, ['rev-parse', '--verify', 'HEAD']);
  if (!port.ok(result)) throw new WorktreeCarryError('The checkout has no commit yet');
  return port.stdout(result).trim();
};

const gitPathOf = async (directory: string, name: string): Promise<string> => {
  const value = (await requireOutput(directory, ['rev-parse', '--git-path', name], `Failed to resolve ${name}`)).trim();
  return path.resolve(directory, value);
};

const assertNoPendingGitOperation = async (directory: string): Promise<void> => {
  for (const state of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'rebase-merge', 'rebase-apply']) {
    if (fs.existsSync(await gitPathOf(directory, state))) {
      throw new WorktreeCarryError(`The checkout has a git operation in progress (${state})`);
    }
  }
};

const assertNoDirtySubmodules = async (directory: string): Promise<void> => {
  const port = integrateGit();
  const listed = await port.run(directory, ['submodule', 'status', '--recursive']);
  if (!port.ok(listed) || port.trimLines(listed.stdout).length === 0) return;
  const dirty = await port.run(
    directory,
    ['submodule', 'foreach', '--quiet', '--recursive', 'git status --porcelain --untracked-files=all'],
  );
  if (port.stdout(dirty).trim() !== '') {
    throw new WorktreeCarryError('A submodule has uncommitted changes; commit them before moving the session');
  }
};

const stashShaForMarker = async (directory: string, marker: string): Promise<string | undefined> => {
  const port = integrateGit();
  const listing = await port.run(directory, ['stash', 'list', '--format=%H%x00%gs']);
  for (const line of String(listing.stdout || '').split(/\r?\n/)) {
    const [sha, subject] = line.split('\0');
    if (sha !== undefined && subject?.includes(marker) === true) return sha.trim();
  }
  return undefined;
};

const stashSlotForSha = async (directory: string, sha: string): Promise<string | undefined> => {
  const port = integrateGit();
  const listing = await port.run(directory, ['stash', 'list', '--format=%gd%x00%H']);
  for (const line of String(listing.stdout || '').split(/\r?\n/)) {
    const [slot, entrySha] = line.split('\0');
    if (slot !== undefined && entrySha?.trim() === sha) return slot.trim();
  }
  return undefined;
};

const dropStash = async (directory: string, sha: string): Promise<void> => {
  const slot = await stashSlotForSha(directory, sha);
  if (slot === undefined) return;
  const port = integrateGit();
  await port.run(directory, ['stash', 'drop', slot]);
};

const resetAndClean = async (directory: string): Promise<void> => {
  const port = integrateGit();
  await port.run(directory, ['reset', '--hard']);
  await port.run(directory, ['clean', '-fd']);
};

const applyStash = async (directory: string, sha: string, indexed: boolean): Promise<boolean> => {
  const port = integrateGit();
  const args = indexed ? ['stash', 'apply', '--index', sha] : ['stash', 'apply', sha];
  const result = await port.run(directory, args);
  return port.ok(result);
};

const restoreSource = async (sourceDirectory: string, sha: string, reason: string): Promise<never> => {
  const withIndex = await applyStash(sourceDirectory, sha, true);
  if (withIndex) {
    await dropStash(sourceDirectory, sha);
    throw new WorktreeCarryError(`${reason}. The changes were restored in the original checkout`);
  }
  await resetAndClean(sourceDirectory);
  const restored = await applyStash(sourceDirectory, sha, false);
  if (!restored) {
    throw new WorktreeCarryError(`${reason}. The changes are kept in stash ${sha}`, sha);
  }
  await dropStash(sourceDirectory, sha);
  throw new WorktreeCarryError(`${reason}. The changes were restored in the original checkout`);
};

export const carryWorkingTreeChanges = async (
  input: CarryWorkingTreeChangesInput,
): Promise<CarryWorkingTreeChangesResult> => {
  const sourceDirectory = path.resolve(input.sourceDirectory);
  const targetDirectory = path.resolve(input.targetDirectory);
  const commonDirectory = path.resolve(
    sourceDirectory,
    (await requireOutput(sourceDirectory, ['rev-parse', '--git-common-dir'], 'Failed to resolve the git common directory')).trim(),
  );

  return withRepositoryLock(commonDirectory, async () => {
    const head = await headOf(sourceDirectory);
    if (head !== input.expectedBaseCommit) {
      throw new WorktreeCarryError('The checkout moved past the base commit; commit or discard the changes first');
    }
    const targetHead = await headOf(targetDirectory);
    if (targetHead !== input.expectedBaseCommit) {
      throw new WorktreeCarryError('The new worktree starts at a different commit; commit or discard the changes first');
    }
    const port = integrateGit();
    const sourceStatus = await port.run(sourceDirectory, ['status', '--porcelain', '--untracked-files=all']);
    if (port.stdout(sourceStatus).trim() === '') return { carried: false };
    await assertNoPendingGitOperation(sourceDirectory);
    await assertNoDirtySubmodules(sourceDirectory);

    const marker = `${CARRY_MARKER_PREFIX}${randomUUID()}`;
    await requireOutput(
      sourceDirectory,
      ['stash', 'push', '--include-untracked', '-m', marker],
      'Failed to stash the uncommitted changes',
    );
    const sha = await stashShaForMarker(sourceDirectory, marker);
    if (sha === undefined) {
      throw new WorktreeCarryError('The stashed changes could not be identified by their marker');
    }

    if (await applyStash(targetDirectory, sha, true)) {
      await dropStash(sourceDirectory, sha);
      return { carried: true };
    }
    await resetAndClean(targetDirectory);
    if (await applyStash(targetDirectory, sha, false)) {
      await dropStash(sourceDirectory, sha);
      return { carried: true };
    }
    await resetAndClean(targetDirectory);
    return restoreSource(sourceDirectory, sha, 'Failed to apply the changes in the new worktree');
  });
};
