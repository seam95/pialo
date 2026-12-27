import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import type { SessionTodoItem, SessionTodosSnapshot } from '@pialo/contracts';
import type { AssistantMessage, Message, Part, UserMessage } from '@/lib/pi/model';

const dom = new Window({ url: 'http://work-status-flat.test', width: 1280, height: 800 });
const GLOBAL_NAMES = [
  'window', 'document', 'location', 'navigator', 'localStorage', 'HTMLElement', 'HTMLButtonElement',
  'HTMLInputElement', 'HTMLImageElement', 'Image', 'Element', 'Node', 'Text', 'SVGElement', 'Event',
  'CustomEvent', 'MouseEvent', 'PointerEvent', 'KeyboardEvent', 'DOMRect', 'MutationObserver',
  'ResizeObserver', 'IntersectionObserver', 'getComputedStyle', 'requestAnimationFrame',
  'cancelAnimationFrame', 'createImageBitmap', 'IS_REACT_ACT_ENVIRONMENT',
] as const;

const savedGlobals = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
for (const [name, value] of Object.entries({
  window: dom, document: dom.document, location: dom.location, navigator: dom.navigator,
  localStorage: dom.localStorage, HTMLElement: dom.HTMLElement, HTMLButtonElement: dom.HTMLButtonElement,
  HTMLInputElement: dom.HTMLInputElement, HTMLImageElement: dom.HTMLImageElement, Image: dom.Image,
  Element: dom.Element, Node: dom.Node, Text: dom.Text, SVGElement: dom.SVGElement,
  Event: dom.Event, CustomEvent: dom.CustomEvent, MouseEvent: dom.MouseEvent,
  PointerEvent: dom.PointerEvent ?? dom.MouseEvent, KeyboardEvent: dom.KeyboardEvent,
  DOMRect: dom.DOMRect, MutationObserver: dom.MutationObserver, ResizeObserver: dom.ResizeObserver,
  IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } },
  getComputedStyle: dom.getComputedStyle.bind(dom),
  requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
  cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
  createImageBitmap: async () => ({ width: 1, height: 1, close() {} }),
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

const originalFetch = globalThis.fetch;
globalThis.fetch = Object.assign(async (input: RequestInfo | URL) => {
  const url = input instanceof Request ? input.url : String(input);
  if (url.includes('/api/fs/home')) return Response.json({ home: '/Users/dev' });
  if (url.includes('/api/fs/git-dirs')) return Response.json({ repositories: [] });
  if (url.includes('/api/git/batch-status') || url.includes('/api/git/status')) {
    return new Response('unavailable', { status: 503 });
  }
  if (url.includes('/api/projects')) return new Response('unavailable', { status: 503 });
  return Response.json({});
}, originalFetch);

const { createRoot } = await import('react-dom/client');
const { RuntimeAPIContext } = await import('@/contexts/runtimeAPIContext');
const { createWebAPIs } = await import('../../../../../web/src/api/index');
const { I18nProvider } = await import('@/lib/i18n');
const { TooltipProvider } = await import('@/components/ui/tooltip');
const { SyncProvider } = await import('@/sync/sync-context');
const { getSyncChildStores } = await import('@/sync/sync-refs');
const { useSessionTodosStore } = await import('@/stores/useSessionTodosStore');
type SessionTodosApi = import('@/stores/useSessionTodosStore').SessionTodosApi;
const { useProjectsStore } = await import('@/stores/useProjectsStore');
const { useGitStore } = await import('@/stores/useGitStore');
const { useBackgroundShellsStore } = await import('@/sync/background-shells');
const { useUIStore } = await import('@/stores/useUIStore');
const { useGlobalSessionsStore } = await import('@/stores/useGlobalSessionsStore');
const { piClient } = await import('@/lib/pi/client');
const { WORK_STATUS_ITEM_IDS } = await import('./sections');
const { WorkStatusFlatRows } = await import('./WorkStatusFlatRows');
const { extractTodoFilePath } = await import('./todoFilePath');
const { WorkStatusStatsDialog } = await import('./WorkStatusDetailDialogs');
const { WorkStatusSectionsDialog } = await import('./WorkStatusSectionsDialog');
const { computeLastReplyCacheHit } = await import('./contextUsage');
const { getLatestCompletedTurnStats } = await import('./telemetry');
const { collectSessionImages } = await import('./sessionImages');

const DIR = '/repo/flat-test';
const SESSION_ID = 'ses_flat';
const PNG_DATA = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jGfQAAAAASUVORK5CYII=';

const runtimeAPIs = createWebAPIs();

const todoItem = (content: string, status: SessionTodoItem['status'], activeForm: string): SessionTodoItem => ({
  content, status, activeForm,
});

describe('WorkStatusFlatRows & detail dialogs', () => {
  let host: HTMLDivElement;
  let root: Root;
  let todoReads = 0;
  let todoResponses: Array<{ snapshot: SessionTodosSnapshot } | { error: string }> = [];
  let spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    todoReads = 0;
    todoResponses = [];
    const todosApi: SessionTodosApi = {
      getSessionTodos: async () => {
        todoReads += 1;
        const next = todoResponses.shift();
        if (!next) return { revision: 1, todos: [] };
        if ('error' in next) throw new Error(next.error);
        return next.snapshot;
      },
      subscribeSessionTodosChanged: () => () => undefined,
      subscribeSessionDeleted: () => () => undefined,
      subscribeStatus: () => () => undefined,
    };
    useSessionTodosStore.getState().resetForTests(todosApi);
    useProjectsStore.setState({ projects: [{ id: 'p1', path: DIR, label: 'DemoRepo' }] });
    useGitStore.setState({
      // SAFETY: minimal git store status fixture containing only fields read by WorkStatusFlatRows.
      directories: new Map([[DIR, { status: { current: 'main', ahead: 2, behind: 1, files: [{ path: 'a.ts', status: 'M' }] } }]]),
    } as never);
    useBackgroundShellsStore.setState({ sessionIds: new Set([SESSION_ID]), byId: new Map([['job-1', { id: 'job-1', sessionID: SESSION_ID, directory: DIR, command: 'bun test', file: '', startedAt: Date.now(), background: true, source: 'shell' }]]) });
    useUIStore.setState({ workStatusSectionOrder: [...WORK_STATUS_ITEM_IDS], workStatusSectionOrderExplicit: true, workStatusHiddenSections: [], contextPanelByDirectory: {} });
    spies = [
      spyOn(piClient, 'getSessionContextBreakdown').mockRejectedValue(new Error('breakdown unavailable')),
    ];
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    for (const s of spies) s.mockRestore();
    await act(async () => root.unmount());
    host.remove();
    useSessionTodosStore.getState().resetForTests(null);
    useBackgroundShellsStore.setState({ sessionIds: new Set(), byId: new Map() });
  });

  afterAll(async () => {
    globalThis.fetch = originalFetch;
    await dom.happyDOM.close();
    for (const [name, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  const renderRows = async (overrides?: Partial<{ sessionId: string | null; hiddenItems: string[]; itemOrder: typeof WORK_STATUS_ITEM_IDS }>) => {
    await act(async () => {
      root.render(
        <RuntimeAPIContext.Provider value={runtimeAPIs}>
          <SyncProvider sdk={{}} directory={DIR}>
            <I18nProvider>
              <TooltipProvider>
                <WorkStatusFlatRows
                  sessionId={overrides?.sessionId === undefined ? SESSION_ID : overrides.sessionId}
                  directory={DIR}
                  repositoryEnabled
                  itemOrder={overrides?.itemOrder ?? WORK_STATUS_ITEM_IDS}
                  hiddenItems={overrides?.hiddenItems ?? []}
                />
              </TooltipProvider>
            </I18nProvider>
          </SyncProvider>
        </RuntimeAPIContext.Provider>,
      );
    });
    await act(async () => { await Promise.resolve(); });
  };

  test('extracts relative and absolute file paths from plan text', () => {
    expect(extractTodoFilePath('Update packages/ui/src/App.tsx for layout')).toBe('packages/ui/src/App.tsx');
    expect(extractTodoFilePath('Inspect /repo/a.ts now')).toBe('/repo/a.ts');
    expect(extractTodoFilePath('Finalize copy review')).toBeNull();
  });

  test('renders flat rows without nested collapsible headers and isolates todo errors from sibling rows', async () => {
    todoResponses.push({ error: 'todo api offline' }, {
      snapshot: {
        revision: 2,
        todos: [
          todoItem('Fix src/main.ts crash', 'in_progress', 'Fixing src/main.ts crash'),
          todoItem('Verify docs', 'completed', 'Verifying docs'),
        ],
      },
    });
    useGlobalSessionsStore.setState({
      // SAFETY: minimal session entity fixture for rendering the cost row.
      entityById: new Map([[SESSION_ID, { id: SESSION_ID, directory: DIR, title: 'Main', cost: 0.42 } as never]]),
    });

    await renderRows();
    const childStore = getSyncChildStores().ensureChild(DIR, { bootstrap: false });
    await act(async () => {
      childStore.setState((state) => ({
        ...state,
        // SAFETY: minimal session summary fixture in child sync store.
        session: [{ id: SESSION_ID, directory: DIR, title: 'Main', cost: 0.42 } as never],
        sessionStatusReady: true,
        session_status: { [SESSION_ID]: { type: 'idle' } },
        message: { [SESSION_ID]: [] },
        part: {},
      }));
    });
    await act(async () => { await Promise.resolve(); });

    expect(host.querySelectorAll('[aria-expanded]')).toHaveLength(0);
    expect(host.querySelector('[data-work-status-section="project"]')).not.toBeNull();
    expect(host.querySelector('[data-work-status-section="branch"]')?.textContent).toContain('↑2 ↓1');
    expect(host.querySelector('[data-work-status-section="diff"]')).not.toBeNull();
    expect(host.querySelector('[data-work-status-section="jobs"]')).not.toBeNull();
    expect(host.querySelector('[data-work-status-section="plan"]')?.textContent).toContain('could not be loaded');

    const planBtn = host.querySelector<HTMLButtonElement>('[data-work-status-section="plan"] button');
    await act(async () => { planBtn?.click(); });
    const retry = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('Try again'));
    expect(retry !== undefined).toBe(true);
    await act(async () => { retry?.click(); await Promise.resolve(); });
    expect(todoReads).toBe(2);
    expect(document.body.textContent).toContain('Fixing src/main.ts crash');
  });

  test('hiding jobs or emptying running shells hides only that row, and empty session shows hint', async () => {
    await renderRows({ sessionId: null });
    expect(host.querySelector('[data-work-status-section="project"]')).not.toBeNull();
    expect(host.querySelector('[data-work-status-empty-session="true"]')).not.toBeNull();

    useBackgroundShellsStore.setState({ sessionIds: new Set(), byId: new Map() });
    await renderRows({ hiddenItems: ['plan'] });
    expect(host.querySelector('[data-work-status-section="jobs"]')).toBeNull();
    expect(host.querySelector('[data-work-status-section="plan"]')).toBeNull();
    expect(host.querySelector('[data-work-status-section="project"]')).not.toBeNull();
  });

  test('retains cache hit calculation, image collection, and stats dialog rendering', async () => {
    const user: UserMessage = { id: 'u1', sessionID: SESSION_ID, role: 'user', time: { created: 1000 } };
    const a1: AssistantMessage = {
      id: 'a1', sessionID: SESSION_ID, role: 'assistant', time: { created: 2000, firstToken: 2500, completed: 3500 },
      agent: 'pi', providerID: 'anthropic', modelID: 'claude-sonnet-4', cost: 0.1,
      tokens: { input: 100, output: 100, reasoning: 0, cache: { read: 700, write: 0 } },
    };
    const parts = {
      u1: [{ id: 'p1', sessionID: SESSION_ID, messageID: 'u1', type: 'file', mime: 'image/png', url: PNG_DATA, filename: 'shot.png' }],
      a1: [],
    } satisfies Record<string, Part[]>;
    const messages: Message[] = [user, a1];
    expect(computeLastReplyCacheHit(messages)).toBeCloseTo(87.5, 1);
    expect(collectSessionImages(messages, parts, DIR)).toHaveLength(1);
    const stats = getLatestCompletedTurnStats([{ info: user, parts: parts.u1 }, { info: a1, parts: [] }]);

    await act(async () => {
      root.render(
        <I18nProvider>
          <WorkStatusStatsDialog open onOpenChange={() => {}} shown={stats} elapsedMs={1500} lastReplyCacheHit={87.5} previousTurn />
        </I18nProvider>,
      );
    });
    expect(document.body.textContent).toContain('87.5%');
    expect(document.body.textContent).toContain('Previous turn');
  });

  test('WorkStatusSectionsDialog supports button reorder and reset to default', async () => {
    useUIStore.setState({ workStatusSectionOrder: [...WORK_STATUS_ITEM_IDS], workStatusHiddenSections: ['pins'] });
    await act(async () => {
      root.render(
        <I18nProvider>
          <WorkStatusSectionsDialog open onOpenChange={() => {}} />
        </I18nProvider>,
      );
    });
    const branchRow = document.querySelector('[data-work-status-dialog-row="branch"]');
    const moveUp = branchRow?.querySelector<HTMLButtonElement>('button[aria-label="Move up"]');
    expect(moveUp).not.toBeNull();
    await act(async () => { moveUp?.click(); });
    expect(useUIStore.getState().workStatusSectionOrder.slice(0, 2)).toEqual(['branch', 'project']);

    const resetBtn = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('Reset to default'));
    await act(async () => { resetBtn?.click(); });
    expect(useUIStore.getState().workStatusSectionOrder).toEqual([...WORK_STATUS_ITEM_IDS]);
    expect(useUIStore.getState().workStatusHiddenSections).toEqual([]);
  });
});
