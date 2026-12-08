import type { SessionDirectoryWorktreeDescriptor } from '@pialo/contracts';

import type { IntegrateCleanupResult } from '../git/integrate-cleanup.js';
import type { PiSessionEntry, SessionInputLanes } from './session-lifecycle.js';
import type { PiSessionManager } from './session-manager.js';
import type { SessionQueue } from './session-queue.js';

export interface PendingEnterTransition {
  sourceDirectory: string;
  targetDirectory: string;
  branch: string;
  carriedChanges: boolean;
  continueNote: string;
  worktreeDescriptor: SessionDirectoryWorktreeDescriptor;
}

export interface PendingIntegrateCleanupTransition {
  repoRoot: string;
  sourceWorktreePath: string;
  sourceBranch: string;
  targetBranch: string;
  movedCommits: number;
}

export type PendingWorktreeTransition =
  | ({ kind: 'enter' } & PendingEnterTransition)
  | ({ kind: 'integrate-cleanup' } & PendingIntegrateCleanupTransition);

export interface SessionWorktreeTransitionDependencies {
  entryOf: (sessionId: string) => PiSessionEntry | undefined;
  sessionManager: Pick<PiSessionManager, 'relocateSessionDirectory' | 'ensureAttached' | 'prompt' | 'directoryOf'>;
  inputQueue: Pick<SessionQueue, 'holdInputs' | 'resumeInputs'>;
  notify: (sessionId: string, message: string, level: 'info' | 'warning' | 'error') => void;
  cleanupIntegratedWorktree: (input: {
    sourceWorktreePath: string;
    sourceBranch: string;
    targetBranch: string;
    excludeSessionIds: readonly string[];
  }) => Promise<IntegrateCleanupResult>;
  onCleanupSettled?: ((sessionId: string) => void) | undefined;
  log?: { warn: (message: string, error?: Error) => void } | undefined;
}

export interface SessionWorktreeTransition {
  hasPending: (sessionId: string) => boolean;
  hasPendingEnter: (sessionId: string) => boolean;
  pendingOf: (sessionId: string) => PendingWorktreeTransition | undefined;
  scheduleEnter: (sessionId: string, plan: PendingEnterTransition) => void;
  scheduleIntegrateCleanup: (sessionId: string, plan: PendingIntegrateCleanupTransition) => void;
  cancel: (sessionId: string) => Promise<void>;
  onAfterSessionSettled: (sessionId: string, info: { aborted: boolean }) => Promise<void>;
}

