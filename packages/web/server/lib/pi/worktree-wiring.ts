import fs from 'node:fs';
import path from 'node:path';

import type { InlineExtension } from '@earendil-works/pi-coding-agent';
import type { SessionDirectoryWorktreeDescriptor, SessionLineage } from '@pialo/contracts';

import { cleanupIntegratedWorktree } from '../git/integrate-cleanup.js';
import { computeIntegratePlan, integrateWorktreeCommits } from '../git/integrate.js';
import { integrateGit } from '../git/integrate-git-port.js';
import {
  createWorktree,
  getBranchBase,
  getCommitSummaries,
  getWorktreeBootstrapStatus,
  removeWorktree,
  resolveRepositoryGitPaths,
  resolveWorktreeProjectContext,
  waitForActiveWorktreeBootstrap,
} from '../git/service.js';
import type { BootstrapStore, WorktreeCreateInput, WorktreeCreateResult } from '../git/service-contracts.js';
import { createProjectIdFromPath } from '../projects/project-id.js';
import type { WorktreeSetupInput } from '../projects/contracts.js';
import { worktreeSetupOf } from '../projects/worktree-setup.js';
import { PiHostError } from './errors.js';
import { sessionBusyReasonOf } from './session-busy.js';
import { withSessionTreeLock } from './session-deletion-batches.js';
import type { PiSessionEntry, SessionLifecycle } from './session-lifecycle.js';
import type { PiSessionManager } from './session-manager.js';
import { createSessionWorktreeTransition } from './session-worktree-transition.js';
import {
  createWorktreeExtension,
  WORKTREE_EXTENSION_NAME,
  type EnterWorktreeInspection,
  type EnterWorktreeOutcome,
  type IntegrateWorktreeOutcome,
  type IntegrateWorktreePlan,
  type IntegrateWorktreePlanResult,
} from './extensions/worktree.js';
import { carryWorkingTreeChanges } from './worktree-carry.js';

export interface SessionMoveInput {
  sessionId: string;
  directory: string;
  sourceDirectory?: string | undefined;
}

export interface WorktreeHostDependencies {
  dataDir: string;
  lifecycle: Pick<SessionLifecycle, 'isFrozen'>;
  sessionManager: Pick<
    PiSessionManager,
    'relocateSessionDirectory' | 'ensureAttached' | 'prompt' | 'directoryOf' | 'sessionEntry' | 'inputQueue' | 'listSessionsUnderRoots'
  >;
  hasBackgroundWork: (sessionId: string) => boolean;
  validateDirectoryPath: (
    candidate: string,
  ) => Promise<{ ok: true; directory: string } | { ok: false; error: string }>;
  hasActiveClient: () => boolean;
  isWorktreeToolEnabled?: (() => Promise<boolean>) | undefined;
  isInPlanMode?: ((sessionId: string) => boolean) | undefined;
  bootstrapStore?: BootstrapStore | undefined;
  readProjectSetup?: ((projectID: string | undefined) => Promise<WorktreeSetupInput>) | undefined;
  createWorktree?: ((directory: string, input: WorktreeCreateInput) => Promise<WorktreeCreateResult>) | undefined;
  isCheckoutBusy?: ((directory: string, excludeSessionIds: readonly string[]) => boolean | Promise<boolean>) | undefined;
  readTeardownCommand?: ((projectID: string, projectPath: string) => Promise<string | undefined>) | undefined;
  projectRoots?: (() => readonly string[] | Promise<readonly string[]>) | undefined;
  onSessionSettled?: ((sessionId: string) => void) | undefined;
  log?: { warn: (message: string, error?: Error) => void } | undefined;
}

export interface PlanWorktreeInspection {
  ok: true;
  checkoutRoot: string;
  projectPath: string;
  baseCommit: string;
  dirtyFiles: string[];
  dirtySubmodules: boolean;
}

export interface PlanWorktreeCreated {
  path: string;
  branch: string;
  projectPath: string;
  baseCommit: string;
  checkoutRoot: string;
  targetDirectory: string;
  branchCreated: boolean;
}

