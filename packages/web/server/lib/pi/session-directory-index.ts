import type { SessionDisk } from './session-disk.js';
import type { SessionLifecycle } from './session-lifecycle.js';
import type { SessionStateStore } from './session-state.js';

const DIRECTORY_INDEX_LIMIT = 2048;

export interface KnownSessionLocation {
  directory: string;
  filePath?: string;
}

export interface SessionDirectoryIndex {
  get: (sessionId: string) => KnownSessionLocation | undefined;
  remember: (sessionId: string, directory: string, filePath?: string) => void;
  forget: (sessionId: string) => void;
  has: (sessionId: string) => boolean;
}

export function createSessionDirectoryIndex(limit = DIRECTORY_INDEX_LIMIT): SessionDirectoryIndex {
  const locations = new Map<string, KnownSessionLocation>();
  return {
    get: (sessionId) => {
      const known = locations.get(sessionId);
      if (!known) return undefined;
      locations.delete(sessionId);
      locations.set(sessionId, known);
      return known;
    },
    remember: (sessionId, directory, filePath) => {
      const previous = locations.get(sessionId);
      locations.delete(sessionId);
      const next: KnownSessionLocation = { directory };
      const resolved = filePath ?? previous?.filePath;
      if (resolved !== undefined) next.filePath = resolved;
      locations.set(sessionId, next);
      for (const oldest of locations.keys()) {
        if (locations.size <= limit) break;
        locations.delete(oldest);
      }
    },
    forget: (sessionId) => {
      locations.delete(sessionId);
    },
    has: (sessionId) => locations.has(sessionId),
  };
}

export interface SessionDirectoryResolverDependencies {
  lifecycle: SessionLifecycle;
  index: SessionDirectoryIndex;
  stateStore: Pick<SessionStateStore, 'get'>;
  disk: Pick<SessionDisk, 'directoryOf'>;
}

export async function resolveSessionDirectory(
  dependencies: SessionDirectoryResolverDependencies,
  sessionId: string,
): Promise<string | null> {
  const live = dependencies.lifecycle.get(sessionId);
  if (live) return live.directory;
  const known = dependencies.index.get(sessionId);
  if (known) return known.directory;
  const recorded = dependencies.stateStore.get(sessionId)?.directory;
  if (recorded !== undefined && recorded !== '') return recorded;
  return dependencies.disk.directoryOf(sessionId);
}
