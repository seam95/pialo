import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { toast } from 'sonner';
import type { HostPiSettings, SessionContextBreakdown, SessionStats, SubsessionQueuedNotesSnapshot, WsPush } from '@pialo/contracts';

import type { Message, Model, Part, Session, ToolPart } from '@/lib/pi/model';
import { piClient } from '@/lib/pi/client';
import { I18nProvider } from '@/lib/i18n';
import { ThemeSystemProvider } from '@/contexts/ThemeSystemContext';
import { useConfigStore } from '@/stores/useConfigStore';
import { usePiSettingsStore } from '@/stores/usePiSettingsStore';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { usePiSubagentsStore } from '@/stores/usePiSubagentsStore';
import { useUIStore } from '@/stores/useUIStore';
import { SyncProvider } from '@/sync/sync-context';
import { getSyncChildStores } from '@/sync/sync-refs';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { ContextPanelHeaderSlotProvider } from './contextPanelHeaderSlot';
import { ContextPanelContent } from './ContextSidebarTab';

const DIRECTORY = '/repo/app';
const SESSION_ID = 'session-1';
const GLOBAL_NAMES = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLButtonElement',
  'Element',
  'Node',
  'SVGElement',
  'Event',
  'KeyboardEvent',
  'MouseEvent',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'getComputedStyle',
  'ResizeObserver',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

const settings: HostPiSettings = {
  transport: 'websocket',
  steeringMode: 'all',
  followUpMode: 'one-at-a-time',
  compaction: { enabled: true, reserveTokens: 16_384, keepRecentTokens: 20_000 },
  retry: { enabled: true, maxRetries: 3 },
  modelThinkingLevels: {},
  shellPath: null,
  npmCommand: ['bun'],
  codemodeEnabled: false,
};

const breakdownOf = (overrides: Partial<SessionContextBreakdown> = {}): SessionContextBreakdown => ({
  model: 'anthropic/claude-sonnet-4-6',
  contextWindow: 200_000,
  usedTokens: 60_000,
  compacted: false,
  measured: true,
  categories: [
    { id: 'messages', kind: 'used', tokens: 50_000 },
    { id: 'system_prompt', kind: 'used', tokens: 10_000 },
    { id: 'free_space', kind: 'free', tokens: 140_000 },
  ],
  memoryFiles: [{ path: `${DIRECTORY}/AGENTS.md`, scope: 'project', tokens: 400 }],
  mcpTools: [{
    name: 'mcp__github__get_pr',
    serverName: 'github',
    toolName: 'get_pr',
    exposure: 'codemode',
    loaded: true,
    tokens: 300,
  }],
  mcpInstructions: [{ serverName: 'github', tokens: 40 }],
  skills: [{ name: 'review', path: `${DIRECTORY}/.agents/skills/review/SKILL.md`, scope: 'project', tokens: 120 }],
  messageBreakdown: {
    toolResults: 30_000,
    assistantTextAndCalls: 12_000,
    reasoning: 5_000,
    userAndAttachments: 3_000,
    topTools: [{ name: 'bash', calls: 3, tokens: 18_000 }],
  },
  ...overrides,
});

const statsOf = (overrides: Partial<SessionStats> = {}): SessionStats => ({
  sessionId: SESSION_ID,
  totalMessages: 4,
  tokens: { input: 1_000, output: 200, cacheRead: 9_000, cacheWrite: 50, reasoning: 30, total: 10_250 },
  cost: 0.12,
  contextUsage: { tokens: 60_000, contextWindow: 200_000, percent: 30 },
  ...overrides,
});

type MessageRecord = { info: Message; parts: Part[] };

const assistantRecord = (id: string, tokens: { input: number; output: number; cacheRead?: number }, parts: Part[] = []): MessageRecord => ({
  info: {
    id,
    sessionID: SESSION_ID,
    role: 'assistant',
    time: { created: 2_000, completed: 2_400 },
    agent: 'build',
    providerID: 'anthropic',
    modelID: 'claude-sonnet-4-6',
    tokens: {
      input: tokens.input,
      output: tokens.output,
      cacheRead: tokens.cacheRead ?? 0,
      cacheWrite: 0,
      total: tokens.input + tokens.output + (tokens.cacheRead ?? 0),
    },
  },
  parts,
});

