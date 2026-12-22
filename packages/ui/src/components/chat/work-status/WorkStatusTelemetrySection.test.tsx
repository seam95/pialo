import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { AssistantMessage, Message, Part, UserMessage } from '@/lib/pi/model';
import { I18nProvider } from '@/lib/i18n';
import { useUIStore } from '@/stores/useUIStore';
import { SyncProvider } from '@/sync/sync-context';
import { getSyncChildStores } from '@/sync/sync-refs';
import { PresenceContext } from './presenceContext';
import { WorkStatusTouchContext } from './touchContext';
import { WorkStatusTelemetrySection } from './WorkStatusTelemetrySection';

const DIRECTORY = '/repo/telemetry';
const SESSION_ID = 'ses_telemetry_test';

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
  return { host, root: null, dom, globals };
};

const userMessage = (): UserMessage => ({
  id: 'u1',
  sessionID: SESSION_ID,
  role: 'user',
  time: { created: 1000 },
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

describe('WorkStatusTelemetrySection', () => {
  let harness: Harness;
  let previousExpanded: ReturnType<typeof useUIStore.getState>['workStatusExpandedSections'];
  let fetchSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    harness = createHarness();
    previousExpanded = useUIStore.getState().workStatusExpandedSections;
    useUIStore.setState({ workStatusExpandedSections: {} });
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ home: '/home/test' }));
  });

  afterEach(async () => {
    fetchSpy.mockRestore();
    if (harness.root) await act(async () => harness.root?.unmount());
    await act(async () => {
      useUIStore.setState({ workStatusExpandedSections: previousExpanded });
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
    status: 'idle' | 'busy' = 'idle',
  ): Promise<void> => {
    const store = getSyncChildStores().ensureChild(DIRECTORY, { bootstrap: false });
    await act(async () => {
      store.setState((state) => ({
        ...state,
        sessionStatusReady: true,
        session_status: { ...state.session_status, [SESSION_ID]: { type: status } },
        message: { ...state.message, [SESSION_ID]: messages },
        part: { ...state.part, ...parts },
      }));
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
              <WorkStatusTelemetrySection sessionId={SESSION_ID} directory={DIRECTORY} />
            </PresenceContext.Provider>
          </SyncProvider>
        </I18nProvider>,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });
  };

  test('defaults to collapsed with elapsed, TTFT and generation speed in heading, and expands to detail rows', async () => {
    await render();
    await seedStore(
      [
        userMessage(),
        assistantMessage('a1', {
          time: { created: 1000, firstToken: 2200, responseCompleted: 5000, completed: 5000 },
          tokens: { input: 10_000, output: 4_000, reasoning: 0, cache: { read: 0, write: 0 } },
        }),
        assistantMessage('a2', {
          time: { created: 6000, firstToken: 7200, completed: 10_000 },
          tokens: { input: 14_700, output: 6_000, reasoning: 4_000, cache: { read: 20_000, write: 0 } },
        }),
      ],
      {
        a1: [
          {
            id: 't1',
            sessionID: SESSION_ID,
            messageID: 'a1',
            type: 'tool',
            tool: 'read',
            callID: 't1',
            state: { status: 'completed', input: {}, output: '', metadata: {}, time: { start: 5000, end: 5500 } },
          },
          {
            id: 't2',
            sessionID: SESSION_ID,
            messageID: 'a1',
            type: 'tool',
            tool: 'grep',
            callID: 't2',
            state: { status: 'error', input: {}, error: 'miss', time: { start: 5100, end: 5700 } },
          },
          {
            id: 't3',
            sessionID: SESSION_ID,
            messageID: 'a1',
            type: 'tool',
            tool: 'edit',
            callID: 't3',
            state: { status: 'completed', input: {}, output: '', metadata: {}, time: { start: 5700, end: 5900 } },
          },
        ],
        a2: [{ id: 'txt2', sessionID: SESSION_ID, messageID: 'a2', type: 'text', text: 'Done', time: { start: 7200, end: 10_000 } }],
      },
    );

    const heading = harness.host.querySelector('[data-work-status-heading]');
    const toggle = harness.host.querySelector<HTMLButtonElement>('button[aria-expanded]');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(heading?.textContent).toContain('9.0s · 1.2s · ~2500 tok/s');
    expect(harness.host.textContent).not.toContain('Generation speed');

    await act(async () => { toggle?.click(); });
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    expect(heading?.textContent).toContain('9.0s');

    const text = harness.host.textContent ?? '';
    expect(text).toContain('TTFT');
    expect(text).toContain('1.2s');
    expect(text).toContain('Generation speed');
    expect(text).toContain('~2500 tok/s');

    for (const removedLabel of ['Execution trace', 'Tokens', 'Elapsed', 'Model time', 'Tool time', 'Cache', 'Cost', 'Steps', 'Whole turn']) {
      expect(text).not.toContain(removedLabel);
    }

    await act(async () => { toggle?.click(); });
    expect(harness.host.textContent).not.toContain('Generation speed');
    expect(heading?.textContent).toContain('9.0s · 1.2s · ~2500 tok/s');

    await seedStore(
      [
        userMessage(),
        assistantMessage('a1', {
          time: { created: 1000, firstToken: 2200, responseCompleted: 5000, completed: 5000 },
          tokens: { input: 10_000, output: 4_000, reasoning: 0, cache: { read: 0, write: 0 } },
        }),
        { id: 'u2', sessionID: SESSION_ID, role: 'user', time: { created: 11_000 } },
      ],
      { a1: [] },
      'idle',
    );
    expect(heading?.textContent).toContain('Previous turn · 4.0s · 1.2s');
  });

  test('shows a dash for missing TTFT', async () => {
    await act(async () => { useUIStore.setState({ workStatusExpandedSections: { telemetry: true } }); });
    await render();
    await seedStore(
      [
        userMessage(),
        assistantMessage('a1', {
          time: { created: 1000, completed: 5000 },
          tokens: { input: 200, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
        }),
      ],
      { a1: [] },
    );

    const text = harness.host.textContent ?? '';
    expect(text).toContain('TTFT');
    expect(text).toContain('\u2014');
    expect(text).toContain('~25 tok/s');
  });

  test('displays generation speed when provider omits reasoning breakdown', async () => {
    await act(async () => { useUIStore.setState({ workStatusExpandedSections: { telemetry: true } }); });
    await render();
    await seedStore(
      [
        userMessage(),
        assistantMessage('a1', {
          time: { created: 1000, firstToken: 2000, completed: 5000 },
          tokens: { input: 1_500, output: 300, cache: { read: 0, write: 0 } },
        }),
      ],
      { a1: [] },
    );

    const text = harness.host.textContent ?? '';
    expect(text).toContain('1.0s');
    expect(text).toContain('~100 tok/s');
  });

  test('counts the wait before the first output from the moment the step is observed', async () => {
    await act(async () => { useUIStore.setState({ workStatusExpandedSections: { telemetry: true } }); });
    await render();
    await seedStore(
      [userMessage(), assistantMessage('a1', { time: { created: 1000 }, tokens: undefined })],
      { a1: [] },
      'busy',
    );

    const text = harness.host.textContent ?? '';
    expect(text.includes('0.0s') || text.includes('<0.1s')).toBe(true);
    expect(text).toContain('Generating');
  });

  test('reads the step in flight while the reply streams', async () => {
    await act(async () => { useUIStore.setState({ workStatusExpandedSections: { telemetry: true } }); });
    await render();
    await seedStore(
      [
        { ...userMessage(), time: { created: 900 } },
        assistantMessage('a1', { time: { created: 1000, firstToken: 2000 }, tokens: undefined }),
      ],
      { a1: [] },
      'busy',
    );

    const text = harness.host.textContent ?? '';
    expect(text).toContain('TTFT');
    expect(text).toContain('1.0s');
    expect(text).toContain('Generating');
  });

  test('reports the completed steps of a running turn before the prompt settles', async () => {
    await act(async () => { useUIStore.setState({ workStatusExpandedSections: { telemetry: true } }); });
    await render();
    await seedStore(
      [
        { ...userMessage(), time: { created: 900 } },
        assistantMessage('a1', {
          time: { created: 1000, firstToken: 2000, responseCompleted: 5000 },
          tokens: { input: 100, output: 400, reasoning: 0, cache: { read: 0, write: 0 } },
        }),
        assistantMessage('a2', { time: { created: 6000 }, tokens: undefined }),
      ],
      { a1: [], a2: [] },
      'busy',
    );

    const text = harness.host.textContent ?? '';
    expect(text).toContain('~133 tok/s');
  });

  test('a running prompt without a model step yet shows no figures and says it is generating', async () => {
    await act(async () => { useUIStore.setState({ workStatusExpandedSections: { telemetry: true } }); });
    await render();
    await seedStore([{ ...userMessage(), time: { created: 900 } }], {}, 'busy');

    const text = harness.host.textContent ?? '';
    expect(text).toContain('\u2014');
    expect(text).toContain('Generating');
  });

  test('shows live TTFT and generating status in collapsed heading while running', async () => {
    await render();
    await seedStore(
      [
        { ...userMessage(), time: { created: 900 } },
        assistantMessage('a1', { time: { created: 1000, firstToken: 2000 }, tokens: undefined }),
      ],
      { a1: [] },
      'busy',
    );

    const heading = harness.host.querySelector('[data-work-status-heading]');
    const toggle = harness.host.querySelector<HTMLButtonElement>('button[aria-expanded]');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(heading?.textContent).toContain('1.0s · Generating');
    expect(harness.host.textContent).not.toContain('Generation speed');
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
