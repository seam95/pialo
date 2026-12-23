import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PermissionRequest, Session } from '@/lib/pi/model';
import type { WireSubagentSummary } from '@pialo/contracts';

import { TooltipProvider } from '@/components/ui/tooltip';
import { I18nProvider } from '@/lib/i18n';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { usePiSubagentsStore } from '@/stores/usePiSubagentsStore';
import { useSessionDisplayStore } from '@/stores/useSessionDisplayStore';
import { useUIStore } from '@/stores/useUIStore';
import { ChildStoreManager } from '@/sync/child-store';
import { SessionMessageLoader } from '@/sync/session-message-loader';
import { SyncContext, SyncRuntimeContext, type SyncRuntime } from '@/sync/sync-runtime-context';
import { PresenceContext } from './presenceContext';
import { WorkStatusSubagentsSection } from './WorkStatusSubagentsSection';

const ROOT_ID = 'ses_root';
const DIR = '/project';

const makeSession = (id: string, title: string, parentID?: string): Session => ({
  id,
  projectID: 'proj',
  directory: DIR,
  title,
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
  parentID,
});

const makePiSubagent = (id: string, description: string, status: WireSubagentSummary['status']): WireSubagentSummary => ({
  childSessionId: id,
  role: 'Explore',
  description,
  status,
  startedAt: 1,
});

const makePermission = (sessionID: string): PermissionRequest => ({
  id: `perm_${sessionID}`,
  sessionID,
  permission: 'bash',
  patterns: [],
  metadata: {},
  always: [],
  resources: [],
  action: 'bash',
});

const makeRuntime = (childStores: ChildStoreManager): SyncRuntime => ({
  childStores,
  messageLoader: new SessionMessageLoader(childStores, {
    sdk: { getSessionMessages: async () => ({ items: [], cursor: {} }) },
    runtimeKey: 'test-runtime',
  }),
  runtimeKey: 'test-runtime',
  sdk: {},
  currentDirectory: { get: () => DIR, subscribe: () => () => undefined },
});

const GLOBAL_NAMES = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'Element',
  'Node',
  'Event',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

