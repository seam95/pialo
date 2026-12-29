import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { SessionSummary, WireSubagentSummary } from '@pialo/contracts';
import { z } from 'zod';
import type { UIStore } from '@/stores/ui/types';

const browser = new Window({ url: 'http://localhost/' });
browser.document.write('<!doctype html><html><body></body></html>');
Object.assign(globalThis, {
  window: browser, document: browser.document, Event: browser.Event, CustomEvent: browser.CustomEvent, navigator: browser.navigator,
  localStorage: browser.localStorage, sessionStorage: browser.sessionStorage,
  HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node,
  Text: browser.Text, customElements: browser.customElements,
  CSSStyleSheet: browser.CSSStyleSheet, SVGElement: browser.SVGElement,
  MutationObserver: browser.MutationObserver, ResizeObserver: browser.ResizeObserver,
  IntersectionObserver: browser.IntersectionObserver,
  MouseEvent: browser.MouseEvent,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
  cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  IS_REACT_ACT_ENVIRONMENT: true,
});

const realFetch = globalThis.fetch;
globalThis.fetch = async (input: string | URL | Request) => {
  const url = input instanceof Request ? input.url : String(input);
  return Response.json(url.includes('/api/fs/home') ? { home: '/home/test' } : {});
};

const { loadMarkdownRendererModule } = await import('@/components/chat/markdownRendererLoader');
await loadMarkdownRendererModule();

const { PiSubagentChatPane, PiSubagentChatPaneBody } = await import('./PiSubagentChatPane');
type PiSubagentChatPaneBodyProps = import('./PiSubagentChatPane').PiSubagentChatPaneBodyProps;
type SubagentPromotionController = import('./subagentPromotion').SubagentPromotionController;
const { I18nProvider } = await import('@/lib/i18n');
const { SyncProvider } = await import('@/sync/sync-context');
const { piClient } = await import('@/lib/pi/client');
const { PiWsClient } = await import('@/lib/pi/ws-client');
const { usePiSubagentsStore } = await import('@/stores/usePiSubagentsStore');
const { useBuiltinPluginsStore } = await import('@/stores/useBuiltinPluginsStore');
const { useSubagentPromotion } = await import('./subagentPromotion');
const { useUIStore } = await import('@/stores/useUIStore');
const { useSessionUIStore } = await import('@/sync/session-ui-store');
const { requestSubagentFocus, releaseSubagentFocus } = await import('@/lib/router/subagentFocus');

type OpenContextPanelTab = UIStore['openContextPanelTab'];
const openContextPanelTab: OpenContextPanelTab = useUIStore.getState().openContextPanelTab;
const originalSetCurrentSession = useSessionUIStore.getState().setCurrentSession;

type PromoteInput = { sessionId: string; directory: string; childSessionId: string };

const promoteInputSchema = z.object({ sessionId: z.string(), directory: z.string(), childSessionId: z.string() });

const hostMethods = {
  listSubagents: piClient.listSubagents,
  subagentTranscript: piClient.subagentTranscript,
  connection: piClient.connection,
};

// SAFETY: the record only sends `subagent.promote` on its connection; nothing in the pane subscribes on it.
const answerPromoteWith = (answer: (input: PromoteInput) => Promise<SessionSummary>): void => {
  const socket = new PiWsClient({});
  socket.request = async (method, params) => {
    if (method !== 'subagent.promote') throw new Error(`Unexpected host request: ${method}`);
    return { session: await answer(promoteInputSchema.parse(params)) };
  };
  piClient.connection = () => socket;
};

const listFinishedRecord = (): void => {
  piClient.listSubagents = async () => [FINISHED];
  piClient.subagentTranscript = async () => ({ summary: FINISHED, messages: [] });
};

const CONVERTED: SessionSummary = {
  sessionId: 'converted-1',
  directory: '/repo',
  title: 'Converted chat',
  model: null,
  thinkingLevel: 'medium',
  isStreaming: false,
  messageCount: 1,
  updatedAt: 2,
  live: true,
  lineage: { kind: 'subsession', parentSessionId: 'parent-1', sourceSubagentId: 'child-1' },
};

const RUNNING: WireSubagentSummary = {
  childSessionId: 'child-1',
  role: 'explore',
  description: 'Explore auth',
  status: 'running',
  startedAt: 1,
  tokens: 12_300,
  cost: 0.0456,
};

