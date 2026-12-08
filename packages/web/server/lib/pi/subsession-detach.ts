import { SessionManager } from '@earendil-works/pi-coding-agent';
import type { SessionLineageChangedPush } from '@pialo/contracts';

import { PiHostError } from './errors.js';
import { appendDetachedSessionLineage, readSessionLineage } from './session-lineage.js';
import { discoverSessions, invalidateSessionDiscoveryCache } from './session-scan.js';

interface DetachSessionEntry {
  session: { sessionManager: SessionManager };
  disposed: boolean;
}

export type DetachSubsessionReason = 'user_fork' | 'parent_deleted' | 'parent_archived';

export interface DetachSubsessionInput {
  sessionId: string;
  directory: string;
  reason: DetachSubsessionReason;
  parentTitle?: string | undefined;
  skipNotice?: boolean | undefined;
}

export interface SubsessionDetachDependencies {
  getSessionEntry: (sessionId: string) => DetachSessionEntry | undefined;
  isArchived: (sessionId: string) => Promise<boolean>;
  sendHostNote?: ((sessionId: string, content: string, options?: { customType?: string; persistWhenIdle?: boolean }) => Promise<void>) | undefined;
  reloadSession?: ((sessionId: string) => Promise<void>) | undefined;
  publishLineageChanged?: ((payload: SessionLineageChangedPush) => void) | undefined;
  onDetached?: ((sessionId: string, parentSessionId: string) => void | Promise<void>) | undefined;
}

export function formatParentDeletedNote(parentTitle: string): string {
  return `The session "${parentTitle}" that started this one was deleted. This session is now a standalone top-level session.`;
}

export async function sendParentDeletedNotice(
  dependencies: Pick<SubsessionDetachDependencies, 'getSessionEntry' | 'isArchived' | 'sendHostNote'>,
  input: { sessionId: string; parentSessionId: string; parentTitle?: string | undefined; coldManager?: SessionManager | undefined },
): Promise<void> {
  const archived = await dependencies.isArchived(input.sessionId).catch(() => false);
  if (archived) return;
  const title = input.parentTitle?.trim() || input.parentSessionId || 'its parent';
  const content = `<system-reminder>\n${formatParentDeletedNote(title)}\n</system-reminder>`;
  if (input.coldManager !== undefined) {
    input.coldManager.appendCustomMessageEntry('subsession-parent-deleted', content, false);
    return;
  }
  const entry = dependencies.getSessionEntry(input.sessionId);
  if (entry && !entry.disposed) {
    await dependencies.sendHostNote?.(input.sessionId, content, {
      customType: 'subsession-parent-deleted',
      persistWhenIdle: true,
    }).catch((error: Error) => {
      console.warn(`[pi] parent-deleted note failed for ${input.sessionId}`, error);
    });
    return;
  }
  const scanned = (await discoverSessions()).find((session) => session.id === input.sessionId);
  if (!scanned) return;
  const coldManager = SessionManager.open(scanned.path);
  coldManager.appendCustomMessageEntry('subsession-parent-deleted', content, false);
}

export function createSubsessionDetacher(
  dependencies: SubsessionDetachDependencies,
): (input: DetachSubsessionInput) => Promise<void> {
  return async (input) => {
    let directory = input.directory;
    let parentSessionId: string | undefined;
    let coldManager: SessionManager | undefined;
    const entry = dependencies.getSessionEntry(input.sessionId);
    if (entry && !entry.disposed) {
      const lineage = readSessionLineage(entry.session.sessionManager.getEntries());
      if (!lineage) return;
      parentSessionId = lineage.parentSessionId;
      appendDetachedSessionLineage(entry.session.sessionManager, { reason: input.reason, parentSessionId });
    } else {
      const scanned = (await discoverSessions()).find((session) => session.id === input.sessionId);
      if (!scanned) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${input.sessionId}`);
      directory = scanned.cwd.length > 0 ? scanned.cwd : input.directory;
      coldManager = SessionManager.open(scanned.path);
      const lineage = readSessionLineage(coldManager.getEntries());
      if (!lineage) return;
      parentSessionId = lineage.parentSessionId;
      appendDetachedSessionLineage(coldManager, { reason: input.reason, parentSessionId });
    }
    invalidateSessionDiscoveryCache();
    await dependencies.onDetached?.(input.sessionId, parentSessionId);
    if (input.reason === 'parent_deleted' && input.skipNotice !== true) {
      await sendParentDeletedNotice(dependencies, {
        sessionId: input.sessionId,
        parentSessionId,
        parentTitle: input.parentTitle,
        coldManager,
      });
    }
    if (coldManager === undefined) {
      await dependencies.reloadSession?.(input.sessionId).catch((error: Error) => {
        console.warn(`[pi] detached session reload failed for ${input.sessionId}`, error);
      });
    }
    dependencies.publishLineageChanged?.({ sessionId: input.sessionId, directory, lineage: null });
  };
}

