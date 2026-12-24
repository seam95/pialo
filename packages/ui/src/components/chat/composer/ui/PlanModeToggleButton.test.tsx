import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { SessionPlanState } from '@pialo/contracts';

import { TooltipProvider } from '@/components/ui/tooltip';
import { I18nProvider } from '@/lib/i18n';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { usePlanModeStore, type PlanModeApi } from '@/stores/usePlanModeStore';
import { useUIStore } from '@/stores/useUIStore';
import { PlanModeToggleButton } from './PlanModeToggleButton';
import { PlanModeStatusStrip } from './PlanModeStatusStrip';

const makePlanState = (overrides: Partial<SessionPlanState> = {}): SessionPlanState => ({
  sessionId: 'ses-1',
  directory: '/repo',
  enabled: true,
  status: 'planning',
  branchEntryId: 'e1',
  leafId: 'e2',
  planDirectory: 'docs/plans',
  planPath: 'docs/plans/a.md',
  planRevision: 1,
  planHash: 'h1',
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

const fakeApi = (runtimeKey = 'local'): PlanModeApi => ({
  planGet: async ({ sessionId }) => makePlanState({ sessionId }),
  planSetMode: async ({ sessionId, enabled }) => makePlanState({ sessionId, enabled, status: enabled ? 'planning' : 'off' }),
  planReview: async ({ sessionId }) => makePlanState({ sessionId }),
  planReviewStop: async ({ sessionId }) => makePlanState({ sessionId }),
  planApprove: async ({ sessionId }) => ({
    ok: true,
    state: makePlanState({ sessionId, status: 'approved', enabled: false }),
    targetSessionId: 'ses-exec',
    targetDirectory: '/repo',
  }),
  subscribePlanChanged: () => () => {},
  subscribeSessionDeleted: () => () => {},
  subscribePushes: () => () => {},
  subscribeRuntimeEndpointChanged: () => () => {},
  getRuntimeKey: () => runtimeKey,
});

let domWindow: Window;
let root: Root | null = null;
let container: HTMLDivElement | null = null;
const prevGlobals = {
  window: globalThis.window,
  document: globalThis.document,
  navigator: globalThis.navigator,
  Element: globalThis.Element,
  HTMLElement: globalThis.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT,
};

beforeEach(() => {
  domWindow = new Window();
  Object.assign(globalThis, {
    window: domWindow,
    document: domWindow.document,
    navigator: domWindow.navigator,
    Element: domWindow.Element,
    HTMLElement: domWindow.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  if (root) {
    await act(async () => { root?.unmount(); });
  }
  root = null;
  container = null;
  domWindow.close();
  Object.assign(globalThis, prevGlobals);
  usePlanModeStore.getState().resetForTests(null);
  useUIStore.setState({ agentPlanModeEnabled: true });
});

const renderNode = async (node: React.ReactElement): Promise<string> => {
  if (!root || !container) throw new Error('DOM not mounted');
  await act(async () => {
    root?.render(React.createElement(I18nProvider, null, node));
  });
  return container.innerHTML;
};

describe('PlanModeToggleButton and PlanModeStatusStrip', () => {
  test('renders toggle on draft and existing sessions, and hides on /btw and read-only', async () => {
    usePlanModeStore.getState().resetForTests(fakeApi());
    const draftHtml = await renderNode(React.createElement(PlanModeToggleButton, {
      triggerClassName: 'btn',
      isMobile: true,
      sessionId: null,
      newSessionDraftOpen: true,
    }));
    expect(draftHtml).toContain('data-testid="plan-mode-toggle"');

    const btwHtml = await renderNode(React.createElement(PlanModeToggleButton, {
      triggerClassName: 'btn',
      isMobile: true,
      sessionId: 'ses-1',
      newSessionDraftOpen: false,
      isBtw: true,
    }));
    expect(btwHtml).toBe('');

    const readOnlyHtml = await renderNode(React.createElement(PlanModeToggleButton, {
      triggerClassName: 'btn',
      isMobile: true,
      sessionId: 'ses-1',
      newSessionDraftOpen: false,
      readOnly: true,
    }));
    expect(readOnlyHtml).toBe('');
  });

  test('keeps exit and stop-review visible when plugin is disabled for an active planning session', async () => {
    usePlanModeStore.getState().resetForTests(fakeApi(getRuntimeKey()));
    useUIStore.setState({ agentPlanModeEnabled: false });
    usePlanModeStore.getState().applyPush(makePlanState({
      review: {
        reviewId: 'r1',
        branchEntryId: 'e1',
        status: 'running',
        startedAt: 1000,
        planPath: 'docs/plans/a.md',
        planHash: 'h1',
        findings: [],
      },
    }));

    const disabledDraftHtml = await renderNode(React.createElement(PlanModeToggleButton, {
      triggerClassName: 'btn',
      isMobile: true,
      sessionId: null,
      newSessionDraftOpen: true,
    }));
    expect(disabledDraftHtml).toBe('');

    const activeToggleHtml = await renderNode(React.createElement(PlanModeToggleButton, {
      triggerClassName: 'btn',
      isMobile: true,
      sessionId: 'ses-1',
      newSessionDraftOpen: false,
    }));
    expect(activeToggleHtml).toContain('aria-pressed="true"');

    const stripHtml = await renderNode(React.createElement(PlanModeStatusStrip, {
      sessionId: 'ses-1',
      directory: '/repo',
    }));
    expect(stripHtml).toContain('Stop review');
    expect(stripHtml).toContain('Exit Plan Mode');
    expect(stripHtml).toContain('docs/plans/a.md');
  });

  test('toggles desktop draft Plan mode with visible active state and status strip', async () => {
    usePlanModeStore.getState().resetForTests(fakeApi(getRuntimeKey()));
    if (!root || !container) throw new Error('DOM not mounted');

    await act(async () => {
      root?.render(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(
            TooltipProvider,
            null,
            React.createElement(
              React.Fragment,
              null,
              React.createElement(PlanModeStatusStrip, {
                sessionId: null,
                newSessionDraftOpen: true,
              }),
              React.createElement(PlanModeToggleButton, {
                triggerClassName: 'btn',
                isMobile: false,
                sessionId: null,
                newSessionDraftOpen: true,
              }),
            ),
          ),
        ),
      );
    });

    const toggle = container.querySelector<HTMLButtonElement>('[data-testid="plan-mode-toggle"]');
    expect(toggle).not.toBeNull();
    expect(toggle?.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('[data-testid="plan-mode-status-strip"]')).toBeNull();

    await act(async () => {
      toggle?.click();
    });

    expect(toggle?.getAttribute('aria-pressed')).toBe('true');
    expect(toggle?.className).toContain('var(--status-info-background)');
    expect(toggle?.className).toContain('var(--status-info-text)');
    const strip = container.querySelector('[data-testid="plan-mode-status-strip"]');
    expect(strip).not.toBeNull();
    expect(strip?.textContent).toContain('Planning');
    expect(strip?.textContent).toContain('Exit Plan Mode');

    const exitButton = Array.from(strip?.querySelectorAll('button') ?? [])
      .find((btn) => btn.textContent?.includes('Exit Plan Mode'));
    expect(exitButton).toBeDefined();

    await act(async () => {
      exitButton?.click();
    });

    expect(toggle?.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('[data-testid="plan-mode-status-strip"]')).toBeNull();
  });
});
