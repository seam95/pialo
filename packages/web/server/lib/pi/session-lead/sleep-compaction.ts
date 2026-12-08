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

export interface BeforeCompactOutcome {
  cancel?: true;
  compaction?: { summaryText: string; strands: string[] };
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
}

export interface SleepCompactionRuntime {
  armSleepTimer: (sessionId: string) => void;
  onTurnStarted: (sessionId: string) => void;
  issueSleepToken: (sessionId: string) => SleepToken | null;
  handleBeforeCompact: (sessionId: string) => Promise<BeforeCompactOutcome>;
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

  const dueForSleep = async (sessionId: string): Promise<boolean> => {
    if (!(await dependencies.isActiveLead(sessionId))) return false;
    if (dependencies.isBusy(sessionId) || dependencies.hasPendingDialog(sessionId)) return false;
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
        const brief = await dependencies.briefStore.read(sessionId);
        if (brief === null) return;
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
    handleBeforeCompact: async (sessionId) => {
      const token = tokens.get(sessionId);
      if (!tokenAlive(token, dependencies.now())) return {};
      const brief = await dependencies.briefStore.read(sessionId);
      if (brief === null) {
        tokens.delete(sessionId);
        dependencies.clearQuiet(sessionId);
        dependencies.onCompactCancelled(sessionId);
        return { cancel: true };
      }
      const parsed = briefStrandsOf(brief.text);
      tokens.delete(sessionId);
      dependencies.clearQuiet(sessionId);
      return {
        compaction: {
          summaryText: brief.text.slice(0, 8_000),
          strands: parsed,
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

const briefStrandsOf = (text: string): string[] => {
  const marker = '<!-- pialo:strands -->';
  const index = text.indexOf(marker);
  if (index < 0) return [];
  const strands: string[] = [];
  for (const line of text.slice(index + marker.length).split('\n')) {
    const match = /^### (\S+)\s*$/.exec(line);
    if (match !== null && /^[a-z0-9][a-z0-9-]{0,63}$/.test(match[1] ?? '')) strands.push(match[1] ?? '');
  }
  return strands;
};