export const createSessionWorktreeTransition = (
  dependencies: SessionWorktreeTransitionDependencies,
): SessionWorktreeTransition => {
  const pending = new Map<string, PendingWorktreeTransition>();

  const holdInputs = (entry: PiSessionEntry) => {
    dependencies.inputQueue.holdInputs(entry);
  };

  const releaseInputs = async (entry: PiSessionEntry) => {
    if (entry.heldInputs === undefined) return;
    await dependencies.inputQueue
      .resumeInputs(entry, () => dependencies.entryOf(entry.session.sessionId) === entry)
      .catch((error: Error) => {
        dependencies.log?.warn(`[pi] held inputs could not be released for ${entry.session.sessionId}`, error);
      });
  };

  const cancel = async (sessionId: string) => {
    if (!pending.delete(sessionId)) return;
    const entry = dependencies.entryOf(sessionId);
    if (entry) await releaseInputs(entry);
  };

  const scheduleEnter = (sessionId: string, plan: PendingEnterTransition) => {
    const entry = dependencies.entryOf(sessionId);
    if (!entry) return;
    pending.set(sessionId, { kind: 'enter', ...plan });
    holdInputs(entry);
  };

  const scheduleIntegrateCleanup = (sessionId: string, plan: PendingIntegrateCleanupTransition) => {
    const entry = dependencies.entryOf(sessionId);
    if (!entry) return;
    pending.set(sessionId, { kind: 'integrate-cleanup', ...plan });
    holdInputs(entry);
  };

  const recoverInputs = async (
    sessionId: string,
    transition: PendingWorktreeTransition,
    held: SessionInputLanes | undefined,
  ) => {
    const directories = transition.kind === 'enter'
      ? [transition.targetDirectory, transition.sourceDirectory]
      : [];
    for (const directory of directories) {
      try {
        await dependencies.sessionManager.ensureAttached(sessionId, directory);
      } catch {
        continue;
      }
      const attached = dependencies.entryOf(sessionId);
      if (!attached) continue;
      const hasHeld = held !== undefined && (held.steering.length > 0 || held.followUp.length > 0);
      if (hasHeld) {
        attached.heldInputs = held;
        await dependencies.inputQueue
          .resumeInputs(attached, () => dependencies.entryOf(sessionId) === attached)
          .catch(() => undefined);
      } else {
        delete attached.heldInputs;
      }
      return;
    }
    const entry = dependencies.entryOf(sessionId);
    if (entry) await releaseInputs(entry);
  };

  const afterEnter = async (sessionId: string, transition: PendingEnterTransition, entry: PiSessionEntry) => {
    const held = entry.heldInputs;
    await dependencies.sessionManager.relocateSessionDirectory({
      sessionId,
      sourceDirectory: transition.sourceDirectory,
      destinationDirectory: transition.targetDirectory,
      lockDirectory: false,
      worktree: transition.worktreeDescriptor,
    });
    await dependencies.sessionManager.ensureAttached(sessionId, transition.targetDirectory);
    const attached = dependencies.entryOf(sessionId);
    if (!attached) return;
    const hasHeld = held !== undefined && (held.steering.length > 0 || held.followUp.length > 0);
    if (hasHeld) {
      attached.heldInputs = held;
      await dependencies.inputQueue.resumeInputs(attached, () => dependencies.entryOf(sessionId) === attached);
      return;
    }
    delete attached.heldInputs;
    await dependencies.sessionManager.prompt(sessionId, transition.continueNote, undefined, undefined, {
      expandPromptTemplates: false,
      turnOrigin: 'agent',
    });
  };

  const afterIntegrateCleanup = async (
    sessionId: string,
    transition: PendingIntegrateCleanupTransition,
    entry: PiSessionEntry,
  ) => {
    const held = entry.heldInputs;
    const result = await dependencies.cleanupIntegratedWorktree({
      sourceWorktreePath: transition.sourceWorktreePath,
      sourceBranch: transition.sourceBranch,
      targetBranch: transition.targetBranch,
      excludeSessionIds: [sessionId],
    });
    const directory = await dependencies.sessionManager.directoryOf(sessionId);
    if (directory !== null) await dependencies.sessionManager.ensureAttached(sessionId, directory);
    const attached = dependencies.entryOf(sessionId);
    if (attached !== undefined) {
      const hasHeld = held !== undefined && (held.steering.length > 0 || held.followUp.length > 0);
      if (hasHeld) {
        attached.heldInputs = held;
        await dependencies.inputQueue.resumeInputs(attached, () => dependencies.entryOf(sessionId) === attached);
      } else {
        delete attached.heldInputs;
      }
    }
    if (result.status === 'removed') {
      dependencies.notify(sessionId, `Integrated ${transition.movedCommits} commit(s) and removed the worktree`, 'info');
    } else if (result.status === 'skipped') {
      dependencies.notify(sessionId, `The worktree was kept: ${result.message}`, 'warning');
    } else {
      dependencies.notify(sessionId, `The worktree could not be removed: ${result.message}`, 'warning');
    }
    dependencies.onCleanupSettled?.(sessionId);
  };

  const onAfterSessionSettled = async (sessionId: string, info: { aborted: boolean }) => {
    const transition = pending.get(sessionId);
    if (!transition) return;
    const entry = dependencies.entryOf(sessionId);
    if (info.aborted || !entry) {
      await cancel(sessionId);
      dependencies.onCleanupSettled?.(sessionId);
      return;
    }
    const held = entry.heldInputs;
    pending.delete(sessionId);
    try {
      if (transition.kind === 'enter') {
        await afterEnter(sessionId, transition, entry);
      } else {
        await afterIntegrateCleanup(sessionId, transition, entry);
      }
    } catch (error) {
      dependencies.log?.warn(`[pi] worktree transition failed for ${sessionId}`, error instanceof Error ? error : new Error(String(error)));
      dependencies.notify(
        sessionId,
        error instanceof Error ? error.message : 'The session could not move to its worktree',
        'error',
      );
      await recoverInputs(sessionId, transition, held);
    }
  };

  return {
    hasPending: (sessionId) => pending.has(sessionId),
    hasPendingEnter: (sessionId) => pending.get(sessionId)?.kind === 'enter',
    pendingOf: (sessionId) => pending.get(sessionId),
    scheduleEnter,
    scheduleIntegrateCleanup,
    cancel,
    onAfterSessionSettled,
  };
};
