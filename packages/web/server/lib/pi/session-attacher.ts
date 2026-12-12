import { PiHostError } from './errors.js';
import { resolveSessionDirectory, type SessionDirectoryIndex } from './session-directory-index.js';
import type { SessionDisk } from './session-disk.js';
import type { PiSessionEntry, SessionLifecycle } from './session-lifecycle.js';
import type { SessionStateStore } from './session-state.js';

export interface SessionAttacherDependencies {
  lifecycle: SessionLifecycle;
  disk: Pick<SessionDisk, 'directoryOf'>;
  index: SessionDirectoryIndex;
  stateStore: Pick<SessionStateStore, 'get'>;
  serialize: <Result>(sessionId: string, operation: () => Promise<Result>) => Promise<Result>;
  attaching: Map<string, Promise<void>>;
  openSession: (sessionId: string, directory: string) => Promise<void>;
}

export interface SessionAttacher {
  ensureAttached: (sessionId: string, directory: string) => Promise<void>;
  ensureAttachedById: (sessionId: string) => Promise<PiSessionEntry>;
  resolveDirectory: (sessionId: string) => Promise<string | null>;
  hasKnownSession: (sessionId: string) => boolean;
  hasSessionOnDisk: (sessionId: string) => Promise<boolean>;
}

export function createSessionAttacher(dependencies: SessionAttacherDependencies): SessionAttacher {
  const { lifecycle, disk, index, stateStore, serialize, attaching, openSession } = dependencies;
  const unknownSession = (sessionId: string): PiHostError => new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
  const removed = (sessionId: string): boolean => lifecycle.isDeleted(sessionId) || lifecycle.pendingDeletion(sessionId) !== null;

  const ensureAttached = (sessionId: string, directory: string): Promise<void> => serialize(sessionId, async () => {
    if (lifecycle.tearingDownEntries.has(sessionId)) await lifecycle.waitForTeardown(sessionId);
    if (removed(sessionId)) throw unknownSession(sessionId);
    if (lifecycle.tearingDownEntries.has(sessionId)) throw new PiHostError('SESSION_BUSY', 'Session teardown is still in progress');
    const live = lifecycle.get(sessionId);
    if (live) {
      if (live.directory !== directory) throw unknownSession(sessionId);
      live.lastTouchedAt = Date.now();
      return;
    }
    const pending = attaching.get(sessionId);
    if (pending) {
      await pending;
      const attached = lifecycle.get(sessionId);
      if (attached && attached.directory === directory) return;
      if (attached) throw unknownSession(sessionId);
      return openSession(sessionId, directory);
    }
    const started = openSession(sessionId, directory);
    const tracked = started.finally(() => {
      if (attaching.get(sessionId) === tracked) attaching.delete(sessionId);
    });
    attaching.set(sessionId, tracked);
    await tracked;
  });

  const resolveDirectory = (sessionId: string): Promise<string | null> => resolveSessionDirectory({
    lifecycle, index, stateStore, disk,
  }, sessionId);

  const hasKnownSession = (sessionId: string): boolean => !removed(sessionId) && index.has(sessionId);

  const hasSessionOnDisk = async (sessionId: string): Promise<boolean> => (await disk.directoryOf(sessionId)) !== null;

  const ensureAttachedById = async (sessionId: string): Promise<PiSessionEntry> => {
    const live = lifecycle.get(sessionId);
    if (live) {
      live.lastTouchedAt = Date.now();
      return live;
    }
    if (removed(sessionId)) throw unknownSession(sessionId);
    const directory = await resolveDirectory(sessionId);
    if (directory === null) throw unknownSession(sessionId);
    try {
      await ensureAttached(sessionId, directory);
    } catch (error) {
      if (!(error instanceof PiHostError && error.code === 'SESSION_NOT_FOUND')) throw error;
      const discovered = await disk.directoryOf(sessionId);
      if (discovered === null || discovered === directory) throw error;
      index.forget(sessionId);
      await ensureAttached(sessionId, discovered);
    }
    const entry = lifecycle.get(sessionId);
    if (!entry) throw unknownSession(sessionId);
    return entry;
  };

  return { ensureAttached, ensureAttachedById, resolveDirectory, hasKnownSession, hasSessionOnDisk };
}
