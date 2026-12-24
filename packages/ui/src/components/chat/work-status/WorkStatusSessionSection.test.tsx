import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { toast } from 'sonner';
import type { HostPiSettings, SessionContextBreakdown } from '@pialo/contracts';

import type { AssistantMessage, Message, Part, Session, SessionStatus } from '@/lib/pi/model';
import { piClient } from '@/lib/pi/client';
import { I18nProvider } from '@/lib/i18n';
import { useConfigStore } from '@/stores/useConfigStore';
import { usePiSettingsStore } from '@/stores/usePiSettingsStore';
import { useUIStore } from '@/stores/useUIStore';
import { SyncProvider } from '@/sync/sync-context';
import { getSyncChildStores } from '@/sync/sync-refs';
import { LeaveWorkStatusContext } from './leaveWorkStatus';
import { PresenceContext } from './presenceContext';
import { WorkStatusTouchContext } from './touchContext';
import { WorkStatusSessionSection } from './WorkStatusSessionSection';

const DIRECTORY = '/repo/app';
const SESSION_ID = 'ses_session_test';

const GLOBAL_NAMES = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'HTMLInputElement',
  'Element',
  'Node',
  'SVGElement',
  'Event',
  'KeyboardEvent',
  'MouseEvent',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'getComputedStyle',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

const defaultPiSettings: HostPiSettings = {
  transport: 'websocket',
  steeringMode: 'all',
  followUpMode: 'one-at-a-time',
  compaction: { enabled: true, reserveTokens: 15_000, keepRecentTokens: 10_000 },
  retry: { enabled: true, maxRetries: 3 },
  modelThinkingLevels: {},
  shellPath: null,
  npmCommand: ['bun'],
  codemodeEnabled: false,
};

interface Harness {
  host: HTMLDivElement;
  root: Root | null;
  dom: Window;
  globals: Map<string, PropertyDescriptor | undefined>;
  reports: Array<[string, boolean]>;
  renders: number;
}

const createHarness = (): Harness => {
  const dom = new Window({ url: 'http://work-status-session.test' });
  const globals = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const values = {
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    HTMLElement: dom.HTMLElement,
    HTMLInputElement: dom.HTMLInputElement,
    Element: dom.Element,
    Node: dom.Node,
    SVGElement: dom.SVGElement,
    Event: dom.Event,
    KeyboardEvent: dom.KeyboardEvent,
    MouseEvent: dom.MouseEvent,
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    },
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
    getComputedStyle: dom.getComputedStyle.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [name, value] of Object.entries(values)) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const host = document.createElement('div');
  document.body.append(host);
  return { host, root: null, dom, globals, reports: [], renders: 0 };
};

const assistantMessage = (
  id: string,
  tokens?: AssistantMessage['tokens'],
  finish?: AssistantMessage['finish'],
): AssistantMessage => ({
  id,
  sessionID: SESSION_ID,
  role: 'assistant',
  time: { created: 10, completed: finish ? 20 : undefined },
  agent: 'build',
  providerID: 'anthropic',
  modelID: 'claude-sonnet-4',
  finish,
  tokens,
});

const makeBreakdown = (overrides: Partial<SessionContextBreakdown> = {}): SessionContextBreakdown => ({
  model: 'anthropic/claude-sonnet-4',
  contextWindow: 100_000,
  usedTokens: 57_000,
  compacted: false,
  measured: true,
  categories: [
    { id: 'messages', kind: 'used', tokens: 34_000 },
    { id: 'skills', kind: 'used', tokens: 7_300 },
    { id: 'system_prompt', kind: 'used', tokens: 6_400 },
    { id: 'mcp_tools', kind: 'used', tokens: 5_600 },
    { id: 'memory_files', kind: 'used', tokens: 2_200 },
    { id: 'system_tools', kind: 'used', tokens: 1_400 },
    { id: 'mcp_instructions', kind: 'used', tokens: 100 },
    { id: 'free_space', kind: 'free', tokens: 43_000 },
    { id: 'mcp_tools_deferred', kind: 'deferred', tokens: 31_100 },
    { id: 'system_tools_deferred', kind: 'deferred', tokens: 7_000 },
  ],
  memoryFiles: [
    { path: `${DIRECTORY}/AGENTS.md`, scope: 'project', tokens: 1_500 },
    { path: '/home/test/.pi/AGENTS.md', scope: 'global', tokens: 700 },
  ],
  mcpTools: [
    {
      name: 'mcp__context7__query-docs',
      serverName: 'context7',
      toolName: 'query-docs',
      exposure: 'direct',
      loaded: true,
      tokens: 3_600,
    },
  ],
  mcpInstructions: [
    { serverName: 'context7', tokens: 100 },
  ],
  skills: [
    { name: 'skill-0', path: `${DIRECTORY}/.agents/skills/skill-0/SKILL.md`, scope: 'project', tokens: 650 },
  ],
  ...overrides,
});

