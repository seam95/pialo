import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import { setTimeout as nodeSetTimeout } from 'node:timers';
import type { Root } from 'react-dom/client';
import type { AssistantMessage, Message, Part, UserMessage } from '@/lib/pi/model';

// Base UI resolves its DOM helpers when its modules evaluate, so the window
// must exist before the section and tooltip modules are imported.
const browser = new Window({ url: 'http://work-status-telemetry-tooltip.test' });
const descriptors = new Map<string, PropertyDescriptor | undefined>();
for (const [name, value] of Object.entries({
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  HTMLElement: browser.HTMLElement,
  Element: browser.Element,
  Node: browser.Node,
  Text: browser.Text,
  SVGElement: browser.SVGElement,
  Event: browser.Event,
  CustomEvent: browser.CustomEvent,
  MouseEvent: browser.MouseEvent,
  PointerEvent: browser.PointerEvent,
  MutationObserver: browser.MutationObserver,
  ResizeObserver: browser.ResizeObserver,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
  cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

const windowSetTimeout = browser.setTimeout;
const windowClearTimeout = browser.clearTimeout;

let act: typeof import('react')['act'];
let createRoot: typeof import('react-dom/client')['createRoot'];
let I18nProvider: typeof import('@/lib/i18n')['I18nProvider'];
let SyncProvider: typeof import('@/sync/sync-context')['SyncProvider'];
let PresenceContext: typeof import('./presenceContext')['PresenceContext'];
let useUIStore: typeof import('@/stores/useUIStore')['useUIStore'];
let getSyncChildStores: typeof import('@/sync/sync-refs')['getSyncChildStores'];
let useSessionActivityTimingStore: typeof import('@/sync/session-activity-timing')['useSessionActivityTimingStore'];
let WorkStatusTelemetrySection: typeof import('./WorkStatusTelemetrySection')['WorkStatusTelemetrySection'];

const DIRECTORY = '/repo/telemetry-tooltip';
const SESSION_ID = 'ses_telemetry_tooltip_test';

const userMessage = (overrides: Partial<UserMessage> = {}): UserMessage => ({
  id: 'u1',
  sessionID: SESSION_ID,
  role: 'user',
  time: { created: 1000 },
  ...overrides,
});

const assistantMessage = (id: string, overrides: Partial<AssistantMessage> = {}): AssistantMessage => ({
  id,
  sessionID: SESSION_ID,
  role: 'assistant',
  time: { created: 1000, completed: 5000 },
  agent: 'pi',
  providerID: 'anthropic',
  modelID: 'claude-sonnet-4',
  cost: 0,
  tokens: { input: 24_700, output: 10_000, reasoning: 4_000, cache: { read: 20_000, write: 0 } },
  ...overrides,
});

describe('WorkStatusTelemetrySection cache tooltip', () => {
  let host: HTMLDivElement;
  let root: Root | null = null;
  let previousExpanded: ReturnType<typeof useUIStore.getState>['workStatusExpandedSections'];
  let previousStartedAt: ReadonlyMap<string, number>;
  let previousSettledMs: ReadonlyMap<string, number>;
  let fetchSpy: ReturnType<typeof spyOn>;

  beforeAll(async () => {
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ home: '/home/test' }));
    ({ act } = await import('react'));
    ({ createRoot } = await import('react-dom/client'));
    ({ I18nProvider } = await import('@/lib/i18n'));
    ({ useUIStore } = await import('@/stores/useUIStore'));
    ({ SyncProvider } = await import('@/sync/sync-context'));
    ({ getSyncChildStores } = await import('@/sync/sync-refs'));
    ({ useSessionActivityTimingStore } = await import('@/sync/session-activity-timing'));
    ({ PresenceContext } = await import('./presenceContext'));
    ({ WorkStatusTelemetrySection } = await import('./WorkStatusTelemetrySection'));
  });

  beforeEach(() => {
    jest.useFakeTimers();
    browser.setTimeout = nodeSetTimeout;
    browser.clearTimeout = (id) => clearTimeout(id);
    host = document.createElement('div');
    document.body.append(host);
    previousExpanded = useUIStore.getState().workStatusExpandedSections;
    useUIStore.setState({ workStatusExpandedSections: { telemetry: true } });
    previousStartedAt = useSessionActivityTimingStore.getState().startedAt;
    previousSettledMs = useSessionActivityTimingStore.getState().settledMs;
    useSessionActivityTimingStore.setState({ startedAt: new Map(), settledMs: new Map() });
  });

  afterEach(async () => {
    if (root) await act(async () => root?.unmount());
    root = null;
    host.remove();
    await act(async () => {
      useUIStore.setState({ workStatusExpandedSections: previousExpanded });
      useSessionActivityTimingStore.setState({ startedAt: previousStartedAt, settledMs: previousSettledMs });
    });
    browser.setTimeout = windowSetTimeout;
    browser.clearTimeout = windowClearTimeout;
    jest.useRealTimers();
  });

  afterAll(async () => {
    fetchSpy.mockRestore();
    await browser.happyDOM.close();
    for (const [name, descriptor] of descriptors) {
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

  const render = async (): Promise<void> => {
    const node = createRoot(host);
    root = node;
    await act(async () => {
      node.render(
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

  const openCacheTooltip = async (): Promise<string> => {
    const cacheRow = [...host.querySelectorAll<HTMLElement>('[data-work-status-section="telemetry"] [tabindex="0"]')]
      .find((node) => node.textContent?.startsWith('Cache hit'));
    expect(cacheRow).toBeTruthy();
    await act(async () => {
      cacheRow?.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse', buttons: 0 }));
    });
    await act(async () => {
      jest.advanceTimersByTime(350);
    });
    return document.querySelector('[data-slot="tooltip-content"]')?.textContent ?? '';
  };

  test('shows both scope explanations when both cache hits exist', async () => {
    await render();
    await seedStore([
      userMessage(),
      assistantMessage('a1', {
        time: { created: 2000, firstToken: 3000, completed: 4000 },
        tokens: { input: 800, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
      }),
      assistantMessage('a2', {
        time: { created: 5000, firstToken: 5500, completed: 6000 },
        tokens: { input: 100, output: 100, reasoning: 0, cache: { read: 700, write: 0 } },
      }),
    ], { a1: [], a2: [] });

    const tooltip = await openCacheTooltip();
    expect(tooltip).toContain('Cache hit');
    expect(tooltip).toContain('Share of the prompt read from cache in the latest reply.');
    expect(tooltip).toContain('Prompt cache reads: 700 of 1,600 input tokens (43.75%).');
  });

  test('explains only the turn value after a completed compaction', async () => {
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

    const tooltip = await openCacheTooltip();
    expect(tooltip).toContain('Prompt cache reads: 700 of 800 input tokens (87.50%).');
    expect(tooltip).not.toContain('Share of the prompt read from cache in the latest reply.');
  });

  test('explains only the recent value when the latest step reports no tokens', async () => {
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

    const tooltip = await openCacheTooltip();
    expect(tooltip).toContain('Share of the prompt read from cache in the latest reply.');
    expect(tooltip).not.toContain('Prompt cache reads:');
  });
});
