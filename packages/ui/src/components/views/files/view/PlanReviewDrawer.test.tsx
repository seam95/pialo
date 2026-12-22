import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PlanReviewSnapshot, SessionPlanState } from '@pialo/contracts';

import { I18nProvider } from '@/lib/i18n';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { useInlineCommentDraftStore } from '@/stores/useInlineCommentDraftStore';
import { usePlanModeStore, type PlanModeApi } from '@/stores/usePlanModeStore';
import { useUIStore } from '@/stores/useUIStore';
import { PlanReviewDrawer } from './PlanReviewDrawer';
import { derivePlanFileViewState } from './useActiveSessionPlanFile';

const makePlanState = (review: PlanReviewSnapshot, reviewStale = false): SessionPlanState => ({
  sessionId: 'ses-1',
  directory: '/repo',
  enabled: true,
  status: 'planning',
  branchEntryId: 'branch-1',
  leafId: 'leaf-1',
  planDirectory: 'docs/plans',
  planPath: 'docs/plans/auth.md',
  planRevision: 1,
  planHash: 'hash-v1',
  planError: null,
  updatedAt: 1000,
  approvalId: null,
  approvedAt: null,
  approvedPlanPath: null,
  approvedPlanHash: null,
  targetSessionId: null,
  targetDirectory: null,
  review,
  reviewStale,
  revision: 2,
});

const makeFakeApi = (onStop?: (reviewId: string) => void): PlanModeApi => ({
  planGet: async () => makePlanState({
    reviewId: 'r0',
    branchEntryId: 'branch-1',
    status: 'idle',
    startedAt: 1000,
    planPath: 'docs/plans/auth.md',
    planHash: 'hash-v1',
    findings: [],
  }),
  planSetMode: async ({ sessionId }) => {
    throw new Error(`Unexpected planSetMode for ${sessionId}`);
  },
  planReview: async () => {
    throw new Error('Unexpected planReview');
  },
  planReviewStop: async ({ reviewId }) => {
    onStop?.(reviewId);
    return makePlanState({
      reviewId,
      branchEntryId: 'branch-1',
      status: 'stopped',
      startedAt: 1000,
      planPath: 'docs/plans/auth.md',
      planHash: 'hash-v1',
      findings: [],
    });
  },
  planApprove: async () => {
    throw new Error('Unexpected planApprove');
  },
  subscribePlanChanged: () => () => {},
  subscribeSessionDeleted: () => () => {},
  subscribePushes: () => () => {},
  subscribeRuntimeEndpointChanged: () => () => {},
  getRuntimeKey: () => getRuntimeKey(),
});

let domWindow: Window;
let root: Root | null = null;
let container: HTMLDivElement | null = null;
const prevDescriptors = new Map<string, PropertyDescriptor | undefined>();
const GLOBALS = ['window', 'document', 'navigator', 'Element', 'HTMLElement', 'Node', 'Event', 'CustomEvent', 'MouseEvent', 'IS_REACT_ACT_ENVIRONMENT'] as const;

const settle = async () => {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => { await Promise.resolve(); });
  }
};

const clickEl = async (el: Element | null) => {
  if (!el) throw new Error('Element not found for click');
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  await settle();
};

beforeEach(() => {
  domWindow = new Window({ url: 'http://localhost' });
  const values = {
    window: domWindow,
    document: domWindow.document,
    navigator: domWindow.navigator,
    Element: domWindow.Element,
    HTMLElement: domWindow.HTMLElement,
    Node: domWindow.Node,
    Event: domWindow.Event,
    CustomEvent: domWindow.CustomEvent,
    MouseEvent: domWindow.MouseEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const key of GLOBALS) {
    prevDescriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: values[key] });
  }
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  useInlineCommentDraftStore.setState({ drafts: {} });
});

afterEach(async () => {
  if (root) {
    await act(async () => { root?.unmount(); });
  }
  root = null;
  container = null;
  domWindow.close();
  for (const key of GLOBALS) {
    const desc = prevDescriptors.get(key);
    if (desc) Object.defineProperty(globalThis, key, desc);
    else Reflect.deleteProperty(globalThis, key);
  }
  prevDescriptors.clear();
  usePlanModeStore.getState().resetForTests(null);
  useInlineCommentDraftStore.setState({ drafts: {} });
});

