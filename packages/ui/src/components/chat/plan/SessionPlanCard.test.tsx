import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import type { PlanReviewSnapshot, SessionPlanState } from '@pialo/contracts';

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
const { createWebAPIs } = await import('../../../../../web/src/api/index');
const { loadMarkdownRendererModule } = await import('@/components/chat/markdownRendererLoader');
const { RuntimeAPIContext } = await import('@/contexts/runtimeAPIContext');
const { I18nProvider } = await import('@/lib/i18n');
const { discardFileDrafts, keepFileDraft } = await import('@/lib/fileDrafts');
const { useObserveSessionPlan } = await import('@/hooks/useObserveSessionPlan');
const { getRuntimeKey } = await import('@/lib/runtime-switch');
const { usePlanModeStore } = await import('@/stores/usePlanModeStore');
const { useUIStore } = await import('@/stores/useUIStore');
const { ChildStoreManager } = await import('@/sync/child-store');
const { SessionMessageLoader } = await import('@/sync/session-message-loader');
const { SyncRuntimeContext } = await import('@/sync/sync-runtime-context');
const { SessionPlanCard } = await import('./SessionPlanCard');

type SyncRuntime = NonNullable<React.ContextType<typeof SyncRuntimeContext>>;

const createSyncRuntime = (): SyncRuntime => {
  const childStores = new ChildStoreManager();
  const sdk = { getSessionMessages: async () => ({ items: [], cursor: {} }) };
  const messageLoader = new SessionMessageLoader(childStores, { sdk, runtimeKey: 'local' });
  return {
    childStores,
    messageLoader,
    runtimeKey: getRuntimeKey(),
    sdk,
    currentDirectory: { get: () => '/repo', subscribe: () => () => undefined },
  };
};

type PlanModeApi = Parameters<ReturnType<typeof usePlanModeStore.getState>['resetForTests']>[0];
type RuntimeAPIs = NonNullable<React.ContextType<typeof RuntimeAPIContext>>;

