import { existsSync } from 'node:fs';

import type { PiSessionEntry, SessionLifecycle } from './session-lifecycle.js';

export interface SessionIdleReaperDependencies {
  lifecycle: Pick<SessionLifecycle, 'sessions'>;
  evict: (sessionId: string) => Promise<boolean>;
  hasBackgroundWork?: ((sessionId: string) => boolean | undefined) | undefined;
  isSessionProtected?: ((sessionId: string) => boolean | undefined) | undefined;
  onSwept?: ((evicted: readonly string[]) => void) | undefined;
  log?: { warn: (message: string, error?: Error) => void };
}

export interface SessionIdleReaperOptions {
  idleTtlMs?: number;
  maxIdleSessions?: number;
  minIdleBeforeCapEvictionMs?: number;
  sweepIntervalMs?: number;
  maxConcurrentEvictions?: number;
  now?: () => number;
}

export interface SessionIdleReaper {
  start: () => void;
  stop: () => void;
  sweepNow: () => Promise<string[]>;
  requestSweep: () => void;
  isReapable: (entry: PiSessionEntry) => boolean;
}

const IDLE_TTL_MS = 10 * 60 * 1000;
const MAX_IDLE_SESSIONS = 3;
const MIN_IDLE_BEFORE_CAP_EVICTION_MS = 2 * 60 * 1000;
const SWEEP_INTERVAL_MS = 60 * 1000;
const MAX_CONCURRENT_EVICTIONS = 4;

const atDefaultLeaf = (entry: PiSessionEntry): boolean => {
  const manager = entry.session.sessionManager;
  const entries = manager.getEntries();
  return manager.getLeafId() === (entries[entries.length - 1]?.id ?? null);
};

const hasPersistedTranscript = (entry: PiSessionEntry): boolean => {
  const file = entry.session.sessionManager.getSessionFile();
  return file !== undefined && existsSync(file);
};

const lastUsedAt = (entry: PiSessionEntry): number => Math.max(entry.lastActivityAt, entry.lastTouchedAt);

export function createSessionIdleReaper(dependencies: SessionIdleReaperDependencies, options: SessionIdleReaperOptions = {}): SessionIdleReaper {
  const idleTtlMs = options.idleTtlMs ?? IDLE_TTL_MS;
  const maxIdleSessions = options.maxIdleSessions ?? MAX_IDLE_SESSIONS;
  const minIdleBeforeCapEvictionMs = options.minIdleBeforeCapEvictionMs ?? MIN_IDLE_BEFORE_CAP_EVICTION_MS;
  const sweepIntervalMs = options.sweepIntervalMs ?? SWEEP_INTERVAL_MS;
  const maxConcurrentEvictions = Math.max(1, options.maxConcurrentEvictions ?? MAX_CONCURRENT_EVICTIONS);
  const clock = options.now ?? Date.now;

  const isReapable = (entry: PiSessionEntry): boolean => {
    const { session } = entry;
    const sessionId = session.sessionId;
    return dependencies.hasBackgroundWork?.(sessionId) !== true
      && dependencies.isSessionProtected?.(sessionId) !== true
      && !entry.disposed
      && session.isIdle
      && !session.isStreaming
      && session.pendingMessageCount === 0
      && !entry.awaitingSettlement
      && !entry.manualCompactionInProgress
      && !entry.piCompactionInProgress
      && !entry.treeNavigationInProgress
      && entry.delegationTransition === undefined
      && entry.pendingReload === null
      && entry.reloadingInProgress !== true
      && entry.queuedMessages.steering.length === 0
      && entry.queuedMessages.followUp.length === 0
      && (entry.heldInputs?.steering.length ?? 0) === 0
      && (entry.heldInputs?.followUp.length ?? 0) === 0
      && (entry.inputAdmissions ?? 0) === 0
      && entry.webUi.pending() === null
      && entry.toolResponses.pendingToolCallId() === null
      && atDefaultLeaf(entry)
      && hasPersistedTranscript(entry);
  };

  const sweepNow = async (): Promise<string[]> => {
    const now = clock();
    const candidates = [...dependencies.lifecycle.sessions.values()].filter(isReapable);
    const selected = new Set<string>();
    for (const entry of candidates) {
      if (now - lastUsedAt(entry) >= idleTtlMs) selected.add(entry.session.sessionId);
    }
    let remaining = dependencies.lifecycle.sessions.size - selected.size;
    const overCap = candidates
      .filter((entry) => !selected.has(entry.session.sessionId) && now - lastUsedAt(entry) >= minIdleBeforeCapEvictionMs)
      .sort((left, right) => lastUsedAt(left) - lastUsedAt(right));
    for (const entry of overCap) {
      if (remaining <= maxIdleSessions) break;
      selected.add(entry.session.sessionId);
      remaining -= 1;
    }

    const evicted: string[] = [];
    if (selected.size === 0) return evicted;
    const pending = [...selected];
    const worker = async (): Promise<void> => {
      let sessionId = pending.shift();
      while (sessionId !== undefined) {
        try {
          if (await dependencies.evict(sessionId)) evicted.push(sessionId);
        } catch (error) {
          dependencies.log?.warn(`[pi] idle session ${sessionId} could not be released`, error instanceof Error ? error : undefined);
        }
        sessionId = pending.shift();
      }
    };
    await Promise.all(Array.from({ length: Math.min(maxConcurrentEvictions, pending.length) }, worker));
    if (evicted.length > 0) dependencies.onSwept?.(evicted);
    return evicted;
  };

  let timer: ReturnType<typeof setInterval> | undefined;
  let immediate: ReturnType<typeof setImmediate> | undefined;
  let sweeping: Promise<string[]> | undefined;
  let rerun = false;

  const sweep = (): Promise<string[]> => {
    if (sweeping) {
      rerun = true;
      return sweeping;
    }
    const run = sweepNow().finally(() => {
      sweeping = undefined;
      if (rerun) {
        rerun = false;
        void sweep();
      }
    });
    sweeping = run;
    return run;
  };

  const requestSweep = (): void => {
    if (immediate !== undefined || timer === undefined) return;
    immediate = setImmediate(() => {
      immediate = undefined;
      void sweep();
    });
    immediate.unref?.();
  };

  return {
    isReapable,
    sweepNow: sweep,
    requestSweep,
    start: () => {
      if (timer !== undefined) return;
      timer = setInterval(() => {
        void sweep();
      }, sweepIntervalMs);
      timer.unref?.();
    },
    stop: () => {
      if (timer !== undefined) clearInterval(timer);
      if (immediate !== undefined) clearImmediate(immediate);
      timer = undefined;
      immediate = undefined;
    },
  };
}