const renderDrawer = async (review: PlanReviewSnapshot, reviewStale = false) => {
  if (!root) throw new Error('DOM not mounted');
  const state = derivePlanFileViewState({
    runtimeKey: getRuntimeKey(),
    sessionId: 'ses-1',
    planState: makePlanState(review, reviewStale),
    selectedFilePath: '/repo/docs/plans/auth.md',
    loadedFilePath: '/repo/docs/plans/auth.md',
    loadedFileSha256: 'hash-v1',
    fileLoading: false,
    fileError: null,
    isDirty: false,
    isSaving: false,
    isSessionBusy: false,
    hasPendingBlocking: false,
    sessionAborted: false,
    agentPlanModeEnabled: true,
    isGitRepo: true,
  });
  await act(async () => {
    root?.render(React.createElement(I18nProvider, null, React.createElement(PlanReviewDrawer, { state })));
  });
  await settle();
};

describe('PlanReviewDrawer', () => {
  test('defaults high and medium findings checked and appends plan draft alongside existing file-quote comment', async () => {
    useInlineCommentDraftStore.getState().addDraft(
      { directory: '/repo', sessionKey: 'ses-1' },
      {
        source: 'file-quote',
        fileLabel: '/repo/docs/plans/auth.md',
        startLine: 2,
        endLine: 4,
        code: 'token ttl',
        language: '',
        text: 'Make TTL configurable',
      },
    );

    await renderDrawer({
      reviewId: 'rev-1',
      branchEntryId: 'branch-1',
      status: 'completed',
      startedAt: 1000,
      finishedAt: 2000,
      planPath: 'docs/plans/auth.md',
      planHash: 'hash-v1',
      summary: 'Two gaps need attention.',
      findings: [
        { id: 'f1', severity: 'high', title: 'Missing rollback', detail: 'Specify rollback steps.', section: 'Rollout' },
        { id: 'f2', severity: 'medium', title: 'Unclear TTL', detail: 'Define expiry.', section: 'Tokens' },
        { id: 'f3', severity: 'low', title: 'Minor wording', detail: 'Tighten intro.' },
      ],
    });

    const sendButton = document.querySelector('[data-testid="plan-review-send-selected"]');
    expect(sendButton?.textContent).toContain('(2)');
    await clickEl(sendButton);

    const drafts = useInlineCommentDraftStore.getState().getDrafts({ directory: '/repo', sessionKey: 'ses-1' });
    expect(drafts).toHaveLength(2);
    expect(drafts[0]?.source).toBe('file-quote');
    expect(drafts[0]?.text).toBe('Make TTL configurable');
    expect(drafts[1]?.source).toBe('plan');
    expect(drafts[1]?.text).toContain('Missing rollback');
    expect(drafts[1]?.text).toContain('Unclear TTL');
    expect(drafts[1]?.text).not.toContain('Minor wording');
  });

  test('shows stale banner and rawFallback card with send button', async () => {
    await renderDrawer({
      reviewId: 'rev-2',
      branchEntryId: 'branch-1',
      status: 'completed',
      startedAt: 1000,
      finishedAt: 2000,
      planPath: 'docs/plans/auth.md',
      planHash: 'hash-v0',
      findings: [],
      rawFallback: 'Raw reviewer text about missing tests.',
    }, true);

    expect(document.querySelector('[data-testid="plan-review-stale-banner"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="plan-review-raw-fallback"]')).not.toBeNull();
    await clickEl(document.querySelector('[data-testid="plan-review-send-raw"]'));

    const drafts = useInlineCommentDraftStore.getState().getDrafts({ directory: '/repo', sessionKey: 'ses-1' });
    expect(drafts).toHaveLength(1);
    expect(drafts[0]?.source).toBe('plan');
    expect(drafts[0]?.text).toContain('Raw reviewer text about missing tests.');
  });

  test('shows running subagent reasoning trigger and stop button', async () => {
    const stopped: string[] = [];
    const openedTabs: Array<{ directory: string; mode: string; ownerSessionId?: string | null }> = [];
    usePlanModeStore.getState().resetForTests(makeFakeApi((id) => stopped.push(id)));
    const prevOpenTab = useUIStore.getState().openContextPanelTab;
    useUIStore.setState({
      openContextPanelTab: (directory, tab) => {
        openedTabs.push({ directory, mode: tab.mode, ownerSessionId: tab.ownerSessionId });
      },
    });
    try {
      await renderDrawer({
        reviewId: 'rev-3',
        branchEntryId: 'branch-1',
        status: 'running',
        childSessionId: 'child-9',
        startedAt: 1000,
        planPath: 'docs/plans/auth.md',
        planHash: 'hash-v1',
        findings: [],
      });

      await clickEl(document.querySelector('[data-testid="plan-review-open-subagent"]'));
      expect(openedTabs).toEqual([{ directory: '/repo', mode: 'subagents', ownerSessionId: 'ses-1' }]);

      await clickEl(document.querySelector('[data-testid="plan-review-drawer-stop"]'));
      expect(stopped).toEqual(['rev-3']);
    } finally {
      useUIStore.setState({ openContextPanelTab: prevOpenTab });
    }
  });
});
