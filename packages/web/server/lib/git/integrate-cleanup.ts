import fs from 'node:fs';
import path from 'node:path';

import { computeIntegratePlan } from './integrate.js';
import { integrateGit } from './integrate-git-port.js';
import { checkoutIsEmptyOfSessions, relocateSessionsOutOfCheckout, type IntegrateSessionManager } from './integrate-sessions.js';
import { createProjectIdFromPath } from '../projects/project-id.js';
import { deleteBranch, removeWorktree, resolveWorktreeProjectContext } from './service.js';
import type { BootstrapStore } from './service-contracts.js';

export type IntegrateCleanupSkipReason =
  | 'primary_worktree'
  | 'protected_project_root'
  | 'not_registered_or_locked'
  | 'branch_mismatch'
  | 'dirty_working_tree'
  | 'unmerged_commits'
  | 'active_sessions';

export type IntegrateCleanupResult =
  | { status: 'removed'; directory: string; branch: string; branchDeleted: boolean; relocatedSessionIds: string[] }
  | { status: 'skipped'; directory: string; reason: IntegrateCleanupSkipReason; message: string }
  | { status: 'failed'; directory: string; message: string };

export interface IntegrateCleanupInput {
  sourceWorktreePath: string;
  sourceBranch: string;
  targetBranch: string;
  excludeSessionIds?: readonly string[];
}

export interface IntegrateCleanupDependencies {
  sessionManager: IntegrateSessionManager;
  bootstrapStore?: BootstrapStore | undefined;
  readTeardownCommand?: ((projectID: string, projectPath: string) => Promise<string | undefined>) | undefined;
  isCheckoutBusy?: ((directory: string, excludeSessionIds: readonly string[]) => boolean | Promise<boolean>) | undefined;
  projectRoots?: (() => readonly string[] | Promise<readonly string[]>) | undefined;
  log?: { warn: (message: string, error?: Error) => void };
}

interface RegisteredWorktree {
  path: string;
  branch: string;
  locked: boolean;
}

