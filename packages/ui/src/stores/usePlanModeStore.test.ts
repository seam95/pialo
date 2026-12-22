import { afterEach, describe, expect, test } from 'bun:test';
import type { SessionPlanState, WsPush } from '@pialo/contracts';

import { usePlanModeStore, type BoundPlanPathEvent, type PlanModeApi } from './usePlanModeStore';

const makeState = (overrides: Partial<SessionPlanState> = {}): SessionPlanState => ({
  sessionId: 'ses-1',
  directory: '/repo',
  enabled: true,
  status: 'planning',
  branchEntryId: 'e1',
  leafId: 'e2',
  planDirectory: 'docs/plans',
  planPath: null,
  planRevision: 0,
  planHash: null,
  planError: null,
  updatedAt: 1000,
  approvalId: null,
  approvedAt: null,
  approvedPlanPath: null,
  approvedPlanHash: null,
  targetSessionId: null,
  targetDirectory: null,
  review: null,
  reviewStale: false,
  revision: 1,
  ...overrides,
});

const makeCodedError = (code: string, message: string): Error & { code: string } => (
  Object.assign(new Error(message), { code })
);

const createDeferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const createFakeApi = (overrides: Partial<PlanModeApi> = {}) => {
  let runtimeKey = 'local';
  const planListeners = new Set<(state: SessionPlanState) => void>();
  const deleteListeners = new Set<(sessionId: string) => void>();
  const pushListeners = new Set<(push: WsPush) => void>();
  const runtimeListeners = new Set<() => void>();
  const getCalls: string[] = [];

  const api: PlanModeApi = {
    planGet: async ({ sessionId }) => {
      getCalls.push(sessionId);
      return makeState({ sessionId });
    },
    planSetMode: async ({ sessionId, enabled }) => makeState({ sessionId, enabled, status: enabled ? 'planning' : 'off' }),
    planReview: async ({ sessionId }) => makeState({ sessionId }),
    planReviewStop: async ({ sessionId }) => makeState({ sessionId }),
    planApprove: async ({ sessionId }) => ({
      ok: true,
      state: makeState({ sessionId, status: 'approved', enabled: false }),
      targetSessionId: 'ses-exec',
      targetDirectory: '/repo',
    }),
    subscribePlanChanged: (listener) => {
      planListeners.add(listener);
      return () => { planListeners.delete(listener); };
    },
    subscribeSessionDeleted: (listener) => {
      deleteListeners.add(listener);
      return () => { deleteListeners.delete(listener); };
    },
    subscribePushes: (listener) => {
      pushListeners.add(listener);
      return () => { pushListeners.delete(listener); };
    },
    subscribeRuntimeEndpointChanged: (listener) => {
      runtimeListeners.add(listener);
      return () => { runtimeListeners.delete(listener); };
    },
    getRuntimeKey: () => runtimeKey,
    ...overrides,
  };

  return {
    api,
    getCalls,
    setRuntime: (next: string) => {
      runtimeKey = next;
      for (const listener of runtimeListeners) listener();
    },
    emitPlan: (state: SessionPlanState) => {
      for (const listener of planListeners) listener(state);
    },
    emitDeleted: (sessionId: string) => {
      for (const listener of deleteListeners) listener(sessionId);
    },
    emitWelcome: () => {
      for (const listener of pushListeners) {
        listener({
          channel: 'server.welcome',
          data: {
            protocolVersion: 1,
            hostInstanceId: 'host-2',
            hostPlatform: 'darwin',
            appVersion: '1.0.0',
            safeReplay: true,
          },
        });
      }
    },
  };
};

afterEach(() => {
  usePlanModeStore.getState().resetForTests(null);
});

