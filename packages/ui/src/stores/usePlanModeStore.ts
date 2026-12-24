import type {
  PlanApproveResult,
  SessionPlanApproveParams,
  SessionPlanReviewParams,
  SessionPlanReviewStopParams,
  SessionPlanState,
  WsParams,
  WsPush,
} from '@pialo/contracts';
import { WS_METHODS } from '@pialo/contracts';
import { create } from 'zustand';

import { piClient } from '@/lib/pi/client';
import { getRuntimeKey, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';

export interface RuntimePlanSlice {
  supported: boolean;
  bySessionId: Readonly<Record<string, SessionPlanState>>;
}

export interface BoundPlanPathEvent {
  runtimeKey: string;
  sessionId: string;
  directory: string;
  planPath: string;
}

export type BoundPlanPathListener = (event: BoundPlanPathEvent) => void;

export interface PlanModeApi {
  planGet: (input: WsParams<typeof WS_METHODS.sessionPlanGet>) => Promise<SessionPlanState>;
  planSetMode: (input: WsParams<typeof WS_METHODS.sessionPlanSetMode>) => Promise<SessionPlanState>;
  planReview: (input: SessionPlanReviewParams) => Promise<SessionPlanState>;
  planReviewStop: (input: SessionPlanReviewStopParams) => Promise<SessionPlanState>;
  planApprove: (input: SessionPlanApproveParams) => Promise<PlanApproveResult>;
  subscribePlanChanged: (listener: (state: SessionPlanState) => void) => () => void;
  subscribeSessionDeleted: (listener: (sessionId: string) => void) => () => void;
  subscribePushes: (listener: (push: WsPush) => void) => () => void;
  subscribeRuntimeEndpointChanged: (listener: () => void) => () => void;
  getRuntimeKey: () => string;
}

interface PlanModeStoreState {
  byRuntime: Readonly<Record<string, RuntimePlanSlice>>;
  draftPlanEnabledByDraftId: Readonly<Record<number, boolean>>;
  ensureSubscribed: () => void;
  getRuntimeSlice: (runtimeKey?: string) => RuntimePlanSlice;
  getSessionPlan: (sessionId: string | null | undefined, runtimeKey?: string) => SessionPlanState | null;
  isRuntimeSupported: (runtimeKey?: string) => boolean;
  setDraftPlanMode: (draftId: number, enabled: boolean) => void;
  clearDraftPlanMode: (draftId: number) => void;
  getDraftPlanMode: (draftId: number) => boolean;
  applyPush: (next: SessionPlanState, runtimeKey?: string) => void;
  loadSessionPlan: (sessionId: string, directory?: string, runtimeKey?: string) => Promise<SessionPlanState | null>;
  setSessionPlanMode: (sessionId: string, enabled: boolean, directory?: string, runtimeKey?: string) => Promise<SessionPlanState>;
  startPlanReview: (params: SessionPlanReviewParams, runtimeKey?: string) => Promise<SessionPlanState>;
  stopPlanReview: (params: SessionPlanReviewStopParams, runtimeKey?: string) => Promise<SessionPlanState>;
  approvePlan: (params: SessionPlanApproveParams, runtimeKey?: string) => Promise<PlanApproveResult>;
  onBoundPlanPathChanged: (listener: BoundPlanPathListener) => () => void;
  resetForTests: (api: PlanModeApi | null) => void;
}

const EMPTY_SLICE: RuntimePlanSlice = { supported: true, bySessionId: {} };

const defaultApi: PlanModeApi = {
  planGet: (input) => piClient.planGet(input),
  planSetMode: (input) => piClient.planSetMode(input),
  planReview: (input) => piClient.planReview(input),
  planReviewStop: (input) => piClient.planReviewStop(input),
  planApprove: (input) => piClient.planApprove(input),
  subscribePlanChanged: (listener) => piClient.subscribePlanChanged(listener),
  subscribeSessionDeleted: (listener) => piClient.subscribeSessionDeleted(listener),
  subscribePushes: (listener) => piClient.subscribePushes(listener),
  subscribeRuntimeEndpointChanged: (listener) => subscribeRuntimeEndpointChanged(listener),
  getRuntimeKey,
};

interface ObservedSession {
  runtimeKey: string;
  sessionId: string;
  directory?: string;
}

let api: PlanModeApi = defaultApi;
let unsubscribePlanChanged: (() => void) | null = null;
let unsubscribeDeleted: (() => void) | null = null;
let unsubscribePushes: (() => void) | null = null;
let unsubscribeRuntime: (() => void) | null = null;
let boundPathListeners = new Set<BoundPlanPathListener>();
let readSequence = new Map<string, number>();
let observedSessions = new Map<string, ObservedSession>();
let pushGeneration = new Map<string, number>();
let sessionConnectionGeneration = new Map<string, number>();
let connectionGeneration = 0;

const scopeKey = (runtimeKey: string, sessionId: string): string => `${runtimeKey}\u0000${sessionId}`;

const emitBoundPlanPath = (event: BoundPlanPathEvent): void => {
  for (const listener of boundPathListeners) listener(event);
};

const sliceOf = (byRuntime: Readonly<Record<string, RuntimePlanSlice>>, runtimeKey: string): RuntimePlanSlice => (
  byRuntime[runtimeKey] ?? EMPTY_SLICE
);

export const usePlanModeStore = create<PlanModeStoreState>()((set, get) => {
  const markObserved = (runtimeKey: string, sessionId: string, directory?: string): void => {
    const key = scopeKey(runtimeKey, sessionId);
    const existing = observedSessions.get(key);
    if (existing && (directory === undefined || existing.directory === directory)) return;
    const entry: ObservedSession = { runtimeKey, sessionId };
    const resolvedDir = directory ?? existing?.directory;
    if (resolvedDir !== undefined) entry.directory = resolvedDir;
    observedSessions = new Map(observedSessions).set(key, entry);
  };

  const commitState = (
    runtimeKey: string,
    next: SessionPlanState,
    options: { authoritative?: boolean; emitIfBoundChanged?: boolean } = {},
  ): SessionPlanState => {
    const key = scopeKey(runtimeKey, next.sessionId);
    const currentSlice = sliceOf(get().byRuntime, runtimeKey);
    const previous = currentSlice.bySessionId[next.sessionId];
    const allowReplace = options.authoritative === true
      || previous === undefined
      || next.revision > previous.revision;
    if (!allowReplace) return previous;

    markObserved(runtimeKey, next.sessionId, next.directory);
    pushGeneration = new Map(pushGeneration).set(key, (pushGeneration.get(key) ?? 0) + 1);
    sessionConnectionGeneration = new Map(sessionConnectionGeneration).set(key, connectionGeneration);

    set((state) => {
      const slice = sliceOf(state.byRuntime, runtimeKey);
      return {
        byRuntime: {
          ...state.byRuntime,
          [runtimeKey]: {
            supported: slice.supported,
            bySessionId: { ...slice.bySessionId, [next.sessionId]: next },
          },
        },
      };
    });

    if (
      options.emitIfBoundChanged === true
      && next.status === 'planning'
      && next.planPath !== null
      && previous?.planPath !== next.planPath
    ) {
      emitBoundPlanPath({
        runtimeKey,
        sessionId: next.sessionId,
        directory: next.directory,
        planPath: next.planPath,
      });
    }
    return next;
  };

  const markUnsupported = (runtimeKey: string): void => {
    set((state) => {
      const slice = sliceOf(state.byRuntime, runtimeKey);
      if (!slice.supported) return state;
      return {
        byRuntime: {
          ...state.byRuntime,
          [runtimeKey]: { ...slice, supported: false },
        },
      };
    });
  };

  const dropSession = (sessionId: string, runtimeKey: string): void => {
    const key = scopeKey(runtimeKey, sessionId);
    if (observedSessions.has(key)) {
      const nextObserved = new Map(observedSessions);
      nextObserved.delete(key);
      observedSessions = nextObserved;
    }
    readSequence.delete(key);
    pushGeneration.delete(key);
    sessionConnectionGeneration.delete(key);
    set((state) => {
      const slice = state.byRuntime[runtimeKey];
      if (!slice || !(sessionId in slice.bySessionId)) return state;
      const bySessionId = { ...slice.bySessionId };
      delete bySessionId[sessionId];
      return {
        byRuntime: {
          ...state.byRuntime,
          [runtimeKey]: { ...slice, bySessionId },
        },
      };
    });
  };

  const loadSessionPlan = async (
    sessionId: string,
    directory?: string,
    runtimeKey: string = api.getRuntimeKey(),
  ): Promise<SessionPlanState | null> => {
    ensureSubscribed();
    const key = scopeKey(runtimeKey, sessionId);
    markObserved(runtimeKey, sessionId, directory);
    const requestSeq = (readSequence.get(key) ?? 0) + 1;
    readSequence.set(key, requestSeq);
    const needsAuthoritative = sessionConnectionGeneration.get(key) !== connectionGeneration;
    const generationBefore = pushGeneration.get(key) ?? 0;

    const params: WsParams<typeof WS_METHODS.sessionPlanGet> = { sessionId };
    if (directory !== undefined && directory.trim().length > 0) params.directory = directory;

    try {
      const state = await api.planGet(params);
      if (readSequence.get(key) !== requestSeq) {
        return get().getSessionPlan(sessionId, runtimeKey);
      }
      const authoritative = needsAuthoritative && (pushGeneration.get(key) ?? 0) === generationBefore;
      return commitState(runtimeKey, state, { authoritative });
    } catch (error) {
      if (readSequence.get(key) !== requestSeq) {
        return get().getSessionPlan(sessionId, runtimeKey);
      }
      if (piClient.errorCodeOf(error) === 'UNKNOWN_METHOD') {
        markUnsupported(runtimeKey);
        return null;
      }
      return get().getSessionPlan(sessionId, runtimeKey);
    }
  };

  const runMutation = async <Result>(
    sessionId: string,
    directory: string | undefined,
    runtimeKey: string,
    task: () => Promise<Result>,
  ): Promise<Result> => {
    ensureSubscribed();
    try {
      return await task();
    } catch (error) {
      const code = piClient.errorCodeOf(error);
      if (code === 'UNKNOWN_METHOD') {
        markUnsupported(runtimeKey);
      } else if (code === 'SESSION_CONFLICT') {
        void loadSessionPlan(sessionId, directory, runtimeKey);
      }
      throw error;
    }
  };

  const ensureSubscribed = (): void => {
    if (unsubscribePlanChanged === null) {
      unsubscribePlanChanged = api.subscribePlanChanged((state) => {
        get().applyPush(state, api.getRuntimeKey());
      });
    }
    if (unsubscribeDeleted === null) {
      unsubscribeDeleted = api.subscribeSessionDeleted((sessionId) => {
        dropSession(sessionId, api.getRuntimeKey());
      });
    }
    if (unsubscribePushes === null) {
      unsubscribePushes = api.subscribePushes((push) => {
        if (push.channel !== 'server.welcome') return;
        connectionGeneration += 1;
        const current = api.getRuntimeKey();
        for (const item of observedSessions.values()) {
          if (item.runtimeKey === current) {
            void loadSessionPlan(item.sessionId, item.directory, item.runtimeKey);
          }
        }
      });
    }
    if (unsubscribeRuntime === null) {
      unsubscribeRuntime = api.subscribeRuntimeEndpointChanged(() => {
        connectionGeneration += 1;
      });
    }
  };

  return {
    byRuntime: {},
    draftPlanEnabledByDraftId: {},

    ensureSubscribed,

    getRuntimeSlice: (runtimeKey = api.getRuntimeKey()) => sliceOf(get().byRuntime, runtimeKey),

    getSessionPlan: (sessionId, runtimeKey = api.getRuntimeKey()) => {
      if (!sessionId) return null;
      return sliceOf(get().byRuntime, runtimeKey).bySessionId[sessionId] ?? null;
    },

    isRuntimeSupported: (runtimeKey = api.getRuntimeKey()) => sliceOf(get().byRuntime, runtimeKey).supported,

    setDraftPlanMode: (draftId, enabled) => {
      set((state) => ({
        draftPlanEnabledByDraftId: {
          ...state.draftPlanEnabledByDraftId,
          [draftId]: enabled,
        },
      }));
    },

    clearDraftPlanMode: (draftId) => {
      set((state) => {
        if (!(draftId in state.draftPlanEnabledByDraftId)) return state;
        const next = { ...state.draftPlanEnabledByDraftId };
        delete next[draftId];
        return { draftPlanEnabledByDraftId: next };
      });
    },

    getDraftPlanMode: (draftId) => get().draftPlanEnabledByDraftId[draftId] === true,

    applyPush: (next, runtimeKey = api.getRuntimeKey()) => {
      const key = scopeKey(runtimeKey, next.sessionId);
      const needsAuthoritative = sessionConnectionGeneration.get(key) !== connectionGeneration;
      commitState(runtimeKey, next, {
        authoritative: needsAuthoritative,
        emitIfBoundChanged: true,
      });
    },

    loadSessionPlan,

    setSessionPlanMode: async (sessionId, enabled, directory, runtimeKey = api.getRuntimeKey()) => (
      runMutation(sessionId, directory, runtimeKey, async () => {
        const params: WsParams<typeof WS_METHODS.sessionPlanSetMode> = { sessionId, enabled };
        if (directory !== undefined && directory.trim().length > 0) params.directory = directory;
        const state = await api.planSetMode(params);
        return commitState(runtimeKey, state, { emitIfBoundChanged: false });
      })
    ),

    startPlanReview: async (params, runtimeKey = api.getRuntimeKey()) => (
      runMutation(params.sessionId, params.directory, runtimeKey, async () => {
        const state = await api.planReview(params);
        return commitState(runtimeKey, state, { emitIfBoundChanged: false });
      })
    ),

    stopPlanReview: async (params, runtimeKey = api.getRuntimeKey()) => (
      runMutation(params.sessionId, params.directory, runtimeKey, async () => {
        const state = await api.planReviewStop(params);
        return commitState(runtimeKey, state, { emitIfBoundChanged: false });
      })
    ),

    approvePlan: async (params, runtimeKey = api.getRuntimeKey()) => (
      runMutation(params.sessionId, params.directory, runtimeKey, async () => {
        const result = await api.planApprove(params);
        if (result.ok) {
          commitState(runtimeKey, result.state, { emitIfBoundChanged: false });
        }
        return result;
      })
    ),

    onBoundPlanPathChanged: (listener) => {
      boundPathListeners = new Set(boundPathListeners).add(listener);
      return () => {
        const next = new Set(boundPathListeners);
        next.delete(listener);
        boundPathListeners = next;
      };
    },

    resetForTests: (next) => {
      unsubscribePlanChanged?.();
      unsubscribePlanChanged = null;
      unsubscribeDeleted?.();
      unsubscribeDeleted = null;
      unsubscribePushes?.();
      unsubscribePushes = null;
      unsubscribeRuntime?.();
      unsubscribeRuntime = null;
      boundPathListeners = new Set();
      readSequence = new Map();
      observedSessions = new Map();
      pushGeneration = new Map();
      sessionConnectionGeneration = new Map();
      connectionGeneration = 0;
      api = next ?? defaultApi;
      set({ byRuntime: {}, draftPlanEnabledByDraftId: {} });
    },
  };
});