const makePlanState = (overrides: Partial<SessionPlanState> = {}): SessionPlanState => ({
  sessionId: 'ses-1',
  directory: '/repo',
  enabled: true,
  status: 'planning',
  branchEntryId: 'branch-1',
  leafId: 'leaf-1',
  planDirectory: 'docs/plans',
  planPath: 'docs/plans/main-card.md',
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

const makeReview = (overrides: Partial<PlanReviewSnapshot> = {}): PlanReviewSnapshot => ({
  reviewId: 'rev-1',
  branchEntryId: 'branch-1',
  status: 'completed',
  startedAt: 1000,
  finishedAt: 2000,
  planPath: 'docs/plans/main-card.md',
  planHash: 'hash-v2',
  summary: 'Check edge cases.',
  findings: [
    { id: 'f-high', severity: 'high', title: 'High item', detail: 'High detail' },
    { id: 'f-med', severity: 'medium', title: 'Medium item', detail: 'Medium detail' },
    { id: 'f-low', severity: 'low', title: 'Low item', detail: 'Low detail' },
  ],
  ...overrides,
});

let planListener: ((state: SessionPlanState) => void) | null = null;
const makeFakePlanApi = (): PlanModeApi => ({
  planGet: async ({ sessionId }) => makePlanState({ sessionId }),
  planSetMode: async ({ sessionId }) => makePlanState({ sessionId }),
  planReview: async ({ sessionId }) => makePlanState({ sessionId }),
  planReviewStop: async ({ sessionId }) => makePlanState({ sessionId }),
  planApprove: async ({ sessionId }) => ({
    ok: true,
    state: makePlanState({ sessionId, status: 'approved' }),
    targetSessionId: sessionId,
    targetDirectory: '/repo',
  }),
  subscribePlanChanged: (listener) => {
    planListener = listener;
    return () => {
      if (planListener === listener) planListener = null;
    };
  },
  subscribeSessionDeleted: () => () => {},
  subscribePushes: () => () => {},
  subscribeRuntimeEndpointChanged: () => () => {},
  getRuntimeKey: () => getRuntimeKey(),
});

const makeRuntimeApis = (
  readFile: (path: string, options?: { directory?: string; fresh?: boolean }) => Promise<{ content: string; sha256?: string }>,
): RuntimeAPIs => {
  const base = createWebAPIs();
  return {
    ...base,
    files: {
      ...base.files,
      readFile: async (path, options) => {
        const result = await readFile(path, options);
        return { path, content: result.content, sha256: result.sha256 };
      },
    },
    git: {
      ...base.git,
      checkIsGitRepository: async () => true,
      getGitStatus: async () => ({
        current: 'main',
        tracking: null,
        ahead: 0,
        behind: 0,
        files: [],
        isClean: true,
      }),
    },
  };
};

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const flush = async (ticks = 6): Promise<void> => {
  for (let index = 0; index < ticks; index += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
};

const renderElement = async (node: React.ReactNode): Promise<void> => {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => {
    root?.render(node);
  });
  await flush();
};

const renderCard = async (
  readFile: (path: string, options?: { directory?: string; fresh?: boolean }) => Promise<{ content: string; sha256?: string }>,
  sessionId: string | null = 'ses-1',
  syncRuntime: SyncRuntime = createSyncRuntime(),
): Promise<SyncRuntime> => {
  const runtimeApis = makeRuntimeApis(readFile);
  await renderElement(
    React.createElement(
      RuntimeAPIContext.Provider,
      { value: runtimeApis },
      React.createElement(
        SyncRuntimeContext.Provider,
        { value: syncRuntime },
        React.createElement(
          I18nProvider,
          null,
          React.createElement(SessionPlanCard, { sessionId, directory: '/repo' }),
        ),
      ),
    ),
  );
  return syncRuntime;
};

beforeEach(() => {
  planListener = null;
  usePlanModeStore.getState().resetForTests(makeFakePlanApi());
  useUIStore.setState({ agentPlanModeEnabled: true });
  discardFileDrafts(['/repo/docs/plans/main-card.md']);
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root?.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
  discardFileDrafts(['/repo/docs/plans/main-card.md']);
  usePlanModeStore.getState().resetForTests(null);
});

afterAll(() => {
  for (const key of GLOBALS) {
    const desc = prevDescriptors.get(key);
    if (desc) Object.defineProperty(globalThis, key, desc);
    else Reflect.deleteProperty(globalThis, key);
  }
});

describe('useObserveSessionPlan', () => {
  test('does not auto-open the right sidebar when a plan file is bound', async () => {
    const openSpy = spyOn(useUIStore.getState(), 'openContextFile').mockImplementation(() => undefined);

    const Probe: React.FC = () => {
      useObserveSessionPlan('ses-1', '/repo', false);
      return null;
    };

    try {
      await renderElement(React.createElement(Probe));
      await act(async () => {
        planListener?.(makePlanState({ revision: 3, planPath: 'docs/plans/first.md' }));
        planListener?.(makePlanState({ revision: 4, planPath: 'docs/plans/second.md' }));
      });
      await flush();
      expect(openSpy).not.toHaveBeenCalled();
    } finally {
      openSpy.mockRestore();
    }
  });
});

describe('SessionPlanCard', () => {
  test('renders nothing and skips file reads when no plan file is bound', async () => {
    let readCount = 0;
    usePlanModeStore.getState().applyPush(makePlanState({ planPath: null, planHash: null }), getRuntimeKey());

    await renderCard(async () => {
      readCount += 1;
      return { content: '# Plan', sha256: 'hash-v2' };
    });

    expect(container?.querySelector('[data-testid="session-plan-card"]')).toBeNull();
    expect(readCount).toBe(0);
  });

  test('renders nothing when no plan file is bound even without RuntimeAPIContext', async () => {
    usePlanModeStore.getState().applyPush(makePlanState({ planPath: null, planHash: null }), getRuntimeKey());

    await renderElement(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(SessionPlanCard, { sessionId: 'ses-1', directory: '/repo' }),
      ),
    );

    expect(container?.querySelector('[data-testid="session-plan-card"]')).toBeNull();
  });

  test('renders headerless faded preview by default, expands in place with fixed footer, and opens file tab only on click', async () => {
    const openCalls: Array<{ directory: string; filePath: string; options?: { markdownPreview?: boolean } }> = [];
    const openSpy = spyOn(useUIStore.getState(), 'openContextFile').mockImplementation((directory, filePath, options) => {
      openCalls.push({ directory, filePath, options });
    });
    const readCalls: Array<{ path: string; options?: { directory?: string; fresh?: boolean } }> = [];
    usePlanModeStore.getState().applyPush(makePlanState(), getRuntimeKey());

    try {
      await loadMarkdownRendererModule();
      await renderCard(async (path, options) => {
        readCalls.push({ path, options });
        return { content: '# My Plan\n\nStep 1', sha256: 'hash-v2' };
      });

      expect(readCalls).toEqual([
        { path: '/repo/docs/plans/main-card.md', options: { directory: '/repo', fresh: true } },
      ]);
      expect(openSpy).not.toHaveBeenCalled();

      const card = container?.querySelector('[data-testid="session-plan-card"]');
      expect(card).not.toBeNull();
      const body = container?.querySelector('#session-plan-card-body-ses-1');
      const bar = container?.querySelector('[data-testid="plan-file-bar"]');
      expect(body).not.toBeNull();
      expect(bar).not.toBeNull();
      expect(body?.getAttribute('data-plan-preview-state')).toBe('collapsed');
      expect(body?.className).toContain('max-h-[152px]');
      expect(body?.textContent).toContain('My Plan');
      expect(bar?.className).toContain('border-t');
      expect(bar?.className).not.toContain('bg-[var(--surface-muted)]');

      const toggle = container?.querySelector<HTMLButtonElement>('[data-testid="session-plan-card-toggle"]');
      expect(toggle?.getAttribute('aria-expanded')).toBe('false');
      expect(bar?.contains(toggle ?? null)).toBe(true);
      await act(async () => {
        toggle?.click();
      });
      await flush();

      expect(body?.getAttribute('data-plan-preview-state')).toBe('expanded');
      expect(body?.className).not.toContain('max-h-[152px]');
      expect(toggle?.getAttribute('aria-expanded')).toBe('true');
      const expandedBar = container?.querySelector('[data-testid="plan-file-bar"]');
      expect(expandedBar).toBe(bar);

      const editBtn = container?.querySelector<HTMLButtonElement>('[data-testid="session-plan-edit-file"]');
      expect(editBtn?.getAttribute('title')).toBe('docs/plans/main-card.md');
      await act(async () => {
        editBtn?.click();
      });
      expect(openCalls).toEqual([
        {
          directory: '/repo',
          filePath: '/repo/docs/plans/main-card.md',
          options: { markdownPreview: true },
        },
      ]);
    } finally {
      openSpy.mockRestore();
    }
  });

  test('disables review and execute while an unsaved draft exists and reloads after draft clears', async () => {
    let readCount = 0;
    usePlanModeStore.getState().applyPush(makePlanState(), getRuntimeKey());
    keepFileDraft('/repo/docs/plans/main-card.md', { draft: '# Unsaved', lineEnding: '\n' });

    await renderCard(async () => {
      readCount += 1;
      return { content: `# Version ${readCount}`, sha256: 'hash-v2' };
    });

    const reviewBtn = container?.querySelector<HTMLButtonElement>('[data-testid="plan-review-button"]');
    const executeBtn = container?.querySelector<HTMLButtonElement>('[data-testid="plan-execute-trigger"]');
    expect(reviewBtn?.disabled).toBe(true);
    expect(executeBtn?.disabled).toBe(true);
    expect(container?.querySelector('[data-testid="plan-disabled-reason"]')).not.toBeNull();

    const readsBeforeClear = readCount;
    await act(async () => {
      discardFileDrafts(['/repo/docs/plans/main-card.md']);
    });
    await flush();

    expect(readCount).toBeGreaterThan(readsBeforeClear);
    expect(container?.querySelector<HTMLButtonElement>('[data-testid="plan-review-button"]')?.disabled).toBe(false);
    expect(container?.querySelector<HTMLButtonElement>('[data-testid="plan-execute-trigger"]')?.disabled).toBe(false);
  });

  test('shows error state with retry when loading fails and recovers on retry', async () => {
    let shouldFail = true;
    usePlanModeStore.getState().applyPush(makePlanState(), getRuntimeKey());

    await renderCard(async () => {
      if (shouldFail) throw new Error('disk unavailable');
      return { content: '# Recovered', sha256: 'hash-v2' };
    });

    const errorNode = container?.querySelector('[data-testid="session-plan-card-error"]');
    expect(errorNode?.textContent).toContain('disk unavailable');
    expect(errorNode?.className).toContain('status-error-background');
    expect(container?.querySelector<HTMLButtonElement>('[data-testid="plan-review-button"]')?.disabled).toBe(true);
    expect(container?.querySelector<HTMLButtonElement>('[data-testid="plan-execute-trigger"]')?.disabled).toBe(true);

    shouldFail = false;
    const retryBtn = errorNode?.querySelector<HTMLButtonElement>('button');
    await act(async () => {
      retryBtn?.click();
    });
    await flush();

    expect(container?.querySelector('[data-testid="session-plan-card-error"]')).toBeNull();
    expect(container?.querySelector<HTMLButtonElement>('[data-testid="plan-review-button"]')?.disabled).toBe(false);
    expect(container?.querySelector<HTMLButtonElement>('[data-testid="plan-execute-trigger"]')?.disabled).toBe(false);
  });

  test('embeds review drawer inside expanded card and defaults to high and medium findings checked', async () => {
    usePlanModeStore.getState().applyPush(makePlanState({ review: makeReview() }), getRuntimeKey());

    await renderCard(async () => ({ content: '# Plan', sha256: 'hash-v2' }));

    const drawer = container?.querySelector('[data-testid="plan-review-drawer"]');
    expect(drawer).not.toBeNull();
    expect(drawer?.className).toContain('border-t');
    expect(drawer?.className).not.toContain('bg-[var(--surface-muted)]');
    expect(drawer?.querySelector('li')?.className).toContain('tr-tile-inset');
    const sendSelectedBtn = container?.querySelector('[data-testid="plan-review-send-selected"]');
    expect(sendSelectedBtn?.textContent).toContain('2');
    expect(sendSelectedBtn?.className).not.toContain('bg-foreground');
  });

  test('shows stop button and disables execute while review is running', async () => {
    usePlanModeStore.getState().applyPush(makePlanState({ review: makeReview({ status: 'running', findings: [] }) }), getRuntimeKey());

    await renderCard(async () => ({ content: '# Plan', sha256: 'hash-v2' }));

    expect(container?.querySelector('[data-testid="plan-review-button"]')).toBeNull();
    expect(container?.querySelector('[data-testid="plan-stop-review-button"]')).not.toBeNull();
    expect(container?.querySelector<HTMLButtonElement>('[data-testid="plan-execute-trigger"]')?.disabled).toBe(true);
  });

  test('stays hidden during the initial busy turn and appears in collapsed preview once idle', async () => {
    let readCount = 0;
    const syncRuntime = createSyncRuntime();
    syncRuntime.childStores.ensureChild('/repo').setState({ session_status: { 'ses-1': { type: 'busy' } } });
    usePlanModeStore.getState().applyPush(makePlanState({ planRevision: 1, planHash: 'hash-v1', revision: 1 }), getRuntimeKey());

    await renderCard(async () => {
      readCount += 1;
      return { content: '# Draft Plan', sha256: 'hash-v1' };
    }, 'ses-1', syncRuntime);

    expect(container?.querySelector('[data-testid="session-plan-card"]')).toBeNull();
    expect(readCount).toBe(0);

    await act(async () => {
      syncRuntime.childStores.ensureChild('/repo').setState({ session_status: { 'ses-1': { type: 'idle' } } });
    });
    await flush();

    expect(container?.querySelector('[data-testid="session-plan-card"]')).not.toBeNull();
    const body = container?.querySelector('#session-plan-card-body-ses-1');
    expect(body).not.toBeNull();
    expect(body?.getAttribute('data-plan-preview-state')).toBe('collapsed');
    expect(readCount).toBe(1);
  });

  test('stays in collapsed preview and pauses reloads during follow-up turns for a previously settled plan', async () => {
    let readCount = 0;
    const syncRuntime = createSyncRuntime();
    usePlanModeStore.getState().applyPush(makePlanState({ planRevision: 1, planHash: 'hash-v1', revision: 1 }), getRuntimeKey());

    await renderCard(async () => {
      readCount += 1;
      return { content: `# Revision ${readCount}`, sha256: readCount === 1 ? 'hash-v1' : 'hash-v2' };
    }, 'ses-1', syncRuntime);

    const toggle = container?.querySelector<HTMLButtonElement>('[data-testid="session-plan-card-toggle"]');
    await act(async () => {
      toggle?.click();
    });
    await flush();
    expect(container?.querySelector('#session-plan-card-body-ses-1')?.getAttribute('data-plan-preview-state')).toBe('expanded');
    expect(readCount).toBe(1);

    await act(async () => {
      syncRuntime.childStores.ensureChild('/repo').setState({ session_status: { 'ses-1': { type: 'busy' } } });
      usePlanModeStore.getState().applyPush(makePlanState({ planRevision: 2, planHash: 'hash-v2', revision: 2 }), getRuntimeKey());
    });
    await flush();

    expect(container?.querySelector('[data-testid="session-plan-card"]')).not.toBeNull();
    expect(container?.querySelector('#session-plan-card-body-ses-1')?.getAttribute('data-plan-preview-state')).toBe('collapsed');
    expect(readCount).toBe(1);

    await act(async () => {
      syncRuntime.childStores.ensureChild('/repo').setState({ session_status: { 'ses-1': { type: 'idle' } } });
    });
    await flush();

    expect(container?.querySelector('#session-plan-card-body-ses-1')?.getAttribute('data-plan-preview-state')).toBe('expanded');
    expect(readCount).toBe(2);
  });
});
