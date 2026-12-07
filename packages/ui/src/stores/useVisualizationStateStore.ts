import type { VisualizationStateRecord } from '@pialo/contracts';
import { create } from 'zustand';

import { piClient } from '@/lib/pi/client';
import type { PiConnectionStatus } from '@/lib/pi/client';
import { getRuntimeKey } from '@/lib/runtime-switch';

export interface VisualizationStateApi {
  listVisualizationStates: (sessionId: string) => Promise<VisualizationStateRecord[]>;
  subscribeVisualizeStateChanged: (listener: (record: VisualizationStateRecord) => void) => () => void;
  subscribeSessionDeleted: (listener: (sessionId: string) => void) => () => void;
  subscribeStatus: (listener: (status: PiConnectionStatus) => void) => () => void;
}

export interface VisualizationStateEntry {
  status: 'idle' | 'loading' | 'ready' | 'error';
  loaded: boolean;
  records: Readonly<Record<string, VisualizationStateRecord>>;
  error?: string;
}

interface VisualizationStateStoreState {
  entries: Readonly<Record<string, VisualizationStateEntry>>;
  observe: (sessionId: string, runtimeKey?: string) => () => void;
  load: (sessionId: string, runtimeKey?: string) => Promise<void>;
  applyPush: (record: VisualizationStateRecord, runtimeKey?: string) => void;
  recordOf: (sessionId: string, entryId: string, refIndex: number, runtimeKey?: string) => VisualizationStateRecord | null;
  isLoaded: (sessionId: string, runtimeKey?: string) => boolean;
  dropSession: (sessionId: string) => void;
  resetForTests: (api: VisualizationStateApi | null) => void;
}

const SEPARATOR = '\u0000';

const sessionKey = (runtimeKey: string, sessionId: string): string => `${runtimeKey}${SEPARATOR}${sessionId}`;

const recordKey = (entryId: string, refIndex: number): string => `${entryId}:${refIndex}`;

const idleEntry: VisualizationStateEntry = { status: 'idle', loaded: false, records: {} };

const errorMessage = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

const defaultApi: VisualizationStateApi = {
  listVisualizationStates: (sessionId) => piClient.listVisualizationStates(sessionId),
  subscribeVisualizeStateChanged: (listener) => piClient.subscribeVisualizeStateChanged(listener),
  subscribeSessionDeleted: (listener) => piClient.subscribeSessionDeleted(listener),
  subscribeStatus: (listener) => piClient.subscribeStatus(listener),
};

let api: VisualizationStateApi = defaultApi;
let unsubscribePushes: (() => void) | null = null;
let unsubscribeDeleted: (() => void) | null = null;
let unsubscribeStatus: (() => void) | null = null;
let requests = new Map<string, number>();
let inflight = new Map<string, Promise<void>>();

const attach = (): void => {
  if (unsubscribePushes !== null) return;
  unsubscribePushes = api.subscribeVisualizeStateChanged((record) => {
    useVisualizationStateStore.getState().applyPush(record);
  });
  unsubscribeDeleted = api.subscribeSessionDeleted((sessionId) => {
    useVisualizationStateStore.getState().dropSession(sessionId);
  });
  unsubscribeStatus = api.subscribeStatus((status) => {
    if (status !== 'open') return;
    const runtimeKey = getRuntimeKey();
    for (const [key, entry] of Object.entries(useVisualizationStateStore.getState().entries)) {
      if ((!entry.loaded && entry.status !== 'error') || !key.startsWith(`${runtimeKey}${SEPARATOR}`)) continue;
      const sessionId = key.slice(key.indexOf(SEPARATOR) + 1);
      void useVisualizationStateStore.getState().load(sessionId, runtimeKey);
    }
  });
};

