import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import type {
  PlanApproveResult,
  SessionPlanApproveParams,
  SessionPlanReviewParams,
  SessionPlanReviewStopParams,
  SessionPlanState,
} from '@pialo/contracts';

const domWindow = new Window({ url: 'http://localhost' });
const GLOBALS = [
  'window',
  'document',
  'navigator',
  'Element',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLButtonElement',
  'Node',
  'Event',
  'CustomEvent',
  'MouseEvent',
  'PointerEvent',
  'FocusEvent',
  'KeyboardEvent',
  'getComputedStyle',
  'ResizeObserver',
  'MutationObserver',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

const prevDescriptors = new Map<string, PropertyDescriptor | undefined>();
const globalValues = {
  window: domWindow,
  document: domWindow.document,
  navigator: domWindow.navigator,
  Element: domWindow.Element,
  HTMLElement: domWindow.HTMLElement,
  HTMLInputElement: domWindow.HTMLInputElement,
  HTMLButtonElement: domWindow.HTMLButtonElement,
  Node: domWindow.Node,
  Event: domWindow.Event,
  CustomEvent: domWindow.CustomEvent,
  MouseEvent: domWindow.MouseEvent,
  PointerEvent: domWindow.PointerEvent,
  FocusEvent: domWindow.FocusEvent,
  KeyboardEvent: domWindow.KeyboardEvent,
  getComputedStyle: domWindow.getComputedStyle.bind(domWindow),
  ResizeObserver: domWindow.ResizeObserver,
  MutationObserver: domWindow.MutationObserver,
  requestAnimationFrame: (callback: (time: number) => void) => { queueMicrotask(() => callback(0)); return 0; },
  cancelAnimationFrame: () => {},
  IS_REACT_ACT_ENVIRONMENT: true,
};
for (const key of GLOBALS) {
  prevDescriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: globalValues[key] });
}

const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');
const { getRuntimeKey } = await import('@/lib/runtime-switch');
const { useConfigStore } = await import('@/stores/useConfigStore');
const { usePlanModeStore } = await import('@/stores/usePlanModeStore');
const { useSessionUIStore } = await import('@/sync/session-ui-store');
const { PlanFileBar } = await import('./PlanFileBar');
const { derivePlanFileViewState } = await import('./useActiveSessionPlanFile');

type PlanModeApi = Parameters<ReturnType<typeof usePlanModeStore.getState>['resetForTests']>[0];
type DerivePlanFileViewInput = Parameters<typeof derivePlanFileViewState>[0];

const makePlanState = (overrides: Partial<SessionPlanState> = {}): SessionPlanState => ({
  sessionId: 'ses-1',
  directory: '/repo',
  enabled: true,
  status: 'planning',
  branchEntryId: 'branch-1',
  leafId: 'leaf-1',
  planDirectory: 'docs/plans',
  planPath: 'docs/plans/auth.md',
  planRevision: 2,
  planHash: 'hash-v2',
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
  revision: 2,
  ...overrides,
});

const makeInput = (overrides: Partial<DerivePlanFileViewInput> = {}): DerivePlanFileViewInput => ({
  runtimeKey: 'local',
  sessionId: 'ses-1',
  planState: makePlanState(),
  selectedFilePath: '/repo/docs/plans/auth.md',
  loadedFilePath: '/repo/docs/plans/auth.md',
  loadedFileSha256: 'hash-v2',
  fileLoading: false,
  fileError: null,
  isDirty: false,
  isSaving: false,
  isSessionBusy: false,
  hasPendingBlocking: false,
  sessionAborted: false,
  agentPlanModeEnabled: true,
  isGitRepo: true,
  ...overrides,
});

