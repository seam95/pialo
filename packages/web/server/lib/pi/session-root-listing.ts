import fs from 'node:fs';
import path from 'node:path';

import type { SessionDisk } from './session-disk.js';
import type { PiSessionEntry } from './session-lifecycle.js';

export async function listSessionsUnderRoots(
  disk: Pick<SessionDisk, 'listSessionsUnderRoots'>,
  sessions: Iterable<PiSessionEntry>,
  roots: string[],
) {
  const fromDisk = await disk.listSessionsUnderRoots(roots);
  const seen = new Set(fromDisk.map((entry) => entry.sessionId));
  const canonicalRoots = roots.map((root) => {
    const resolved = path.resolve(root);
    try {
      return fs.realpathSync(resolved);
    } catch {
      return resolved;
    }
  });
  const underRoot = (candidate: string) => canonicalRoots.some((root) => {
    const relative = path.relative(root, candidate);
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
  });
  const combined = [...fromDisk];
  for (const entry of sessions) {
    const id = entry.session.sessionId;
    if (seen.has(id)) continue;
    let canonical = entry.directory;
    try {
      canonical = fs.realpathSync(entry.directory);
    } catch {
      void 0;
    }
    if (underRoot(entry.directory) || underRoot(canonical)) {
      seen.add(id);
      combined.push({ sessionId: id, directory: entry.directory, path: entry.session.sessionFile ?? '' });
    }
  }
  return combined;
}