const FINISHED: WireSubagentSummary = { ...RUNNING, status: 'completed', endedAt: 2 };

const promotion = (overrides: Partial<SubagentPromotionController> = {}): SubagentPromotionController => ({
  convert: () => undefined,
  openSession: () => undefined,
  convertible: true,
  pending: false,
  promotedSessionId: undefined,
  failure: null,
  ...overrides,
});

const BODY_DEFAULTS: PiSubagentChatPaneBodyProps = {
  summary: RUNNING,
  fallbackSummary: null,
  messages: [],
  state: 'ready',
  onRetry: () => undefined,
  parentSessionId: 'parent-1',
  childSessionId: 'child-1',
  directory: '/repo',
  onStop: () => undefined,
  promotion: promotion(),
};

let root: Root;
let host: HTMLDivElement;

const buttonNamed = (label: string): HTMLButtonElement | undefined =>
  Array.from(host.querySelectorAll('button')).find((button) => button.textContent === label);

const click = async (button: HTMLButtonElement | undefined): Promise<void> => {
  await act(async () => {
    button?.click();
  });
};

const render = async (props: Partial<PiSubagentChatPaneBodyProps> = {}) => {
  await act(async () => {
    root.render(
      <SyncProvider sdk={{}} directory="/repo">
        <I18nProvider>
          <PiSubagentChatPaneBody {...BODY_DEFAULTS} {...props} />
        </I18nProvider>
      </SyncProvider>,
    );
  });
};

const renderRecord = async (parentSessionId = 'parent-1', childSessionId = 'child-1') => {
  await act(async () => {
    root.render(
      <SyncProvider sdk={{}} directory="/repo">
        <I18nProvider>
          <PiSubagentChatPane parentSessionId={parentSessionId} childSessionId={childSessionId} directory="/repo" />
        </I18nProvider>
      </SyncProvider>,
    );
  });
};

const flush = async (): Promise<void> => {
  for (let index = 0; index < 20; index += 1) await act(async () => { await Promise.resolve(); });
};

const waitFor = async (predicate: () => boolean): Promise<void> => {
  for (let index = 0; index < 100 && !predicate(); index += 1) {
    await act(async () => { await Promise.resolve(); });
  }
};