const registeredWorktrees = async (primaryWorktree: string): Promise<RegisteredWorktree[]> => {
  const port = integrateGit();
  const listing = await port.runOrThrow(primaryWorktree, ['worktree', 'list', '--porcelain'], 'Failed to list git worktrees');
  const entries: RegisteredWorktree[] = [];
  let current: RegisteredWorktree | null = null;
  for (const line of String(listing.stdout || '').split(/\r?\n/)) {
    if (line.startsWith('worktree ')) {
      if (current) entries.push(current);
      current = { path: line.slice('worktree '.length).trim(), branch: '', locked: false };
      continue;
    }
    if (!current) continue;
    if (line.startsWith('branch ')) {
      current.branch = line.slice('branch '.length).trim().replace(/^refs\/heads\//, '');
      continue;
    }
    if (line === 'locked' || line.startsWith('locked ')) current.locked = true;
  }
  if (current) entries.push(current);
  return entries.filter((entry) => entry.path !== '');
};

const canonicalPath = (value: string): string => {
  const resolved = path.resolve(value);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
};

const isWithin = (root: string, candidate: string): boolean => {
  const relative = path.relative(canonicalPath(root), canonicalPath(candidate));
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
};

const skipped = (
  directory: string,
  reason: IntegrateCleanupSkipReason,
  message: string,
): IntegrateCleanupResult => ({ status: 'skipped', directory, reason, message });

const failed = (directory: string, message: string): IntegrateCleanupResult => ({ status: 'failed', directory, message });

const isRemoteDefaultBranch = async (primaryWorktree: string, branch: string): Promise<boolean> => {
  const port = integrateGit();
  const remotes = await port.run(primaryWorktree, ['remote']);
  for (const remote of port.trimLines(remotes.stdout)) {
    const head = await port.run(primaryWorktree, ['symbolic-ref', '--quiet', `refs/remotes/${remote}/HEAD`]);
    if (port.ok(head) && port.stdout(head).trim() === `refs/remotes/${remote}/${branch}`) return true;
  }
  return false;
};

const hasSubmodules = async (directory: string): Promise<boolean> => {
  const port = integrateGit();
  const listing = await port.run(directory, ['submodule', 'status', '--recursive']);
  return port.trimLines(listing.stdout).length > 0;
};

const submodulesAreClean = async (directory: string): Promise<boolean> => {
  const port = integrateGit();
  const dirty = await port.run(
    directory,
    ['submodule', 'foreach', '--quiet', '--recursive', 'git status --porcelain --untracked-files=all'],
  );
  return port.stdout(dirty).trim() === '';
};

export const cleanupIntegratedWorktree = async (
  input: IntegrateCleanupInput,
  dependencies: IntegrateCleanupDependencies,
): Promise<IntegrateCleanupResult> => {
  const port = integrateGit();
  const directory = path.resolve(input.sourceWorktreePath);
  const branch = input.sourceBranch.trim();
  if (branch === '' || branch.startsWith('-')) return failed(directory, 'Invalid source branch name');
  const context = await resolveWorktreeProjectContext(directory).catch(() => null);
  if (!context) return failed(directory, 'The worktree is not a managed checkout of this repository');
  const primaryWorktree = context.primaryWorktree;
  if (canonicalPath(directory) === canonicalPath(primaryWorktree)) {
    return skipped(directory, 'primary_worktree', 'The primary worktree is never removed');
  }
  for (const projectRoot of (await dependencies.projectRoots?.()) ?? []) {
    if (isWithin(directory, projectRoot)) {
      return skipped(directory, 'protected_project_root', 'A configured project lives inside this worktree');
    }
  }
  const worktrees = await registeredWorktrees(primaryWorktree);
  const target = canonicalPath(directory);
  const registered = worktrees.find((entry) => canonicalPath(entry.path) === target);
  if (!registered || registered.locked) {
    return skipped(directory, 'not_registered_or_locked', 'The worktree is not a registered, unlocked checkout');
  }
  if (registered.branch !== branch) {
    return skipped(directory, 'branch_mismatch', 'The worktree no longer has the branch that was integrated');
  }
  const status = await port.run(directory, ['status', '--porcelain', '--untracked-files=all']);
  if (port.stdout(status).trim() !== '') {
    return skipped(directory, 'dirty_working_tree', 'The worktree has uncommitted changes');
  }
  if (await hasSubmodules(directory) && !(await submodulesAreClean(directory))) {
    return skipped(directory, 'dirty_working_tree', 'A submodule has uncommitted changes');
  }
  const plan = await computeIntegratePlan({
    repoRoot: primaryWorktree,
    sourceBranch: branch,
    targetBranch: input.targetBranch,
  });
  if (plan.commits.length > 0) {
    return skipped(directory, 'unmerged_commits', 'The source branch has commits that are not integrated yet');
  }
  if (await dependencies.isCheckoutBusy?.(directory, input.excludeSessionIds ?? [])) {
    return skipped(directory, 'active_sessions', 'Sessions are still working in this worktree');
  }

  const projectPath = canonicalPath(primaryWorktree);
  const teardownCommand = await dependencies.readTeardownCommand?.(
    createProjectIdFromPath(projectPath),
    projectPath,
  ).catch(() => undefined);
  let relocatedSessionIds: string[] = [];
  try {
    const relocated = await relocateSessionsOutOfCheckout(directory, {
      sessionManager: dependencies.sessionManager,
      projectRoot: primaryWorktree,
      mapDestination: (session) => {
        const relative = path.relative(canonicalPath(directory), canonicalPath(session.directory));
        if (relative === '' || relative.startsWith('..')) return primaryWorktree;
        const candidate = path.join(projectPath, relative);
        return fs.existsSync(candidate) ? candidate : primaryWorktree;
      },
    });
    relocatedSessionIds = relocated.moved.map((entry) => entry.sessionId);
    if (!(await checkoutIsEmptyOfSessions(directory, dependencies.sessionManager))) {
      return failed(directory, 'Sessions could not all be moved out of the worktree');
    }
  } catch (error) {
    return failed(directory, error instanceof Error ? error.message : String(error));
  }

  const submodules = await hasSubmodules(directory);
  try {
    await removeWorktree(primaryWorktree, {
      directory,
      deleteLocalBranch: false,
      force: submodules,
      teardownCommand,
    }, dependencies.bootstrapStore === undefined ? {} : { bootstrapStore: dependencies.bootstrapStore });
  } catch (error) {
    return failed(directory, error instanceof Error ? error.message : String(error));
  }
  let branchDeleted = false;
  try {
    if (!(await isRemoteDefaultBranch(primaryWorktree, branch))) {
      await deleteBranch(primaryWorktree, branch, { ifExists: true, force: true });
      branchDeleted = true;
    }
  } catch (error) {
    dependencies.log?.warn(
      `[git] the integrated branch ${branch} was kept after removing its worktree`,
      error instanceof Error ? error : new Error(String(error)),
    );
  }
  return { status: 'removed', directory, branch, branchDeleted, relocatedSessionIds };
};
