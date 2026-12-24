import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SessionManager, SettingsManager } from '@earendil-works/pi-coding-agent';
import { WS_CHANNELS, WS_METHODS, type WireJson, type WsPushData } from '@pialo/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createExtensionsHost } from '../extensions-host.js';
import type { PiSessionEntry } from '../session-lifecycle.js';
import { createToolResponseRegistry } from '../tool-responses.js';
import { createPlanModeRoutes, PLAN_MODE_METHODS } from './routes.js';
import { createPlanModeRuntime } from './runtime.js';
import { PLAN_MODE_ENTRY_TYPE, PLAN_FORK_RESET_ENTRY_TYPE, derivePlanBranchState } from './state.js';

const planStateReplySchema = z.object({
  sessionId: z.string(),
  enabled: z.boolean(),
  status: z.enum(['off', 'planning', 'approved']),
  branchEntryId: z.string().nullable(),
  leafId: z.string().nullable(),
  planPath: z.string().nullable(),
  revision: z.number(),
});

const parsePlanReply = (value: WireJson | WsPushData): z.infer<typeof planStateReplySchema> => planStateReplySchema.parse(value);

const tempDirs: string[] = [];
const makeTempDir = (): string => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'pialo-plan-routes-')));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

const createRuntimeFixture = (options: { pluginEnabled?: boolean; btw?: boolean; planDirectory?: string } = {}) => {
  const dataDir = makeTempDir();
  const root = makeTempDir();
  let pluginEnabled = options.pluginEnabled ?? true;
  const manager = SessionManager.create(root, dataDir);
  const sessionId = manager.getSessionId();
  const pushes: Array<z.infer<typeof planStateReplySchema>> = [];
  let deleted = false;

  // SAFETY: fake implements the PiSessionEntry and AgentSession fields inspected by plan-mode runtime.
  const entry = Object.assign({} as PiSessionEntry, {
    directory: root,
    disposed: false,
    awaitingSettlement: false,
    manualCompactionInProgress: false,
    piCompactionInProgress: false,
    treeNavigationInProgress: false,
    delegationTransition: undefined,
    heldInputs: undefined,
    toolResponses: { hasPending: () => false },
    webUi: { pending: () => null },
    session: Object.assign({} as PiSessionEntry['session'], {
      sessionId,
      isStreaming: false,
      pendingMessageCount: 0,
      thinkingLevel: 'medium',
      model: { provider: 'openai', id: 'gpt-5' },
      sessionManager: manager,
    }),
  });

  const runtime = createPlanModeRuntime({
    dataDir,
    isPluginEnabled: async () => pluginEnabled,
    getPlanDirectory: async () => options.planDirectory ?? 'docs/plans',
    isToolAllowedToRestore: async () => true,
    getSessionEntry: (sid) => (sid === sessionId && !deleted ? entry : undefined),
    isDeleted: (sid) => sid === sessionId && deleted,
    isFrozen: () => false,
    readColdBranch: async (sid, dir) => (sid === sessionId && dir === root ? manager.getBranch() : null),
    resolveDirectory: async (sid) => (sid === sessionId ? root : null),
    normalizeDirectory: async (dir) => dir,
    hasBackgroundWork: () => false,
    isBtwSession: () => options.btw === true,
    publish: (channel, data) => {
      if (channel === WS_CHANNELS.sessionPlanChanged) {
        pushes.push(parsePlanReply(data));
      }
    },
    startHostReviewSubagent: async () => ({ kind: 'subagent', childSessionId: 'c1', executionId: 'e1', status: 'queued' }),
    stopHostReviewSubagent: () => true,
    startExecutionTurn: async () => ({ started: true }),
    createCleanSession: async ({ directory }) => ({ sessionId: 'clean-1', directory }),
    discardSession: async () => {},
    inspectPlanWorktree: async () => ({ ok: false, reason: 'Not git.' }),
    createPlanWorktree: async () => { throw new Error('unused'); },
    cleanupPlanWorktree: async () => {},
    isCheckoutBusy: () => false,
  });

  return {
    root,
    sessionId,
    manager,
    pushes,
    runtime,
    routes: createPlanModeRoutes(runtime),
    setPluginEnabled: (next: boolean) => { pluginEnabled = next; },
    markDeleted: () => { deleted = true; },
  };
};

