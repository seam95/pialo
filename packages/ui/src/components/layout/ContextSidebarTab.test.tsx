import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import type { HostPiSettings, SessionContextBreakdown, SessionContextRequestSnapshot, SessionStats, SubsessionQueuedNotesSnapshot, WsPush } from '@pialo/contracts';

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
  'PointerEvent',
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

const trendStep = {
  entryId: 'a1',
  index: 0,
  turn: 1,
  role: 'assistant' as const,
  label: 'Step 1',
  timestamp: 2_000,
  windowTokens: 50_000,
  delta: null,
  prefixTokens: 10_000,
  assistantTokens: 10_000,
  toolResultTokens: 30_000,
  cacheReadTokens: 40_000,
  cacheWriteTokens: 500,
  uncachedInputTokens: 9_500,
  cacheHitPercent: 80,
  durationMs: 400,
  cost: 0.031,
  flag: 'cache_miss' as const,
  missedCost: 0.02,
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
    { id: 'system_tools', kind: 'used', tokens: 500 },
    { id: 'mcp_tools', kind: 'used', tokens: 300 },
    { id: 'memory_files', kind: 'used', tokens: 400 },
    { id: 'skills', kind: 'used', tokens: 120 },
    { id: 'mcp_instructions', kind: 'used', tokens: 40 },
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
  systemPromptSections: [{ name: 'base', tokens: 8_000 }, { name: 'pialo-todos', tokens: 2_000 }],
  systemTools: [{ name: 'bash', exposure: 'direct', loaded: true, tokens: 500 }],
  cacheWaste: { missedTokens: 2_048, missedCost: 0.02, missCount: 1 },
  trendSteps: [trendStep],
  events: [{ id: 'c1', kind: 'compaction', timestamp: 3_000, entryId: 'c1', tokensBefore: 50_000, tokensAfter: 10_000 }],
  ...overrides,
});