const userRecord = (id: string): MessageRecord => ({
  info: {
    id,
    sessionID: SESSION_ID,
    role: 'user',
    time: { created: 1_000 },
  },
  parts: [{
    id: `${id}:text`,
    sessionID: SESSION_ID,
    messageID: id,
    type: 'text',
    text: 'Inspect the repository',
  }],
});

const toolPart = (id: string, tool: string, input: Record<string, string>, output: string): ToolPart => ({
  id,
  sessionID: SESSION_ID,
  messageID: 'assistant',
  type: 'tool',
  callID: id,
  tool,
  state: { status: 'completed', input, output, time: { start: 10, end: 40 } },
});

const providerModel: Model = {
  id: 'claude-sonnet-4-6',
  modelID: 'claude-sonnet-4-6',
  providerID: 'anthropic',
  name: 'Claude Sonnet',
  capabilities: { input: ['text'], output: ['text'], tools: true },
  variants: [],
  limit: { context: 200_000, output: 32_000 },
  enabled: true,
  status: 'active',
  cost: [],
  time: { released: 0 },
};

const sessionOf = (overrides: Partial<Session> = {}): Session => ({
  id: SESSION_ID,
  projectID: 'project-1',
  directory: DIRECTORY,
  title: 'Context session',
  model: { providerID: 'anthropic', id: 'claude-sonnet-4-6' },
  cost: 0.12,
  tokens: { input: 1_000, output: 200 },
  time: { created: 1_000, updated: 2_000 },
  ...overrides,
});

type Harness = {
  host: HTMLDivElement;
  headerSlot: HTMLDivElement;
  root: Root | null;
  dom: Window;
  globals: Map<string, PropertyDescriptor | undefined>;
};

let harness: Harness;
let spies: Array<{ mockRestore: () => void }>;
let currentBreakdown: SessionContextBreakdown;
let currentStats: SessionStats | null;
let statsFailure: Error | null;
let pushHandlers: Array<(push: WsPush) => void>;
let messages: Message[];
let parts: Map<string, Part[]>;
let session: Session;

const createHarness = (): Harness => {
  const dom = new Window({ url: 'http://context-panel.test' });
  const globals = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const values = {
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    HTMLElement: dom.HTMLElement,
    HTMLInputElement: dom.HTMLInputElement,
    HTMLButtonElement: dom.HTMLButtonElement,
    Element: dom.Element,
    Node: dom.Node,
    SVGElement: dom.SVGElement,
    Event: dom.Event,
    KeyboardEvent: dom.KeyboardEvent,
    MouseEvent: dom.MouseEvent,
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      queueMicrotask(() => callback(0));
      return 0;
    },
    cancelAnimationFrame: () => undefined,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    ResizeObserver: class ResizeObserverStub {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const name of GLOBAL_NAMES) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: values[name] });
  }
  const host = document.createElement('div');
  document.body.append(host);
  const headerSlot = document.createElement('div');
  document.body.append(headerSlot);
  return { host, headerSlot, root: null, dom, globals };
};