describe('plan mode routes and runtime', () => {
  it('validates all five RPC methods strictly and uses real branch entry ids', async () => {
    const f = createRuntimeFixture();
    expect(PLAN_MODE_METHODS.size).toBe(5);
    expect(f.routes.handles(WS_METHODS.sessionPlanGet)).toBe(true);

    await expect(f.routes.handleRequest(WS_METHODS.sessionPlanGet, { sessionId: f.sessionId, extra: true })).rejects.toThrow();

    const enabled = parsePlanReply(await f.routes.handleRequest(WS_METHODS.sessionPlanSetMode, {
      sessionId: f.sessionId,
      enabled: true,
    }));
    expect(enabled.status).toBe('planning');
    expect(enabled.branchEntryId).toBe(enabled.leafId);

    const same = parsePlanReply(await f.routes.handleRequest(WS_METHODS.sessionPlanSetMode, {
      sessionId: f.sessionId,
      enabled: true,
    }));
    expect(same.branchEntryId).toBe(enabled.branchEntryId);

    f.setPluginEnabled(false);
    await expect(f.routes.handleRequest(WS_METHODS.sessionPlanApprove, {
      sessionId: f.sessionId,
      expected: { branchEntryId: enabled.branchEntryId ?? '', planPath: 'docs/plans/a.md', planHash: 'h' },
      expectedLeafId: enabled.leafId ?? '',
      mode: 'current',
    })).rejects.toThrow(/disabled/i);

    const exited = parsePlanReply(await f.routes.handleRequest(WS_METHODS.sessionPlanSetMode, {
      sessionId: f.sessionId,
      enabled: false,
    }));
    expect(exited.status).toBe('off');
    expect(exited.enabled).toBe(false);
  });

  it('refuses /btw sessions and plugin-disabled initialization, and resets forked branches', async () => {
    const btw = createRuntimeFixture({ btw: true });
    await expect(btw.runtime.setMode({ sessionId: btw.sessionId, enabled: true })).rejects.toThrow(/btw/i);

    const disabled = createRuntimeFixture({ pluginEnabled: false });
    await expect(disabled.runtime.assertCanInitializePlanSession({})).rejects.toThrow(/disabled/i);

    const normal = createRuntimeFixture();
    normal.runtime.writeInitialPlanEntry(normal.manager);
    expect(derivePlanBranchState(normal.manager.getBranch()).status).toBe('planning');
    normal.runtime.appendForkResetIfNeeded(normal.manager);
    expect(normal.manager.getBranch().some((entry) => entry.type === 'custom' && entry.customType === PLAN_FORK_RESET_ENTRY_TYPE)).toBe(true);
    expect(derivePlanBranchState(normal.manager.getBranch()).status).toBe('off');
  });

  it('orders pialo-plan-mode before builtin:codemode and system-prompt returners in DefaultResourceLoader', async () => {
    const dir = makeTempDir();
    mkdirSync(path.join(dir, 'docs', 'plans'), { recursive: true });
    writeFileSync(path.join(dir, 'docs', 'plans', 'plan.md'), '# Plan\n');
    const host = createExtensionsHost({
      toolResponses: createToolResponseRegistry(),
      planMode: () => ({
        name: 'pialo-plan-mode',
        hidden: true,
        factory: () => {},
      }),
      delegation: () => ({
        name: 'pialo-delegation',
        hidden: true,
        factory: () => {},
      }),
      additionalFactories: () => [
        { name: 'pialo-lead', hidden: true, factory: () => {} },
      ],
    });
    const settings = SettingsManager.inMemory();
    const loader = await host.buildResourceLoader(dir, settings, 'ses-order-test');
    const loaded = loader.getExtensions().extensions.map((ext) => ext.resolvedPath || ext.path);
    const planIndex = loaded.findIndex((p) => p.includes('pialo-plan-mode'));
    const codemodeIndex = loaded.findIndex((p) => p === 'builtin:codemode');
    const leadIndex = loaded.findIndex((p) => p === '<inline:pialo-lead>');
    const delegationIndex = loaded.findIndex((p) => p === '<inline:pialo-delegation>');
    expect(loaded.filter((p) => p === 'builtin:codemode')).toHaveLength(1);
    expect(planIndex).toBeGreaterThanOrEqual(0);
    expect(codemodeIndex).toBeGreaterThan(planIndex);
    expect(leadIndex).toBeGreaterThan(codemodeIndex);
    expect(delegationIndex).toBeGreaterThan(codemodeIndex);
  });
});

