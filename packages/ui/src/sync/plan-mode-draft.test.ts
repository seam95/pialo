import { afterEach, describe, expect, test } from 'bun:test';
import type { SessionPlanState } from '@pialo/contracts';

import { usePlanModeStore, type PlanModeApi } from '@/stores/usePlanModeStore';
import { createDraftPlanGuard, isPlanDraftModeAction, shouldShowPlanModeEntry } from './plan-mode-draft';

const makeState = (overrides: Partial<SessionPlanState> = {}): SessionPlanState => ({
  sessionId: 'ses-draft-1',
  directory: '/repo',
  enabled: true,
  status: 'planning',
  branchEntryId: 'b1',
  leafId: 'leaf-1',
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

const makeApi = (overrides: Partial<PlanModeApi> = {}): PlanModeApi => ({
  planGet: async ({ sessionId }) => makeState({ sessionId }),
  planSetMode: async ({ sessionId, enabled }) => makeState({ sessionId, enabled, status: enabled ? 'planning' : 'off' }),
  planReview: async ({ sessionId }) => makeState({ sessionId }),
  planReviewStop: async ({ sessionId }) => makeState({ sessionId }),
  planApprove: async ({ sessionId }) => ({
    ok: true,
    state: makeState({ sessionId, status: 'approved', enabled: false }),
    targetSessionId: 'ses-exec',
    targetDirectory: '/repo',
  }),
  subscribePlanChanged: () => () => {},
  subscribeSessionDeleted: () => () => {},
  subscribePushes: () => () => {},
  subscribeRuntimeEndpointChanged: () => () => {},
  getRuntimeKey: () => 'local',
  ...overrides,
});

afterEach(() => {
  usePlanModeStore.getState().resetForTests(null);
});

describe('plan-mode-draft guard', () => {
  test('confirms planning status and authoritative leafId before clearing draft flag', async () => {
    usePlanModeStore.getState().resetForTests(makeApi());
    usePlanModeStore.getState().setDraftPlanMode(7, true);
    const guard = createDraftPlanGuard(7);
    expect(guard.enabled).toBe(true);
    expect(guard.readExpectedLeafId()).toBeNull();

    const discarded: string[] = [];
    await guard.verifyCreated('ses-draft-1', '/repo', 'local', async (sid) => { discarded.push(sid); });
    expect(discarded).toEqual([]);
    expect(guard.readExpectedLeafId()).toBe('leaf-1');
    expect(usePlanModeStore.getState().getDraftPlanMode(7)).toBe(true);

    guard.clearOnSuccess();
    expect(usePlanModeStore.getState().getDraftPlanMode(7)).toBe(false);
  });

  test('discards session and throws when host cannot confirm planning (including UNKNOWN_METHOD or off)', async () => {
    usePlanModeStore.getState().resetForTests(makeApi({
      planGet: async () => makeState({ status: 'off', enabled: false, leafId: 'leaf-1' }),
    }));
    const guard = createDraftPlanGuard(8, true);
    const discarded: string[] = [];
    let failed = false;
    try {
      await guard.verifyCreated('ses-unprotected', '/repo', 'local', async (sid) => { discarded.push(sid); });
    } catch {
      failed = true;
    }
    expect(failed).toBe(true);
    expect(discarded).toEqual(['ses-unprotected']);
    expect(guard.readExpectedLeafId()).toBeNull();
  });

  test('computes visibility and idempotent /plan actions cleanly', () => {
    expect(isPlanDraftModeAction('on', true)).toBe(true);
    expect(isPlanDraftModeAction('off', false)).toBe(false);
    expect(isPlanDraftModeAction('', false)).toBe(true);
    expect(isPlanDraftModeAction('', true)).toBe(false);

    expect(shouldShowPlanModeEntry({
      isBtw: false,
      runtimeSupported: true,
      pluginEnabled: false,
      status: 'planning',
      reviewRunning: false,
    })).toBe(true);
    expect(shouldShowPlanModeEntry({
      isBtw: false,
      runtimeSupported: true,
      pluginEnabled: false,
      status: 'off',
      reviewRunning: false,
    })).toBe(false);
    expect(shouldShowPlanModeEntry({
      isBtw: false,
      runtimeSupported: false,
      pluginEnabled: true,
      status: 'planning',
      reviewRunning: false,
    })).toBe(false);
  });
});
