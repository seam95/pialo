import fs from 'node:fs';
import path from 'node:path';

import type { PiSessionEntry } from './session-lifecycle.js';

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

export const sessionBusyReasonOf = (
  entry: PiSessionEntry,
  hasBackgroundWork: (sessionId: string) => boolean,
): string | null => {
  if (entry.awaitingSettlement || entry.session.isStreaming) return 'The session is still running';
  if (entry.session.pendingMessageCount > 0 || entry.heldInputs !== undefined) {
    return 'The session has queued messages';
  }
  if (entry.manualCompactionInProgress || entry.piCompactionInProgress) return 'The session is compacting';
  if (entry.treeNavigationInProgress) return 'The session is navigating its tree';
  if (entry.delegationTransition) return 'The session is switching delegation mode';
  if (hasBackgroundWork(entry.session.sessionId)) {
    return 'The session has running subagents or background commands';
  }
  return null;
};

export const checkoutHasBusySession = (
  entries: Iterable<PiSessionEntry>,
  directory: string,
  excludeSessionIds: readonly string[],
  hasBackgroundWork: (sessionId: string) => boolean,
): boolean => {
  const excluded = new Set(excludeSessionIds);
  for (const entry of entries) {
    if (excluded.has(entry.session.sessionId) || entry.disposed) continue;
    if (!isWithin(directory, entry.directory)) continue;
    if (sessionBusyReasonOf(entry, hasBackgroundWork) !== null) return true;
  }
  return false;
};