describe('WorkStatusSessionSection', () => {
  let harness: Harness;
  let previousExpanded: ReturnType<typeof useUIStore.getState>['workStatusExpandedSections'];
  let previousOpenContextOverview: ReturnType<typeof useUIStore.getState>['openContextOverview'];
  let previousProviders: ReturnType<typeof useConfigStore.getState>['providers'];
  let previousPiSettings: ReturnType<typeof usePiSettingsStore.getState>['settings'];
  let previousPiStatus: ReturnType<typeof usePiSettingsStore.getState>['status'];
  let spies: Array<{ mockRestore: () => void }> = [];
  let currentBreakdown: SessionContextBreakdown;
  let getBreakdownSpy: ReturnType<typeof spyOn>;
  let compactSpy: ReturnType<typeof spyOn>;
  let toastErrorSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    harness = createHarness();
    previousExpanded = useUIStore.getState().workStatusExpandedSections;
    previousOpenContextOverview = useUIStore.getState().openContextOverview;
    previousProviders = useConfigStore.getState().providers;
    previousPiSettings = usePiSettingsStore.getState().settings;
    previousPiStatus = usePiSettingsStore.getState().status;

    useUIStore.setState({ workStatusExpandedSections: {} });
    usePiSettingsStore.setState({ settings: defaultPiSettings, status: 'ready', saving: false, error: null });
    useConfigStore.setState({
      providers: [
        {
          id: 'anthropic',
          name: 'Anthropic',
          models: [
            {
              id: 'claude-sonnet-4',
              modelID: 'claude-sonnet-4',
              providerID: 'anthropic',
              name: 'Claude Sonnet 4',
              capabilities: { input: ['text', 'image', 'pdf'], output: ['text'], tools: true },
              variants: [],
              limit: { context: 100_000, output: 16_000 },
              enabled: true,
              status: 'active',
              cost: [],
              time: { released: 0 },
            },
          ],
        },
      ],
    });

    currentBreakdown = makeBreakdown();
    getBreakdownSpy = spyOn(piClient, 'getSessionContextBreakdown').mockImplementation(async () => currentBreakdown);
    compactSpy = spyOn(piClient, 'compactSession').mockImplementation(async () => undefined);
    toastErrorSpy = spyOn(toast, 'error').mockImplementation(() => '');

    spies = [
      getBreakdownSpy,
      compactSpy,
      toastErrorSpy,
      spyOn(piClient, 'getPiSettings').mockImplementation(async () => defaultPiSettings),
      spyOn(piClient, 'clearSessionQueue').mockImplementation(async () => ({ steering: [], followUp: [] })),
      spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = input instanceof Request ? input.url : String(input);
        return Response.json(url.includes('/api/fs/home') ? { home: '/home/test' } : {});
      }),
      spyOn(piClient, 'subscribePushes').mockImplementation(() => () => undefined),
      spyOn(piClient, 'subscribeStatus').mockImplementation(() => () => undefined),
    ];
  });

  afterEach(async () => {
    for (const spy of spies) spy.mockRestore();
    if (harness.root) await act(async () => harness.root?.unmount());
    const store = getSyncChildStores().ensureChild(DIRECTORY, { bootstrap: false });
    store.setState((state) => (state.session.length > 0 ? { ...state, session: [] } : state));
    await act(async () => {
      useUIStore.setState({
        workStatusExpandedSections: previousExpanded,
        openContextOverview: previousOpenContextOverview,
      });
      useConfigStore.setState({ providers: previousProviders });
      usePiSettingsStore.setState({ settings: previousPiSettings, status: previousPiStatus });
    });
    await harness.dom.happyDOM.close();
    for (const [name, descriptor] of harness.globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  const render = async (sessionId: string | null = SESSION_ID): Promise<void> => {
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(harness.host);
    harness.root = root;
    await act(async () => {
      root.render(
        <I18nProvider>
          <SyncProvider sdk={{}} directory={DIRECTORY}>
            <PresenceContext.Provider value={(id, present) => { harness.reports.push([id, present]); }}>
              <React.Profiler id="session-section" onRender={() => { harness.renders += 1; }}>
                <WorkStatusSessionSection sessionId={sessionId} directory={DIRECTORY} />
              </React.Profiler>
            </PresenceContext.Provider>
          </SyncProvider>
        </I18nProvider>,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  };

  const setSessionMessages = async (
    messages: Message[],
    parts: Record<string, Part[]>,
    status?: SessionStatus,
  ): Promise<void> => {
    const store = getSyncChildStores().ensureChild(DIRECTORY, { bootstrap: false });
    await act(async () => {
      store.setState((state) => {
        const nextState = {
          ...state,
          message: { ...state.message, [SESSION_ID]: messages },
          part: { ...state.part, ...parts },
        };
        if (status) {
          nextState.sessionStatusReady = true;
          nextState.session_status = { ...state.session_status, [SESSION_ID]: status };
        }
        return nextState;
      });
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  };

  test('renders compact context ring row, open-context action, and omits remaining space and duplicated breakdown tables', async () => {
    const openedOverviews: string[] = [];
    useUIStore.setState({ openContextOverview: (dir) => { openedOverviews.push(dir); } });

    await render();
    await setSessionMessages(
      [assistantMessage('a1', { input: 11_000, output: 1_000, cache: { read: 45_000, write: 0 } }, 'stop')],
      { a1: [] },
    );

    const text = harness.host.textContent ?? '';
    expect(text).toContain('Context');
    expect(text).toContain('57.0%');
    expect(text).toContain('57K / 100K');
    expect(text).not.toContain('43K free');
    expect(text).not.toContain('Cache');

    expect(harness.host.querySelector('[data-session-breakdown]')).toBeNull();
    expect(harness.host.querySelector('[data-session-group]')).toBeNull();
    expect(text).not.toContain('Free space');
    expect(text).not.toContain('MCP tools (deferred)');

    expect(harness.host.querySelectorAll('[data-breakdown-segment]')).toHaveLength(0);
    expect(harness.host.querySelector('[data-context-fill]')).toBeNull();
    expect(harness.host.querySelector('[data-reserve-meter]')).toBeNull();
    const ring = harness.host.querySelector<SVGElement>('[data-context-ring]');
    expect(ring).not.toBeNull();
    const arc = ring?.querySelectorAll('circle')[1];
    expect(Number.parseFloat(arc?.getAttribute('stroke-dashoffset') ?? '')).toBeLessThan(2 * Math.PI * 8);
    expect(harness.host.querySelector('[data-high-water-compact]')).toBeNull();

    const openButtons = harness.host.querySelectorAll<HTMLButtonElement>('button[aria-label="Open context panel"]');
    expect(openButtons).toHaveLength(2);
    await act(async () => { openButtons[0]?.click(); });
    expect(openedOverviews).toEqual([DIRECTORY]);
    expect(harness.reports.at(-1)).toEqual(['session', true]);
  });

  test('shows session cost in the trailing line while omitting free space', async () => {
    const costSession: Session = {
      id: SESSION_ID,
      projectID: 'proj',
      directory: DIRECTORY,
      title: 'Session',
      cost: 0.5,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: { created: 1, updated: 1 },
    };
    getSyncChildStores().ensureChild(DIRECTORY, { bootstrap: false }).setState((state) => ({
      ...state,
      session: [costSession],
    }));

    await render();
    await setSessionMessages(
      [assistantMessage('a1', { input: 11_000, output: 1_000, cache: { read: 45_000, write: 0 } }, 'stop')],
      { a1: [] },
    );

    const text = harness.host.textContent ?? '';
    expect(text).toContain('$0.5');
    expect(text).not.toContain('43K free');
  });

  test('renders compact ring without horizontal meter or breakdown rows and avoids re-renders on text streaming', async () => {
    await render();
    await setSessionMessages(
      [assistantMessage('a1', { input: 59_000, output: 1_000 }, 'stop')],
      { a1: [{ id: 'a1:text:0', sessionID: SESSION_ID, messageID: 'a1', type: 'text', text: 'Checking' }] },
    );

    const text = harness.host.textContent ?? '';
    expect(text).toContain('60.0%');
    expect(text).toContain('60K / 100K');
    expect(text).not.toContain('40K free');
    expect(harness.host.querySelector('[data-context-ring]')).not.toBeNull();
    expect(harness.host.querySelector('[data-context-fill]')).toBeNull();
    expect(harness.host.querySelector('[data-breakdown-segment]')).toBeNull();
    expect(harness.host.querySelector('[data-session-breakdown]')).toBeNull();

    const rendersBeforeStreaming = harness.renders;
    await setSessionMessages(
      [assistantMessage('a1', { input: 59_000, output: 1_000 }, 'stop')],
      { a1: [{ id: 'a1:text:0', sessionID: SESSION_ID, messageID: 'a1', type: 'text', text: 'Checking more streamed output...' }] },
    );
    expect(harness.renders).toBe(rendersBeforeStreaming);
  });

  test('shows high-water compact banner at >= 80%, disables while busy or running compaction, and reports errors', async () => {
    currentBreakdown = makeBreakdown({
      usedTokens: 82_000,
      categories: [
        { id: 'messages', kind: 'used', tokens: 67_000 },
        { id: 'system_prompt', kind: 'used', tokens: 15_000 },
        { id: 'free_space', kind: 'free', tokens: 18_000 },
      ],
    });

    await render();
    await setSessionMessages(
      [assistantMessage('a1', { input: 80_000, output: 2_000 }, 'stop')],
      { a1: [] },
      { type: 'idle' },
    );

    const banner = harness.host.querySelector('[data-high-water-compact]');
    expect(banner).not.toBeNull();
    expect(banner?.textContent).toContain('3K to auto-compaction');

    const compactButton = banner?.querySelector<HTMLButtonElement>('button[aria-label="Compact"]');
    expect(compactButton).not.toBeNull();
    expect(compactButton?.disabled).toBe(false);

    await act(async () => { compactButton?.click(); });
    expect(compactSpy.mock.calls).toEqual([[SESSION_ID, DIRECTORY]]);

    compactSpy.mockRejectedValueOnce(new Error('server unavailable'));
    await act(async () => { compactButton?.click(); });
    expect(toastErrorSpy.mock.calls).toEqual([['Could not compact: server unavailable']]);

    await setSessionMessages(
      [assistantMessage('a1', { input: 80_000, output: 2_000 }, 'stop')],
      { a1: [] },
      { type: 'busy' },
    );
    expect(harness.host.querySelector<HTMLButtonElement>('[data-high-water-compact] button')?.disabled).toBe(true);
  });

  test('aligns rounded 80% / 90% threshold across headline, banner visibility, and error tint', async () => {
    currentBreakdown = makeBreakdown({ usedTokens: 79_600 });
    await render();
    const warningBanner = harness.host.querySelector<HTMLElement>('[data-high-water-compact]');
    expect(warningBanner).not.toBeNull();
    expect(warningBanner?.style.backgroundColor).toBe('var(--status-warning-background)');
    expect(harness.host.textContent).toContain('79.6%');

    currentBreakdown = makeBreakdown({ usedTokens: 89_600 });
    await setSessionMessages(
      [assistantMessage('a1', { input: 87_600, output: 2_000 }, 'stop')],
      { a1: [] },
    );
    const criticalBanner = harness.host.querySelector<HTMLElement>('[data-high-water-compact]');
    expect(criticalBanner?.style.backgroundColor).toBe('var(--status-error-background)');
  });

  test('renders compacted state without high-water banner or reserve bar', async () => {
    currentBreakdown = makeBreakdown({
      compacted: true,
      measured: false,
      usedTokens: 20_000,
      categories: [
        { id: 'skills', kind: 'used', tokens: 7_300 },
        { id: 'system_prompt', kind: 'used', tokens: 6_400 },
      ],
    });

    await render();
    const text = harness.host.textContent ?? '';
    expect(text).toContain('Compacted');
    expect(text).not.toContain('%');
    expect(harness.host.querySelector('[data-high-water-compact]')).toBeNull();
    expect(harness.host.querySelector('[data-reserve-meter]')).toBeNull();
  });

  test('hides session section without context reading and falls back cleanly on RPC error', async () => {
    await render(null);
    expect(getBreakdownSpy).not.toHaveBeenCalled();
    expect(harness.reports.at(-1)).toEqual(['session', false]);
    expect(harness.host.textContent).toBe('');

    await act(async () => {
      harness.root?.unmount();
    });
    harness.root = null;

    getBreakdownSpy.mockRejectedValue(new Error('offline'));
    await render(SESSION_ID);
    expect(harness.reports.at(-1)).toEqual(['session', false]);
    expect(harness.host.textContent).toBe('');

    await setSessionMessages(
      [assistantMessage('a1', { input: 20_000, output: 500 }, 'stop')],
      { a1: [] },
    );

    const text = harness.host.textContent ?? '';
    expect(text).toContain('20.5%');
    expect(text).toContain('20.5K / 100K');
    expect(harness.host.querySelector('[data-session-breakdown]')).toBeNull();
  });

  test('omits desktop open-context triggers in touch mode while keeping high-water compact action', async () => {
    let leaveCalls = 0;
    const openedOverviews: string[] = [];
    useUIStore.setState({ openContextOverview: (dir) => { openedOverviews.push(dir); } });
    currentBreakdown = makeBreakdown({ usedTokens: 84_000 });

    const { createRoot } = await import('react-dom/client');
    const root = createRoot(harness.host);
    harness.root = root;
    await act(async () => {
      root.render(
        <I18nProvider>
          <SyncProvider sdk={{}} directory={DIRECTORY}>
            <LeaveWorkStatusContext.Provider value={() => { leaveCalls += 1; }}>
              <WorkStatusTouchContext.Provider value>
                <PresenceContext.Provider value={(id, present) => { harness.reports.push([id, present]); }}>
                  <WorkStatusSessionSection sessionId={SESSION_ID} directory={DIRECTORY} />
                </PresenceContext.Provider>
              </WorkStatusTouchContext.Provider>
            </LeaveWorkStatusContext.Provider>
          </SyncProvider>
        </I18nProvider>,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    await setSessionMessages(
      [assistantMessage('a1', { input: 82_000, output: 2_000 }, 'stop')],
      { a1: [] },
      { type: 'idle' },
    );

    expect(harness.host.querySelector('button[aria-label="Open context panel"]')).toBeNull();
    expect(openedOverviews).toEqual([]);
    expect(leaveCalls).toBe(0);
    expect(harness.host.textContent).not.toContain('Cache');

    const compactButton = harness.host.querySelector<HTMLButtonElement>('[data-high-water-compact] button[aria-label="Compact"]');
    expect(compactButton).not.toBeNull();
    expect(compactButton?.getAttribute('data-size')).toBe('lg');
    await act(async () => { compactButton?.click(); });
    expect(compactSpy.mock.calls).toEqual([[SESSION_ID, DIRECTORY]]);
  });

  test('refetches after manual compaction completes and on equal-length idle branch switches', async () => {
    await render(SESSION_ID);
    await setSessionMessages(
      [assistantMessage('a1', { input: 55_000, output: 2_000 }, 'stop')],
      { a1: [] },
    );

    const callsBeforeCompact = getBreakdownSpy.mock.calls.length;

    await setSessionMessages(
      [
        assistantMessage('a1', { input: 55_000, output: 2_000 }, 'stop'),
        {
          id: 'cmp_1',
          sessionID: SESSION_ID,
          role: 'compaction',
          time: { created: 30 },
          status: 'running',
          reason: 'manual',
          summary: '',
        },
      ],
      { a1: [] },
    );
    expect(getBreakdownSpy.mock.calls.length).toBe(callsBeforeCompact);

    currentBreakdown = makeBreakdown({
      compacted: true,
      measured: false,
      usedTokens: 15_900,
      categories: [
        { id: 'skills', kind: 'used', tokens: 7_300 },
        { id: 'system_prompt', kind: 'used', tokens: 6_400 },
      ],
    });

    await setSessionMessages(
      [
        assistantMessage('a1', { input: 55_000, output: 2_000 }, 'stop'),
        {
          id: 'cmp_1',
          sessionID: SESSION_ID,
          role: 'compaction',
          time: { created: 30 },
          status: 'completed',
          reason: 'manual',
          summary: 'Compacted summary',
        },
      ],
      { a1: [] },
    );

    expect(getBreakdownSpy.mock.calls.length).toBe(callsBeforeCompact + 1);
    expect(harness.host.textContent).toContain('Compacted');

    currentBreakdown = makeBreakdown({ usedTokens: 42_000 });
    await setSessionMessages(
      [
        assistantMessage('a2', { input: 40_000, output: 2_000 }, 'stop'),
        assistantMessage('a3', { input: 40_000, output: 2_000 }, 'stop'),
      ],
      { a2: [], a3: [] },
    );
    expect(getBreakdownSpy.mock.calls.length).toBe(callsBeforeCompact + 2);
  });
});
