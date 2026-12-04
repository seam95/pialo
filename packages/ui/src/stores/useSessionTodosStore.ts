import type { SessionTodoScope, SessionTodosChangedPush, SessionTodosSnapshot } from '@pialo/contracts';
import { create } from 'zustand';

import { piClient } from '@/lib/pi/client';
import type { PiConnectionStatus } from '@/lib/pi/client';
import { getRuntimeKey } from '@/lib/runtime-switch';

export type SessionTodosStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface SessionTodosEntry {
  status: SessionTodosStatus;
  snapshot: SessionTodosSnapshot | null;
  error?: string;
}

export interface SessionTodosApi {
  getSessionTodos: (scope: SessionTodoScope) => Promise<SessionTodosSnapshot>;
  subscribeSessionTodosChanged: (listener: (payload: SessionTodosChangedPush) => void) => () => void;
  subscribeSessionDeleted: (listener: (sessionId: string) => void) => () => void;
  subscribeStatus: (listener: (status: PiConnectionStatus) => void) => () => void;
}

interface LoadOptions {
  authoritative?: boolean;
  retry?: number;
}

interface SessionTodosState {
  entries: Readonly<Record<string, SessionTodosEntry>>;
  observe: (scope: SessionTodoScope, runtimeKey?: string) => () => void;
  load: (scope: SessionTodoScope, runtimeKey?: string, options?: LoadOptions) => Promise<void>;
  applyPush: (push: SessionTodosChangedPush, runtimeKey?: string) => void;
  dropSession: (sessionId: string) => void;
  resetForTests: (api: SessionTodosApi | null) => void;
}

interface Watched {
  runtimeKey: string;
  scope: SessionTodoScope;
}

const scopeKey = (runtimeKey: string, scope: SessionTodoScope): string => `${runtimeKey}\u0000${scope.sessionId}\u0000${scope.directory}`;

const errorMessage = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

const idle: SessionTodosEntry = { status: 'idle', snapshot: null };

const defaultApi: SessionTodosApi = {
  getSessionTodos: (scope) => piClient.getSessionTodos(scope),
  subscribeSessionTodosChanged: (listener) => piClient.subscribeSessionTodosChanged(listener),
  subscribeSessionDeleted: (listener) => piClient.subscribeSessionDeleted(listener),
  subscribeStatus: (listener) => piClient.subscribeStatus(listener),
};

let api: SessionTodosApi = defaultApi;
let watched = new Map<string, Watched>();
let readSequence = new Map<string, number>();
let pushGeneration = new Map<string, number>();
let connectionGeneration = 0;
let scopeGeneration = new Map<string, number>();
let unsubscribePushes: (() => void) | null = null;
let unsubscribeDeleted: (() => void) | null = null;
let unsubscribeStatus: (() => void) | null = null;
let retryTimers = new Map<string, ReturnType<typeof setTimeout>>();

const RETRY_DELAYS_MS: readonly number[] = [500, 1500];

const sessionUnavailable = (cause: unknown): boolean => (
  cause instanceof Error && (cause as { code?: unknown }).code === 'SESSION_NOT_FOUND'
);

const clearRetryTimer = (key: string): void => {
  const timer = retryTimers.get(key);
  if (timer === undefined) return;
  clearTimeout(timer);
  retryTimers.delete(key);
};

const clearRetryTimers = (): void => {
  for (const timer of retryTimers.values()) clearTimeout(timer);
  retryTimers = new Map();
};

const entryOf = (state: SessionTodosState, key: string): SessionTodosEntry => state.entries[key] ?? idle;

const newer = (current: SessionTodosSnapshot | null, next: SessionTodosSnapshot): SessionTodosSnapshot | null => (
  current === null || next.revision > current.revision ? next : null
);

const generationOf = (key: string): number => pushGeneration.get(key) ?? 0;

const needsAuthoritative = (key: string): boolean => scopeGeneration.get(key) !== connectionGeneration;