beforeAll(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

beforeEach(() => {
  host.innerHTML = '';
});

afterEach(async () => {
  releaseSubagentFocus();
  await flush();
  await act(async () => root.render(<></>));
  Object.assign(piClient, hostMethods);
  usePiSubagentsStore.setState({ bySession: {}, order: [] });
  useBuiltinPluginsStore.setState({ subagentsEnabled: true, subsessionsEnabled: true, loaded: false });
  useUIStore.setState({ openContextPanelTab });
  useSessionUIStore.setState({ setCurrentSession: originalSetCurrentSession });
});

afterAll(async () => {
  await act(async () => root.unmount());
  host.remove();
  browser.happyDOM.abort();
  globalThis.fetch = realFetch;
});

test('shows the subagent status and its transcript', async () => {
  await render({
    messages: [
      {
        entryId: 'e1',
        role: 'user',
        timestamp: 100,
        content: 'Review the auth module.',
      },
      {
        entryId: 'e2',
        role: 'assistant',
        timestamp: 200,
        api: 'anthropic-messages',
        provider: 'anthropic',
        model: 'claude',
        usage: {
          input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: 'toolUse',
        content: [
          { type: 'text', text: 'Auth review finished.' },
          { type: 'toolCall', id: 'call-1', name: 'bash', arguments: { command: 'bun test' } },
        ],
      },
      {
        entryId: 'e3',
        role: 'toolResult',
        timestamp: 300,
        toolCallId: 'call-1',
        toolName: 'bash',
        content: [{ type: 'text', text: '1 test failed' }],
        isError: true,
      },
    ],
  });

  const text = host.textContent ?? '';
  expect(text).toContain('explore');
  expect(text).toContain('12.3K tokens');
  expect(text).toContain('$0.0456');
  expect(text).toContain('Review the auth module.');
  expect(text).toContain('Auth review finished.');
  expect(text).toContain('Run');
  expect(text).toContain('bun test');
});

test('falls back to the transcript summary when the parent list has not loaded', async () => {
  await render({
    summary: null,
    fallbackSummary: { ...RUNNING, status: 'completed' },
  });

  expect(host.textContent).toContain('explore');
});

test('stops a running subagent from the pane', async () => {
  let stopped = 0;
  await render({ onStop: () => { stopped += 1; } });

  const stopButton = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Stop');
  expect(stopButton).toBeDefined();
  await act(async () => {
    stopButton?.click();
  });

  expect(stopped).toBe(1);
});

test('shows the load error and a retry instead of an empty transcript when the read fails', async () => {
  let retried = 0;
  await render({ messages: null, state: 'error', onRetry: () => { retried += 1; } });

  const text = host.textContent ?? '';
  expect(text).toContain('Session could not be loaded');
  expect(text).not.toContain('No messages in this session yet');
  await click(buttonNamed('Try again'));
  expect(retried).toBe(1);
});

test('converts a finished subagent from the record', async () => {
  let converted = 0;
  await render({ summary: FINISHED, promotion: promotion({ convert: () => { converted += 1; } }) });

  await click(buttonNamed('Convert to session'));

  expect(converted).toBe(1);
});

test('opens the converted session and offers no second conversion', async () => {
  let opened = 0;
  await render({
    summary: { ...FINISHED, promotedSessionId: 'converted-1' },
    promotion: promotion({ promotedSessionId: 'converted-1', openSession: () => { opened += 1; } }),
  });

  expect(buttonNamed('Convert to session')).toBeUndefined();
  await click(buttonNamed('Open session'));

  expect(opened).toBe(1);
});

const PromotionProbe: React.FC<{ childSessionId: string }> = ({ childSessionId }) => {
  const promotion = useSubagentPromotion('parent-1', childSessionId, '/repo');
  return (
    <div>
      <span data-testid="convertible">{promotion.convertible ? 'yes' : 'no'}</span>
      <span data-testid="promoted">{promotion.promotedSessionId ?? 'none'}</span>
    </div>
  );
};

const seedSubagent = (summary: WireSubagentSummary): void => {
  usePiSubagentsStore.setState({
    bySession: {
      'parent-1': { subagents: [summary], resources: null, loaded: true, loading: false, error: null },
    },
    order: ['parent-1'],
  });
};

const renderPromotion = async (): Promise<void> => {
  await act(async () => {
    root.render(
      <SyncProvider sdk={{}} directory="/repo">
        <I18nProvider>
          <PromotionProbe childSessionId="child-1" />
        </I18nProvider>
      </SyncProvider>,
    );
  });
};

const probeValue = (id: 'convertible' | 'promoted'): string =>
  host.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.textContent ?? '';

test('hides the conversion when either builtin plugin is off', async () => {
  seedSubagent(FINISHED);
  useBuiltinPluginsStore.setState({ subagentsEnabled: true, subsessionsEnabled: false, loaded: true });
  await renderPromotion();

  expect(probeValue('convertible')).toBe('no');
});

test('keeps the open-converted-session entry when the builtin plugins are off', async () => {
  seedSubagent({ ...FINISHED, promotedSessionId: CONVERTED.sessionId });
  useBuiltinPluginsStore.setState({ subagentsEnabled: false, subsessionsEnabled: false, loaded: true });
  await renderPromotion();

  expect(probeValue('convertible')).toBe('no');
  expect(probeValue('promoted')).toBe(CONVERTED.sessionId);
});

test('offers no conversion while the subagent runs', async () => {
  await render();

  expect(buttonNamed('Convert to session')).toBeUndefined();
});

test('shows why conversion failed', async () => {
  const reason = 'This subagent is still running or being converted. Try again in a moment.';
  await render({ summary: FINISHED, promotion: promotion({ failure: reason }) });

  expect(host.textContent).toContain(reason);
});

test('converts through the host with the record, its parent and its directory, then shows the converted session', async () => {
  const requests: PromoteInput[] = [];
  let listed: WireSubagentSummary[] = [FINISHED];
  piClient.listSubagents = async () => listed;
  piClient.subagentTranscript = async () => ({ summary: FINISHED, messages: [] });
  answerPromoteWith(async (input) => {
    requests.push(input);
    listed = [{ ...FINISHED, promotedSessionId: CONVERTED.sessionId }];
    return CONVERTED;
  });

  await renderRecord();
  await click(buttonNamed('Convert to session'));

  expect(requests).toEqual([{ sessionId: 'parent-1', directory: '/repo', childSessionId: 'child-1' }]);
  expect(buttonNamed('Open session')).toBeDefined();
  expect(buttonNamed('Convert to session')).toBeUndefined();
});

test('opens the session the host returns, even after the converted session it knew was deleted', async () => {
  const requests: PromoteInput[] = [];
  const opened: Array<[string, string | undefined]> = [];
  // SAFETY: the recorder keeps the action's parameter list; the store only needs a callable of that shape.
  useSessionUIStore.setState({ setCurrentSession: ((
    ...args: Parameters<typeof originalSetCurrentSession>
  ) => { opened.push([String(args[0]), args[1] ?? undefined]); }) as typeof originalSetCurrentSession });
  piClient.listSubagents = async () => [{ ...FINISHED, promotedSessionId: 'converted-old' }];
  piClient.subagentTranscript = async () => ({ summary: FINISHED, messages: [] });
  answerPromoteWith(async (input) => {
    requests.push(input);
    return CONVERTED;
  });

  await renderRecord();
  await click(buttonNamed('Open session'));

  expect(requests).toEqual([{ sessionId: 'parent-1', directory: '/repo', childSessionId: 'child-1' }]);
  expect(opened).toEqual([['converted-1', '/repo']]);
});

test('shows the reason the host gives for refusing a conversion', async () => {
  listFinishedRecord();
  answerPromoteWith(() => Promise.reject(Object.assign(new Error('This subagent is still running.'), { code: 'SESSION_CONFLICT' })));
  let switched = 0;
  // SAFETY: the recorder ignores the action's arguments and only counts calls.
  useSessionUIStore.setState({ setCurrentSession: (() => { switched += 1; }) as typeof originalSetCurrentSession });

  await renderRecord();
  await click(buttonNamed('Convert to session'));

  expect(host.textContent).toContain('This subagent is still running or being converted. Try again in a moment.');
  expect(switched).toBe(0);
});

test('sends one conversion while a request is in flight', async () => {
  const requests: PromoteInput[] = [];
  let listed: WireSubagentSummary[] = [FINISHED];
  let answer: (session: SessionSummary) => void = () => undefined;
  piClient.listSubagents = async () => listed;
  piClient.subagentTranscript = async () => ({ summary: FINISHED, messages: [] });
  answerPromoteWith((input) => {
    requests.push(input);
    return new Promise<SessionSummary>((resolve) => { answer = resolve; });
  });

  await renderRecord();
  await click(buttonNamed('Convert to session'));
  await click(buttonNamed('Convert to session'));
  expect(requests).toHaveLength(1);

  await act(async () => {
    listed = [{ ...FINISHED, promotedSessionId: CONVERTED.sessionId }];
    answer(CONVERTED);
  });
  expect(buttonNamed('Open session')).toBeDefined();
});

test('scrolls to and marks a search hit already in the complete record', async () => {
  piClient.listSubagents = async () => [FINISHED];
  piClient.subagentTranscript = async () => ({
    summary: FINISHED,
    messages: [
      { entryId: 'e1', role: 'user', timestamp: 100, content: 'Review the auth module.' },
      { entryId: 'e2', role: 'assistant', timestamp: 200, api: 'anthropic-messages', provider: 'anthropic', model: 'claude',
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'stop', content: [{ type: 'text', text: 'Auth review finished.' }] },
    ],
  });
  piClient.readSubagentTarget = async () => ({ messages: [], targetEntryId: 'e2', hasMoreBefore: false, hasMoreAfter: false });
  requestSubagentFocus({ ownerSessionId: 'parent-1', ownerDirectory: '/repo', childSessionId: 'child-1', entryId: 'e2' });

  await renderRecord();
  await waitFor(() => Boolean(host.querySelector('[data-entry-id="e2"][data-search-hit="true"]')));

  expect(host.querySelector('[data-entry-id="e2"][data-search-hit="true"]')).toBeTruthy();
  expect(host.textContent).toContain('Auth review finished.');
});

test('reads a target window when the complete record does not hold the hit', async () => {
  piClient.listSubagents = async () => [FINISHED];
  piClient.subagentTranscript = async () => ({
    summary: FINISHED,
    messages: [{ entryId: 'e1', role: 'user', timestamp: 100, content: 'Review the auth module.' }],
  });
  piClient.readSubagentTarget = async () => ({
    messages: [{ entryId: 'e2', role: 'user', timestamp: 200, content: 'Windowed hit text.' }],
    targetEntryId: 'e2',
    hasMoreBefore: false,
    hasMoreAfter: false,
  });
  requestSubagentFocus({ ownerSessionId: 'parent-1', ownerDirectory: '/repo', childSessionId: 'child-1', entryId: 'e2' });

  await renderRecord();
  await waitFor(() => (host.textContent ?? '').includes('Windowed hit text.'));

  expect(host.textContent).toContain('Windowed hit text.');
});

test('a failed target read keeps the record visible and retries', async () => {
  let attempts = 0;
  piClient.listSubagents = async () => [FINISHED];
  piClient.subagentTranscript = async () => ({
    summary: FINISHED,
    messages: [{ entryId: 'e1', role: 'user', timestamp: 100, content: 'Review the auth module.' }],
  });
  piClient.readSubagentTarget = async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('offline');
    return { messages: [{ entryId: 'e2', role: 'user', timestamp: 200, content: 'Retried hit text.' }], targetEntryId: 'e2', hasMoreBefore: false, hasMoreAfter: false };
  };
  requestSubagentFocus({ ownerSessionId: 'parent-1', ownerDirectory: '/repo', childSessionId: 'child-1', entryId: 'e2' });

  await renderRecord();
  await waitFor(() => (host.textContent ?? '').includes('That message is no longer available') || (host.textContent ?? '').includes('no longer available'));

  expect(host.textContent).toContain('Review the auth module.');
  const retry = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Try again');
  expect(retry).toBeDefined();
  await click(retry);
  await waitFor(() => (host.textContent ?? '').includes('Retried hit text.'));
  expect(host.textContent).toContain('Retried hit text.');
});

test('a focus request for another parent never changes this detail', async () => {
  piClient.listSubagents = async () => [FINISHED];
  piClient.subagentTranscript = async () => ({
    summary: FINISHED,
    messages: [{ entryId: 'e1', role: 'user', timestamp: 100, content: 'Other detail text.' }],
  });
  requestSubagentFocus({ ownerSessionId: 'parent-2', ownerDirectory: '/repo', childSessionId: 'child-2', entryId: 'e9' });

  await renderRecord('parent-1', 'child-1');
  await flush();

  expect(host.textContent).toContain('Other detail text.');
  expect(host.textContent).not.toContain('Target window text.');
});

test('shows the short name, the model and the retained worktree', async () => {
  await render({
    summary: {
      ...RUNNING,
      name: 'alpha',
      model: { provider: 'anthropic', id: 'claude-sonnet-4-5' },
      thinking: 'high',
      worktree: {
        path: '/repo/.worktrees/alpha',
        branch: 'pialo/alpha',
        baseCommit: 'abc1234',
        status: 'kept',
      },
    },
  });

  expect(host.textContent).toContain('alpha · explore');
  expect(host.textContent?.match(/Running · \d+h \d+m · Claude Sonnet 4\.5 · high/)).toHaveLength(1);
  expect(host.textContent).toContain('pialo/alpha');
});

test('shows how long a finished subagent ran', async () => {
  await render({ summary: { ...FINISHED, durationMs: 65_000 } });
  expect(host.textContent).toContain('Completed · 1m 5s');

  await render({ summary: { ...FINISHED, startedAt: 1_000, endedAt: 127_000 } });
  expect(host.textContent).toContain('Completed · 2m 6s');
});

test('shows the sticky active step well only while the subagent is running', async () => {
  const messages = [
    {
      entryId: 'e1',
      role: 'assistant' as const,
      timestamp: 200,
      api: 'anthropic-messages' as const,
      provider: 'anthropic',
      model: 'claude',
      usage: {
        input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: 'toolUse' as const,
      content: [
        { type: 'toolCall' as const, id: 'call-1', name: 'bash', arguments: { command: 'bun run lint' } },
      ],
    },
  ];
  await render({ summary: RUNNING, messages });
  const activeWell = host.querySelector('[data-subagent-active-step="true"]');
  expect(activeWell).not.toBeNull();
  expect(activeWell?.textContent).toContain('bun run lint');

  await render({ summary: FINISHED, messages });
  expect(host.querySelector('[data-subagent-active-step="true"]')).toBeNull();
});
