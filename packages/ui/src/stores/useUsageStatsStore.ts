import { create } from 'zustand';
import { devtools } from 'zustand/middleware';

import type { UsageStats, UsageStatsRequest, UsageTools } from '@pialo/contracts';

import { fetchUsageStats, fetchUsageTools, UsageStatsUnsupportedError } from '@/lib/usageStatsApi';
import { getRuntimeKey } from '@/lib/runtime-switch';
import {
  isSameLocalDay,
  rangeStart,
  type UsageRange,
} from '@/components/views/usage/usageStatsModel';

export interface UsageStatsRequestKey {
  range: UsageRange;
  projectId: string | null;
}

export interface UsageStatsEntry {
  stats?: UsageStats | undefined;
  fetchedAt?: number | undefined;
  error?: string | undefined;
  unsupported: boolean;
  loading: boolean;
}

export interface UsageToolsEntry {
  tools?: UsageTools | undefined;
  error?: string | undefined;
  loading: boolean;
}

export interface UsageStatsStoreOptions {
  getRuntimeKey?: () => string;
  now?: () => number;
  fetchStats?: typeof fetchUsageStats;
  fetchTools?: typeof fetchUsageTools;
}

interface UsageStatsStoreState {
  entries: Record<string, UsageStatsEntry>;
  toolEntries: Record<string, UsageToolsEntry>;
  toolsRequested: boolean;
  load: (request: UsageStatsRequestKey, options?: { force?: boolean }) => Promise<void>;
  loadTools: (request: UsageStatsRequestKey) => Promise<void>;
  reset: () => void;
}

type UsageStatsStore = UsageStatsStoreState;

export const usageStatsKey = (runtimeKey: string, request: UsageStatsRequestKey): string =>
  `${runtimeKey}::${request.range}::${request.projectId ?? '__all__'}`;

export const selectUsageStatsEntry = (
  state: Pick<UsageStatsStoreState, 'entries'>,
  key: string,
): UsageStatsEntry | undefined => state.entries[key];

export const selectUsageToolsEntry = (
  state: Pick<UsageStatsStoreState, 'toolEntries'>,
  key: string,
): UsageToolsEntry | undefined => state.toolEntries[key];

const localTimeZone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

const errorMessage = (error: Error): string => (error.message.length > 0 ? error.message : 'Usage stats failed');

