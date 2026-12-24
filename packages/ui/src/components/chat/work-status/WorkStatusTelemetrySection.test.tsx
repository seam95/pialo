import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { AssistantMessage, Message, Part, UserMessage } from '@/lib/pi/model';
import { I18nProvider } from '@/lib/i18n';
import { useUIStore } from '@/stores/useUIStore';
import { SyncProvider } from '@/sync/sync-context';
import { getSyncChildStores } from '@/sync/sync-refs';
import { useSessionActivityTimingStore } from '@/sync/session-activity-timing';
import { PresenceContext } from './presenceContext';
import { WorkStatusTouchContext } from './touchContext';
import { WorkStatusTelemetrySection } from './WorkStatusTelemetrySection';

const DIRECTORY = '/repo/telemetry';
const SESSION_ID = 'ses_telemetry_test';
const originalNow = Date.now;

const GLOBAL_NAMES = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'Element',
  'Node',
  'SVGElement',
  'Event',
  'getComputedStyle',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

interface Harness {
  host: HTMLDivElement;
  root: Root | null;
  dom: Window;
  globals: Map<string, PropertyDescriptor | undefined>;
  renders: number;
}

const createHarness = (): Harness => {
  const dom = new Window({ url: 'http://work-status-telemetry.test' });
  const globals = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const values = {
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    HTMLElement: dom.HTMLElement,
    Element: dom.Element,
    Node: dom.Node,
    SVGElement: dom.SVGElement,
    Event: dom.Event,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [name, value] of Object.entries(values)) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const host = document.createElement('div');
  document.body.append(host);
  return { host, root: null, dom, globals, renders: 0 };
};

const userMessage = (overrides: Partial<UserMessage> = {}): UserMessage => ({
  id: 'u1',
  sessionID: SESSION_ID,
  role: 'user',
  time: { created: 1000 },
  ...overrides,
});

const assistantMessage = (
  id: string,
  overrides: Partial<AssistantMessage> = {},
): AssistantMessage => ({
  id,
  sessionID: SESSION_ID,
  role: 'assistant',
  time: { created: 1000, completed: 5000 },
  agent: 'pi',
  providerID: 'anthropic',
  modelID: 'claude-sonnet-4',
  cost: 0.02,
  tokens: { input: 24_700, output: 10_000, reasoning: 4_000, cache: { read: 20_000, write: 0 } },
  ...overrides,
});

const toolPart = (messageID: string, callID: string, reportedDurationMs: number, start: number, end: number): Part => ({
  id: callID,
  sessionID: SESSION_ID,
  messageID,
  type: 'tool',
  tool: 'bash',
  callID,
  reportedDurationMs,
  state: { status: 'completed', input: {}, output: '', metadata: {}, time: { start, end } },
});