export const useSessionTodosStore = create<SessionTodosState>()((set, get) => {
  const replace = (key: string, next: SessionTodosSnapshot): void => {
    set((state) => ({ entries: { ...state.entries, [key]: { status: 'ready', snapshot: next } } }));
  };

  const adopt = (key: string, next: SessionTodosSnapshot): void => {
    pushGeneration = new Map(pushGeneration).set(key, generationOf(key) + 1);
    scopeGeneration = new Map(scopeGeneration).set(key, connectionGeneration);
    replace(key, next);
  };

  const merge = (key: string, next: SessionTodosSnapshot): void => {
    const merged = newer(entryOf(get(), key).snapshot, next);
    if (merged === null) return;
    adopt(key, merged);
  };

  const isWatched = (runtimeKey: string, scope: SessionTodoScope): boolean => watched.has(scopeKey(runtimeKey, scope));

  const attach = (): void => {
    if (unsubscribePushes === null) {
      unsubscribePushes = api.subscribeSessionTodosChanged((push) => {
        get().applyPush(push);
      });
    }
    if (unsubscribeDeleted === null) {
      unsubscribeDeleted = api.subscribeSessionDeleted((sessionId) => {
        get().dropSession(sessionId);
      });
    }
    if (unsubscribeStatus === null) {
      unsubscribeStatus = api.subscribeStatus((status) => {
        if (status !== 'open') return;
        connectionGeneration += 1;
        const current = getRuntimeKey();
        for (const { runtimeKey, scope } of watched.values()) {
          if (runtimeKey === current) void load(scope, runtimeKey, { authoritative: true });
        }
      });
    }
  };

  const load = async (scope: SessionTodoScope, runtimeKey: string = getRuntimeKey(), options: LoadOptions = {}): Promise<void> => {
    attach();
    const key = scopeKey(runtimeKey, scope);
    clearRetryTimer(key);
    const request = (readSequence.get(key) ?? 0) + 1;
    readSequence.set(key, request);
    if (!watched.has(key)) watched = new Map(watched).set(key, { runtimeKey, scope });
    const authoritative = options.authoritative === true || needsAuthoritative(key);
    const generationBefore = generationOf(key);
    set((state) => {
      const current = entryOf(state, key);
      const entry: SessionTodosEntry = { status: 'loading', snapshot: current.snapshot };
      if (current.error !== undefined) entry.error = current.error;
      return { entries: { ...state.entries, [key]: entry } };
    });
    try {
      const snapshot = await api.getSessionTodos(scope);
      if (readSequence.get(key) !== request) return;
      if (!isWatched(runtimeKey, scope)) return;
      if (authoritative && generationOf(key) === generationBefore) {
        scopeGeneration = new Map(scopeGeneration).set(key, connectionGeneration);
        replace(key, snapshot);
      } else {
        merge(key, snapshot);
      }
    } catch (error) {
      if (readSequence.get(key) !== request) return;
      if (!isWatched(runtimeKey, scope)) return;
      const attempt = options.retry ?? 0;
      const delay = RETRY_DELAYS_MS.at(attempt);
      if (delay !== undefined && sessionUnavailable(error)) {
        const timer = setTimeout(() => {
          retryTimers.delete(key);
          if (readSequence.get(key) !== request) return;
          if (!isWatched(runtimeKey, scope)) return;
          void load(scope, runtimeKey, { ...options, retry: attempt + 1 });
        }, delay);
        retryTimers.set(key, timer);
        return;
      }
      set((state) => {
        const current = entryOf(state, key);
        return { entries: { ...state.entries, [key]: { status: 'error', snapshot: current.snapshot, error: errorMessage(error) } } };
      });
    }
  };

  return {
    entries: {},

    observe: (scope, runtimeKey = getRuntimeKey()) => {
      const key = scopeKey(runtimeKey, scope);
      if (!watched.has(key)) {
        watched = new Map(watched).set(key, { runtimeKey, scope });
        void load(scope, runtimeKey);
      }
      return () => {
        const next = new Map(watched);
        next.delete(key);
        watched = next;
        clearRetryTimer(key);
      };
    },

    load: (scope, runtimeKey = getRuntimeKey(), options) => load(scope, runtimeKey, options),

    applyPush: (push, runtimeKey = getRuntimeKey()) => {
      const key = scopeKey(runtimeKey, push);
      if (!watched.has(key)) return;
      if (needsAuthoritative(key)) {
        adopt(key, push);
        return;
      }
      merge(key, push);
    },

    dropSession: (sessionId) => {
      const next = new Map<string, Watched>();
      for (const [key, value] of watched) {
        if (value.scope.sessionId !== sessionId) next.set(key, value);
      }
      watched = next;
      for (const key of retryTimers.keys()) {
        if (key.includes(`\u0000${sessionId}\u0000`)) clearRetryTimer(key);
      }
      for (const key of readSequence.keys()) {
        if (key.includes(`\u0000${sessionId}\u0000`)) readSequence.delete(key);
      }
      for (const key of pushGeneration.keys()) {
        if (key.includes(`\u0000${sessionId}\u0000`)) pushGeneration.delete(key);
      }
      for (const key of scopeGeneration.keys()) {
        if (key.includes(`\u0000${sessionId}\u0000`)) scopeGeneration.delete(key);
      }
      set((state) => {
        const entries = { ...state.entries };
        for (const key of Object.keys(entries)) {
          if (key.includes(`\u0000${sessionId}\u0000`)) delete entries[key];
        }
        return { entries };
      });
    },

    resetForTests: (next) => {
      installSessionTodosApi(next);
      set({ entries: {} });
    },
  };
});

export const useSessionTodosEntry = (scope: SessionTodoScope | null): SessionTodosEntry => {
  const runtimeKey = getRuntimeKey();
  const key = scope ? scopeKey(runtimeKey, scope) : null;
  return useSessionTodosStore((state) => (key ? state.entries[key] ?? idle : idle));
};

const installSessionTodosApi = (next: SessionTodosApi | null): void => {
  api = next ?? defaultApi;
  clearRetryTimers();
  watched = new Map();
  readSequence = new Map();
  pushGeneration = new Map();
  connectionGeneration = 0;
  scopeGeneration = new Map();
  unsubscribePushes?.();
  unsubscribePushes = null;
  unsubscribeDeleted?.();
  unsubscribeDeleted = null;
  unsubscribeStatus?.();
  unsubscribeStatus = null;
};
