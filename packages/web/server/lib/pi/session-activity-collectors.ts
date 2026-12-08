import { SessionManager } from '@earendil-works/pi-coding-agent';

import { lineageOfManager } from './session-lineage.js';
import { discoverSessions } from './session-scan.js';

import { isRecord } from '../shared/object-guards.js';

export interface WatchdogActivitySnapshot {
  streaming: boolean;
  waitingOnUser: boolean;
  turnStartedAt: number | null;
  lastActivityAt: number;
  activeTools: Array<{ name: string; preview: string; startedAt: number }>;
}

interface WatchdogEntry {
  session: { isStreaming: boolean };
  disposed: boolean;
  turnStartedAt: number | null;
  lastActivityAt: number;
  activeTools: ReadonlyMap<string, { name: string; preview: string; startedAt: number }>;
  webUi: { pending: () => { id: string } | null };
  toolResponses: { hasPending: () => boolean };
}

export const watchdogActivityCollector = (sessionEntry: (sessionId: string) => WatchdogEntry | undefined) =>
  (sessionId: string): WatchdogActivitySnapshot | undefined => {
    const entry = sessionEntry(sessionId);
    if (!entry || entry.disposed) return undefined;
    return {
      streaming: entry.session.isStreaming === true,
      waitingOnUser: entry.webUi.pending() !== null || entry.toolResponses.hasPending(),
      turnStartedAt: entry.turnStartedAt,
      lastActivityAt: entry.lastActivityAt,
      activeTools: [...entry.activeTools.values()],
    };
  };

export const managedSubsessionsCollector = <Entry extends {
  session: {
    sessionManager: Parameters<typeof lineageOfManager>[0];
    sessionName?: string | null | undefined;
    sessionId: string;
    isStreaming: boolean;
  };
  disposed: boolean;
}>(lifecycle: Iterable<Entry>) =>
  (sessionId: string): Array<{ title: string; running: boolean }> => {
    const children: Array<{ title: string; running: boolean }> = [];
    for (const entry of lifecycle) {
      if (entry.disposed) continue;
      const lineage = lineageOfManager(entry.session.sessionManager);
      if (lineage?.parentSessionId !== sessionId || lineage.ownership !== 'managed') continue;
      children.push({ title: entry.session.sessionName?.trim() || entry.session.sessionId, running: entry.session.isStreaming === true });
    }
    return children;
  };

interface WaitBranchEntry {
  session: { sessionManager: { getBranch: () => Iterable<unknown> } };
}

export const waitBranchHasDelivery = (sessionEntry: (sessionId: string) => WaitBranchEntry | undefined) =>
  (sessionId: string, waitMessageId: string): boolean => {
    const entry = sessionEntry(sessionId);
    if (!entry) return false;
    for (const item of entry.session.sessionManager.getBranch()) {
      if (!isRecord(item)) continue;
      // SAFETY: Pi persists custom-message branch entries with these two optional fields.
      const candidate = item as { type?: unknown; customType?: unknown; details?: unknown };
      if (candidate.type !== 'custom_message' || candidate.customType !== 'pialo-wait') continue;
      // SAFETY: the wait envelope details carry the waitMessageId this scan matches on.
      const details = candidate.details as { waitMessageId?: unknown } | undefined;
      if (details?.waitMessageId === waitMessageId) return true;
    }
    return false;
  };

export const coldSessionManagerOpener = async (sessionId: string): Promise<SessionManager | null> => {
  const scanned = (await discoverSessions()).find((session) => session.id === sessionId);
  return scanned === undefined ? null : SessionManager.open(scanned.path);
};