describe('plan mode custom entry persistence check', () => {
  it('uses pialo:plan-mode entry type for initial planning state', () => {
    const f = createRuntimeFixture();
    f.runtime.writeInitialPlanEntry(f.manager);
    const entry = f.manager.getBranch().find((item) => item.type === 'custom' && item.customType === PLAN_MODE_ENTRY_TYPE);
    expect(entry).toBeTruthy();
  });

  it('supports cold reads without attaching, blocks mode switch when busy, and stops active reviews on delete', async () => {
    const dataDir = makeTempDir();
    const root = makeTempDir();
    const manager = SessionManager.create(root, dataDir);
    const sessionId = manager.getSessionId();
    manager.appendCustomEntry(PLAN_MODE_ENTRY_TYPE, {
      status: 'planning',
      branchEntryId: null,
      planPath: null,
      planRevision: 0,
      updatedAt: 1000,
    });
    const stopped: string[] = [];
    // SAFETY: fake implements the PiSessionEntry and AgentSession fields inspected by plan-mode runtime.
    const fakeSession = Object.assign({} as PiSessionEntry['session'], {
      sessionId,
      isStreaming: false,
      pendingMessageCount: 0,
      thinkingLevel: 'medium',
      model: { provider: 'openai', id: 'gpt-5' },
      sessionManager: manager,
    });
    // SAFETY: fake implements the PiSessionEntry fields inspected by plan-mode runtime.
    const liveEntry = Object.assign({} as PiSessionEntry, {
      directory: root,
      disposed: false,
      awaitingSettlement: false,
      manualCompactionInProgress: false,
      piCompactionInProgress: false,
      treeNavigationInProgress: false,
      delegationTransition: undefined,
      heldInputs: undefined,
      toolResponses: { hasPending: () => false },
      webUi: { pending: () => null },
      session: fakeSession,
    });

    const coldRuntime = createPlanModeRuntime({
      dataDir,
      isPluginEnabled: async () => true,
      getPlanDirectory: async () => 'docs/plans',
      isToolAllowedToRestore: async () => true,
      getSessionEntry: () => undefined,
      isDeleted: () => false,
      isFrozen: () => false,
      readColdBranch: async (sid, dir) => (sid === sessionId && dir === root ? manager.getBranch() : null),
      resolveDirectory: async (sid) => (sid === sessionId ? root : null),
      normalizeDirectory: async (dir) => dir,
      hasBackgroundWork: () => false,
      publish: () => {},
      startHostReviewSubagent: async () => ({ kind: 'subagent', childSessionId: 'c1', executionId: 'e1', status: 'queued' }),
      stopHostReviewSubagent: (_s, c) => { stopped.push(c); return true; },
      startExecutionTurn: async () => ({ started: true }),
      createCleanSession: async ({ directory }) => ({ sessionId: 'clean-1', directory }),
      discardSession: async () => {},
      inspectPlanWorktree: async () => ({ ok: false, reason: 'Not git.' }),
      createPlanWorktree: async () => { throw new Error('unused'); },
      cleanupPlanWorktree: async () => {},
      isCheckoutBusy: () => false,
    });
    const coldState = await coldRuntime.getState({ sessionId });
    expect(coldState.status).toBe('planning');

    const busyRuntime = createPlanModeRuntime({
      dataDir,
      isPluginEnabled: async () => true,
      getPlanDirectory: async () => 'docs/plans',
      isToolAllowedToRestore: async () => true,
      getSessionEntry: (sid) => (sid === sessionId ? liveEntry : undefined),
      isDeleted: () => false,
      isFrozen: () => false,
      readColdBranch: async () => null,
      resolveDirectory: async (sid) => (sid === sessionId ? root : null),
      normalizeDirectory: async (dir) => dir,
      hasBackgroundWork: () => false,
      publish: () => {},
      startHostReviewSubagent: async () => ({ kind: 'subagent', childSessionId: 'rev-child', executionId: 'rev-exec', status: 'queued' }),
      stopHostReviewSubagent: (_s, c) => { stopped.push(c); return true; },
      startExecutionTurn: async () => ({ started: true }),
      createCleanSession: async ({ directory }) => ({ sessionId: 'clean-1', directory }),
      discardSession: async () => {},
      inspectPlanWorktree: async () => ({ ok: false, reason: 'Not git.' }),
      createPlanWorktree: async () => { throw new Error('unused'); },
      cleanupPlanWorktree: async () => {},
      isCheckoutBusy: () => false,
    });

    fakeSession.isStreaming = true;
    await expect(busyRuntime.setMode({ sessionId, enabled: false })).rejects.toMatchObject({ code: 'SESSION_BUSY' });

    fakeSession.isStreaming = false;
    mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
    writeFileSync(path.join(root, 'docs', 'plans', 'p.md'), '# Plan\n');
    const afterMode = await busyRuntime.setMode({ sessionId, enabled: true });
    manager.appendCustomEntry(PLAN_MODE_ENTRY_TYPE, {
      status: 'planning',
      branchEntryId: afterMode.branchEntryId,
      planPath: 'docs/plans/p.md',
      planRevision: 1,
      updatedAt: 2000,
    });
    const current = await busyRuntime.getState({ sessionId });
    const mismatched = await busyRuntime.getState({ sessionId, directory: path.join(root, 'other-repo') });
    expect(mismatched.directory).toBe(root);
    expect(mismatched.planHash).toBe(current.planHash);
    await busyRuntime.startReview({
      sessionId,
      expected: {
        branchEntryId: current.branchEntryId ?? '',
        planPath: 'docs/plans/p.md',
        planHash: current.planHash ?? '',
      },
      expectedLeafId: current.leafId ?? '',
    });
    busyRuntime.onSessionDeleted(sessionId);
    expect(stopped).toEqual(['rev-child']);
  });

  it('auto-attaches cold sessions on setMode, startReview, and approve while keeping getState cold', async () => {
    const dataDir = makeTempDir();
    const root = makeTempDir();
    mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
    writeFileSync(path.join(root, 'docs', 'plans', 'cold.md'), '# Cold Plan\n');
    const manager = SessionManager.create(root, dataDir);
    const sessionId = manager.getSessionId();
    let attached = false;
    let settleReview: ((outcome: { status: 'stopped'; childSessionId: string; executionId: string; rawReport: string }) => void) | undefined;
    const attachCalls: Array<{ sessionId: string; directory: string }> = [];

    // SAFETY: fake implements the PiSessionEntry and AgentSession fields inspected by plan-mode runtime.
    const liveEntry = Object.assign({} as PiSessionEntry, {
      directory: root,
      disposed: false,
      awaitingSettlement: false,
      manualCompactionInProgress: false,
      piCompactionInProgress: false,
      treeNavigationInProgress: false,
      delegationTransition: undefined,
      heldInputs: undefined,
      toolResponses: { hasPending: () => false },
      webUi: { pending: () => null },
      session: Object.assign({} as PiSessionEntry['session'], {
        sessionId,
        isStreaming: false,
        pendingMessageCount: 0,
        thinkingLevel: 'medium',
        model: { provider: 'openai', id: 'gpt-5' },
        sessionManager: manager,
      }),
    });

    const runtime = createPlanModeRuntime({
      dataDir,
      isPluginEnabled: async () => true,
      getPlanDirectory: async () => 'docs/plans',
      isToolAllowedToRestore: async () => true,
      getSessionEntry: (sid) => (sid === sessionId && attached ? liveEntry : undefined),
      ensureAttached: async (sid, dir) => {
        attachCalls.push({ sessionId: sid, directory: dir });
        if (sid === sessionId && dir === root) attached = true;
      },
      isDeleted: () => false,
      isFrozen: () => false,
      readColdBranch: async (sid, dir) => (sid === sessionId && dir === root ? manager.getBranch() : null),
      resolveDirectory: async (sid) => (sid === sessionId ? root : null),
      normalizeDirectory: async (dir) => dir,
      hasBackgroundWork: () => false,
      publish: () => {},
      startHostReviewSubagent: async ({ onSettled }) => {
        settleReview = (outcome) => onSettled(outcome);
        return { kind: 'subagent', childSessionId: 'rev-cold', executionId: 'exec-cold', status: 'queued' };
      },
      stopHostReviewSubagent: (_sid, childSessionId, executionId) => {
        settleReview?.({ status: 'stopped', childSessionId, executionId: executionId ?? '', rawReport: '' });
        return true;
      },
      startExecutionTurn: async (_sid, _text, _leaf, hooks) => {
        hooks.authorize();
        hooks.onStarted?.();
        return { started: true };
      },
      createCleanSession: async ({ directory }) => ({ sessionId: 'clean-1', directory }),
      discardSession: async () => {},
      inspectPlanWorktree: async () => ({ ok: false, reason: 'Not git.' }),
      createPlanWorktree: async () => { throw new Error('unused'); },
      cleanupPlanWorktree: async () => {},
      isCheckoutBusy: () => false,
    });

    const initial = await runtime.getState({ sessionId });
    expect(initial.status).toBe('off');
    expect(attachCalls).toHaveLength(0);

    const enabled = await runtime.setMode({ sessionId, enabled: true });
    expect(enabled.status).toBe('planning');
    expect(attachCalls).toEqual([{ sessionId, directory: root }]);

    manager.appendCustomEntry(PLAN_MODE_ENTRY_TYPE, {
      status: 'planning',
      branchEntryId: enabled.branchEntryId,
      planPath: 'docs/plans/cold.md',
      planRevision: 1,
      updatedAt: 2000,
    });

    attached = false;
    const beforeReview = await runtime.getState({ sessionId });
    const reviewing = await runtime.startReview({
      sessionId,
      expected: {
        branchEntryId: beforeReview.branchEntryId ?? '',
        planPath: 'docs/plans/cold.md',
        planHash: beforeReview.planHash ?? '',
      },
      expectedLeafId: beforeReview.leafId ?? '',
    });
    expect(reviewing.review?.status).toBe('running');
    expect(attachCalls).toHaveLength(2);

    const stoppedReview = await runtime.stopReview({
      sessionId,
      reviewId: reviewing.review?.reviewId ?? '',
    });
    expect(stoppedReview.review?.status).toBe('stopped');

    attached = false;
    const beforeApprove = await runtime.getState({ sessionId });
    const approved = await runtime.approve({
      sessionId,
      expected: {
        branchEntryId: beforeApprove.branchEntryId ?? '',
        planPath: 'docs/plans/cold.md',
        planHash: beforeApprove.planHash ?? '',
      },
      expectedLeafId: beforeApprove.leafId ?? '',
      mode: 'current',
    });
    expect(approved.ok).toBe(true);
    expect(attachCalls).toHaveLength(3);
  });
});
