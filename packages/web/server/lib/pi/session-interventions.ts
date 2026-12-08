import type { WireBackgroundCommand, WireSubagentSummary } from '@pialo/contracts';

import type { BoundedSettleResult } from './bounded-settle.js';
import type { SessionQueue } from './session-queue.js';
import { createOwnWorkProbe } from './own-work-probe.js';

export interface SessionInterventionSources {
  sessionManager: () => Pick<SessionQueue, 'steer' | 'abort'>;
  subagents: () => {
    stopAll: (sessionId: string) => Promise<void>;
    list: (sessionId: string) => readonly WireSubagentSummary[] | Promise<readonly WireSubagentSummary[]>;
  };
  background: () => {
    snapshot: (sessionId: string) => WireBackgroundCommand[];
    dispose: (sessionId: string) => Promise<BoundedSettleResult>;
  };
  archiveSessions?: ((ids: readonly string[]) => Promise<{ failedIds: string[] }>) | undefined;
  activeWaits?: ((sessionId: string) => number) | undefined;
  managedSubsessions?: ((sessionId: string) => readonly { title: string; running: boolean }[]) | undefined;
}

export interface SessionInterventions {
  steerSession: (sessionId: string, text: string, turnOrigin: 'user' | 'agent') => Promise<void>;
  abortSession: (sessionId: string) => Promise<void>;
  stopSubagents: (sessionId: string) => Promise<void>;
  backgroundSnapshot: (sessionId: string) => WireBackgroundCommand[];
  disposeBackground: (sessionId: string) => Promise<BoundedSettleResult>;
  subagentList: (sessionId: string) => Promise<readonly WireSubagentSummary[]>;
  archiveSessions: (ids: readonly string[]) => Promise<{ failedIds: string[] }>;
  ownWorkProbe: (childSessionId: string) => Promise<{ running: string[]; waitsOnAnswer: boolean } | null>;
}

export function createSessionInterventions(sources: SessionInterventionSources): SessionInterventions {
  const backgroundSnapshot = (sessionId: string): WireBackgroundCommand[] => sources.background().snapshot(sessionId);
  const subagentList = async (sessionId: string): Promise<readonly WireSubagentSummary[]> => sources.subagents().list(sessionId);
  return {
    steerSession: async (sessionId, text, turnOrigin) => {
      await sources.sessionManager().steer(sessionId, text, undefined, undefined, undefined, turnOrigin);
    },
    abortSession: async (sessionId) => {
      await sources.sessionManager().abort(sessionId, false);
    },
    stopSubagents: async (sessionId) => {
      await sources.subagents().stopAll(sessionId);
    },
    backgroundSnapshot,
    disposeBackground: (sessionId) => sources.background().dispose(sessionId),
    subagentList,
    archiveSessions: sources.archiveSessions ?? (async (ids) => ({ failedIds: [...ids] })),
    ownWorkProbe: async (childSessionId) => {
      const base = await createOwnWorkProbe({ backgroundSnapshot, subagentList, managedSubsessions: sources.managedSubsessions })(childSessionId);
      const waitCount = sources.activeWaits?.(childSessionId) ?? 0;
      if (!base) return waitCount > 0 ? { running: [`${waitCount} active session wait(s)`], waitsOnAnswer: false } : null;
      return waitCount > 0 ? { ...base, running: [...base.running, `${waitCount} active session wait(s)`] } : base;
    },
  };
}
