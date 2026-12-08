import { lineageOfManager } from './session-lineage.js';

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