const makeFakeApi = (handlers: {
  planReview?: (input: SessionPlanReviewParams) => Promise<SessionPlanState>;
  planReviewStop?: (input: SessionPlanReviewStopParams) => Promise<SessionPlanState>;
  planApprove?: (input: SessionPlanApproveParams) => Promise<PlanApproveResult>;
} = {}): NonNullable<PlanModeApi> => ({
  planGet: async ({ sessionId }) => makePlanState({ sessionId }),
  planSetMode: async ({ sessionId, enabled }) => makePlanState({ sessionId, enabled, status: enabled ? 'planning' : 'off' }),
  planReview: handlers.planReview ?? (async ({ sessionId }) => makePlanState({ sessionId })),
  planReviewStop: handlers.planReviewStop ?? (async ({ sessionId }) => makePlanState({ sessionId })),
  planApprove: handlers.planApprove ?? (async ({ sessionId }) => ({
    ok: true,
    state: makePlanState({ sessionId, status: 'approved', enabled: false }),
    targetSessionId: 'ses-exec',
    targetDirectory: '/repo-wt',
  })),
  subscribePlanChanged: () => () => {},
  subscribeSessionDeleted: () => () => {},
  subscribePushes: () => () => {},
  subscribeRuntimeEndpointChanged: () => () => {},
  getRuntimeKey: () => getRuntimeKey(),
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

const settle = async () => {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => { await Promise.resolve(); });
  }
};