const createStore = (options: UsageStatsStoreOptions = {}) => {
  const readRuntimeKey = options.getRuntimeKey ?? getRuntimeKey;
  const now = options.now ?? (() => Date.now());
  const fetchStats = options.fetchStats ?? fetchUsageStats;
  const fetchTools = options.fetchTools ?? fetchUsageTools;
  const statsControllers = new Map<string, AbortController>();
  const toolControllers = new Map<string, AbortController>();
  const toolTokens = new Map<string, symbol>();

  return create<UsageStatsStore>()(devtools((set, get) => {
    const keyOf = (request: UsageStatsRequestKey): string => usageStatsKey(readRuntimeKey(), request);

    const setEntry = (key: string, entry: UsageStatsEntry): void => {
      set((state) => ({ entries: { ...state.entries, [key]: entry } }));
    };

    const setToolEntry = (key: string, entry: UsageToolsEntry): void => {
      set((state) => ({ toolEntries: { ...state.toolEntries, [key]: entry } }));
    };

    const requestOf = (request: UsageStatsRequestKey, startedAt: number): UsageStatsRequest => {
      const from = rangeStart(request.range, startedAt);
      const payload: UsageStatsRequest = {
        to: startedAt,
        timezone: localTimeZone(),
        tools: 'none',
      };
      if (from !== undefined) payload.from = from;
      if (request.projectId !== null) payload.projectId = request.projectId;
      return payload;
    };

    return {
      entries: {},
      toolEntries: {},
      toolsRequested: false,
      load: async (request, loadOptions = {}) => {
        const key = keyOf(request);
        const existing = get().entries[key];
        const requestTime = now();
        const expiredToday = request.range === '1d'
          && existing?.fetchedAt !== undefined
          && !isSameLocalDay(existing.fetchedAt, requestTime);
        if (expiredToday) {
          toolControllers.get(key)?.abort();
          toolControllers.delete(key);
          toolTokens.delete(key);
          set((state) => {
            const toolEntries = { ...state.toolEntries };
            delete toolEntries[key];
            return {
              entries: { ...state.entries, [key]: { unsupported: false, loading: true } },
              toolEntries,
            };
          });
        } else if (!loadOptions.force) {
          if (existing?.loading === true) return;
          if (existing?.stats !== undefined || existing?.unsupported === true) return;
        }
        const previous = statsControllers.get(key);
        previous?.abort();
        const controller = new AbortController();
        statsControllers.set(key, controller);
        const current = get().entries[key] ?? { unsupported: false, loading: false };
        setEntry(key, { ...current, loading: true, error: undefined });
        const startedAt = requestTime;
        try {
          const stats = await fetchStats(requestOf(request, startedAt), controller.signal);
          if (controller.signal.aborted) return;
          setEntry(key, {
            stats,
            fetchedAt: startedAt,
            unsupported: false,
            loading: false,
          });
          if (get().toolsRequested) await get().loadTools(request);
        } catch (error) {
          if (controller.signal.aborted) return;
          if (error instanceof UsageStatsUnsupportedError) {
            const previousEntry = get().entries[key] ?? { unsupported: false, loading: false };
            setEntry(key, { ...previousEntry, unsupported: true, loading: false, error: undefined });
            return;
          }
          const previousEntry = get().entries[key] ?? { unsupported: false, loading: false };
          setEntry(key, {
            ...previousEntry,
            loading: false,
            error: errorMessage(error instanceof Error ? error : new Error('Usage stats failed')),
          });
        } finally {
          if (statsControllers.get(key) === controller) statsControllers.delete(key);
        }
      },
      loadTools: async (request) => {
        const key = keyOf(request);
        let entry = get().entries[key];
        if (entry?.stats === undefined) {
          await get().load(request);
          entry = get().entries[key];
        }
        const stats = entry?.stats;
        if (stats === undefined) return;
        if (!get().toolsRequested) set({ toolsRequested: true });
        const token = Symbol(key);
        toolTokens.set(key, token);
        const previous = toolControllers.get(key);
        previous?.abort();
        const controller = new AbortController();
        toolControllers.set(key, controller);
        const previousEntry = get().toolEntries[key];
        setToolEntry(key, { ...previousEntry, loading: true, error: undefined });
        const payload: UsageStatsRequest = {
          from: stats.range.from,
          to: stats.range.to,
          timezone: localTimeZone(),
          tools: 'detail',
        };
        if (request.projectId !== null) payload.projectId = request.projectId;
        try {
          const tools = await fetchTools(payload, controller.signal);
          if (controller.signal.aborted || toolTokens.get(key) !== token) return;
          setToolEntry(key, { tools, loading: false });
        } catch (error) {
          if (controller.signal.aborted || toolTokens.get(key) !== token) return;
          setToolEntry(key, {
            ...previousEntry,
            loading: false,
            error: errorMessage(error instanceof Error ? error : new Error('Tool usage failed')),
          });
        } finally {
          if (toolControllers.get(key) === controller) toolControllers.delete(key);
        }
      },
      reset: () => {
        for (const controller of statsControllers.values()) controller.abort();
        for (const controller of toolControllers.values()) controller.abort();
        statsControllers.clear();
        toolControllers.clear();
        toolTokens.clear();
        set({ entries: {}, toolEntries: {}, toolsRequested: false });
      },
    };
  }, { name: 'UsageStatsStore' }));
};

export const createUsageStatsStore = createStore;

export const useUsageStatsStore = createUsageStatsStore();