describe('usePlanModeStore', () => {
  test('discards out-of-order pushes and stale planGet responses while firing bound planPath listener', async () => {
    const deferredGet = createDeferred<SessionPlanState>();
    const fake = createFakeApi({
      planGet: () => deferredGet.promise,
    });
    usePlanModeStore.getState().resetForTests(fake.api);

    const boundEvents: BoundPlanPathEvent[] = [];
    usePlanModeStore.getState().onBoundPlanPathChanged((event) => boundEvents.push(event));

    const pending = usePlanModeStore.getState().loadSessionPlan('ses-1', '/repo');
    fake.emitPlan(makeState({ revision: 5, planPath: 'docs/plans/a.md' }));
    fake.emitPlan(makeState({ revision: 3, planPath: 'docs/plans/old.md' }));

    deferredGet.resolve(makeState({ revision: 4, planPath: 'docs/plans/stale.md' }));
    await pending;

    const current = usePlanModeStore.getState().getSessionPlan('ses-1');
    expect(current?.revision).toBe(5);
    expect(current?.planPath).toBe('docs/plans/a.md');
    expect(boundEvents).toEqual([
      { runtimeKey: 'local', sessionId: 'ses-1', directory: '/repo', planPath: 'docs/plans/a.md' },
    ]);

    fake.emitPlan(makeState({ revision: 6, planPath: 'docs/plans/a.md' }));
    expect(boundEvents).toHaveLength(1);
    fake.emitPlan(makeState({ revision: 7, planPath: 'docs/plans/b.md' }));
    expect(boundEvents).toHaveLength(2);
  });

  test('isolates runtimes and drafts, marks UNKNOWN_METHOD only for current runtime, and refreshes on reconnect', async () => {
    let remoteCalls = 0;
    const fake = createFakeApi({
      planGet: async ({ sessionId }) => {
        if (fake.api.getRuntimeKey() === 'remote') {
          remoteCalls += 1;
          throw makeCodedError('UNKNOWN_METHOD', 'Method not supported');
        }
        return makeState({ sessionId, revision: 1, leafId: 'leaf-restarted' });
      },
    });
    usePlanModeStore.getState().resetForTests(fake.api);
    usePlanModeStore.getState().ensureSubscribed();

    usePlanModeStore.getState().setDraftPlanMode(1, true);
    usePlanModeStore.getState().setDraftPlanMode(2, false);
    expect(usePlanModeStore.getState().getDraftPlanMode(1)).toBe(true);
    expect(usePlanModeStore.getState().getDraftPlanMode(2)).toBe(false);
    usePlanModeStore.getState().clearDraftPlanMode(1);
    expect(usePlanModeStore.getState().getDraftPlanMode(1)).toBe(false);

    fake.emitPlan(makeState({ revision: 10, leafId: 'leaf-old' }));
    fake.setRuntime('remote');
    expect(usePlanModeStore.getState().getSessionPlan('ses-1')).toBeNull();
    expect(await usePlanModeStore.getState().loadSessionPlan('ses-1')).toBeNull();
    expect(remoteCalls).toBe(1);
    expect(usePlanModeStore.getState().isRuntimeSupported('remote')).toBe(false);
    expect(usePlanModeStore.getState().isRuntimeSupported('local')).toBe(true);

    fake.setRuntime('local');
    expect(usePlanModeStore.getState().getSessionPlan('ses-1')?.revision).toBe(10);
    fake.emitWelcome();
    await Promise.resolve();
    await Promise.resolve();
    expect(usePlanModeStore.getState().getSessionPlan('ses-1')?.leafId).toBe('leaf-restarted');
  });

  test('preserves prior state on network error and refreshes without retry on SESSION_CONFLICT', async () => {
    let reviewAttempts = 0;
    const fake = createFakeApi({
      planGet: async ({ sessionId }) => {
        if (reviewAttempts === 0) throw new Error('network down');
        return makeState({ sessionId, revision: 9, leafId: 'fresh-leaf' });
      },
      planReview: async () => {
        reviewAttempts += 1;
        throw makeCodedError('SESSION_CONFLICT', 'Stale plan hash');
      },
    });
    usePlanModeStore.getState().resetForTests(fake.api);
    usePlanModeStore.getState().applyPush(makeState({ revision: 4, planPath: 'docs/plans/a.md', planHash: 'h1' }));

    const afterNetworkError = await usePlanModeStore.getState().loadSessionPlan('ses-1');
    expect(afterNetworkError?.status).toBe('planning');
    expect(afterNetworkError?.revision).toBe(4);

    let conflictCode: string | undefined;
    try {
      await usePlanModeStore.getState().startPlanReview({
        sessionId: 'ses-1',
        expected: { branchEntryId: 'e1', planPath: 'docs/plans/a.md', planHash: 'h1' },
        expectedLeafId: 'e2',
      });
    } catch (error) {
      conflictCode = (error as Error & { code?: string }).code;
    }
    expect(conflictCode).toBe('SESSION_CONFLICT');
    expect(reviewAttempts).toBe(1);
    await Promise.resolve();
    await Promise.resolve();
    expect(usePlanModeStore.getState().getSessionPlan('ses-1')?.leafId).toBe('fresh-leaf');

    fake.emitDeleted('ses-1');
    expect(usePlanModeStore.getState().getSessionPlan('ses-1')).toBeNull();
  });
});