const requestOf = (overrides: Partial<SessionContextRequestSnapshot> = {}): SessionContextRequestSnapshot => ({
  model: 'anthropic/claude-sonnet-4-6',
  contextWindow: 200_000,
  selectedStepId: 'current',
  totalTokens: 60_000,
  compacted: false,
  truncated: false,
  steps: [{
    id: 'a1',
    index: 0,
    turn: 1,
    role: 'assistant',
    label: 'Step 1',
    timestamp: 2_000,
    windowTokens: 50_000,
    delta: null,
    cacheReadTokens: 40_000,
    cacheWriteTokens: 500,
    uncachedInputTokens: 9_500,
    cacheHitPercent: 80,
    durationMs: 400,
    flag: 'cache_miss',
  }],
  toolSchemas: {
    bash: {
      name: 'bash',
      description: 'Run a command',
      parameters: { type: 'object', properties: { command: { type: 'string' } } },
    },
  },
  items: [
    {
      id: 'prefix:system',
      category: 'system',
      kind: 'system_prompt',
      title: 'System prompt',
      tokens: 1_000,
      isNew: false,
      step: 0,
      turn: 0,
      timestamp: 1,
      meta: {},
      content: 'Base prompt',
    },
    {
      id: 'user:u1',
      entryId: 'u1',
      category: 'user',
      kind: 'user',
      title: 'Inspect the repository',
      tokens: 100,
      isNew: false,
      step: 0,
      turn: 1,
      timestamp: 1_000,
      meta: {},
      content: 'Inspect the repository',
    },
    {
      id: 'assistant:a1',
      entryId: 'a1',
      category: 'assistant',
      kind: 'assistant',
      title: 'Step 1',
      tokens: 200,
      isNew: true,
      step: 0,
      turn: 1,
      timestamp: 2_000,
      meta: {},
      content: 'I will run the test',
      thinking: 'Let me check',
    },
    {
      id: 'tool:t1',
      entryId: 't1',
      toolCallId: 't1',
      category: 'tool_result',
      kind: 'tool_result',
      title: 'bash',
      tokens: 300,
      isNew: true,
      step: 0,
      turn: 1,
      timestamp: 3_000,
      meta: {},
      toolName: 'bash',
      toolArgs: { command: 'bun test' },
      toolResult: 'passed',
    },
    {
      id: 'tool:t2',
      entryId: 't2',
      toolCallId: 't2',
      category: 'tool_result',
      kind: 'tool_result',
      title: 'edit',
      tokens: 50,
      isNew: true,
      step: 0,
      turn: 1,
      timestamp: 3_000,
      meta: {},
      toolName: 'edit',
      toolArgs: { path: 'a.ts' },
      toolResult: 'edited',
    },
  ],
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
    entryID: id,
    sessionID: SESSION_ID,
    role: 'assistant',
    time: { created: 2_000, firstToken: 2_100, responseCompleted: 2_400, completed: 2_400 },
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
    entryID: id,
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
let observedWidth: number;
let currentRequest: SessionContextRequestSnapshot;
let getRequestSpy: { mock: { calls: unknown[][] } };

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
    PointerEvent: dom.PointerEvent,
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      queueMicrotask(() => callback(0));
      return 0;
    },
    cancelAnimationFrame: () => undefined,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    ResizeObserver: class ResizeObserverStub {
      private readonly callback: (entries: Array<{ contentRect: { width: number } }>) => void;
      constructor(callback: (entries: Array<{ contentRect: { width: number } }>) => void) {
        this.callback = callback;
      }
      observe(): void {
        this.callback([{ contentRect: { width: observedWidth } }]);
      }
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

const allButtons = (): HTMLButtonElement[] => Array.from(document.querySelectorAll('button'));

const findButton = (label: string): HTMLButtonElement | undefined => (
  allButtons().find((button) => (
    button.getAttribute('aria-label') === label
    || (button.textContent?.trim().startsWith(label) === true && !button.hasAttribute('aria-label'))
  ))
);

const findTextButton = (label: string): HTMLButtonElement | undefined => (
  allButtons().find((button) => button.textContent?.trim() === label && !button.hasAttribute('aria-label'))
);

const findActivityTab = (label: string): HTMLButtonElement | undefined => (
  Array.from(document.querySelectorAll<HTMLButtonElement>('button[role="tab"]')).find((button) => {
    const text = button.textContent?.trim() ?? '';
    return text === label || text.startsWith(`${label} `);
  })
);

beforeEach(async () => {
  observedWidth = 900;
  harness = createHarness();
  currentBreakdown = breakdownOf();
  currentStats = statsOf();
  currentRequest = requestOf();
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

  pushHandlers = [];
  usePiSubagentsStore.setState({ bySession: {}, order: [] });
  spies = [
    spyOn(piClient, 'getSessionContextBreakdown').mockImplementation(async () => currentBreakdown),
    (() => {
      const spy = spyOn(piClient, 'getSessionContextRequest').mockImplementation(async () => currentRequest);
      getRequestSpy = spy;
      return spy;
    })(),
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

describe('context panel views', () => {
  test('switches between overview and trajectory without loading server request details early', async () => {
    await render();
    expect(findButton('Overview')).toBeDefined();
    expect(findButton('Trajectory')).toBeDefined();
    expect(findButton('Raw request')).toBeUndefined();
    expect(findButton('Browser')).toBeUndefined();
    expect(piClient.getSessionContextRequest).not.toHaveBeenCalled();

    await act(async () => clickButton(findButton('Trajectory')));
    expect(findButton('Overview')).toBeDefined();
    expect(harness.host.querySelector('[role="toolbar"][aria-label="Trajectory toolbar"]')).not.toBeNull();
    expect(piClient.getSessionContextRequest).not.toHaveBeenCalled();
  });

  test('omits an in-page compact button and shows auto-compact status with a settings link', async () => {
    const openSettingsAt = spyOn(useUIStore.getState(), 'openSettingsAt');
    spies.push(openSettingsAt);
    await render();
    expect(findButton('Compact')).toBeUndefined();
    expect(harness.host.textContent).toContain('Auto-compact reserve 16.4K');

    const settingsBtn = findTextButton('Settings');
    expect(settingsBtn).toBeDefined();
    await act(async () => clickButton(settingsBtn));
    expect(openSettingsAt).toHaveBeenCalled();
    expect(openSettingsAt.mock.calls[0]).toEqual(['behavior', 'sessions.compaction-auto']);

    await act(async () => harness.root?.unmount());
    harness.root = null;
    usePiSettingsStore.setState({
      settings: { ...settings, compaction: { ...settings.compaction, enabled: false } },
      status: 'ready',
      saving: false,
      error: null,
    });
    await render();
    expect(harness.host.textContent).toContain('Auto-compact off');
  });

  test('renders deferred tool estimates, expandable resource counts, and latest compaction date', async () => {
    currentBreakdown = breakdownOf({
      categories: [
        ...breakdownOf().categories,
        { id: 'mcp_tools_deferred', kind: 'deferred', tokens: 27_800 },
        { id: 'system_tools_deferred', kind: 'deferred', tokens: 3_900 },
      ],
      mcpTools: [
        ...breakdownOf().mcpTools,
        {
          name: 'mcp__github__list_issues',
          serverName: 'github',
          toolName: 'list_issues',
          exposure: 'deferred',
          loaded: false,
          tokens: 1_200,
        },
      ],
      events: [{ id: 'c1', kind: 'compaction', timestamp: Date.UTC(2025, 10, 14, 12, 0, 0), entryId: 'c1', tokensBefore: 50_000, tokensAfter: 10_000 }],
    });
    await render();
    expect(harness.host.textContent).toContain('Free space');
    expect(harness.host.textContent).toContain('MCP tools (deferred)');
    expect(harness.host.textContent).toContain('27.8K');
    expect(harness.host.textContent).toContain('System tools (deferred)');
    expect(harness.host.textContent).toContain('3.9K');
    expect(harness.host.textContent).toContain('Compacted');

    const skillsResource = findButton('Skills');
    expect(skillsResource).toBeDefined();
    await act(async () => clickButton(skillsResource));
    expect(harness.host.textContent).toContain('review');
  });

  test('switches the trend card to the step metrics table and jumps to the selected step', async () => {
    await render();
    const tableTab = findTextButton('Step table');
    expect(tableTab).toBeDefined();
    await act(async () => clickButton(tableTab));
    const stepRow = harness.host.querySelector('tr[data-trend-step="step:a1"]');
    expect(stepRow).not.toBeNull();
    await act(async () => stepRow?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getRequestSpy.mock.calls).toHaveLength(0);
    expect(findButton('Request #1')?.getAttribute('aria-pressed')).toBe('true');
  });

  test('renders five breakdown groups and expands tool results and system details in place', async () => {
    await render();
    expect(harness.host.textContent).toContain('30.0% used');
    expect(findButton('Tool output')).toBeDefined();
    expect(findButton('Assistant replies')).toBeDefined();
    expect(findButton('System and injected')).toBeDefined();
    expect(findButton('Tool definitions')).toBeDefined();
    expect(findButton('Your messages')).toBeDefined();

    await act(async () => clickButton(findButton('Tool output')));
    expect(harness.host.textContent).toContain('bash');
    expect(harness.host.textContent).toContain('3 calls');

    await act(async () => clickButton(findButton('System and injected')));
    expect(harness.host.textContent).toContain('pialo-todos');
    expect(harness.host.textContent).toContain('AGENTS.md');

    await act(async () => clickButton(findButton('Tool definitions')));
    const bashRow = allButtons().find((button) => button.textContent?.trim().startsWith('bash'));
    expect(bashRow).toBeDefined();
    await act(async () => bashRow?.click());
    expect(harness.host.textContent).not.toContain('Current context');
  });

  test('hides the percentage and the group list for a compacted session', async () => {
    currentBreakdown = breakdownOf({ compacted: true, usedTokens: 10_000 });
    await render();
    expect(harness.host.textContent).toContain('Compacted');
    expect(harness.host.textContent).not.toContain('30.0% used');
    expect(findButton('Tool output')).toBeUndefined();
  });

  test('switches to the recent usage and the three trend modes and jumps through real ids', async () => {
    await render();
    expect(harness.host.textContent).toContain('89.6%');

    await act(async () => clickButton(findTextButton('Recent')));
    expect(harness.host.textContent).toContain('80.0%');
    expect(harness.host.textContent).toContain('$0.03');

    await act(async () => clickButton(findTextButton('Cache')));
    const chart = harness.host.querySelector('svg');
    expect(chart?.getAttribute('preserveAspectRatio')).toBeNull();

    const bars = harness.host.querySelectorAll('[data-trend-step]');
    expect(bars.length).toBeGreaterThan(0);
    await act(async () => bars[0]?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(harness.host.textContent).not.toContain('Current context');
    expect(findButton('Request #1')?.getAttribute('aria-pressed')).toBe('true');
    expect(getRequestSpy.mock.calls).toHaveLength(0);

    await act(async () => clickButton(findButton('Overview')));
    await act(async () => clickButton(findButton('Cache hit')));
    expect(harness.host.textContent).not.toContain('Current context');
    expect(findButton('Request #1')?.getAttribute('aria-pressed')).toBe('true');
  });

  test('switches the activity tabs, shows the loaded tail, and opens a file', async () => {
    const openContextFile = spyOn(useUIStore.getState(), 'openContextFile');
    spies.push(openContextFile);
    await render();
    expect(harness.host.textContent).toContain('Last 2 messages');

    const file = harness.host.querySelector('button[aria-label="/repo/app/a.ts"]');
    expect(file).not.toBeNull();
    await act(async () => clickButton(file));
    expect(openContextFile).toHaveBeenCalled();

    await act(async () => clickButton(findActivityTab('Commands')));
    const command = harness.host.querySelector('button[aria-label="bun test"]');
    expect(command).not.toBeNull();
    await act(async () => clickButton(command));
    expect(harness.host.textContent).not.toContain('Current context');

    await act(async () => clickButton(findButton('Overview')));
    expect(findActivityTab('Files')?.textContent?.trim()).toBe('Files 2');
    expect(findActivityTab('Commands')?.textContent?.trim()).toBe('Commands 1');
    expect(findActivityTab('Events')?.textContent?.trim()).toBe('Events 1');
    await act(async () => clickButton(findActivityTab('Events')));
    const event = harness.host.querySelector('button[data-event-kind="compaction"]');
    expect(event).not.toBeNull();
  });

  test('takes over the hero readout on breakdown hover and switches the chart legend into an inline readout on bar hover', async () => {
    await render();
    const heroValue = harness.host.querySelector('[data-context-hero-value]');
    expect(heroValue?.textContent).toBe('60K');
    expect(harness.host.querySelector('[data-context-hero-focus]')).toBeNull();

    const toolOutputRow = findButton('Tool output');
    expect(toolOutputRow).toBeDefined();
    await act(async () => {
      toolOutputRow?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    expect(harness.host.querySelector('[data-context-hero-focus="tool_results"]')?.textContent).toContain('Tool output');
    expect(harness.host.querySelector('[data-context-hero-value]')?.textContent).toContain('30K');

    await act(async () => {
      toolOutputRow?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    });
    expect(harness.host.querySelector('[data-context-hero-focus]')).toBeNull();

    const bar = harness.host.querySelector('svg [data-trend-step="step:a1"]');
    expect(bar).not.toBeNull();
    expect(harness.host.querySelector('[data-trend-readout]')).toBeNull();
    await act(async () => {
      bar?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    const readout = harness.host.querySelector('[data-trend-readout="step:a1"]');
    expect(readout).not.toBeNull();
    expect(readout?.textContent).toContain('Step 1');
    expect(readout?.textContent).toContain('80.0%');
    expect(readout?.textContent).toContain('$0.03');
    expect(findTextButton('Auto scale')).toBeDefined();

    await act(async () => {
      bar?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    });
    expect(harness.host.querySelector('[data-trend-readout]')).toBeNull();

    const filesTab = findActivityTab('Files');
    const commandsTab = findActivityTab('Commands');
    expect(filesTab?.tabIndex).toBe(0);
    expect(commandsTab?.tabIndex).toBe(-1);
    filesTab?.focus();
    await act(async () => {
      filesTab?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(findActivityTab('Commands')?.getAttribute('aria-selected')).toBe('true');
    expect(findActivityTab('Commands')?.tabIndex).toBe(0);
  });

  test('switches focus cleanly when jumping from a step to a command from overview', async () => {
    await render();
    const bars = harness.host.querySelectorAll('[data-trend-step]');
    await act(async () => bars[0]?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(findButton('Request #1')?.getAttribute('aria-pressed')).toBe('true');

    await act(async () => clickButton(findButton('Overview')));
    await act(async () => clickButton(findActivityTab('Commands')));
    const command = harness.host.querySelector('button[aria-label="bun test"]');
    await act(async () => clickButton(command));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(harness.host.querySelector('[data-record-id="tool:t1"]')?.getAttribute('data-selected')).toBe('true');
    expect(getRequestSpy.mock.calls).toHaveLength(0);
  });

  test('renders fallback trend bars from window tokens when server trendSteps are absent', async () => {
    currentBreakdown = breakdownOf({ trendSteps: undefined });
    await render();
    const rects = harness.host.querySelectorAll('svg [data-trend-step] rect[fill]:not([fill="transparent"])');
    expect(rects.length).toBeGreaterThan(0);
  });

  test('hides auto-compact status until Pi settings finish loading', async () => {
    usePiSettingsStore.setState({ settings: null, status: 'loading', saving: false, error: null });
    await render();
    expect(harness.host.textContent).not.toContain('Auto-compact off');
    expect(harness.host.textContent).not.toContain('Auto-compact reserve');
  });

  test('places compaction summaries in the between-turns section', async () => {
    messages = [
      ...messages,
      {
        id: 'c1',
        entryID: 'c1',
        sessionID: SESSION_ID,
        role: 'compaction',
        status: 'completed',
        reason: 'auto',
        summary: 'Summary of earlier work',
        time: { created: 3_000 },
      },
    ];
    await render();
    await act(async () => clickButton(findButton('Trajectory')));
    const compactionRow = harness.host.querySelector('[data-record-id="compacted:c1"]');
    expect(compactionRow).not.toBeNull();
    expect(compactionRow?.textContent).toContain('Gap');
    expect(compactionRow?.textContent).toContain('Summary of earlier work');
    expect(harness.host.querySelector('[data-record-id="system:initial"]')).not.toBeNull();
  });

  test('hides the family tab without family members and shows it with a subagent', async () => {
    await render();
    expect(findActivityTab('Family')).toBeUndefined();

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
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(findActivityTab('Family')?.textContent?.trim()).toBe('Family 1');
    await act(async () => clickButton(findActivityTab('Family')));
    expect(harness.host.textContent).toContain('Review the diff');
  });

  test('does not re-render when an unrelated session updates in the same directory', async () => {
    let renders = 0;
    const { createRoot } = await import('react-dom/client');
    harness.root = createRoot(harness.host);
    await act(async () => {
      harness.root?.render(
        <ThemeSystemProvider>
          <I18nProvider>
            <SyncProvider sdk={{}} directory={DIRECTORY}>
              <ContextPanelHeaderSlotProvider value={null}>
                <React.Profiler id="context-panel" onRender={() => { renders += 1; }}>
                  <ContextPanelContent />
                </React.Profiler>
              </ContextPanelHeaderSlotProvider>
            </SyncProvider>
          </I18nProvider>
        </ThemeSystemProvider>,
      );
    });
    await setSessionData();
    const store = getSyncChildStores().ensureChild(DIRECTORY, { bootstrap: false });
    await act(async () => {
      store.setState((state) => ({
        ...state,
        session: [session, sessionOf({ id: 'other-session', title: 'Other 0' })],
      }));
    });
    const rendersBefore = renders;
    await act(async () => {
      store.setState((state) => ({
        ...state,
        session: state.session.map((candidate) => (
          candidate.id === 'other-session' ? { ...candidate, title: 'Other 1' } : candidate
        )),
      }));
    });
    expect(renders).toBe(rendersBefore);
  });

  test('shows a queued note range and the panel header layout', async () => {
    await render({ inPanelHeader: true });
    const toolbar = harness.headerSlot.querySelector('[data-context-panel-toolbar]');
    expect(toolbar).not.toBeNull();
    expect(harness.headerSlot.textContent).toContain('Overview');
    expect(harness.headerSlot.textContent).toContain('Trajectory');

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
      }],
    };
    await act(async () => pushHandlers.forEach((handler) => handler({
      channel: 'subsession.queuedNotesChanged',
      data: queuedNotes,
    })));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(findActivityTab('Family')).toBeDefined();
  });
});

describe('trajectory inspector', () => {
  const settle = async (): Promise<void> => {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  };

  const openTrajectory = async (width = 900): Promise<void> => {
    observedWidth = width;
    await render();
    await act(async () => clickButton(findButton('Trajectory')));
    await settle();
  };

  const clickRow = (selector: string): void => {
    const row = harness.host.querySelector(selector);
    expect(row).not.toBeNull();
    if (row instanceof HTMLElement) row.click();
  };

  test('fetches server request details only when opening SYSTEM or a tool Schema tab', async () => {
    await openTrajectory();
    expect(getRequestSpy.mock.calls).toHaveLength(0);

    await act(async () => clickRow('[data-record-id="tool:t1"] [role="row"]'));
    expect(getRequestSpy.mock.calls).toHaveLength(0);
    await act(async () => clickButton(findTextButton('Schema')));
    await settle();
    expect(getRequestSpy.mock.calls[0]?.[0]).toEqual({ directory: DIRECTORY, sessionId: SESSION_ID });
    expect(harness.host.textContent).toContain('Run a command');

    await act(async () => clickRow('[data-record-id="system:initial"] [role="row"]'));
    await settle();
    expect(harness.host.textContent).toContain('Base prompt');
  });

  test('supports duration mode, three-level collapse summaries, and search across collapsed subcalls', async () => {
    const codemodeTool: ToolPart = {
      id: 'cm1',
      sessionID: SESSION_ID,
      messageID: 'a1',
      type: 'tool',
      callID: 'cm1',
      tool: 'codemode',
      reportedDurationMs: 250,
      state: {
        status: 'completed',
        input: { description: 'Inspect config', code: 'return await tools.read({ path: "package.json" });', language: 'typescript' },
        output: '{"ok":true}',
        time: { start: 2_100, end: 2_350 },
        metadata: {
          toolCalls: [
            { tool: 'read', status: 'completed', input: { path: 'needle-path.ts' }, durationMs: 40 },
          ],
        },
      },
    };
    parts.set('a1', [...(parts.get('a1') ?? []), codemodeTool]);
    await openTrajectory();

    const durationBtn = findButton('Use actual duration');
    expect(durationBtn).toBeDefined();
    await act(async () => clickButton(durationBtn));
    expect(findButton('Use equal-width operations')?.getAttribute('aria-pressed')).toBe('true');

    await act(async () => clickButton(findButton('Collapse all subcalls') ?? findButton('Collapse subcalls')));
    expect(harness.host.querySelector('[data-record-id="subtool:cm1:0"]')).toBeNull();
    expect(harness.host.querySelector('[data-collapsed-summary="tool"]')).not.toBeNull();

    const search = harness.host.querySelector('input[type="search"]');
    expect(search).not.toBeNull();
    await act(async () => {
      if (search instanceof HTMLInputElement) {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(search, 'needle-path.ts');
        search.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    expect(harness.host.querySelector('[data-record-id="subtool:cm1:0"]')).not.toBeNull();

    await act(async () => clickButton(findButton('Clear search')));
    await act(async () => clickButton(harness.host.querySelector('[data-collapsed-summary="tool"] button')));
    expect(harness.host.querySelector('[data-record-id="subtool:cm1:0"]')).not.toBeNull();

    await act(async () => clickButton(findButton('Collapse calls')));
    expect(harness.host.querySelector('[data-record-id="tool:t1"]')).toBeNull();
    expect(harness.host.querySelector('[data-collapsed-summary="assistant"]')).not.toBeNull();
    await act(async () => clickButton(findButton('Expand calls')));

    await act(async () => clickButton(findButton('Collapse turns')));
    expect(harness.host.querySelector('[data-collapsed-summary="turn"]')).not.toBeNull();
    await act(async () => clickButton(findButton('Expand turns')));
    expect(harness.host.querySelector('[data-record-id="tool:t1"]')).not.toBeNull();
  });

  test('renders timeline lanes, selects a record on click, and filters rows with brush drag', async () => {
    await openTrajectory();
    const track = harness.host.querySelector('[aria-label="Timeline overview; drag horizontally to focus events"]');
    expect(track).not.toBeNull();
    expect(harness.host.querySelectorAll('[data-timeline-span]').length).toBeGreaterThan(0);

    if (track instanceof HTMLElement) {
      Object.defineProperty(track, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({ left: 0, top: 0, right: 400, bottom: 60, width: 400, height: 60, x: 0, y: 0, toJSON: () => ({}) }),
      });
    }

    const toolBar = harness.host.querySelector('[data-timeline-span="tool"]');
    expect(toolBar).not.toBeNull();
    const toolIndex = toolBar?.getAttribute('data-timeline-record-index');
    await act(async () => {
      toolBar?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 200 }));
      track?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1, clientX: 200 }));
    });
    expect(harness.host.querySelector(`[data-record-index="${toolIndex}"]`)?.getAttribute('data-selected')).toBe('true');

    await act(async () => {
      track?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 2, clientX: 10 }));
      track?.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 2, clientX: 80 }));
      track?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 2, clientX: 80 }));
    });
    expect(harness.host.querySelectorAll('[data-record-id]').length).toBeLessThan(5);
  });

  test('opens request usage and toggles started timestamp between local time and Unix ms', async () => {
    await openTrajectory();
    await act(async () => clickButton(findButton('Request #1')));
    const details = harness.host.querySelector('aside[aria-label="Event details"]');
    expect(details).not.toBeNull();

    await act(async () => clickButton(findTextButton('Usage')));
    expect(details?.textContent).toContain('This request');
    expect(details?.textContent).toContain('Session total');
    expect(details?.textContent).toContain('10,000 tok');

    await act(async () => clickButton(findTextButton('Timing')));
    const startedButton = details?.querySelector('button[dir="ltr"]');
    expect(startedButton).not.toBeNull();
    expect(startedButton?.textContent).not.toBe('2000');
    await act(async () => clickButton(startedButton));
    expect(startedButton?.textContent).toBe('2000');
  });

  test('renders codemode code view and toggles raw JSON arguments', async () => {
    parts.set('a1', [
      ...(parts.get('a1') ?? []),
      {
        id: 'cm2',
        sessionID: SESSION_ID,
        messageID: 'a1',
        type: 'tool',
        callID: 'cm2',
        tool: 'codemode',
        state: {
          status: 'completed',
          input: { description: 'Read manifest', code: 'return 42;', language: 'typescript' },
          output: '42',
          time: { start: 2_100, end: 2_200 },
        },
      },
    ]);
    await openTrajectory();
    await act(async () => clickRow('[data-record-id="tool:cm2"] [role="row"]'));
    const details = harness.host.querySelector('aside[aria-label="Event details"]');
    expect(details?.textContent).toContain('Read manifest');
    expect(details?.textContent).toContain('return 42;');

    const rawJsonBtn = details?.querySelector('button[aria-label="Raw JSON"]');
    expect(rawJsonBtn).not.toBeNull();
    await act(async () => clickButton(rawJsonBtn));
    expect(details?.textContent).toContain('"description"');
  });

  test('supports wide split detail close and narrow inline expand/collapse', async () => {
    await openTrajectory(900);
    await act(async () => clickRow('[data-record-id="tool:t1"] [role="row"]'));
    expect(harness.host.querySelector('[role="separator"][aria-label="Resize event details"]')).not.toBeNull();
    await act(async () => clickButton(findButton('Close details')));
    expect(harness.host.querySelector('aside[aria-label="Event details"]')).toBeNull();

    await act(async () => harness.root?.unmount());
    harness.root = null;
    await openTrajectory(460);
    const row = harness.host.querySelector('[data-record-id="tool:t1"] [role="row"]');
    await act(async () => {
      if (row instanceof HTMLElement) row.click();
    });
    expect(harness.host.querySelector('[data-record-id="tool:t1"] aside[aria-label="Event details"]')).not.toBeNull();
    await act(async () => {
      if (row instanceof HTMLElement) row.click();
    });
    expect(harness.host.querySelector('[data-record-id="tool:t1"] aside[aria-label="Event details"]')).toBeNull();
  });

  test('keeps model-switched system events on their own content without fetching server request details', async () => {
    messages = [
      ...messages,
      {
        id: 'ms1',
        entryID: 'ms1',
        sessionID: SESSION_ID,
        role: 'model-switched',
        previous: { providerID: 'openai', id: 'gpt-4.1' },
        model: { providerID: 'anthropic', id: 'claude-sonnet-4-6' },
        time: { created: 2_600 },
      },
    ];
    await openTrajectory();
    await act(async () => clickRow('[data-record-id="system:model:ms1"] [role="row"]'));
    await settle();
    expect(getRequestSpy.mock.calls).toHaveLength(0);
    const details = harness.host.querySelector('aside[aria-label="Event details"]');
    expect(details?.textContent).toContain('openai/gpt-4.1 → anthropic/claude-sonnet-4-6');
    expect(details?.textContent).not.toContain('Base prompt');
  });

  test('jumps from an overview command to the exact tool record', async () => {
    await render();
    await act(async () => clickButton(findActivityTab('Commands')));
    const command = harness.host.querySelector('button[aria-label="bun test"]');
    expect(command).not.toBeNull();
    await act(async () => clickButton(command));
    await settle();
    expect(harness.host.querySelector('[data-record-id="tool:t1"]')?.getAttribute('data-selected')).toBe('true');
    expect(harness.host.textContent).toContain('bun test');
    expect(harness.host.textContent).toContain('passed');
  });
});