describe('WorkStatusTelemetrySection', () => {
  let harness: Harness;
  let previousExpanded: ReturnType<typeof useUIStore.getState>['workStatusExpandedSections'];
  let previousStartedAt: ReadonlyMap<string, number>;
  let previousSettledMs: ReadonlyMap<string, number>;
  let fetchSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    harness = createHarness();
    previousExpanded = useUIStore.getState().workStatusExpandedSections;
    useUIStore.setState({ workStatusExpandedSections: {} });
    previousStartedAt = useSessionActivityTimingStore.getState().startedAt;
    previousSettledMs = useSessionActivityTimingStore.getState().settledMs;
    useSessionActivityTimingStore.setState({ startedAt: new Map(), settledMs: new Map() });
    Date.now = originalNow;
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ home: '/home/test' }));
  });

  afterEach(async () => {
    fetchSpy.mockRestore();
    Date.now = originalNow;
    if (harness.root) await act(async () => harness.root?.unmount());
    await act(async () => {
      useUIStore.setState({ workStatusExpandedSections: previousExpanded });
      useSessionActivityTimingStore.setState({ startedAt: previousStartedAt, settledMs: previousSettledMs });
    });
    await harness.dom.happyDOM.close();
    for (const [name, descriptor] of harness.globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  const seedStore = async (
    messages: Message[],
    parts: Record<string, Part[]>,
    status: 'idle' | 'busy' | 'retry' = 'idle',
  ): Promise<void> => {
    const store = getSyncChildStores().ensureChild(DIRECTORY, { bootstrap: false });
    const sessionStatus = status === 'retry'
      ? { type: 'retry' as const, attempt: 1, message: 'retry', next: 10000 }
      : { type: status };
    await act(async () => {
      store.setState((state) => ({
        ...state,
        sessionStatusReady: true,
        session_status: { ...state.session_status, [SESSION_ID]: sessionStatus },
        message: { ...state.message, [SESSION_ID]: messages },
        part: { ...parts },
      }));
    });
    await act(async () => {
      await Promise.resolve();
    });
  };

  const updateParts = async (parts: Record<string, Part[]>): Promise<void> => {
    const store = getSyncChildStores().ensureChild(DIRECTORY, { bootstrap: false });
    await act(async () => {
      store.setState((state) => ({ ...state, part: { ...parts } }));
    });
    await act(async () => {
      await Promise.resolve();
    });
  };

  const render = async (): Promise<void> => {
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(harness.host);
    harness.root = root;
    await act(async () => {
      root.render(
        <I18nProvider>
          <SyncProvider sdk={{}} directory={DIRECTORY}>
            <PresenceContext.Provider value={() => undefined}>
              <React.Profiler id="telemetry-section" onRender={() => { harness.renders += 1; }}>
                <WorkStatusTelemetrySection sessionId={SESSION_ID} directory={DIRECTORY} />
              </React.Profiler>
            </PresenceContext.Provider>
          </SyncProvider>
        </I18nProvider>,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });
  };

  const rowTexts = (): string[] => [...harness.host.querySelectorAll('[data-work-status-section="telemetry"] [tabindex="0"]')]
    .map((node) => node.textContent ?? '');

  const heading = () => harness.host.querySelector('[data-work-status-heading]');

  const seedNineRowTurn = async (status: 'idle' | 'busy' | 'retry' = 'idle') => {
    const messages: Message[] = [
      userMessage(),
      assistantMessage('a1', {
        time: { created: 2000, firstToken: 3000, responseCompleted: 8000 },
        tokens: { input: 800, output: 400, reasoning: 100, cache: { read: 0, write: 0 } },
      }),
      assistantMessage('a2', {
        time: { created: 11000, firstToken: 12000, completed: 16000 },
        tokens: { input: 100, output: 100, reasoning: 0, cache: { read: 700, write: 0 } },
      }),
    ];
    const parts = {
      a1: [
        { id: 'r1', sessionID: SESSION_ID, messageID: 'a1', type: 'reasoning', text: 'r'.repeat(100), time: { start: 3000 } },
        toolPart('a1', 't1', 2000, 8000, 10000),
      ],
      a2: [{ id: 'txt2', sessionID: SESSION_ID, messageID: 'a2', type: 'text', text: 'Done', time: { start: 12000, end: 16000 } }],
    } satisfies Record<string, Part[]>;
    await seedStore(messages, parts, status);
    return { messages, parts };
  };

  test('defaults to collapsed with response speed and elapsed, and expands to nine ordered rows', async () => {
    await render();
    await seedNineRowTurn();

    const toggle = harness.host.querySelector<HTMLButtonElement>('button[aria-expanded]');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(heading()?.textContent).toContain('~56 tok/s · 15.0s');
    expect(harness.host.textContent).not.toContain('Whole turn');
    expect(rowTexts()).toEqual([]);

    await act(async () => { toggle?.click(); });
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    expect(heading()?.textContent).toContain('~56 tok/s · 15.0s');
    expect(rowTexts()).toEqual([
      'Response~56 tok/s',
      'Whole turn~45 tok/s',
      'Elapsed15.0s',
      'Model time11.0s',
      'Tool time2.0s',
      'Average first output1.0s',
      'Steps2',
      'Tokens1.6K ↑ · 500 ↓',
      'Cache hitLast 87.5% · Turn 43.8%',
    ]);

    const text = harness.host.textContent ?? '';
    for (const removed of ['Average TTFT', 'Cost', '\u2014', '· ·']) {
      expect(text).not.toContain(removed);
    }

    await act(async () => { toggle?.click(); });
    expect(rowTexts()).toEqual([]);
    expect(heading()?.textContent).toContain('~56 tok/s · 15.0s');
    expect(useUIStore.getState().workStatusExpandedSections.telemetry).toBe(false);

    await act(async () => {
      useUIStore.setState({ workStatusExpandedSections: { telemetry: true } });
    });
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    expect(heading()?.textContent).toContain('~56 tok/s · 15.0s');
    expect(rowTexts()).toHaveLength(9);
  });

  test('labels a trailing unanswered prompt as the previous turn and hides unavailable rows', async () => {
    await act(async () => {
      useUIStore.setState({ workStatusExpandedSections: { telemetry: true } });
    });
    await render();
    const { messages, parts } = await seedNineRowTurn();
    await seedStore([...messages, userMessage({ id: 'u2', time: { created: 17000 } })], parts);
    expect(heading()?.textContent).toContain('Previous turn · ~56 tok/s · 15.0s');
    expect(rowTexts()).toHaveLength(9);

    await seedStore([
      userMessage(),
      assistantMessage('a1', { time: { created: 1000, completed: 5000 }, tokens: undefined }),
    ], { a1: [] });
    expect(heading()?.textContent).toContain('Turn stats4.0s');
    expect(heading()?.textContent?.startsWith('·')).toBe(false);
    expect(rowTexts()).toEqual(['Elapsed4.0s', 'Model time4.0s', 'Tool time0.0s', 'Steps1']);
    expect(harness.host.textContent).not.toContain('\u2014');
    expect(harness.host.textContent).not.toContain('Cost');
  });

  test('uses completed running steps with live elapsed, then matches settled rates', async () => {
    Date.now = () => 17000;
    useSessionActivityTimingStore.setState({ startedAt: new Map([[SESSION_ID, 5000]]), settledMs: new Map() });
    await act(async () => {
      useUIStore.setState({ workStatusExpandedSections: { telemetry: true } });
    });
    await render();
    const messages: Message[] = [
      userMessage(),
      assistantMessage('a1', {
        time: { created: 1000, firstToken: 2000, completed: 5000 },
        tokens: { input: 100, output: 400, reasoning: 0, cache: { read: 0, write: 0 } },
      }),
    ];
    await seedStore(messages, { a1: [] }, 'busy');

    expect(heading()?.textContent).toContain('~133 tok/s · 12.0s');
    expect(rowTexts()).toEqual([
      'Response~133 tok/s',
      'Whole turn~100 tok/s',
      'Elapsed12.0s',
      'Model time4.0s',
      'Tool time0.0s',
      'Average first output1.0s',
      'Steps1',
      'Tokens100 ↑ · 400 ↓',
      'Cache hitLast 0.0% · Turn 0.0%',
    ]);

    await seedStore(messages, { a1: [] }, 'retry');
    expect(heading()?.textContent).toContain('~133 tok/s · 12.0s');
    expect(rowTexts()[0]).toBe('Response~133 tok/s');
    expect(rowTexts()[1]).toBe('Whole turn~100 tok/s');

    await seedStore(messages, { a1: [] }, 'idle');
    expect(heading()?.textContent).toContain('~133 tok/s · 4.0s');
    expect(rowTexts()).toEqual([
      'Response~133 tok/s',
      'Whole turn~100 tok/s',
      'Elapsed4.0s',
      'Model time4.0s',
      'Tool time0.0s',
      'Average first output1.0s',
      'Steps1',
      'Tokens100 ↑ · 400 ↓',
      'Cache hitLast 0.0% · Turn 0.0%',
    ]);
  });

  test('shows generating before the first completed step and adds elapsed from a known start', async () => {
    Date.now = () => 17000;
    await act(async () => {
      useUIStore.setState({ workStatusExpandedSections: { telemetry: true } });
    });
    await render();
    await seedStore([
      userMessage(),
      assistantMessage('a1', { time: { created: 1000 }, tokens: undefined }),
    ], { a1: [] }, 'busy');

    expect(heading()?.textContent).toContain('Generating');
    expect(rowTexts()).toEqual([]);
    expect(harness.host.textContent).not.toContain('\u2014');

    await act(async () => {
      useSessionActivityTimingStore.setState({ startedAt: new Map([[SESSION_ID, 15000]]), settledMs: new Map() });
    });
    expect(heading()?.textContent).toContain('Generating · 2.0s');
    expect(rowTexts()).toEqual(['Elapsed2.0s']);
  });

  test('streaming active-step parts do not rerender, and late tool parts refresh at the next message boundary', async () => {
    await act(async () => {
      useUIStore.setState({ workStatusExpandedSections: { telemetry: true } });
    });
    await render();
    const user = userMessage();
    const done = assistantMessage('a1', {
      time: { created: 1000, firstToken: 1500, responseCompleted: 3000 },
      tokens: { input: 100, output: 200, reasoning: 0, cache: { read: 0, write: 0 } },
    });
    const active = assistantMessage('a2', { time: { created: 4000 }, tokens: undefined });
    await seedStore(
      [user, done, active],
      { a1: [toolPart('a1', 't1', 500, 3000, 3500)], a2: [{ id: 'stream', sessionID: SESSION_ID, messageID: 'a2', type: 'text', text: 'Hi' }] },
      'busy',
    );
    expect(rowTexts()).toContain('Tool time0.5s');
    const renders = harness.renders;

    await updateParts({
      a1: [toolPart('a1', 't1', 700, 3000, 3500)],
      a2: [{ id: 'stream', sessionID: SESSION_ID, messageID: 'a2', type: 'text', text: 'Hi there' }],
    });
    expect(harness.renders).toBe(renders);
    expect(rowTexts()).toContain('Tool time0.5s');

    const completed = assistantMessage('a2', {
      time: { created: 4000, firstToken: 4200, completed: 6000 },
      tokens: { input: 100, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
    });
    const next = assistantMessage('a3', { time: { created: 7000 }, tokens: undefined });
    await seedStore(
      [user, done, completed, next],
      { a1: [toolPart('a1', 't1', 700, 3000, 3500)], a2: [], a3: [] },
      'busy',
    );
    expect(harness.renders).toBeGreaterThan(renders);
    expect(rowTexts()).toContain('Tool time0.7s');
    expect(rowTexts()).toContain('Steps2');

    const rendersAtBoundary = harness.renders;
    await updateParts({
      a1: [toolPart('a1', 't1', 700, 3000, 3500)],
      a2: [],
      a3: [{ id: 'stream3', sessionID: SESSION_ID, messageID: 'a3', type: 'text', text: 'More' }],
    });
    expect(harness.renders).toBe(rendersAtBoundary);
  });

  test('shows tool time only when the measured batch range reads as one value', async () => {
    await act(async () => {
      useUIStore.setState({ workStatusExpandedSections: { telemetry: true } });
    });
    await render();
    const messages: Message[] = [
      userMessage({ time: { created: 0 } }),
      assistantMessage('a1', {
        time: { created: 1000, responseCompleted: 5000 },
        tokens: { input: 100, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
      }),
      assistantMessage('a2', {
        time: { created: 6000, completed: 7000 },
        tokens: { input: 100, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
      }),
    ];

    await seedStore(messages, {
      a1: [toolPart('a1', 't1', 1000, 5000, 6000), toolPart('a1', 't2', 900, 5000, 6000)],
      a2: [],
    });
    expect(rowTexts().some((row) => row.startsWith('Tool time'))).toBe(false);

    await seedStore(messages, {
      a1: [toolPart('a1', 't1', 472936, 5000, 6000), toolPart('a1', 't2', 288, 5000, 6000)],
      a2: [],
    });
    expect(rowTexts()).toContain('Tool time7m 53s');

    await seedStore(messages, {
      a1: [toolPart('a1', 't1', 59960, 5000, 6000), toolPart('a1', 't2', 80, 5000, 6000)],
      a2: [],
    });
    expect(rowTexts()).toContain('Tool time1m 0s');
  });

  test('displays both speeds when provider omits reasoning breakdown', async () => {
    await act(async () => {
      useUIStore.setState({ workStatusExpandedSections: { telemetry: true } });
    });
    await render();
    await seedStore([
      userMessage(),
      assistantMessage('a1', {
        time: { created: 1000, firstToken: 2000, completed: 5000 },
        tokens: { input: 1_500, output: 300, cache: { read: 0, write: 0 } },
      }),
    ], { a1: [] });
    expect(rowTexts()).toEqual([
      'Response~100 tok/s',
      'Whole turn~75 tok/s',
      'Elapsed4.0s',
      'Model time4.0s',
      'Tool time0.0s',
      'Average first output1.0s',
      'Steps1',
      'Tokens1.5K ↑ · 300 ↓',
      'Cache hitLast 0.0% · Turn 0.0%',
    ]);
  });

  test('shows only the recent cache hit when the latest step reports no tokens', async () => {
    await act(async () => {
      useUIStore.setState({ workStatusExpandedSections: { telemetry: true } });
    });
    await render();
    await seedStore([
      userMessage(),
      assistantMessage('a1', {
        time: { created: 2000, firstToken: 3000, completed: 4000 },
        tokens: { input: 100, output: 100, reasoning: 0, cache: { read: 700, write: 0 } },
      }),
      assistantMessage('a2', {
        time: { created: 5000, completed: 6000 },
        tokens: undefined,
      }),
    ], { a1: [], a2: [] });

    expect(rowTexts().find((row) => row.startsWith('Cache hit'))).toBe('Cache hitLast 87.5%');
  });

  test('shows only the turn cache hit after a completed compaction', async () => {
    await act(async () => {
      useUIStore.setState({ workStatusExpandedSections: { telemetry: true } });
    });
    await render();
    await seedStore([
      userMessage(),
      assistantMessage('a1', {
        time: { created: 2000, firstToken: 3000, completed: 4000 },
        tokens: { input: 100, output: 100, reasoning: 0, cache: { read: 700, write: 0 } },
      }),
      {
        id: 'cmp_1',
        sessionID: SESSION_ID,
        role: 'compaction',
        time: { created: 5000 },
        status: 'completed',
        reason: 'manual',
        summary: 'Compacted',
      },
    ], { a1: [] });

    expect(rowTexts().find((row) => row.startsWith('Cache hit'))).toBe('Cache hitTurn 87.5%');
  });

  test('reads the recent cache hit from the reverted transcript', async () => {
    await act(async () => {
      useUIStore.setState({ workStatusExpandedSections: { telemetry: true } });
    });
    await render();
    const messages: Message[] = [
      userMessage(),
      assistantMessage('a1', {
        time: { created: 2000, firstToken: 3000, completed: 4000 },
        tokens: { input: 800, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
      }),
      userMessage({ id: 'u2', time: { created: 5000 } }),
      assistantMessage('a2', {
        time: { created: 6000, firstToken: 6500, completed: 7000 },
        tokens: { input: 100, output: 100, reasoning: 0, cache: { read: 700, write: 0 } },
      }),
    ];
    const store = getSyncChildStores().ensureChild(DIRECTORY, { bootstrap: false });
    await act(async () => {
      store.setState((state) => ({
        ...state,
        session: [{
          id: SESSION_ID,
          projectID: 'project',
          directory: DIRECTORY,
          title: 'Session',
          cost: 0,
          tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          time: { created: 1, updated: 1 },
          revert: { messageID: 'u2' },
        }],
      }));
    });
    await seedStore(messages, { a1: [], a2: [] });

    expect(rowTexts().find((row) => row.startsWith('Cache hit'))).toBe('Cache hitLast 0.0% · Turn 0.0%');
  });

  test('does not render an empty touch card before any turn completes', async () => {
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(harness.host);
    harness.root = root;
    await act(async () => {
      root.render(
        <I18nProvider>
          <SyncProvider sdk={{}} directory={DIRECTORY}>
            <WorkStatusTouchContext.Provider value>
              <PresenceContext.Provider value={() => undefined}>
                <WorkStatusTelemetrySection sessionId={SESSION_ID} directory={DIRECTORY} />
              </PresenceContext.Provider>
            </WorkStatusTouchContext.Provider>
          </SyncProvider>
        </I18nProvider>,
      );
    });

    expect(harness.host.textContent).toContain('Turn stats');
    expect(harness.host.querySelector('[class*="rounded-xl"]')).toBeNull();
  });
});