export interface WorktreeHost {
  moveSession: (input: SessionMoveInput) => Promise<{ sessionId: string; from: string; to: string }>;
  inspectPlanWorktree: (directory: string, excludePlanPath: string) => Promise<PlanWorktreeInspection | { ok: false; reason: string }>;
  createPlanWorktree: (input: {
    directory: string;
    branchName: string;
    carryChanges: boolean;
  }) => Promise<PlanWorktreeCreated>;
  cleanupPlanWorktree: (created: Pick<PlanWorktreeCreated, 'projectPath' | 'path' | 'branch' | 'branchCreated'>) => Promise<void>;
  extensionFor: (
    sessionId: string,
    directory: string,
    lineage: SessionLineage | null,
  ) => InlineExtension | null;
  hasPending: (sessionId: string) => boolean;
  hasPendingEnter: (sessionId: string) => boolean;
  onAfterSessionSettled: (sessionId: string, info: { aborted: boolean }) => Promise<void>;
}

const inspectBusyReasonOf = (
  entry: PiSessionEntry,
  hasBackgroundWork: (sessionId: string) => boolean,
): string | null => {
  if (entry.heldInputs !== undefined) return 'The session has queued messages';
  if (entry.manualCompactionInProgress || entry.piCompactionInProgress) return 'The session is compacting';
  if (entry.treeNavigationInProgress) return 'The session is navigating its tree';
  if (entry.delegationTransition) return 'The session is switching delegation mode';
  if (hasBackgroundWork(entry.session.sessionId)) {
    return 'The session has running subagents or background commands';
  }
  return null;
};

const canonicalPath = (value: string): string => {
  const resolved = path.resolve(value);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
};

const checkoutRootOf = async (directory: string): Promise<string> => {
  const port = integrateGit();
  const top = await port.run(directory, ['rev-parse', '--show-toplevel']);
  return port.ok(top) && port.stdout(top).trim() !== ''
    ? path.resolve(port.stdout(top).trim())
    : path.resolve(directory);
};

const blocked = (reason: string): EnterWorktreeInspection => ({
  dirty: false,
  files: [],
  totalFiles: 0,
  dirtySubmodules: false,
  blockedReason: reason,
});

const statusFilesOf = (porcelain: string): string[] => porcelain
  .split(/\r?\n/)
  .map((line) => line.trimEnd())
  .filter((line) => line.trim() !== '')
  .map((line) => {
    const target = line.slice(3);
    const renamed = target.split(' -> ');
    return renamed[renamed.length - 1] ?? target;
  });

const hasPendingGitOperation = async (directory: string): Promise<boolean> => {
  const port = integrateGit();
  for (const state of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'rebase-merge', 'rebase-apply']) {
    const resolved = await port.run(directory, ['rev-parse', '--git-path', state]);
    const name = port.stdout(resolved).trim();
    if (name !== '' && fs.existsSync(path.resolve(directory, name))) return true;
  }
  return false;
};

const currentBranchOf = async (directory: string): Promise<string> => {
  const port = integrateGit();
  const result = await port.run(directory, ['rev-parse', '--abbrev-ref', 'HEAD']);
  return port.ok(result) ? port.stdout(result).trim() : 'HEAD';
};

const headOf = async (directory: string): Promise<string> => {
  const port = integrateGit();
  const result = await port.run(directory, ['rev-parse', '--verify', 'HEAD']);
  if (!port.ok(result)) throw new PiHostError('SESSION_BUSY', 'The checkout has no commit yet');
  return port.stdout(result).trim();
};

const submoduleStateOf = async (directory: string): Promise<{ hasSubmodules: boolean; dirty: boolean }> => {
  const port = integrateGit();
  const listed = await port.run(directory, ['submodule', 'status', '--recursive']);
  if (!port.ok(listed) || port.trimLines(listed.stdout).length === 0) {
    return { hasSubmodules: false, dirty: false };
  }
  const dirty = await port.run(
    directory,
    ['submodule', 'foreach', '--quiet', '--recursive', 'git status --porcelain --untracked-files=all'],
  );
  return { hasSubmodules: true, dirty: port.stdout(dirty).trim() !== '' };
};

