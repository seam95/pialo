import path from 'node:path';

import type { AgentSession } from '@earendil-works/pi-coding-agent';
import type { AgentSettlement, QueuedMessageContent } from '@pialo/contracts';

import { PiHostError } from './errors.js';
import type { PiRuntimeGeneration } from './runtime-generation.js';
import type { ActiveToolSnapshot } from './session-activity.js';
import type { SavedModelRef } from './session-disk.js';
import type { ToolResponseMailbox } from './tool-responses.js';
import type { WebUiSessionContext } from './web-ui-context.js';

export interface TrackedQueuedMessage extends QueuedMessageContent {
  id: number;
  expanded?: true;
  submitted?: true;
  turnOrigin?: 'user' | 'agent';
}

export interface SessionInputLanes {
  steering: TrackedQueuedMessage[];
  followUp: TrackedQueuedMessage[];
}

export interface PiSessionEntry {
  session: AgentSession;
  directory: string;
  projectId?: string;
  generation: PiRuntimeGeneration;
  unavailableSavedModel: SavedModelRef | undefined;
  queuedMessages: SessionInputLanes;
  heldInputs?: SessionInputLanes;
  inputAdmissions?: number;
  treeNavigationInProgress?: boolean;
  delegationTransition?: { advance: () => Promise<void>; dispose: () => void; ready: Promise<void>; failed: () => boolean };
  nextQueuedMessageId: number;
  queueRevision: number;
  lastActivityAt: number;
  lastTouchedAt: number;
  turnStartedAt: number | null;
  activeTools: Map<string, ActiveToolSnapshot>;
  lastStreamingPulseAt: number;
  toolCallsThisTurn: number;
  userInterjections: string[];
  lastSettlement: AgentSettlement | null;
  activeTurnOrigin?: 'user' | 'agent';
  awaitingSettlement: boolean;
  cancelledRunId: string | null;
  runId: string | null;
  manualCompactionInProgress: boolean;
  piCompactionInProgress: boolean;
  pendingReload: string | null;
  reloadingInProgress?: boolean;
  disposed: boolean;
  toolResponses: ToolResponseMailbox;
  webUi: WebUiSessionContext;
  unsubscribe: () => void;
}

export interface DirectoryLifecycleToken {
  directory: string;
  generation: number;
}

export interface DisposeDirectoryOptions {
  descendants?: readonly string[];
  timeoutMs?: number;
  afterDispose?: (directories: readonly string[]) => Promise<void>;
}

type FinalizeSession = (entry: PiSessionEntry) => void | Promise<void>;

const inDirectoryTree = (directory: string, root: string): boolean => {
  const relative = path.relative(root, directory);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

const SESSION_SHUTDOWN_BUDGET_MS = 3000;

export function admitRun(entry: PiSessionEntry): void {
  const saved = entry.unavailableSavedModel;
  if (saved) {
    throw new PiHostError(
      'MODEL_UNAVAILABLE',
      `The chat's saved model ${saved.provider}/${saved.id} is unavailable. Choose a model to continue.`,
    );
  }
}

function settleWithin(task: Promise<unknown>, timeoutMs: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    timer.unref?.();
    void task.then(
      () => {
        clearTimeout(timer);
        resolve(true);
      },
      () => {
        clearTimeout(timer);
        resolve(false);
      },
    );
  });
}

export function scheduleDeferredReload(
  entry: PiSessionEntry,
  onReloaded: () => void,
  onFailed: (error: Error) => void,
): void {
  if (!entry.session.isIdle || entry.manualCompactionInProgress || entry.piCompactionInProgress) return;
  if (entry.delegationTransition) {
    void entry.delegationTransition.advance();
    return;
  }
  if (entry.pendingReload === null) return;
  entry.pendingReload = null;
  entry.reloadingInProgress = true;
  queueMicrotask(() => {
    if (entry.disposed || entry.delegationTransition) {
      delete entry.reloadingInProgress;
      return;
    }
    void entry.session.reload().then(onReloaded, onFailed).finally(() => {
      delete entry.reloadingInProgress;
    });
  });
}

