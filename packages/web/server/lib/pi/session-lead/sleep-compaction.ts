import type { LeadBriefStore } from './brief-store.js';

export const SLEEP_COMPACTION_MIN_TOKENS = 200_000;
export const SLEEP_COMPACTION_WINDOW_SHARE = 0.75;
export const CLAUDE_CACHE_TTL_MS = 5 * 60_000;
export const DEFAULT_CACHE_TTL_MS = 60 * 60_000;
export const AFTER_CACHE_BUFFER_MS = 30_000;
const TOKEN_TTL_MS = 2 * 60_000;

export const cacheTtlMsOf = (modelId: string): number => (
  modelId.toLowerCase().includes('claude') ? CLAUDE_CACHE_TTL_MS : DEFAULT_CACHE_TTL_MS
);

export interface SleepToken {
  sessionId: string;
  issuedAt: number;
}

export interface SleepCompactionResult {
  summary: string;
  firstKeptEntryId: string;
  tokensBefore: number;
}

export interface SleepCompactionPreparation {
  firstKeptEntryId: string;
}

export interface BeforeCompactOutcome {
  cancel?: true;
  compaction?: SleepCompactionResult;
}

export interface SleepCompactionDependencies {
  dataDir: string;
  briefStore: LeadBriefStore;
  now: () => number;
  schedule: (delayMs: number, fn: () => void) => void;
  isQuietCompaction: (sessionId: string) => boolean;
  markQuiet: (sessionId: string) => void;
  clearQuiet: (sessionId: string) => void;
  compact: (sessionId: string) => Promise<void>;
  onCompactCancelled: (sessionId: string) => void;
  syncEntrySnapshot: (sessionId: string) => Promise<void>;
  isActiveLead: (sessionId: string) => Promise<boolean>;
  isBusy: (sessionId: string) => boolean;
  lastTurnEndedAtOf: (sessionId: string) => number | null;
  contextTokensOf: (sessionId: string) => Promise<number | null>;
  contextWindowOf: (sessionId: string) => Promise<number | null>;
  modelFamilyOf: (sessionId: string) => string;
  cacheWarmingKeepsWarm: (sessionId: string) => Promise<boolean>;
  hasPendingDialog: (sessionId: string) => boolean;
  hasPendingInput?: ((sessionId: string) => Promise<boolean> | boolean) | undefined;
}

export interface SleepCompactionRuntime {
  armSleepTimer: (sessionId: string) => void;
  cancelSleepTimer: (sessionId: string) => void;
  onTurnStarted: (sessionId: string) => void;
  issueSleepToken: (sessionId: string) => SleepToken | null;
  handleBeforeCompact: (sessionId: string, preparation: SleepCompactionPreparation) => Promise<BeforeCompactOutcome>;
  setCacheWarmingProbe: (probe: (sessionId: string) => Promise<boolean>) => void;
  resumeSleepTimers: (sessionIds: string[]) => void;
  stop: () => void;
}

const tokenAlive = (token: SleepToken | undefined, at: number): boolean => (
  token !== undefined && at - token.issuedAt <= TOKEN_TTL_MS
);