const clickEl = async (el: Element | null) => {
  if (!el) throw new Error('Element not found for click');
  await act(async () => {
    if (el instanceof HTMLElement) el.click();
    else el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  await settle();
};

const findMenuItemByText = (text: string): HTMLElement | null => {
  const items = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'));
  return items.find((item) => item.textContent?.trim() === text) ?? null;
};

beforeEach(() => {
  document.body.innerHTML = '';
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  useConfigStore.setState({
    activeDirectoryKey: '/repo',
    providers: [{
      id: 'openai',
      name: 'OpenAI',
      models: [
        {
          id: 'gpt-5',
          modelID: 'gpt-5',
          providerID: 'openai',
          name: 'GPT-5',
          capabilities: { input: ['text'], output: ['text'], tools: true },
          variants: [{ id: 'high', name: 'High' }, { id: 'custom', name: 'Custom' }],
          limit: { context: 128000, output: 8192 },
          enabled: true,
          status: 'active',
          cost: [],
          time: { released: 0 },
        },
        {
          id: 'claude-sonnet-4',
          modelID: 'claude-sonnet-4',
          providerID: 'anthropic',
          name: 'Claude Sonnet 4',
          capabilities: { input: ['text'], output: ['text'], tools: true },
          variants: [],
          limit: { context: 200000, output: 8192 },
          enabled: true,
          status: 'active',
          cost: [],
          time: { released: 0 },
        },
      ],
    }],
    directoryScoped: {},
  });
});

afterEach(async () => {
  if (root) {
    await act(async () => { root?.unmount(); });
  }
  root = null;
  container = null;
  document.body.innerHTML = '';
  usePlanModeStore.getState().resetForTests(null);
});

afterAll(async () => {
  await domWindow.happyDOM.abort();
  domWindow.close();
  for (const key of GLOBALS) {
    const desc = prevDescriptors.get(key);
    if (desc) Object.defineProperty(globalThis, key, desc);
    else Reflect.deleteProperty(globalThis, key);
  }
  prevDescriptors.clear();
});

const renderBar = async (overrides: Partial<DerivePlanFileViewInput> = {}) => {
  if (!root) throw new Error('DOM not mounted');
  const state = derivePlanFileViewState(makeInput({ runtimeKey: getRuntimeKey(), ...overrides }));
  await act(async () => {
    root?.render(React.createElement(I18nProvider, null, React.createElement(PlanFileBar, { state })));
  });
  await settle();
  return state;
};

describe('derivePlanFileViewState ownership and matrix', () => {
  test('only shows bar for active planning session opening its bound plan file', () => {
    expect(derivePlanFileViewState(makeInput({ planState: makePlanState({ status: 'off', enabled: false }) })).showPlanBar).toBe(false);
    expect(derivePlanFileViewState(makeInput({ selectedFilePath: '/repo/src/a.ts' })).showPlanBar).toBe(false);
    expect(derivePlanFileViewState(makeInput({ selectedFilePath: '/repo/docs/plans/other.md' })).showPlanBar).toBe(false);
    expect(derivePlanFileViewState(makeInput()).showPlanBar).toBe(true);
  });

  const cases: Array<{
    name: string;
    overrides: Partial<DerivePlanFileViewInput>;
    showPlanBar: boolean;
    canStartReview: boolean;
    canExecute: boolean;
    reason: string | null;
    abortedHint?: boolean;
    pluginDisabledOnlyStop?: boolean;
  }> = [
    { name: 'idle valid file without prior review', overrides: {}, showPlanBar: true, canStartReview: true, canExecute: true, reason: null },
    { name: 'session busy', overrides: { isSessionBusy: true }, showPlanBar: true, canStartReview: false, canExecute: false, reason: 'files.plan.bar.reasonBusy' },
    { name: 'pending blocking request', overrides: { hasPendingBlocking: true }, showPlanBar: true, canStartReview: false, canExecute: false, reason: 'files.plan.bar.reasonBusy' },
    { name: 'unsaved draft', overrides: { isDirty: true }, showPlanBar: true, canStartReview: false, canExecute: false, reason: 'files.plan.bar.reasonUnsaved' },
    { name: 'saving in flight', overrides: { isSaving: true }, showPlanBar: true, canStartReview: false, canExecute: false, reason: 'files.plan.bar.reasonUnsaved' },
    { name: 'file read error', overrides: { fileError: 'ENOENT' }, showPlanBar: true, canStartReview: false, canExecute: false, reason: 'files.plan.bar.reasonInvalidFile' },
    { name: 'plan error', overrides: { planState: makePlanState({ planError: 'outside directory' }) }, showPlanBar: true, canStartReview: false, canExecute: false, reason: 'files.plan.bar.reasonInvalidFile' },
    { name: 'stale preview hash', overrides: { loadedFileSha256: 'old-hash' }, showPlanBar: true, canStartReview: false, canExecute: false, reason: 'files.plan.bar.reasonStalePreview' },
    {
      name: 'running review disables execute',
      overrides: {
        loadedFileSha256: 'changed-after-start',
        planState: makePlanState({
          review: {
            reviewId: 'rev-1',
            branchEntryId: 'branch-1',
            status: 'running',
            startedAt: 1000,
            planPath: 'docs/plans/auth.md',
            planHash: 'hash-v2',
            findings: [],
          },
        }),
      },
      showPlanBar: true,
      canStartReview: false,
      canExecute: false,
      reason: 'files.plan.bar.reasonReviewRunning',
    },
    { name: 'aborted idle shows hint', overrides: { sessionAborted: true }, showPlanBar: true, canStartReview: true, canExecute: true, reason: null, abortedHint: true },
    { name: 'plugin disabled hides bar when no review running', overrides: { agentPlanModeEnabled: false }, showPlanBar: false, canStartReview: false, canExecute: false, reason: null, pluginDisabledOnlyStop: true },
    {
      name: 'plugin disabled keeps stop button while review runs',
      overrides: {
        agentPlanModeEnabled: false,
        planState: makePlanState({
          review: {
            reviewId: 'rev-2',
            branchEntryId: 'branch-1',
            status: 'running',
            startedAt: 1000,
            planPath: 'docs/plans/auth.md',
            planHash: 'hash-v2',
            findings: [],
          },
        }),
      },
      showPlanBar: true,
      canStartReview: false,
      canExecute: false,
      reason: null,
      pluginDisabledOnlyStop: true,
    },
  ];

  for (const item of cases) {
    test(item.name, () => {
      const result = derivePlanFileViewState(makeInput(item.overrides));
      expect(result.showPlanBar).toBe(item.showPlanBar);
      expect(result.canStartReview).toBe(item.canStartReview);
      expect(result.canExecute).toBe(item.canExecute);
      expect(result.disabledReasonKey).toBe(item.reason);
      if (item.abortedHint !== undefined) expect(result.showAbortedHint).toBe(item.abortedHint);
      if (item.pluginDisabledOnlyStop !== undefined) expect(result.pluginDisabledOnlyStop).toBe(item.pluginDisabledOnlyStop);
    });
  }
});

describe('PlanFileBar interactions', () => {
  test('starts review with preview hash, supports cross-model selection, and stops running review even when plugin is disabled', async () => {
    const reviews: SessionPlanReviewParams[] = [];
    const stops: SessionPlanReviewStopParams[] = [];
    usePlanModeStore.getState().resetForTests(makeFakeApi({
      planReview: async (input) => {
        reviews.push(input);
        return makePlanState();
      },
      planReviewStop: async (input) => {
        stops.push(input);
        return makePlanState();
      },
    }));

    await renderBar();
    await clickEl(document.querySelector('[data-testid="plan-review-button"]'));
    expect(reviews).toEqual([{
      sessionId: 'ses-1',
      directory: '/repo',
      expected: {
        branchEntryId: 'branch-1',
        planPath: 'docs/plans/auth.md',
        planHash: 'hash-v2',
      },
      expectedLeafId: 'leaf-1',
    }]);

    await clickEl(document.querySelector('[data-testid="plan-review-models-trigger"]'));
    await clickEl(findMenuItemByText('Claude Sonnet 4'));
    expect(reviews[1]).toEqual({
      sessionId: 'ses-1',
      directory: '/repo',
      expected: {
        branchEntryId: 'branch-1',
        planPath: 'docs/plans/auth.md',
        planHash: 'hash-v2',
      },
      expectedLeafId: 'leaf-1',
      model: { provider: 'anthropic', id: 'claude-sonnet-4' },
    });

    await clickEl(document.querySelector('[data-testid="plan-review-models-trigger"]'));
    const gptTrigger = findMenuItemByText('GPT-5');
    if (!gptTrigger) throw new Error('GPT-5 submenu trigger missing');
    await clickEl(gptTrigger);
    await clickEl(findMenuItemByText('High'));
    expect(reviews[2]).toEqual({
      sessionId: 'ses-1',
      directory: '/repo',
      expected: {
        branchEntryId: 'branch-1',
        planPath: 'docs/plans/auth.md',
        planHash: 'hash-v2',
      },
      expectedLeafId: 'leaf-1',
      model: { provider: 'openai', id: 'gpt-5' },
      thinking: 'high',
    });

    await renderBar({
      agentPlanModeEnabled: false,
      loadedFileSha256: 'changed-on-disk',
      planState: makePlanState({
        review: {
          reviewId: 'rev-stop',
          branchEntryId: 'branch-1',
          status: 'running',
          startedAt: 1000,
          planPath: 'docs/plans/auth.md',
          planHash: 'hash-v2',
          findings: [],
        },
      }),
    });
    expect(document.querySelector('[data-testid="plan-review-button"]')).toBeNull();
    expect(document.querySelector('[data-testid="plan-execute-trigger"]')).toBeNull();
    await clickEl(document.querySelector('[data-testid="plan-stop-review-button"]'));
    expect(stops).toEqual([{ sessionId: 'ses-1', directory: '/repo', reviewId: 'rev-stop' }]);
  });

  test('dirty worktree dialog preserves original expected version and only switches session on ok: true', async () => {
    const calls: SessionPlanApproveParams[] = [];
    const switched: Array<[string | null, string | null | undefined]> = [];
    const prevSetCurrentSession = useSessionUIStore.getState().setCurrentSession;
    useSessionUIStore.setState({
      setCurrentSession: (id, directoryHint) => {
        switched.push([id, directoryHint]);
      },
    });
    try {
      usePlanModeStore.getState().resetForTests(makeFakeApi({
        planApprove: async (input) => {
          calls.push(input);
          if (!input.dirtyPolicy) {
            return {
              ok: false,
              requiresDirtyDecision: true,
              dirtyFiles: ['src/app.ts', 'src/util.ts'],
              totalDirtyFiles: 4,
            };
          }
          return {
            ok: true,
            state: makePlanState({ status: 'approved', enabled: false }),
            targetSessionId: 'ses-wt-9',
            targetDirectory: '/repo-wt',
          };
        },
      }));

      await renderBar({ isGitRepo: false });
      await clickEl(document.querySelector('[data-testid="plan-execute-trigger"]'));
      expect(document.body.innerHTML).toContain('Available only inside a Git repository.');
      await clickEl(document.querySelector('[data-testid="plan-execute-trigger"]'));

      await renderBar({ isGitRepo: true });
      await clickEl(document.querySelector('[data-testid="plan-execute-trigger"]'));
      await clickEl(document.querySelector('[data-testid="plan-execute-worktree"]'));
      expect(document.querySelector('[data-testid="plan-dirty-worktree-dialog"]')).not.toBeNull();
      expect(document.body.innerHTML).toContain('And 2 more files');
      expect(document.body.innerHTML).toContain('removes uncommitted edits');
      expect(switched).toEqual([]);

      await renderBar({
        isGitRepo: true,
        loadedFileSha256: 'hash-v3',
        planState: makePlanState({ planHash: 'hash-v3', leafId: 'leaf-2' }),
      });

      await clickEl(document.querySelector('[data-testid="plan-dirty-carry-all"]'));
      expect(calls).toHaveLength(2);
      expect(calls[1]).toEqual({
        sessionId: 'ses-1',
        directory: '/repo',
        expected: {
          branchEntryId: 'branch-1',
          planPath: 'docs/plans/auth.md',
          planHash: 'hash-v2',
        },
        expectedLeafId: 'leaf-1',
        mode: 'worktree',
        dirtyPolicy: 'carry_all',
      });
      expect(switched).toEqual([['ses-wt-9', '/repo-wt']]);
    } finally {
      useSessionUIStore.setState({ setCurrentSession: prevSetCurrentSession });
    }
  });

  test('SESSION_CONFLICT after dirty-worktree selection closes dialog without switching or retrying', async () => {
    const calls: SessionPlanApproveParams[] = [];
    const switched: Array<[string | null, string | null | undefined]> = [];
    const prevSetCurrentSession = useSessionUIStore.getState().setCurrentSession;
    useSessionUIStore.setState({
      setCurrentSession: (id, directoryHint) => {
        switched.push([id, directoryHint]);
      },
    });
    try {
      usePlanModeStore.getState().resetForTests(makeFakeApi({
        planApprove: async (input) => {
          calls.push(input);
          if (!input.dirtyPolicy) {
            return {
              ok: false,
              requiresDirtyDecision: true,
              dirtyFiles: ['src/other.ts'],
              totalDirtyFiles: 1,
            };
          }
          const conflict = new Error('Plan changed');
          Object.assign(conflict, { code: 'SESSION_CONFLICT' });
          throw conflict;
        },
      }));

      await renderBar({ isGitRepo: true });
      await clickEl(document.querySelector('[data-testid="plan-execute-trigger"]'));
      await clickEl(document.querySelector('[data-testid="plan-execute-worktree"]'));
      expect(document.querySelector('[data-testid="plan-dirty-worktree-dialog"]')).not.toBeNull();

      await renderBar({ sessionId: 'ses-other', planState: makePlanState({ sessionId: 'ses-other' }) });
      expect(document.querySelector('[data-testid="plan-dirty-worktree-dialog"]')).toBeNull();

      await renderBar({ sessionId: 'ses-1', planState: makePlanState({ sessionId: 'ses-1' }) });
      expect(document.querySelector('[data-testid="plan-dirty-worktree-dialog"]')).not.toBeNull();

      await clickEl(document.querySelector('[data-testid="plan-dirty-plan-only"]'));
      expect(calls).toHaveLength(2);
      expect(calls[1]?.dirtyPolicy).toBe('plan_only');
      expect(document.querySelector('[data-testid="plan-dirty-worktree-dialog"]')).toBeNull();
      expect(switched).toEqual([]);
    } finally {
      useSessionUIStore.setState({ setCurrentSession: prevSetCurrentSession });
    }
  });
});