export function createSessionLifecycle(journal?: ReturnType<typeof import('./session-deletion-journal.js').createSessionDeletionJournal>) {
  const sessions = new Map<string, PiSessionEntry>();
  const preparingEntries = new Set<string>();
  const tearingDownEntries = new Map<string, PiSessionEntry>();
  const sessionTeardowns = new Map<string, Promise<void>>();
  const sessionFinalizers = new Map<string, Promise<void>>();
  const deletedSessions = new Map<string, string>();
  const deletions = new Map<string, { directory: string; promise: Promise<{ deleted: true }> }>();
  const deletionFrozen = new Set<string>();
  const directoryGenerations = new Map<string, number>();
  const closingDirectories = new Map<string, number>();
  let nextDirectoryGeneration = 0;

  const directoryGeneration = (directory: string) => {
    let generation = 0;
    for (const [root, value] of directoryGenerations) {
      if (inDirectoryTree(directory, root)) generation = Math.max(generation, value);
    }
    return generation;
  };

  const captureDirectory = (directory: string): DirectoryLifecycleToken => ({
    directory,
    generation: directoryGeneration(directory),
  });

  const directoryAccepts = (token: DirectoryLifecycleToken): boolean =>
    directoryGeneration(token.directory) === token.generation
    && ![...closingDirectories.keys()].some((root) => inDirectoryTree(token.directory, root));

  const closeDirectory = (directory: string): void => {
    directoryGenerations.set(directory, ++nextDirectoryGeneration);
    closingDirectories.set(directory, (closingDirectories.get(directory) ?? 0) + 1);
  };

  const reopenDirectory = (directory: string): void => {
    const remaining = (closingDirectories.get(directory) ?? 1) - 1;
    if (remaining <= 0) closingDirectories.delete(directory);
    else closingDirectories.set(directory, remaining);
  };

  const installTombstone = (sessionId: string, directory: string): void => {
    deletedSessions.set(sessionId, directory);
  };

  const clearTombstone = (sessionId: string): void => {
    deletedSessions.delete(sessionId);
  };

  const isDeleted = (sessionId: string, directory?: string): boolean => {
    const deletedDirectory = deletedSessions.get(sessionId);
    if (deletedDirectory === undefined) return false;
    return directory === undefined || deletedDirectory === directory;
  };

  const trackDeletion = (sessionId: string, directory: string, remove: () => Promise<{ deleted: true }>) => {
    const pending = deletions.get(sessionId);
    if (pending) {
      if (directory !== pending.directory) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
      return pending.promise;
    }
    const promise = (journal ? journal.withLock(sessionId, remove) : remove()).finally(() => { deletions.delete(sessionId); });
    deletions.set(sessionId, { directory, promise });
    return promise;
  };

  const markPreparing = (sessionId: string): void => {
    preparingEntries.add(sessionId);
  };

  const unmarkPreparing = (sessionId: string): void => {
    preparingEntries.delete(sessionId);
  };

  const isPreparing = (sessionId: string): boolean => preparingEntries.has(sessionId);
  const reserveSessionId = (sessionId: string): void => {
    if (sessions.has(sessionId) || isPreparing(sessionId) || isDeleted(sessionId) || tearingDownEntries.has(sessionId) || journal?.get(sessionId)) {
      throw new PiHostError('SESSION_CONFLICT', `Session already exists: ${sessionId}`);
    }
    markPreparing(sessionId);
  };

  const register = (entry: PiSessionEntry): void => {
    preparingEntries.delete(entry.session.sessionId);
    sessions.set(entry.session.sessionId, entry);
  };

  const get = (sessionId: string): PiSessionEntry | undefined => {
    if (isDeleted(sessionId)) return undefined;
    return sessions.get(sessionId);
  };

  const mustGet = (sessionId: string): PiSessionEntry => {
    const entry = get(sessionId);
    if (!entry) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
    return entry;
  };

  const clearQueues = (entry: PiSessionEntry): void => {
    entry.queuedMessages.steering = [];
    entry.queuedMessages.followUp = [];
    delete entry.heldInputs;
    entry.session.clearQueue();
  };

  const teardownSession = (entry: PiSessionEntry): Promise<void> => {
    const { sessionId } = entry.session;
    const current = sessionTeardowns.get(sessionId);
    if (current) return current;
    entry.disposed = true;
    entry.delegationTransition?.dispose();
    tearingDownEntries.set(sessionId, entry);
    entry.webUi.cancelAll();
    entry.toolResponses.dispose();
    const cascade = (async () => {
      if (!entry.session.isIdle) await entry.session.abort();
      await entry.session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' });
      entry.session.dispose();
    })();
    void cascade.catch(() => {
      if (sessionTeardowns.get(sessionId) === cascade) sessionTeardowns.delete(sessionId);
    });
    sessionTeardowns.set(sessionId, cascade);
    return cascade;
  };

  const finalizeSession = (entry: PiSessionEntry, finalize?: FinalizeSession): Promise<void> => {
    const { sessionId } = entry.session;
    const current = sessionFinalizers.get(sessionId);
    if (current) return current;
    const task = Promise.resolve(finalize?.(entry)).then(() => {
      if (tearingDownEntries.get(sessionId) === entry) tearingDownEntries.delete(sessionId);
      sessionTeardowns.delete(sessionId);
    }).finally(() => {
      if (sessionFinalizers.get(sessionId) === task) sessionFinalizers.delete(sessionId);
    });
    sessionFinalizers.set(sessionId, task);
    return task;
  };

  const waitForTeardown = async (sessionId: string): Promise<void> => {
    const teardown = sessionTeardowns.get(sessionId);
    if (teardown) await teardown.catch(() => undefined);
    const finalizer = sessionFinalizers.get(sessionId);
    if (finalizer) await finalizer.catch(() => undefined);
  };

  const dispose = async (
    sessionId: string,
    timeoutMs = SESSION_SHUTDOWN_BUDGET_MS,
    finalize?: FinalizeSession,
  ): Promise<boolean> => {
    const pending = sessionTeardowns.get(sessionId);
    if (pending) {
      const entry = tearingDownEntries.get(sessionId);
      const finish = entry === undefined
        ? pending.then(() => undefined)
        : pending.then(() => finalizeSession(entry, finalize));
      return settleWithin(finish, timeoutMs);
    }
    const entry = sessions.get(sessionId) ?? tearingDownEntries.get(sessionId);
    if (!entry) return true;
    tearingDownEntries.set(sessionId, entry);
    entry.unsubscribe();
    clearQueues(entry);
    sessions.delete(sessionId);
    const finish = teardownSession(entry).then(() => finalizeSession(entry, finalize));
    return settleWithin(finish, timeoutMs);
  };

  const directoryTreeOf = (rootDirectory: string, descendants: readonly string[] = []): string[] => {
    const root = path.resolve(rootDirectory);
    const target = new Set<string>([root]);
    for (const directory of descendants) {
      const resolved = path.resolve(directory);
      if (resolved === root || resolved.startsWith(`${root}${path.sep}`)) target.add(resolved);
    }
    for (const entry of [...sessions.values(), ...tearingDownEntries.values()]) {
      if (inDirectoryTree(entry.directory, root)) target.add(entry.directory);
    }
    return [...target];
  };

  const closeDirectories = (directories: readonly string[]): void => {
    for (const directory of directories) closeDirectory(directory);
  };

  const reopenDirectories = (directories: readonly string[]): void => {
    for (const directory of directories) reopenDirectory(directory);
  };

  const disposeDirectoryTree = async (
    rootDirectory: string,
    options: DisposeDirectoryOptions = {},
    finalize?: FinalizeSession,
  ): Promise<{ disposed: number; directories: string[] }> => {
    const directories = directoryTreeOf(rootDirectory, options.descendants);
    closeDirectories(directories);
    try {
      const targets = [...sessions.values(), ...tearingDownEntries.values()].filter((entry) => directories.includes(entry.directory));
      for (const entry of targets) {
        if (sessions.delete(entry.session.sessionId)) {
          entry.unsubscribe();
          clearQueues(entry);
        }
      }
      let failure: unknown;
      const complete = Promise.all(targets.map((entry) => (
        teardownSession(entry).then(() => finalizeSession(entry, finalize))
      )))
        .catch((error) => {
          failure = error;
          throw error;
        });
      const finished = await settleWithin(complete, options.timeoutMs ?? SESSION_SHUTDOWN_BUDGET_MS);
      if (!finished) {
        throw failure ?? new Error(`Session teardown did not finish for ${rootDirectory}`);
      }
      await options.afterDispose?.(directories);
      return { disposed: targets.length, directories };
    } finally {
      reopenDirectories(directories);
    }
  };

  const disposeAllNow = (): void => {
    for (const entry of sessions.values()) {
      entry.unsubscribe();
      entry.disposed = true;
      entry.delegationTransition?.dispose();
      entry.webUi.cancelAll();
      entry.toolResponses.dispose();
      entry.session.dispose();
    }
    sessions.clear();
    preparingEntries.clear();
    tearingDownEntries.clear();
    sessionTeardowns.clear();
    sessionFinalizers.clear();
    deletedSessions.clear();
    directoryGenerations.clear();
    closingDirectories.clear();
  };

  const shutdownAll = async (timeoutMs = SESSION_SHUTDOWN_BUDGET_MS): Promise<void> => {
    const entries = [...sessions.values(), ...tearingDownEntries.values()];
    for (const directory of new Set(entries.map((entry) => entry.directory))) {
      closeDirectory(directory);
    }
    for (const entry of entries) {
      entry.unsubscribe();
      clearQueues(entry);
      sessions.delete(entry.session.sessionId);
    }
    const teardowns = entries.map((entry) => teardownSession(entry));
    await settleWithin(Promise.allSettled(teardowns), timeoutMs);
    preparingEntries.clear();
  };

  return {
    sessions,
    preparingEntries,
    tearingDownEntries,
    deletedSessions,
    captureDirectory,
    directoryAccepts,
    closeDirectory,
    reopenDirectory,
    installTombstone,
    clearTombstone,
    pendingDeletion: (sessionId: string) => journal?.get(sessionId) ?? null,
    pendingDeletions: () => journal?.snapshot() ?? (() => false),
    recordDeletion: (sessionId: string, record: import('./session-deletion-journal.js').SessionDeletionRecord) => journal?.write(sessionId, record),
    finishDeletion: (sessionId: string) => journal?.clear(sessionId),
    isDeleted,
    trackDeletion,
    setDeletionFreeze: (sessionIds: readonly string[]): void => {
      deletionFrozen.clear();
      for (const sessionId of sessionIds) deletionFrozen.add(sessionId);
    },
    isFrozen: (sessionId: string): boolean => deletionFrozen.has(sessionId),
    markPreparing,
    reserveSessionId,
    unmarkPreparing,
    isPreparing,
    register,
    get,
    mustGet,
    clearQueues,
    dispose,
    waitForTeardown,
    closeDirectories,
    reopenDirectories,
    directoryTreeOf,
    disposeDirectoryTree,
    shutdownAll,
    activeDirectories: () => [...new Set(
      [...sessions.values()].filter((entry) => !entry.disposed).map((entry) => entry.directory),
    )],
    disposeAllNow,
    admitRun,
    setProject(sessionId: string, projectId: string | undefined): void {
      const entry = sessions.get(sessionId);
      if (!entry) return;
      if (projectId === undefined) delete entry.projectId;
      else entry.projectId = projectId;
    },
  };
}

export type SessionLifecycle = ReturnType<typeof createSessionLifecycle>;