describe('WorkStatusSubagentsSection', () => {
  let dom: Window;
  let host: HTMLDivElement;
  let root: Root;
  let globals: Map<string, PropertyDescriptor | undefined>;
  let childStores: ChildStoreManager;
  let dirStore: ReturnType<ChildStoreManager['ensureChild']>;
  let previousExpanded: ReturnType<typeof useUIStore.getState>['workStatusExpandedSections'];
  let previousMobile: boolean;
  let previousPiBySession: ReturnType<typeof usePiSubagentsStore.getState>['bySession'];
  let previousPiOrder: ReturnType<typeof usePiSubagentsStore.getState>['order'];
  let previousPiRuntimeKey: string;
  let previousGlobalSessions: ReturnType<typeof useGlobalSessionsStore.getState>;

  beforeEach(() => {
    dom = new Window({ url: 'http://subagents.test' });
    globals = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    Object.assign(globalThis, {
      window: dom,
      document: dom.document,
      navigator: dom.navigator,
      HTMLElement: dom.HTMLElement,
      Element: dom.Element,
      Node: dom.Node,
      Event: dom.Event,
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);

    previousExpanded = useUIStore.getState().workStatusExpandedSections;
    previousMobile = useUIStore.getState().isMobile;
    const piState = usePiSubagentsStore.getState();
    previousPiBySession = piState.bySession;
    previousPiOrder = piState.order;
    previousPiRuntimeKey = piState.runtimeKey;
    previousGlobalSessions = useGlobalSessionsStore.getState();

    useUIStore.setState({ workStatusExpandedSections: {}, isMobile: false });
    usePiSubagentsStore.setState({
      runtimeKey: getRuntimeKey(),
      bySession: {
        [ROOT_ID]: { subagents: [], resources: null, loaded: true, loading: false, error: null },
      },
      order: [ROOT_ID],
    });
    useGlobalSessionsStore.getState().resetForRuntimeSwitch();

    childStores = new ChildStoreManager();
    dirStore = childStores.ensureChild(DIR, { bootstrap: false });
    dirStore.setState((state) => ({ ...state, session: [makeSession(ROOT_ID, 'Root')] }));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    await act(async () => useUIStore.setState({ workStatusExpandedSections: previousExpanded, isMobile: previousMobile }));
    usePiSubagentsStore.setState({
      runtimeKey: previousPiRuntimeKey,
      bySession: previousPiBySession,
      order: previousPiOrder,
    });
    useGlobalSessionsStore.setState({
      entityById: previousGlobalSessions.entityById,
      structure: previousGlobalSessions.structure,
    });
    await dom.happyDOM.close();
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  const renderSection = async (): Promise<void> => {
    const runtime = makeRuntime(childStores);
    await act(async () => {
      root.render(
        <I18nProvider>
          <TooltipProvider>
            <SyncRuntimeContext.Provider value={runtime}>
              <SyncContext.Provider value={{ ...runtime, directory: DIR }}>
                <PresenceContext.Provider value={() => undefined}>
                  <WorkStatusSubagentsSection sessionId={ROOT_ID} directory={DIR} />
                </PresenceContext.Provider>
              </SyncContext.Provider>
            </SyncRuntimeContext.Provider>
          </TooltipProvider>
        </I18nProvider>,
      );
    });
  };

  test('stays collapsed when subagents first appear and opens only when toggled', async () => {
    await renderSection();
    expect(host.querySelector('section')).toBeNull();

    await act(async () => {
      usePiSubagentsStore.setState({
        bySession: {
          [ROOT_ID]: {
            subagents: [makePiSubagent('pi_1', 'Scan modules', 'completed')],
            resources: null,
            loaded: true,
            loading: false,
            error: null,
          },
        },
      });
    });

    const toggle = host.querySelector<HTMLButtonElement>('button[aria-expanded]');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(useUIStore.getState().workStatusExpandedSections.subagents).toBeUndefined();
    expect(host.textContent).not.toContain('Scan modules');
    expect(host.textContent).toContain('1');
    expect(host.querySelector('[data-progress-glyph]')).toBeNull();
    expect(host.querySelector('use[href="#tr-robot-2"]')).toBeNull();

    await act(async () => toggle?.click());
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    expect(useUIStore.getState().workStatusExpandedSections.subagents).toBe(true);
    expect(host.textContent).toContain('Scan modules');
  });

  test('places compact duration and tokens on the second line and omits duplicate completed text', async () => {
    await act(async () => {
      useUIStore.setState({ workStatusExpandedSections: { subagents: true } });
      usePiSubagentsStore.setState({
        bySession: {
          [ROOT_ID]: {
            subagents: [{
              ...makePiSubagent('pi_done', 'Review work-status subagents UI diff', 'completed'),
              durationMs: 466_000,
              tokens: 727_000,
            }],
            resources: null,
            loaded: true,
            loading: false,
            error: null,
          },
        },
      });
    });

    await renderSection();

    const text = host.textContent ?? '';
    expect(text).toContain('Review work-status subagents UI diff');
    expect(text).toContain('7m 46s · 727.0K');
    expect(text).not.toContain('Completed');
    const titleSpan = host.querySelector('.tr-title-rest');
    const firstLine = titleSpan?.closest('[class*="items-center"]');
    expect(firstLine?.textContent).toBe('Review work-status subagents UI diff');
  });

  test('shows a static subagent mark by default and switches to ProgressGlyph when animated indicators are enabled', async () => {
    await act(async () => {
      usePiSubagentsStore.setState({
        bySession: {
          [ROOT_ID]: {
            subagents: [makePiSubagent('pi_run', 'Running scan', 'running')],
            resources: null,
            loaded: true,
            loading: false,
            error: null,
          },
        },
      });
      dirStore.setState((state) => ({
        ...state,
        session: [
          makeSession(ROOT_ID, 'Root'),
          makeSession('child_blocked', 'Needs approval', ROOT_ID),
          makeSession('child_done', 'Already finished', ROOT_ID),
        ],
        permission: {
          child_blocked: [makePermission('child_blocked')],
        },
        session_status: {
          child_done: { type: 'idle' },
        },
      }));
    });

    await renderSection();

    const toggle = host.querySelector<HTMLButtonElement>('button[aria-expanded]');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('[data-progress-glyph]')).toBeNull();
    expect(host.querySelector('use[href="#tr-robot-2"]')).not.toBeNull();
    await act(async () => useSessionDisplayStore.setState({ animatedActivityIndicators: true }));
    expect(host.querySelector('[data-progress-glyph="subagent"]')).not.toBeNull();
    await act(async () => useSessionDisplayStore.setState({ animatedActivityIndicators: false }));
    expect(host.querySelector('[aria-label="1 of 3 running"]')).not.toBeNull();
    expect(toggle?.textContent).toContain('1/3');
    expect(host.textContent).toContain('Needs approval');
    expect(host.textContent).not.toContain('Running scan');
    expect(host.textContent).not.toContain('Already finished');
  });

  test('keeps live rows visible and folds older finished rows past two with matching chevron direction', async () => {
    await act(async () => {
      useUIStore.setState({ workStatusExpandedSections: { subagents: true } });
      usePiSubagentsStore.setState({
        bySession: {
          [ROOT_ID]: {
            subagents: [
              makePiSubagent('pi_done_1', 'Done one', 'completed'),
              makePiSubagent('pi_done_2', 'Done two', 'completed'),
              makePiSubagent('pi_done_3', 'Done three', 'completed'),
              makePiSubagent('pi_done_4', 'Done four', 'failed'),
              makePiSubagent('pi_run', 'Live worker', 'running'),
            ],
            resources: null,
            loaded: true,
            loading: false,
            error: null,
          },
        },
      });
    });

    await renderSection();

    expect(host.textContent).toContain('Live worker');
    expect(host.textContent).toContain('Done one');
    expect(host.textContent).toContain('Done two');
    expect(host.textContent).not.toContain('Done three');
    expect(host.textContent).not.toContain('Done four');
    expect(host.textContent).toContain('2 earlier');

    const foldButton = Array.from(host.querySelectorAll<HTMLButtonElement>('button[aria-expanded]'))
      .find((button) => button.getAttribute('aria-expanded') === 'false');
    if (!foldButton) throw new Error('Fold button did not render');
    const foldRow = foldButton.closest('div');
    expect(foldRow?.querySelector('use')?.getAttribute('href') ?? '').toContain('arrow-down-s');

    await act(async () => foldButton.click());
    expect(host.textContent).toContain('Done three');
    expect(host.textContent).toContain('Done four');
    expect(host.textContent).toContain('Show less');
    expect(foldRow?.querySelector('use')?.getAttribute('href') ?? '').toContain('arrow-up-s');
  });
});