const render = async (options: { inPanelHeader?: boolean } = {}): Promise<void> => {
  const { createRoot } = await import('react-dom/client');
  if (!harness.root) harness.root = createRoot(harness.host);
  const headerSlot = options.inPanelHeader === true ? harness.headerSlot : null;
  await act(async () => {
    harness.root?.render(
      <ThemeSystemProvider>
        <I18nProvider>
          <SyncProvider sdk={{}} directory={DIRECTORY}>
            <ContextPanelHeaderSlotProvider value={headerSlot}>
              <ContextPanelContent />
            </ContextPanelHeaderSlotProvider>
          </SyncProvider>
        </I18nProvider>
      </ThemeSystemProvider>,
    );
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  await setSessionData();
};

const setSessionData = async (): Promise<void> => {
  const store = getSyncChildStores().ensureChild(DIRECTORY, { bootstrap: false });
  await act(async () => {
    store.setState((state) => ({
      ...state,
      session: [session],
      message: { ...state.message, [SESSION_ID]: messages },
      part: { ...state.part, ...Object.fromEntries(parts) },
    }));
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

const clickButton = (element: Element | null | undefined): void => {
  if (element instanceof HTMLButtonElement) element.click();
};

const findButton = (label: string): HTMLButtonElement | undefined => (
  Array.from(harness.host.querySelectorAll('button')).find((button) => (
    button.getAttribute('aria-label') === label
    || (button.textContent?.trim().startsWith(label) === true && !button.hasAttribute('aria-label'))
  ))
);

beforeEach(async () => {
  harness = createHarness();
  const previousExpanded = useUIStore.getState().workStatusExpandedSections;
  currentBreakdown = breakdownOf();
  currentStats = statsOf();
  statsFailure = null;
  messages = [userRecord('u1').info, assistantRecord('a1', { input: 1_000, output: 120, cacheRead: 9_000 }, [
    toolPart('t1', 'bash', { command: 'bun test' }, 'passed'),
    toolPart('t2', 'edit', { path: '/repo/app/a.ts' }, 'edited'),
    toolPart('t3', 'edit', { path: '/repo/app/b.ts' }, 'edited'),
  ]).info];
  parts = new Map([
    ['u1', [userRecord('u1').parts[0]!]],
    ['a1', [
      toolPart('t1', 'bash', { command: 'bun test' }, 'passed'),
      toolPart('t2', 'edit', { path: '/repo/app/a.ts' }, 'edited'),
      toolPart('t3', 'edit', { path: '/repo/app/b.ts' }, 'edited'),
    ]],
  ]);
  session = sessionOf();

  useProjectsStore.setState({ projects: [{ id: 'project-1', path: DIRECTORY }] });
  useSessionUIStore.setState({
    currentSessionId: SESSION_ID,
    currentSessionDirectory: DIRECTORY,
    availableWorktreesByProject: new Map(),
  });
  useConfigStore.setState({
    providers: [{
      id: 'anthropic',
      name: 'Anthropic',
      models: [providerModel],
    }],
    currentProviderId: 'anthropic',
    currentModelId: 'claude-sonnet-4-6',
  });
  usePiSettingsStore.setState({ settings, status: 'ready', saving: false, error: null });
  useUIStore.setState({ workStatusExpandedSections: previousExpanded });

  pushHandlers = [];
  usePiSubagentsStore.setState({ bySession: {}, order: [] });
  spies = [
    spyOn(piClient, 'getSessionContextBreakdown').mockImplementation(async () => currentBreakdown),
    spyOn(piClient, 'getStats').mockImplementation(async () => {
      if (statsFailure) throw statsFailure;
      return currentStats ?? statsOf();
    }),
    spyOn(piClient, 'subscribePushes').mockImplementation((handler) => {
      pushHandlers.push(handler);
      return () => {
        pushHandlers = pushHandlers.filter((candidate) => candidate !== handler);
      };
    }),
    spyOn(piClient, 'subscribeStatus').mockImplementation(() => () => undefined),
    spyOn(piClient, 'clearSessionQueue').mockImplementation(async () => ({ steering: [], followUp: [] })),
    spyOn(toast, 'error').mockImplementation(() => ''),
    spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      return Response.json(url.includes('/api/fs/home') ? { home: '/home/test' } : {});
    }),
  ];
});

afterEach(async () => {
  for (const spy of spies) spy.mockRestore();
  if (harness.root) await act(async () => harness.root?.unmount());
  await harness.dom.happyDOM.close();
  for (const [name, descriptor] of harness.globals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  harness.host.remove();
  harness.headerSlot.remove();
});

describe('context panel shell', () => {
  test('renders the compact action in the panel header or beside the title', async () => {
    const compactSpy = spyOn(piClient, 'compactSession').mockImplementation(async () => undefined);
    spies.push(compactSpy);
    await render({ inPanelHeader: false });
    expect(harness.host.querySelector('h2')?.textContent).toBe('Context session');
    const inline = findButton('Compact');
    expect(inline).toBeDefined();
    expect(inline?.disabled).toBe(false);

    await act(async () => inline?.click());
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(compactSpy.mock.calls.length).toBe(1);
    expect(compactSpy.mock.calls[0]?.[0]).toBe(SESSION_ID);

    await act(async () => harness.root?.unmount());
    harness.root = null;
    await render({ inPanelHeader: true });
    const toolbar = harness.headerSlot.querySelector('[data-context-panel-toolbar]');
    expect(toolbar).not.toBeNull();
    expect(harness.headerSlot.textContent).toContain('Compact');
    expect(harness.host.querySelector('h2')).toBeNull();
  });

  test('disables compact on an empty session, after compaction, and while running', async () => {
    messages = [];
    parts = new Map();
    await render({ inPanelHeader: false });
    expect(findButton('Compact')?.disabled).toBe(true);

    await act(async () => harness.root?.unmount());
    harness.root = null;
    messages = [userRecord('u1').info, assistantRecord('a1', { input: 100, output: 10 }).info];
    parts = new Map([['u1', [userRecord('u1').parts[0]!]]]);
    currentBreakdown = breakdownOf({ compacted: true, usedTokens: 10_000 });
    await render({ inPanelHeader: false });
    expect(findButton('Compact')?.disabled).toBe(true);

    await act(async () => harness.root?.unmount());
    harness.root = null;
    currentBreakdown = breakdownOf();
    await render({ inPanelHeader: false });
    const store = getSyncChildStores().ensureChild(DIRECTORY, { bootstrap: false });
    await act(async () => {
      store.setState((state) => ({
        ...state,
        session_status: { ...state.session_status, [SESSION_ID]: { type: 'busy' } },
      }));
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(findButton('Compact')?.disabled).toBe(true);
  });

  test('reports a compact failure through a toast', async () => {
    const compactSpy = spyOn(piClient, 'compactSession').mockImplementation(async () => {
      throw new Error('queue has images');
    });
    spies.push(compactSpy);
    await render({ inPanelHeader: false });
    const button = findButton('Compact');
    await act(async () => button?.click());
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(toast.error).toHaveBeenCalled();
  });
});

describe('context overview tab', () => {
  test('shows the window reading, reserve line, and expands the message split', async () => {
    await render();
    expect(harness.host.textContent).toContain('30.0% used');
    expect(harness.host.querySelector('[data-reserve-meter]')).not.toBeNull();

    const messagesRow = findButton('Conversation messages');
    expect(messagesRow).toBeDefined();
    await act(async () => messagesRow?.click());
    expect(harness.host.textContent).toContain('Tool output');
    expect(harness.host.textContent).toContain('Assistant text and calls');
    expect(harness.host.textContent).toContain('bash');
  });

  test('shows the compacted message instead of a stale percentage', async () => {
    currentBreakdown = breakdownOf({ compacted: true, usedTokens: 10_000 });
    await render();
    expect(harness.host.textContent).toContain('Compacted');
    expect(harness.host.textContent).not.toContain('30.0% used');
  });

  test('falls back to the local estimate when the server breakdown is missing', async () => {
    spies[0].mockRestore();
    spies[0] = spyOn(piClient, 'getSessionContextBreakdown').mockRejectedValue(new Error('host is down'));
    await render();
    expect(harness.host.textContent).toContain('Context window');
    expect(harness.host.textContent).toContain('Conversation messages');
    expect(harness.host.textContent).toContain('System prompt');
  });

  test('keeps drill-down expansion local to the panel', async () => {
    const before = useUIStore.getState().workStatusExpandedSections;
    await render();
    const files = findButton('Instruction files');
    expect(files).toBeDefined();
    await act(async () => files?.click());
    expect(harness.host.textContent).toContain('AGENTS.md');
    expect(useUIStore.getState().workStatusExpandedSections).toEqual(before);
  });

  test('shows the session total and falls back to -- when the stats read fails', async () => {
    await render();
    expect(harness.host.textContent).toContain('10.1K');
    expect(findButton('Last reply')).toBeDefined();

    await act(async () => harness.root?.unmount());
    harness.root = null;
    statsFailure = new Error('host is down');
    await render();
    expect(harness.host.textContent).toContain('--');
  });

  test('switches the evolution chart and jumps to the browser tab', async () => {
    await render();
    const delta = findButton('Step');
    await act(async () => delta?.click());
    const bars = harness.host.querySelectorAll('[data-evolution-step]');
    expect(bars.length).toBeGreaterThan(0);
    await act(async () => (bars[0] as SVGElement).dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(harness.host.querySelector('[data-evolution-summary]')?.textContent).toContain('Step 1');

    const details = findButton('View details');
    expect(details).toBeDefined();
    await act(async () => details?.click());
    expect(findButton('Raw JSON')).toBeDefined();
  });

  test('hides the family tab without parent, children, or queued notes', async () => {
    await render();
    expect(findButton('Family')).toBeUndefined();
  });
});

describe('context browser tab', () => {
  const openBrowser = async (): Promise<void> => {
    await render();
    const browser = findButton('Browser');
    await act(async () => browser?.click());
  };

  test('filters, searches, folds repeated tools, and shows an estimate for a message without usage', async () => {
    messages = [
      ...messages,
      assistantRecord('a2', { input: 0, output: 0 }).info,
    ];
    await openBrowser();
    expect(harness.host.textContent).toContain('#1');
    expect(harness.host.textContent).toContain('edit (2)');
    expect(harness.host.textContent).toContain('estimated');

    const users = Array.from(harness.host.querySelectorAll('[role="group"] button'))
      .find((button) => button.textContent?.trim().startsWith('User'));
    await act(async () => clickButton(users));
    expect(harness.host.textContent).toContain('Inspect the repository');
    expect(harness.host.textContent).not.toContain('bun test');

    const all = Array.from(harness.host.querySelectorAll('[role="group"] button'))
      .find((button) => button.textContent?.trim().startsWith('All'));
    await act(async () => clickButton(all));
    const search = harness.host.querySelector('input[aria-label="Search messages"]');
    expect(search).not.toBeNull();
    await act(async () => {
      if (search) {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(search, 'bun test');
        search.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    expect(harness.host.textContent).toContain('bun test');
    expect(harness.host.textContent).not.toContain('Inspect the repository');
  });

  test('expands a row into its structured detail and raw JSON', async () => {
    await openBrowser();
    const row = harness.host.querySelector('[data-browser-entry="a1"] button');
    expect(row).not.toBeNull();
    await act(async () => clickButton(row));
    expect(harness.host.textContent).toContain('Request input');

    const json = findButton('Raw JSON');
    await act(async () => json?.click());
    expect(harness.host.textContent).toContain('"role": "assistant"');
  });
});

describe('context activity tab', () => {
  test('shows merged events, file ranking, and command execution', async () => {
    currentBreakdown = breakdownOf({
      events: [{ id: 'e1', kind: 'compaction', timestamp: 3_000, tokensBefore: 50_000, tokensAfter: 10_000 }],
    });
    await render();
    const activity = findButton('Activity');
    await act(async () => activity?.click());

    expect(harness.host.textContent).toContain('Compaction');
    expect(harness.host.textContent).toContain('a.ts');
    expect(harness.host.textContent).toContain('bun test');

    const fileButton = harness.host.querySelector('button[aria-label="/repo/app/a.ts"]');
    expect(fileButton).not.toBeNull();
  });
});

describe('context family tab', () => {
  const queuedNotes: SubsessionQueuedNotesSnapshot = {
    parentSessionId: SESSION_ID,
    wakePausedReason: 'wake_cap',
    notes: [{
      noteId: 'note-1',
      parentSessionId: SESSION_ID,
      childSessionId: 'child-1',
      title: 'Child phase',
      ending: 'finished',
      turnOrigin: 'agent',
      excerpt: 'Task done',
      totalChars: 400,
      createdAt: 3_000,
      contextUsage: { tokens: 92_500, contextWindow: 100_000, percent: 92.5 },
    }],
  };

  test('shows the family tab for a queued note and renders its context usage', async () => {
    await render();
    await act(async () => pushHandlers.forEach((handler) => handler({
      channel: 'subsession.queuedNotesChanged',
      data: queuedNotes,
    })));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(findButton('Family')).toBeDefined();

    const family = findButton('Family');
    await act(async () => family?.click());
    expect(harness.host.textContent).toContain('Child phase');
    expect(harness.host.textContent).toContain('93%');
    expect(harness.host.textContent).toContain('Automatic wake is paused');
  });

  test('shows a Pi subagent row and opens it', async () => {
    usePiSubagentsStore.setState({
      bySession: {
        [SESSION_ID]: {
          subagents: [{
            childSessionId: 'pi-child-1',
            role: 'reviewer',
            description: 'Review the diff',
            status: 'running',
            startedAt: Date.now() - 5_000,
          }],
          resources: null,
          loaded: true,
          loading: false,
          error: null,
        },
      },
      order: [SESSION_ID],
    });
    await render();
    const family = findButton('Family');
    expect(family).toBeDefined();
    await act(async () => family?.click());
    expect(harness.host.textContent).toContain('Review the diff');

    const openTab = spyOn(useUIStore.getState(), 'openContextPanelTab');
    spies.push(openTab);
    const row = harness.host.querySelector('button[aria-label="Review the diff"]');
    await act(async () => clickButton(row));
    expect(openTab.mock.calls.length).toBe(1);
  });
});