const defaultTargetBranchOf = async (primaryWorktree: string, sourceBranch: string): Promise<string> => {
  try {
    const recorded = await getBranchBase(primaryWorktree, sourceBranch);
    const base = recorded.base ?? '';
    if (base !== '' && base !== sourceBranch) return base;
  } catch {
    void 0;
  }
  const port = integrateGit();
  const symbolic = await port.run(primaryWorktree, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
  const originHead = port.ok(symbolic) ? port.stdout(symbolic).trim() : '';
  if (originHead.startsWith('origin/')) return originHead.slice('origin/'.length);
  return 'main';
};

export const createWorktreeHost = (dependencies: WorktreeHostDependencies): WorktreeHost => {
  const { sessionManager } = dependencies;
  const entryOf = (sessionId: string) => sessionManager.sessionEntry(sessionId);
  const isWorktreeToolEnabled = () => dependencies.isWorktreeToolEnabled?.() ?? Promise.resolve(true);

  const cleanupOptions: Parameters<typeof cleanupIntegratedWorktree>[1] = { sessionManager };
  if (dependencies.bootstrapStore !== undefined) cleanupOptions.bootstrapStore = dependencies.bootstrapStore;
  if (dependencies.isCheckoutBusy !== undefined) cleanupOptions.isCheckoutBusy = dependencies.isCheckoutBusy;
  if (dependencies.readTeardownCommand !== undefined) cleanupOptions.readTeardownCommand = dependencies.readTeardownCommand;
  if (dependencies.projectRoots !== undefined) cleanupOptions.projectRoots = dependencies.projectRoots;

  const transition = createSessionWorktreeTransition({
    entryOf,
    sessionManager,
    inputQueue: sessionManager.inputQueue,
    notify: (sessionId, message, level) => {
      entryOf(sessionId)?.webUi.uiContext.notify(message, level);
    },
    cleanupIntegratedWorktree: (input) => cleanupIntegratedWorktree(input, cleanupOptions),
    onCleanupSettled: (sessionId) => {
      entryOf(sessionId)?.webUi.uiContext.setStatus('worktree-cleanup', undefined);
      dependencies.onSessionSettled?.(sessionId);
    },
    log: dependencies.log,
  });

  const inspect = async (sessionId: string, directory: string): Promise<EnterWorktreeInspection> => {
    const entry = entryOf(sessionId);
    if (!entry) return blocked('Unknown session');
    if (transition.hasPending(sessionId)) return blocked('A worktree change is already pending for this session');
    if (dependencies.lifecycle.isFrozen(sessionId)) return blocked('Session deletion is in progress');
    const busy = inspectBusyReasonOf(entry, dependencies.hasBackgroundWork);
    if (busy !== null) return blocked(busy);
    const paths = await resolveRepositoryGitPaths(directory).catch(() => null);
    if (paths === null) return blocked('This directory does not belong to a git repository');
    if (!paths.supported) return blocked(paths.reason);
    if (paths.bare) return blocked('A bare repository has no worktree to move into');
    const port = integrateGit();
    const head = await port.run(directory, ['rev-parse', '--verify', 'HEAD']);
    if (!port.ok(head)) return blocked('The checkout has no commit yet');
    const checkoutRoot = await checkoutRootOf(directory);
    const projectContext = await resolveWorktreeProjectContext(directory).catch(() => null);
    if (projectContext !== null && path.resolve(projectContext.primaryWorktree) !== checkoutRoot) {
      return blocked('This session already runs inside a linked worktree');
    }
    if (await hasPendingGitOperation(directory)) {
      return blocked('Finish the merge, rebase or cherry-pick before moving the session');
    }
    const status = await port.run(checkoutRoot, ['status', '--porcelain', '--untracked-files=all']);
    const files = statusFilesOf(port.stdout(status));
    const submodules = await submoduleStateOf(directory);
    return {
      dirty: files.length > 0 || submodules.dirty,
      files: files.slice(0, 5),
      totalFiles: files.length,
      dirtySubmodules: submodules.dirty,
    };
  };

  const cleanupCreatedWorktree = async (primaryWorktree: string, created: Pick<WorktreeCreateResult, 'path' | 'branch' | 'branchCreated'>) => {
    const options: Parameters<typeof removeWorktree>[2] = {};
    if (dependencies.bootstrapStore !== undefined) options.bootstrapStore = dependencies.bootstrapStore;
    await removeWorktree(primaryWorktree, {
      directory: created.path,
      deleteLocalBranch: created.branchCreated !== false,
      createdBranch: created.branch,
      force: true,
    }, options).catch((error: Error) => {
      dependencies.log?.warn(`[pi] failed to clean up worktree ${created.path}`, error);
    });
  };

  const enter = async (
    sessionId: string,
    directory: string,
    input: { name?: string | undefined; from?: string | undefined; carryChanges: boolean },
  ): Promise<EnterWorktreeOutcome> => {
    const entry = entryOf(sessionId);
    if (!entry) return { ok: false, message: 'Unknown session: ' + sessionId };
    if (input.name !== undefined && (input.name.startsWith('-') || input.name.includes('\0'))) {
      return { ok: false, message: 'Invalid worktree name' };
    }
    const port = integrateGit();
    if (input.from !== undefined) {
      const verified = await port.run(directory, ['rev-parse', '--verify', '--end-of-options', `${input.from}^{commit}`]);
      if (!port.ok(verified)) return { ok: false, message: `Unknown start ref: ${input.from}` };
    }
    const context = await resolveWorktreeProjectContext(directory);
    const projectPath = canonicalPath(context.primaryWorktree);
    const baseCommit = await headOf(directory);
    const sourceCheckoutRoot = await checkoutRootOf(directory);
    const branch = await currentBranchOf(directory);
    const startRef = input.from ?? (branch === 'HEAD' ? baseCommit : branch);
    const setup = dependencies.readProjectSetup === undefined
      ? undefined
      : await dependencies.readProjectSetup(createProjectIdFromPath(projectPath)).catch(() => undefined);
    const commands = setup === undefined
      ? { startCommand: '', createCommand: '' }
      : worktreeSetupOf(setup, projectPath);

    const createInput: Parameters<typeof createWorktree>[1] = {
      mode: 'new',
      startRef,
      startCommand: commands.startCommand,
      createCommand: commands.createCommand,
      skipFetch: true,
    };
    if (input.name !== undefined) createInput.branchName = input.name;
    const createOptions: Parameters<typeof createWorktree>[2] = {};
    if (dependencies.bootstrapStore !== undefined) createOptions.bootstrapStore = dependencies.bootstrapStore;
    let created: WorktreeCreateResult;
    try {
      created = dependencies.createWorktree === undefined
        ? await createWorktree(directory, createInput, createOptions)
        : await dependencies.createWorktree(directory, createInput);
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
    await waitForActiveWorktreeBootstrap(created.path);
    const status = await getWorktreeBootstrapStatus(created.path, createOptions);
    if (status.status === 'failed' || status.phase !== 'setup-ready') {
      await cleanupCreatedWorktree(projectPath, created);
      return { ok: false, message: status.error ?? 'The worktree setup did not finish' };
    }

    const relativeSubdir = path.relative(projectPath, canonicalPath(directory));
    const mappedSubdir = relativeSubdir === '' || relativeSubdir.startsWith('..')
      ? created.path
      : path.join(created.path, relativeSubdir);
    const mappedExists = fs.existsSync(mappedSubdir);
    const targetDirectory = mappedExists ? mappedSubdir : created.path;
    if (input.carryChanges) {
      try {
        await carryWorkingTreeChanges({
          sourceDirectory: sourceCheckoutRoot,
          targetDirectory: created.path,
          expectedBaseCommit: baseCommit,
        });
      } catch (error) {
        await cleanupCreatedWorktree(projectPath, created);
        return { ok: false, message: error instanceof Error ? error.message : String(error) };
      }
    }

    const worktreeDescriptor: SessionDirectoryWorktreeDescriptor = {
      path: created.path,
      branch: created.branch,
      name: created.name,
      head: created.head,
      projectDirectory: projectPath,
    };
    transition.scheduleEnter(sessionId, {
      sourceDirectory: entry.directory,
      targetDirectory,
      branch: created.branch,
      carriedChanges: input.carryChanges,
      continueNote: mappedExists || relativeSubdir === '' || relativeSubdir.startsWith('..')
        ? `The session moved into worktree ${created.path} on branch ${created.branch}. Continue the task there.`
        : `The session moved into worktree ${created.path} on branch ${created.branch}. The previous subdirectory ${relativeSubdir} does not exist there, so the session continues at the worktree root.`,
      worktreeDescriptor,
    });
    return { ok: true, path: created.path, branch: created.branch, carriedChanges: input.carryChanges };
  };

  const planIntegrate = async (
    sessionId: string,
    directory: string,
    input: { targetBranch?: string | undefined },
  ): Promise<IntegrateWorktreePlanResult> => {
    const entry = entryOf(sessionId);
    if (!entry) return { kind: 'error', message: 'Unknown session' };
    if (transition.hasPending(sessionId)) return { kind: 'error', message: 'A worktree change is already pending for this session' };
    if (dependencies.lifecycle.isFrozen(sessionId)) return { kind: 'error', message: 'Session deletion is in progress' };
    const busy = inspectBusyReasonOf(entry, dependencies.hasBackgroundWork);
    if (busy !== null) return { kind: 'error', message: busy };
    const context = await resolveWorktreeProjectContext(directory).catch(() => null);
    if (context === null) return { kind: 'error', message: 'This session is not inside a git repository' };
    const worktreeRoot = await checkoutRootOf(directory);
    if (canonicalPath(context.primaryWorktree) === worktreeRoot) {
      return { kind: 'error', message: 'This session is not inside a linked worktree' };
    }
    const sourceBranch = await currentBranchOf(worktreeRoot);
    if (sourceBranch === 'HEAD') return { kind: 'error', message: 'The worktree is on a detached HEAD' };
    const port = integrateGit();
    const status = await port.run(worktreeRoot, ['status', '--porcelain', '--untracked-files=all']);
    if (port.stdout(status).trim() !== '') {
      return { kind: 'error', message: 'Commit or discard the changes in the worktree before integrating' };
    }
    const targetBranch = input.targetBranch ?? await defaultTargetBranchOf(context.primaryWorktree, sourceBranch);
    if (targetBranch === sourceBranch) return { kind: 'error', message: 'Pick a target branch other than the worktree branch' };
    const plan = await computeIntegratePlan({
      repoRoot: context.primaryWorktree,
      sourceBranch,
      targetBranch,
    });
    if (plan.commits.length === 0) {
      return { kind: 'noop', message: `No commits to integrate from ${sourceBranch} into ${targetBranch}` };
    }
    const summaries = await getCommitSummaries(context.primaryWorktree, plan.commits.slice(0, 5)).catch(() => ({ commits: [] }));
    return {
      kind: 'ready',
      plan: {
        sourceBranch,
        targetBranch,
        worktreePath: worktreeRoot,
        commits: plan.commits,
        summaries: summaries.commits.map((commit) => `${commit.short} ${commit.subject}`),
      },
    };
  };

  const integrate = async (
    sessionId: string,
    plan: IntegrateWorktreePlan,
    input: { deleteWorktree: boolean },
  ): Promise<IntegrateWorktreeOutcome> => {
    const entry = entryOf(sessionId);
    if (!entry) return { kind: 'failed', message: 'Unknown session' };
    if (dependencies.lifecycle.isFrozen(sessionId)) return { kind: 'failed', message: 'Session deletion is in progress' };
    const busy = inspectBusyReasonOf(entry, dependencies.hasBackgroundWork);
    if (busy !== null) return { kind: 'failed', message: busy };
    const context = await resolveWorktreeProjectContext(plan.worktreePath).catch(() => null);
    if (context === null) return { kind: 'failed', message: 'The worktree is no longer available' };
    let result: Awaited<ReturnType<typeof integrateWorktreeCommits>>;
    try {
      result = await integrateWorktreeCommits({
        repoRoot: context.primaryWorktree,
        sourceBranch: plan.sourceBranch,
        targetBranch: plan.targetBranch,
        commits: [...plan.commits],
      }, {
        sessionManager,
        projectRoot: context.primaryWorktree,
      });
    } catch (error) {
      return { kind: 'failed', message: error instanceof Error ? error.message : String(error) };
    }
    if (result.kind === 'conflict') {
      const files = result.details?.unmergedFiles ?? [];
      return { kind: 'conflict', files, message: `Conflicts in ${files.length} file(s).` };
    }
    if (result.kind === 'noop') return { kind: 'noop', message: result.reason };
    if (input.deleteWorktree) {
      transition.scheduleIntegrateCleanup(sessionId, {
        repoRoot: context.primaryWorktree,
        sourceWorktreePath: plan.worktreePath,
        sourceBranch: plan.sourceBranch,
        targetBranch: plan.targetBranch,
        movedCommits: result.moved,
      });
    }
    return { kind: 'success', moved: result.moved, deleteWorktree: input.deleteWorktree };
  };

  const moveSession = (input: SessionMoveInput) => withSessionTreeLock(dependencies.dataDir, input.sessionId, async () => {
    if (dependencies.lifecycle.isFrozen(input.sessionId)) {
      throw new PiHostError('SESSION_BUSY', 'Session deletion is in progress');
    }
    const entry = entryOf(input.sessionId);
    if (entry !== undefined) {
      const busy = sessionBusyReasonOf(entry, dependencies.hasBackgroundWork);
      if (busy !== null) throw new PiHostError('SESSION_BUSY', busy);
    }
    const validated = await dependencies.validateDirectoryPath(input.directory);
    if (!validated.ok) throw new PiHostError('DIRECTORY_INVALID', validated.error);
    const sourceDirectory = input.sourceDirectory ?? await sessionManager.directoryOf(input.sessionId);
    if (sourceDirectory === null) {
      throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${input.sessionId}`);
    }
    const moved = await sessionManager.relocateSessionDirectory({
      sessionId: input.sessionId,
      sourceDirectory,
      destinationDirectory: validated.directory,
      lockDirectory: false,
    });
    return { sessionId: moved.sessionId, from: moved.from, to: moved.to };
  });

  const extensionFor = (sessionId: string, directory: string, lineage: SessionLineage | null) => {
    if (lineage?.kind === 'subsession') return null;
    const extDeps: Parameters<typeof createWorktreeExtension>[0] = {
      isEnabled: isWorktreeToolEnabled,
      isAutomatedTurn: () => entryOf(sessionId)?.activeTurnOrigin === 'agent',
      hasActiveClient: dependencies.hasActiveClient,
      ui: {
        select: (title, message, options) => entryOf(sessionId)?.webUi.selectWithMessage(title, message, options)
          ?? Promise.resolve(undefined),
        confirm: (title, message) => entryOf(sessionId)?.webUi.uiContext.confirm(title, message)
          ?? Promise.resolve(false),
      },
      hasPendingTransition: () => transition.hasPending(sessionId),
      inspect: () => inspect(sessionId, directory),
      enter: (input) => enter(sessionId, directory, input),
      planIntegrate: (input) => planIntegrate(sessionId, directory, input),
      integrate: (plan, input) => integrate(sessionId, plan, input),
      log: dependencies.log,
    };
    if (dependencies.isInPlanMode) extDeps.isInPlanMode = () => dependencies.isInPlanMode?.(sessionId) === true;
    return {
      name: WORKTREE_EXTENSION_NAME,
      hidden: true,
      factory: createWorktreeExtension(extDeps),
    };
  };

  const parsePorcelainZPaths = (raw: string): string[] => {
    const entries = raw.split('\0').filter((item) => item.length > 0);
    const files: string[] = [];
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      if (!entry || entry.length < 4) continue;
      const status = entry.slice(0, 2);
      const filePath = entry.slice(3).split(path.sep).join('/');
      if (filePath.length > 0) files.push(filePath);
      if (status.includes('R') || status.includes('C')) {
        const next = entries[index + 1];
        if (next) {
          files.push(next.split(path.sep).join('/'));
          index += 1;
        }
      }
    }
    return files;
  };

  const inspectPlanWorktree: WorktreeHost['inspectPlanWorktree'] = async (directory, excludePlanPath) => {
    const paths = await resolveRepositoryGitPaths(directory).catch(() => null);
    if (paths === null) return { ok: false, reason: 'This directory does not belong to a git repository.' };
    if (!paths.supported) return { ok: false, reason: paths.reason };
    if (paths.bare) return { ok: false, reason: 'A bare repository cannot create a worktree.' };
    const port = integrateGit();
    const head = await port.run(directory, ['rev-parse', '--verify', 'HEAD']);
    if (!port.ok(head)) return { ok: false, reason: 'The repository has no commit yet.' };
    if (await hasPendingGitOperation(directory)) {
      return { ok: false, reason: 'Finish the merge, rebase, or cherry-pick before creating a plan worktree.' };
    }
    const checkoutRoot = await checkoutRootOf(directory);
    const context = await resolveWorktreeProjectContext(directory).catch(() => null);
    if (context === null) return { ok: false, reason: 'Could not resolve the git repository root.' };
    const projectPath = canonicalPath(context.primaryWorktree);
    const baseCommit = await headOf(directory);
    const status = await port.run(checkoutRoot, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
    const normalizedExclude = excludePlanPath.replaceAll('\\', '/');
    const relFromCheckout = path.relative(checkoutRoot, path.resolve(canonicalPath(directory), normalizedExclude)).split(path.sep).join('/');
    const dirtyFiles = parsePorcelainZPaths(port.stdout(status)).filter((file) => (
      file !== relFromCheckout && file !== normalizedExclude
    ));
    const submodules = await submoduleStateOf(directory);
    return {
      ok: true,
      checkoutRoot,
      projectPath,
      baseCommit,
      dirtyFiles,
      dirtySubmodules: submodules.dirty,
    };
  };

  const createPlanWorktree: WorktreeHost['createPlanWorktree'] = async ({ directory, branchName, carryChanges }) => {
    const context = await resolveWorktreeProjectContext(directory);
    const projectPath = canonicalPath(context.primaryWorktree);
    const baseCommit = await headOf(directory);
    const sourceCheckoutRoot = await checkoutRootOf(directory);
    const branch = await currentBranchOf(directory);
    const startRef = branch === 'HEAD' ? baseCommit : branch;
    const setup = dependencies.readProjectSetup === undefined
      ? undefined
      : await dependencies.readProjectSetup(createProjectIdFromPath(projectPath)).catch(() => undefined);
    const commands = setup === undefined
      ? { startCommand: '', createCommand: '' }
      : worktreeSetupOf(setup, projectPath);
    const createInput: Parameters<typeof createWorktree>[1] = {
      mode: 'new',
      startRef,
      startCommand: commands.startCommand,
      createCommand: commands.createCommand,
      skipFetch: true,
      branchName,
    };
    const createOptions: Parameters<typeof createWorktree>[2] = {};
    if (dependencies.bootstrapStore !== undefined) createOptions.bootstrapStore = dependencies.bootstrapStore;
    const created = dependencies.createWorktree === undefined
      ? await createWorktree(directory, createInput, createOptions)
      : await dependencies.createWorktree(directory, createInput);
    await waitForActiveWorktreeBootstrap(created.path);
    const status = await getWorktreeBootstrapStatus(created.path, createOptions);
    if (status.status === 'failed' || status.phase !== 'setup-ready') {
      await cleanupCreatedWorktree(projectPath, created);
      throw new PiHostError('INTERNAL_ERROR', status.error ?? 'The worktree setup did not finish.');
    }
    if (carryChanges) {
      try {
        await carryWorkingTreeChanges({
          sourceDirectory: sourceCheckoutRoot,
          targetDirectory: created.path,
          expectedBaseCommit: baseCommit,
        });
      } catch (error) {
        await cleanupCreatedWorktree(projectPath, created);
        throw error;
      }
    }
    const relativeSubdir = path.relative(projectPath, canonicalPath(directory));
    const mappedSubdir = relativeSubdir === '' || relativeSubdir.startsWith('..')
      ? created.path
      : path.join(created.path, relativeSubdir);
    const targetDirectory = fs.existsSync(mappedSubdir) ? mappedSubdir : created.path;
    return {
      path: created.path,
      branch: created.branch,
      projectPath,
      baseCommit,
      checkoutRoot: sourceCheckoutRoot,
      targetDirectory,
      branchCreated: created.branchCreated !== false,
    };
  };

  const cleanupPlanWorktree: WorktreeHost['cleanupPlanWorktree'] = async (created) => {
    await cleanupCreatedWorktree(created.projectPath, {
      path: created.path,
      branch: created.branch,
      branchCreated: created.branchCreated,
    });
  };

  return {
    moveSession,
    inspectPlanWorktree,
    createPlanWorktree,
    cleanupPlanWorktree,
    extensionFor,
    hasPending: transition.hasPending,
    hasPendingEnter: transition.hasPendingEnter,
    onAfterSessionSettled: transition.onAfterSessionSettled,
  };
};