export const useVisualizationStateStore = create<VisualizationStateStoreState>()((set, get) => {
  const load = async (sessionId: string, runtimeKey: string = getRuntimeKey()): Promise<void> => {
    attach();
    const key = sessionKey(runtimeKey, sessionId);
    const running = inflight.get(key);
    if (running !== undefined) return running;
    const request = (requests.get(key) ?? 0) + 1;
    requests = new Map(requests).set(key, request);
    set((state) => ({
      entries: { ...state.entries, [key]: { ...(state.entries[key] ?? idleEntry), status: 'loading' } },
    }));
    const run = (async () => {
      try {
        const records = await api.listVisualizationStates(sessionId);
        if (requests.get(key) !== request) return;
        const next: Record<string, VisualizationStateRecord> = {};
        for (const record of records) {
          const itemKey = recordKey(record.entryId, record.refIndex);
          const existing = next[itemKey];
          if (existing === undefined || existing.revision < record.revision) next[itemKey] = record;
        }
        set((state) => ({
          entries: { ...state.entries, [key]: { status: 'ready', loaded: true, records: next } },
        }));
      } catch (error) {
        if (requests.get(key) !== request) return;
        set((state) => {
          const current = state.entries[key] ?? idleEntry;
          return { entries: { ...state.entries, [key]: { ...current, status: 'error', error: errorMessage(error) } } };
        });
      } finally {
        inflight = new Map(inflight);
        inflight.delete(key);
      }
    })();
    inflight = new Map(inflight).set(key, run);
    return run;
  };

  return {
    entries: {},

    observe: (sessionId, runtimeKey = getRuntimeKey()) => {
      attach();
      const key = sessionKey(runtimeKey, sessionId);
      const entry = get().entries[key];
      if (entry === undefined || (!entry.loaded && entry.status !== 'loading')) void load(sessionId, runtimeKey);
      return () => undefined;
    },

    load,

    applyPush: (record, runtimeKey = getRuntimeKey()) => {
      const currentRuntime = getRuntimeKey();
      const key = sessionKey(runtimeKey, record.sessionId);
      const suffix = `${SEPARATOR}${record.sessionId}`;
      const keys = get().entries[key] !== undefined || runtimeKey !== currentRuntime
        ? [key]
        : Object.keys(get().entries).filter((candidate) => candidate.endsWith(suffix));
      const itemKey = recordKey(record.entryId, record.refIndex);
      set((state) => {
        const entries = { ...state.entries };
        let changed = false;
        for (const entryKey of keys) {
          const entry = entries[entryKey];
          if (entry === undefined) continue;
          const existing = entry.records[itemKey];
          if (existing !== undefined && existing.revision >= record.revision) continue;
          entries[entryKey] = {
            ...entry,
            status: 'ready',
            loaded: true,
            records: { ...entry.records, [itemKey]: record },
          };
          changed = true;
        }
        return changed ? { entries } : { entries: state.entries };
      });
    },

    recordOf: (sessionId, entryId, refIndex, runtimeKey = getRuntimeKey()) => (
      get().entries[sessionKey(runtimeKey, sessionId)]?.records[recordKey(entryId, refIndex)] ?? null
    ),

    isLoaded: (sessionId, runtimeKey = getRuntimeKey()) => (
      get().entries[sessionKey(runtimeKey, sessionId)]?.loaded === true
    ),

    dropSession: (sessionId) => {
      const suffix = `${SEPARATOR}${sessionId}`;
      set((state) => {
        const entries = { ...state.entries };
        for (const key of Object.keys(entries)) {
          if (!key.endsWith(suffix)) continue;
          delete entries[key];
          inflight = new Map(inflight);
          inflight.delete(key);
          requests = new Map(requests);
          requests.delete(key);
        }
        return { entries };
      });
    },

    resetForTests: (next) => {
      api = next ?? defaultApi;
      unsubscribePushes?.();
      unsubscribePushes = null;
      unsubscribeDeleted?.();
      unsubscribeDeleted = null;
      unsubscribeStatus?.();
      unsubscribeStatus = null;
      requests = new Map();
      inflight = new Map();
      set({ entries: {} });
    },
  };
});

export const useVisualizationStateEntry = (sessionId: string): VisualizationStateEntry => {
  const runtimeKey = getRuntimeKey();
  return useVisualizationStateStore((state) => state.entries[sessionKey(runtimeKey, sessionId)] ?? idleEntry);
};

export const useVisualizationStateRecord = (
  sessionId: string,
  entryId: string | undefined,
  refIndex: number,
): VisualizationStateRecord | null => {
  const runtimeKey = getRuntimeKey();
  const key = sessionKey(runtimeKey, sessionId);
  const itemKey = entryId === undefined ? '' : recordKey(entryId, refIndex);
  return useVisualizationStateStore((state) => state.entries[key]?.records[itemKey] ?? null);
};