export function createSleepCompaction(dependencies: SleepCompactionDependencies): SleepCompactionRuntime {
  const timers = new Map<string, () => void>();
  const tokens = new Map<string, SleepToken>();
  const cancelTimer = (sessionId: string): void => {
    const cancel = timers.get(sessionId);
    if (cancel !== undefined) {
      cancel();
      timers.delete(sessionId);
    }
  };

  const hasPendingInputSafely = async (sessionId: string): Promise<boolean> => {
    if (dependencies.hasPendingInput === undefined) return false;
    try {
      return await dependencies.hasPendingInput(sessionId);
    } catch {
      return true;
    }
  };

  const dueForSleep = async (sessionId: string): Promise<boolean> => {
    if (!(await dependencies.isActiveLead(sessionId))) return false;
    if (dependencies.isBusy(sessionId) || dependencies.hasPendingDialog(sessionId)) return false;
    if (await hasPendingInputSafely(sessionId)) return false;
    if (await dependencies.cacheWarmingKeepsWarm(sessionId)) return false;
    const brief = await dependencies.briefStore.read(sessionId);
    if (brief === null) return false;
    if (dependencies.lastTurnEndedAtOf(sessionId) === null) return false;
    const tokensUsed = await dependencies.contextTokensOf(sessionId);
    const window = await dependencies.contextWindowOf(sessionId);
    if (tokensUsed === null || window === null) return false;
    const threshold = Math.min(SLEEP_COMPACTION_MIN_TOKENS, Math.floor(window * SLEEP_COMPACTION_WINDOW_SHARE));
    return tokensUsed >= threshold;
  };

  const armSleepTimerFn = (sessionId: string): void => {
    cancelTimer(sessionId);
    let cancelled = false;
    const cancel = (): void => { cancelled = true; };
    const delay = cacheTtlMsOf(dependencies.modelFamilyOf(sessionId)) + AFTER_CACHE_BUFFER_MS;
    dependencies.schedule(delay, () => {
      void (async () => {
        if (cancelled) return;
        if (!(await dueForSleep(sessionId))) return;
        const endedAt = dependencies.lastTurnEndedAtOf(sessionId);
        if (endedAt === null || dependencies.now() - endedAt < delay - AFTER_CACHE_BUFFER_MS) return;
        const brief = await dependencies.briefStore.read(sessionId);
        if (brief === null) return;
        if (cancelled || dependencies.isBusy(sessionId) || dependencies.hasPendingDialog(sessionId) || await hasPendingInputSafely(sessionId)) return;
        tokens.set(sessionId, { sessionId, issuedAt: dependencies.now() });
        dependencies.markQuiet(sessionId);
        try {
          await dependencies.compact(sessionId);
          await dependencies.syncEntrySnapshot(sessionId);
        } finally {
          dependencies.clearQuiet(sessionId);
          tokens.delete(sessionId);
        }
      })();
    });
    timers.set(sessionId, cancel);
  };

  return {
    armSleepTimer: armSleepTimerFn,
    cancelSleepTimer: cancelTimer,
    onTurnStarted: (sessionId) => {
      cancelTimer(sessionId);
      tokens.delete(sessionId);
      dependencies.clearQuiet(sessionId);
    },
    issueSleepToken: (sessionId) => {
      const token: SleepToken = { sessionId, issuedAt: dependencies.now() };
      tokens.set(sessionId, token);
      dependencies.markQuiet(sessionId);
      return token;
    },
    handleBeforeCompact: async (sessionId, preparation) => {
      const token = tokens.get(sessionId);
      if (!tokenAlive(token, dependencies.now())) return {};
      if (dependencies.isBusy(sessionId) || dependencies.hasPendingDialog(sessionId) || await hasPendingInputSafely(sessionId)) {
        tokens.delete(sessionId);
        dependencies.clearQuiet(sessionId);
        dependencies.onCompactCancelled(sessionId);
        return { cancel: true };
      }
      const brief = await dependencies.briefStore.read(sessionId);
      if (brief === null) {
        tokens.delete(sessionId);
        dependencies.clearQuiet(sessionId);
        dependencies.onCompactCancelled(sessionId);
        return { cancel: true };
      }
      const tokensBefore = await dependencies.contextTokensOf(sessionId) ?? 0;
      tokens.delete(sessionId);
      return {
        compaction: {
          summary: brief.text.slice(0, 8_000),
          firstKeptEntryId: preparation.firstKeptEntryId,
          tokensBefore,
        },
      };
    },
    setCacheWarmingProbe: (probe) => { dependencies.cacheWarmingKeepsWarm = probe; },
    resumeSleepTimers: (sessionIds) => {
      for (const sessionId of sessionIds) armSleepTimerFn(sessionId);
    },
    stop: () => {
      for (const cancel of timers.values()) cancel();
      timers.clear();
      tokens.clear();
    },
  };
}


