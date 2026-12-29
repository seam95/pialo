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
const { usePiSubagentsStore } = await import('@/stores/usePiSubagentsStore');
const { piClient } = await import('@/lib/pi/client');
const { WORK_STATUS_ITEM_IDS } = await import('./sections');
type WorkStatusItemId = import('./sections').WorkStatusItemId;
const { WorkStatusFlatRows } = await import('./WorkStatusFlatRows');
const { extractTodoFilePath } = await import('./todoFilePath');
const { WorkStatusStatsDetail } = await import('./WorkStatusInlineDetails');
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

describe('WorkStatusFlatRows & inline details', () => {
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
    usePiSubagentsStore.setState({ bySession: {}, order: [] });
  });

  afterAll(async () => {
    globalThis.fetch = originalFetch;
    await dom.happyDOM.close();
    for (const [name, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  const renderRows = async (overrides?: Partial<{ sessionId: string | null; hiddenItems: string[]; itemOrder: readonly WorkStatusItemId[] }>) => {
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

  test('expands plan inline by default, retries errors in place, folds beyond 5 steps, and previews active step when collapsed', async () => {
    todoResponses.push({ error: 'todo api offline' }, {
      snapshot: {
        revision: 2,
        todos: [
          todoItem('Fix src/main.ts crash', 'in_progress', 'Fixing src/main.ts crash'),
          todoItem('Step 2', 'pending', 'Running step 2'),
          todoItem('Step 3', 'pending', 'Running step 3'),
          todoItem('Step 4', 'pending', 'Running step 4'),
          todoItem('Step 5', 'pending', 'Running step 5'),
          todoItem('Step 6', 'pending', 'Running step 6'),
          todoItem('Step 7', 'completed', 'Finished step 7'),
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

    expect(host.querySelector('[data-work-status-section="project"]')).not.toBeNull();
    expect(host.querySelector('[data-work-status-section="branch"]')?.textContent).toContain('↑2 ↓1');
    expect(host.querySelector('[data-work-status-section="branch"] [aria-expanded]')).toBeNull();
    expect(host.querySelector('[data-work-status-section="diff"] [aria-expanded]')).toBeNull();
    expect(host.querySelector('[data-work-status-section="jobs"] [aria-expanded]')).toBeNull();
    expect(host.querySelector('[data-work-status-section="cost"] [aria-expanded="false"]')).not.toBeNull();

    const planToggle = host.querySelector<HTMLButtonElement>('[data-work-status-section="plan"] button[aria-expanded]');
    expect(planToggle?.getAttribute('aria-expanded')).toBe('true');
    expect(host.querySelector('[data-work-status-detail="plan"]')?.textContent).toContain('could not be loaded');
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    const retry = [...host.querySelectorAll<HTMLButtonElement>('[data-work-status-detail="plan"] button')].find((b) => b.textContent?.includes('Try again'));
    expect(retry !== undefined).toBe(true);
    await act(async () => { retry?.click(); await Promise.resolve(); });
    expect(todoReads).toBe(2);
    expect(host.querySelector('[data-work-status-detail="plan"]')?.textContent).toContain('Fixing src/main.ts crash');
    expect(host.querySelector('[data-work-status-detail="plan"]')?.textContent).not.toContain('Step 6');

    const showMore = [...host.querySelectorAll<HTMLButtonElement>('[data-work-status-detail="plan"] button')].find((b) => b.textContent?.includes('Show 2 more'));
    expect(showMore !== undefined).toBe(true);
    await act(async () => { showMore?.click(); });
    expect(host.querySelector('[data-work-status-detail="plan"]')?.textContent).toContain('Step 6');
    expect(host.querySelector('[data-work-status-detail="plan"]')?.textContent).toContain('Show less');

    const collapsePlanToggle = host.querySelector<HTMLButtonElement>('[data-work-status-section="plan"] button[aria-expanded]');
    await act(async () => { collapsePlanToggle?.click(); });
    expect(host.querySelector('[data-work-status-detail="plan"]')).toBeNull();
    expect(host.querySelector('[data-work-status-plan-preview]')?.textContent).toContain('Fixing src/main.ts crash');

    const costToggle = host.querySelector<HTMLButtonElement>('[data-work-status-section="cost"] button[aria-expanded]');
    await act(async () => { costToggle?.click(); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(host.querySelector('[data-work-status-detail="cost"]')?.textContent).toContain('$0.42');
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

  test('shows both throughput and elapsed duration in collapsed stats row and expands inline details', async () => {
    const user: UserMessage = { id: 'u1', sessionID: SESSION_ID, role: 'user', time: { created: 1000 } };
    const a1: AssistantMessage = {
      id: 'a1', sessionID: SESSION_ID, role: 'assistant', time: { created: 2000, firstToken: 2500, completed: 4500 },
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

    await renderRows();
    const childStore = getSyncChildStores().ensureChild(DIR, { bootstrap: false });
    await act(async () => {
      childStore.setState((state) => ({
        ...state,
        // SAFETY: minimal session summary fixture in child sync store.
        session: [{ id: SESSION_ID, directory: DIR, title: 'Main', cost: 0.1 } as never],
        sessionStatusReady: true,
        session_status: { [SESSION_ID]: { type: 'idle' } },
        message: { [SESSION_ID]: messages },
        part: parts,
      }));
    });
    await act(async () => { await Promise.resolve(); });

    const statsSection = host.querySelector('[data-work-status-section="stats"]');
    expect(statsSection?.textContent).toContain('~50 tok/s');
    expect(statsSection?.textContent).toContain('·');
    expect(statsSection?.textContent).toContain('3.5s');

    const statsToggle = statsSection?.querySelector<HTMLButtonElement>('button[aria-expanded]');
    await act(async () => { statsToggle?.click(); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(host.querySelector('[data-work-status-detail="stats"]')?.textContent).toContain('87.5%');

    const imagesToggle = host.querySelector<HTMLButtonElement>('[data-work-status-section="images"] button[aria-expanded]');
    await act(async () => { imagesToggle?.click(); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(host.querySelector('[data-work-status-detail="images"] button[aria-label="shot.png"]')).not.toBeNull();

    await act(async () => {
      root.render(
        <TooltipProvider>
          <I18nProvider>
            <WorkStatusStatsDetail shown={stats} elapsedMs={3500} lastReplyCacheHit={87.5} previousTurn />
          </I18nProvider>
        </TooltipProvider>,
      );
    });
    expect(host.querySelector('[data-work-status-detail="stats"]')?.textContent).toContain('87.5%');
    expect(host.querySelector('[data-work-status-detail="stats"]')?.textContent).toContain('Previous turn');
  });

  test('shows generating summary while busy and expands pinned messages inline', async () => {
    const user: UserMessage = { id: 'u-pin', sessionID: SESSION_ID, role: 'user', time: { created: 1000 } };
    await renderRows();
    const childStore = getSyncChildStores().ensureChild(DIR, { bootstrap: false });
    await act(async () => {
      childStore.setState((state) => ({
        ...state,
        // SAFETY: minimal session summary fixture with one pinned message.
        session: [{
          id: SESSION_ID,
          directory: DIR,
          title: 'Main',
          cost: 0.1,
          metadata: { pialo: { context_obligatory_messages: [{ id: 'u-pin', createdAt: 1000, role: 'user' }] } },
        } as never],
        sessionStatusReady: true,
        session_status: { [SESSION_ID]: { type: 'busy' } },
        message: { [SESSION_ID]: [user] },
        part: {
          'u-pin': [{ id: 'p-pin', sessionID: SESSION_ID, messageID: 'u-pin', type: 'text', text: 'Keep this constraint' }],
        },
      }));
    });
    await act(async () => { await Promise.resolve(); });

    expect(host.querySelector('[data-work-status-section="stats"]')?.textContent).toContain('Generating');
    const pinsToggle = host.querySelector<HTMLButtonElement>('[data-work-status-section="pins"] button[aria-expanded]');
    expect(pinsToggle?.getAttribute('aria-expanded')).toBe('false');
    await act(async () => { pinsToggle?.click(); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(host.querySelector('[data-work-status-detail="pins"]')?.textContent).toContain('Keep this constraint');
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

  test('assigns group spacing only at visible group boundaries after reordering', async () => {
    await renderRows({
      itemOrder: ['plan', 'context', 'project', 'branch', 'diff', 'cost', 'images', 'stats', 'agents', 'jobs', 'pins'],
    });
    const childStore = getSyncChildStores().ensureChild(DIR, { bootstrap: false });
    const measuredAssistant: AssistantMessage = {
      id: 'a-ctx', sessionID: SESSION_ID, role: 'assistant', time: { created: 1000, completed: 2000 },
      agent: 'pi', providerID: 'anthropic', modelID: 'claude-sonnet-4', cost: 0.1,
      tokens: { input: 200_000, output: 1_000, reasoning: 0, cache: { read: 0, write: 0 } },
    };
    await act(async () => {
      childStore.setState((state) => ({
        ...state,
        // SAFETY: minimal session summary fixture in child sync store.
        session: [{ id: SESSION_ID, directory: DIR, title: 'Main', cost: 0.1 } as never],
        sessionStatusReady: true,
        session_status: { [SESSION_ID]: { type: 'idle' } },
        message: { [SESSION_ID]: [measuredAssistant] },
        part: {},
      }));
    });
    await act(async () => { await Promise.resolve(); });

    const sections = [...host.querySelectorAll<HTMLElement>('[data-work-status-section]')];
    expect(sections[0]?.getAttribute('data-work-status-section')).toBe('context');
    expect(sections[0]?.getAttribute('data-work-status-group-start')).toBeNull();
    expect(host.querySelector('[data-work-status-section="project"]')?.getAttribute('data-work-status-group-start')).toBe('true');
    expect(host.querySelector('[data-work-status-section="branch"]')?.getAttribute('data-work-status-group-start')).toBeNull();
    expect(host.querySelector('[data-context-meter]')).not.toBeNull();
  });

  test('renders time-split bar in expanded stats when multiple timing segments exist and uses hollow circle for pending plan steps', async () => {
    todoResponses.push({
      snapshot: {
        revision: 1,
        todos: [
          todoItem('Completed step', 'completed', 'Completing step'),
          todoItem('Queued step', 'pending', 'Waiting'),
        ],
      },
    });
    const user: UserMessage = { id: 'u-split', sessionID: SESSION_ID, role: 'user', time: { created: 1000 } };
    const a1: AssistantMessage = {
      id: 'a-split', sessionID: SESSION_ID, role: 'assistant', time: { created: 2000, firstToken: 3000, completed: 5000 },
      agent: 'pi', providerID: 'anthropic', modelID: 'claude-sonnet-4', cost: 0.1,
      tokens: { input: 100, output: 120, reasoning: 0, cache: { read: 700, write: 0 } },
    };
    const stats = getLatestCompletedTurnStats([{ info: user, parts: [] }, { info: a1, parts: [] }]);

    await renderRows();
    const childStore = getSyncChildStores().ensureChild(DIR, { bootstrap: false });
    await act(async () => {
      childStore.setState((state) => ({
        ...state,
        // SAFETY: minimal session summary fixture in child sync store.
        session: [{ id: SESSION_ID, directory: DIR, title: 'Main', cost: 0.1 } as never],
        sessionStatusReady: true,
        session_status: { [SESSION_ID]: { type: 'idle' } },
        message: { [SESSION_ID]: [user, a1] },
        part: {},
      }));
    });
    await act(async () => { await Promise.resolve(); });

    const planPendingIcon = host.querySelector('[data-work-status-detail="plan"] svg use');
    expect(planPendingIcon).not.toBeNull();
    const iconHrefs = [...host.querySelectorAll('[data-work-status-detail="plan"] svg use')].map((el) => el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? '');
    expect(iconHrefs.some((href) => href.includes('circle') && !href.includes('checkbox') && !href.includes('record'))).toBe(true);
    expect(iconHrefs.some((href) => href.includes('time'))).toBe(false);

    await act(async () => {
      root.render(
        <TooltipProvider>
          <I18nProvider>
            <WorkStatusStatsDetail shown={stats} elapsedMs={5000} lastReplyCacheHit={87.5} />
          </I18nProvider>
        </TooltipProvider>,
      );
    });
    expect(host.querySelector('[data-stats-time-split]')).not.toBeNull();
    expect(host.querySelector('[data-time-split-segment="model"]')).not.toBeNull();
    expect(host.querySelector('[data-time-split-segment="wait"]')).not.toBeNull();
    expect(host.querySelector('[data-time-split-segment="gap"]')).not.toBeNull();
  });

  test('previews running subagents when collapsed and expands agents detail inline', async () => {
    usePiSubagentsStore.setState({
      bySession: {
        [SESSION_ID]: {
          subagents: [
            {
              childSessionId: 'pi-run-1',
              executionId: 'exec-1',
              name: 'scout',
              role: 'Explore',
              description: 'Tracing auth middleware',
              status: 'running',
              startedAt: Date.now() - 5000,
            },
            {
              childSessionId: 'pi-done-1',
              executionId: 'exec-2',
              name: 'auditor',
              role: 'Review',
              description: 'Audited retry policy',
              status: 'completed',
              startedAt: Date.now() - 20_000,
              endedAt: Date.now() - 10_000,
              durationMs: 10_000,
            },
          ],
          resources: null,
          loaded: true,
          loading: false,
          error: null,
        },
      },
      order: [SESSION_ID],
    });

    await renderRows();

    const agentsSection = host.querySelector('[data-work-status-section="agents"]');
    expect(agentsSection).not.toBeNull();
    const preview = agentsSection?.querySelector('[data-work-status-agents-preview]');
    expect(preview?.textContent).toContain('scout');
    expect(preview?.textContent).toContain('Tracing auth middleware');
    expect(preview?.textContent).not.toContain('auditor');

    const toggle = agentsSection?.querySelector<HTMLButtonElement>('button[aria-expanded]');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    await act(async () => { toggle?.click(); });
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');

    const detail = agentsSection?.querySelector('[data-work-status-detail="agents"]');
    expect(detail?.textContent).toContain('scout');
    expect(detail?.textContent).toContain('auditor');
    expect(detail?.querySelector('[data-work-status-agents-view-all="true"]')).not.toBeNull();
  });
});
