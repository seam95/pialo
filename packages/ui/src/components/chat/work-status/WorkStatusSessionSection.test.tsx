import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import type { McpStatusSnapshot, SessionContextBreakdown } from '@pialo/contracts';

import type { AssistantMessage, Message, Part, ToolPart } from '@/lib/pi/model';
import { DedicatedMobileAppProvider, type MobileAppActions } from '@/apps/mobileAppContext';
import { piClient } from '@/lib/pi/client';
import { I18nProvider } from '@/lib/i18n';
import { useConfigStore } from '@/stores/useConfigStore';
import { setPiCatalog, usePiCatalogStore } from '@/stores/piCatalog';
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

const readToolPart = (messageID: string, callID: string, path: string): ToolPart => ({
  id: `${messageID}:${callID}`,
  sessionID: SESSION_ID,
  messageID,
  type: 'tool',
  callID,
  tool: 'read',
  state: {
    status: 'completed',
    input: { path },
    output: `---\nname: ${path.split('/').at(-2) ?? 'skill'}\ndescription: Skill description\n---\n`,
    metadata: {},
    time: { start: 10, end: 11 },
  },
});

const skillCatalogEntry = (name: string, path: string) => ({
  name,
  description: `${name} description`,
  path,
  scope: 'project' as const,
  disableModelInvocation: false,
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
    {
      name: 'mcp__dbx__run_query',
      serverName: 'dbx',
      toolName: 'run_query',
      exposure: 'deferred',
      loaded: false,
      tokens: 31_100,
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

const defaultMcpStatus: McpStatusSnapshot = {
  directory: DIRECTORY,
  projectTrusted: true,
  servers: [
    {
      name: 'context7',
      scope: 'user',
      source: 'user',
      transport: 'http',
      state: 'connected',
      enabled: true,
      fingerprint: 'fp1',
      target: 'https://context7.example',
      tools: ['query-docs'],
    },
    {
      name: 'dbx',
      scope: 'project',
      source: 'project',
      transport: 'stdio',
      state: 'connected',
      enabled: true,
      fingerprint: 'fp2',
      target: 'dbx',
    },
  ],
};

describe('WorkStatusSessionSection', () => {
  let harness: Harness;
  let previousExpanded: ReturnType<typeof useUIStore.getState>['workStatusExpandedSections'];
  let previousOpenContextFile: ReturnType<typeof useUIStore.getState>['openContextFile'];
  let previousOpenContextOverview: ReturnType<typeof useUIStore.getState>['openContextOverview'];
  let previousOpenSettingsAt: ReturnType<typeof useUIStore.getState>['openSettingsAt'];
  let previousProviders: ReturnType<typeof useConfigStore.getState>['providers'];
  let spies: Array<{ mockRestore: () => void }> = [];
  let currentBreakdown: SessionContextBreakdown;
  let currentMcpStatus: McpStatusSnapshot;
  let getBreakdownSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    harness = createHarness();
    previousExpanded = useUIStore.getState().workStatusExpandedSections;
    previousOpenContextFile = useUIStore.getState().openContextFile;
    previousOpenContextOverview = useUIStore.getState().openContextOverview;
    previousOpenSettingsAt = useUIStore.getState().openSettingsAt;
    previousProviders = useConfigStore.getState().providers;

    usePiCatalogStore.setState({ currentDirectory: null, revision: 0, directories: new Map() });
    useUIStore.setState({ workStatusExpandedSections: {} });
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
    currentMcpStatus = defaultMcpStatus;
    getBreakdownSpy = spyOn(piClient, 'getSessionContextBreakdown').mockImplementation(async () => currentBreakdown);

    spies = [
      getBreakdownSpy,
      spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = input instanceof Request ? input.url : String(input);
        return Response.json(url.includes('/api/fs/home') ? { home: '/home/test' } : {});
      }),
      spyOn(piClient, 'mcpStatus').mockImplementation(async () => currentMcpStatus),
      spyOn(piClient, 'subscribePushes').mockImplementation(() => () => undefined),
      spyOn(piClient, 'subscribeStatus').mockImplementation(() => () => undefined),
    ];

    setPiCatalog(
      DIRECTORY,
      [],
      Array.from({ length: 20 }, (_, index) => skillCatalogEntry(`skill-${index}`, `${DIRECTORY}/.agents/skills/skill-${index}/SKILL.md`)),
    );
  });

  afterEach(async () => {
    for (const spy of spies) spy.mockRestore();
    if (harness.root) await act(async () => harness.root?.unmount());
    await act(async () => {
      useUIStore.setState({
        workStatusExpandedSections: previousExpanded,
        openContextFile: previousOpenContextFile,
        openContextOverview: previousOpenContextOverview,
        openSettingsAt: previousOpenSettingsAt,
      });
      useConfigStore.setState({ providers: previousProviders });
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

  const setSessionMessages = async (messages: Message[], parts: Record<string, Part[]>): Promise<void> => {
    const store = getSyncChildStores().ensureChild(DIRECTORY, { bootstrap: false });
    await act(async () => {
      store.setState((state) => ({
        ...state,
        message: { ...state.message, [SESSION_ID]: messages },
        part: { ...state.part, ...parts },
      }));
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  };

  const findRowButtonByLabel = (label: string): HTMLButtonElement | undefined => (
    Array.from(harness.host.querySelectorAll('button')).find((button) => {
      if (button.getAttribute('aria-label') === label) return true;
      const labelledBy = button.getAttribute('aria-labelledby');
      if (!labelledBy) return false;
      return document.getElementById(labelledBy)?.textContent === label;
    })
  );

  test('renders segmented bar, category breakdown rows, headline usage, and deferred dash rows', async () => {
    await render();

    const text = harness.host.textContent ?? '';
    expect(text).toContain('57.0% used');
    expect(text).toContain('57K / 100K');
    expect(text).toContain('Messages');
    expect(text).toContain('Free space');
    expect(text).toContain('MCP tools (deferred)');
    expect(text).toContain('31.1K');
    expect(text).toContain('\u2014');

    const segments = harness.host.querySelectorAll('[data-breakdown-segment]');
    expect(Array.from(segments).map((node) => node.getAttribute('data-breakdown-segment'))).toEqual([
      'messages',
      'skills',
      'system_prompt',
      'mcp_tools',
      'memory_files',
      'other',
    ]);
    expect(harness.reports.at(-1)).toEqual(['session', true]);
  });

  test('shows since_last_update delta when live assistant tokens exceed snapshot total', async () => {
    await render();
    await setSessionMessages(
      [assistantMessage('a1', { input: 59_000, output: 1_000 }, 'stop')],
      { a1: [] },
    );

    const text = harness.host.textContent ?? '';
    expect(text).toContain('60.0% used');
    expect(text).toContain('60K / 100K');
    expect(text).toContain('Since last update');
    expect(text).toContain('3K');
    expect(harness.host.querySelector('[data-breakdown-segment="since_last_update"]')).not.toBeNull();
  });

  test('supports dotted-underline category actions and opening instruction files', async () => {
    const openedFiles: Array<[string, string]> = [];
    const openedSettings: Array<[string, string | null | undefined]> = [];
    useUIStore.setState({
      openContextFile: (dir, filePath) => { openedFiles.push([dir, filePath]); },
      openSettingsAt: (page, item) => { openedSettings.push([page, item]); },
    });

    await render();

    const manageSkillsBtn = harness.host.querySelector<HTMLButtonElement>('button[aria-label="Manage skills"]');
    const manageMcpBtn = harness.host.querySelector<HTMLButtonElement>('button[aria-label="Manage MCP servers"]');
    const revealMemoryBtn = harness.host.querySelector<HTMLButtonElement>('button[aria-label="View instruction files"]');
    expect(manageSkillsBtn).not.toBeNull();
    expect(manageMcpBtn).not.toBeNull();
    expect(revealMemoryBtn).not.toBeNull();

    await act(async () => { manageSkillsBtn?.click(); });
    await act(async () => { manageMcpBtn?.click(); });
    expect(openedSettings).toEqual([
      ['skills.installed', 'skills.list'],
      ['mcp', undefined],
    ]);

    expect(harness.host.textContent).not.toContain('AGENTS.md');
    await act(async () => { revealMemoryBtn?.click(); });
    expect(useUIStore.getState().workStatusExpandedSections['session.memoryFiles']).toBe(true);
    expect(harness.host.textContent).toContain('AGENTS.md');

    const openMemoryBtn = harness.host.querySelector<HTMLButtonElement>('button[aria-label="Open AGENTS.md"]');
    expect(openMemoryBtn).not.toBeNull();
    await act(async () => { openMemoryBtn?.click(); });
    expect(openedFiles).toEqual([[DIRECTORY, `${DIRECTORY}/AGENTS.md`]]);
  });

  test('tracks loaded skills, persists collapse, opens skill targets, and avoids re-renders while streaming text', async () => {
    const openedFiles: Array<[string, string]> = [];
    const openedSettings: Array<[string, string | null | undefined]> = [];
    useUIStore.setState({
      openContextFile: (dir, filePath) => { openedFiles.push([dir, filePath]); },
      openSettingsAt: (page, item) => { openedSettings.push([page, item]); },
    });

    await render();
    expect(findRowButtonByLabel('Skills')).toBeUndefined();

    await setSessionMessages(
      [assistantMessage('a1')],
      {
        a1: [
          readToolPart('a1', 'c1', '.agents/skills/skill-0/SKILL.md'),
          { id: 'a1:text:0', sessionID: SESSION_ID, messageID: 'a1', type: 'text', text: 'Checking' },
        ],
      },
    );

    const skillsButton = findRowButtonByLabel('Skills');
    expect(skillsButton?.getAttribute('aria-expanded')).toBe('true');
    expect(harness.host.textContent).toContain('skill-0');
    expect(harness.host.textContent).toContain('650');

    const rendersBeforeStreaming = harness.renders;
    await setSessionMessages(
      [assistantMessage('a1')],
      {
        a1: [
          readToolPart('a1', 'c1', '.agents/skills/skill-0/SKILL.md'),
          { id: 'a1:text:0', sessionID: SESSION_ID, messageID: 'a1', type: 'text', text: 'Checking more streamed output...' },
        ],
      },
    );
    expect(harness.renders).toBe(rendersBeforeStreaming);

    await act(async () => { skillsButton?.click(); });
    expect(useUIStore.getState().workStatusExpandedSections['session.skills']).toBe(false);
    expect(harness.host.textContent).not.toContain('skill-0');

    await act(async () => { findRowButtonByLabel('Skills')?.click(); });
    const skillRow = harness.host.querySelector<HTMLButtonElement>('button[aria-label="Open skill skill-0"]');
    await act(async () => { skillRow?.click(); });
    expect(openedFiles).toEqual([[DIRECTORY, `${DIRECTORY}/.agents/skills/skill-0/SKILL.md`]]);

    await setSessionMessages(
      [assistantMessage('a1')],
      {
        a1: [
          {
            id: 'a1:c2',
            sessionID: SESSION_ID,
            messageID: 'a1',
            type: 'tool',
            callID: 'c2',
            tool: 'skill',
            state: {
              status: 'completed',
              input: { id: 'builtin-helper' },
              output: '<skill_content/>',
              metadata: { name: 'builtin-helper', directory: 'skill://builtin-helper' },
              time: { start: 12, end: 13 },
            },
          },
        ],
      },
    );
    const builtinRow = harness.host.querySelector<HTMLButtonElement>('button[aria-label="Open skill builtin-helper"]');
    await act(async () => { builtinRow?.click(); });
    expect(openedSettings).toEqual([['skills.installed', 'skills.list']]);
  });

  test('expands MCP tools list and sorts MCP servers with attention auto-expand', async () => {
    const openedSettings: Array<[string, string | null | undefined]> = [];
    useUIStore.setState({
      openSettingsAt: (page, item) => { openedSettings.push([page, item]); },
    });

    currentMcpStatus = {
      directory: DIRECTORY,
      projectTrusted: true,
      servers: [
        {
          name: 'zeta-connected',
          scope: 'project',
          source: 'project',
          transport: 'stdio',
          state: 'connected',
          enabled: true,
          fingerprint: 'fp1',
          target: 'zeta',
        },
        {
          name: 'alpha-auth',
          scope: 'user',
          source: 'user',
          transport: 'http',
          state: 'needs-auth',
          enabled: true,
          fingerprint: 'fp2',
          target: 'https://alpha.example',
        },
        {
          name: 'beta-failed',
          scope: 'project',
          source: 'project',
          transport: 'stdio',
          state: 'failed',
          enabled: true,
          fingerprint: 'fp3',
          target: 'beta',
          detail: 'Process exited',
        },
      ],
    };

    await render();

    const mcpServersGroup = harness.host.querySelector('[data-session-group="mcp-servers"]');
    expect(mcpServersGroup).not.toBeNull();
    const serversText = mcpServersGroup?.textContent ?? '';
    expect(serversText).toContain('alpha-auth');
    expect(serversText).toContain('Sign in');
    expect(serversText).toContain('beta-failed');
    expect(serversText).toContain('Failed');
    expect(serversText.indexOf('alpha-auth')).toBeLessThan(serversText.indexOf('beta-failed'));
    expect(serversText.indexOf('beta-failed')).toBeLessThan(serversText.indexOf('zeta-connected'));

    const mcpToolsButton = findRowButtonByLabel('MCP tools');
    expect(mcpToolsButton?.getAttribute('aria-expanded')).toBe('false');
    await act(async () => { mcpToolsButton?.click(); });

    const mcpToolsGroupText = harness.host.querySelector('[data-session-group="mcp-tools"]')?.textContent ?? '';
    expect(mcpToolsGroupText).toContain('context7 · query-docs');
    expect(mcpToolsGroupText).toContain('3.6K');
    expect(mcpToolsGroupText).toContain('dbx · run_query');

    const openMcpBtns = harness.host.querySelectorAll<HTMLButtonElement>('button[aria-label="Open MCP settings"]');
    expect(openMcpBtns.length).toBeGreaterThan(0);
    await act(async () => { openMcpBtns[0]?.click(); });
    expect(openedSettings).toEqual([['mcp', undefined]]);
  });

  test('renders compacted state without free space or delta row', async () => {
    currentBreakdown = makeBreakdown({
      compacted: true,
      measured: false,
      usedTokens: 20_000,
      categories: [
        { id: 'skills', kind: 'used', tokens: 7_300 },
        { id: 'system_prompt', kind: 'used', tokens: 6_400 },
        { id: 'mcp_tools_deferred', kind: 'deferred', tokens: 31_100 },
      ],
    });

    await render();
    const text = harness.host.textContent ?? '';
    expect(text).toContain('Compacted');
    expect(text).not.toContain('Free space');
    expect(text).not.toContain('Since last update');
    expect(text).not.toContain('% used');
  });

  test('handles draft session without fetching breakdown and falls back cleanly on RPC error', async () => {
    await render(null);
    expect(getBreakdownSpy).not.toHaveBeenCalled();
    expect(harness.reports.at(-1)).toEqual(['session', true]);

    await act(async () => {
      harness.root?.unmount();
    });
    harness.root = null;

    getBreakdownSpy.mockRejectedValue(new Error('offline'));
    await render(SESSION_ID);
    await setSessionMessages(
      [assistantMessage('a1', { input: 20_000, output: 500 }, 'stop')],
      { a1: [] },
    );

    const text = harness.host.textContent ?? '';
    expect(text).toContain('20.5% used');
    expect(text).toContain('20.5K / 100K');
    expect(harness.host.querySelector('[data-session-breakdown]')).toBeNull();
  });

  test('routes mobile file clicks to the workspace Files tab without closing the drawer and disables inert context headline click', async () => {
    const openedFiles: Array<[string, string]> = [];
    const openedSettings: Array<[string, string | null | undefined]> = [];
    const openedOverviews: string[] = [];
    let leaveCalls = 0;
    let openFilesTabCalls = 0;

    const mobileActions: MobileAppActions = {
      openChanges: () => undefined,
      openFiles: () => { openFilesTabCalls += 1; },
    };

    useUIStore.setState({
      openContextFile: (dir, filePath) => { openedFiles.push([dir, filePath]); },
      openContextOverview: (dir) => { openedOverviews.push(dir); },
      openSettingsAt: (page, item) => { openedSettings.push([page, item]); },
      workStatusExpandedSections: { 'session.memoryFiles': true },
    });

    const { createRoot } = await import('react-dom/client');
    const root = createRoot(harness.host);
    harness.root = root;
    await act(async () => {
      root.render(
        <I18nProvider>
          <SyncProvider sdk={{}} directory={DIRECTORY}>
            <DedicatedMobileAppProvider actions={mobileActions}>
              <LeaveWorkStatusContext.Provider value={() => { leaveCalls += 1; }}>
                <WorkStatusTouchContext.Provider value>
                  <PresenceContext.Provider value={(id, present) => { harness.reports.push([id, present]); }}>
                    <WorkStatusSessionSection sessionId={SESSION_ID} directory={DIRECTORY} />
                  </PresenceContext.Provider>
                </WorkStatusTouchContext.Provider>
              </LeaveWorkStatusContext.Provider>
            </DedicatedMobileAppProvider>
          </SyncProvider>
        </I18nProvider>,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(harness.host.querySelector('button[aria-label="Open context details"]')).toBeNull();
    expect(openedOverviews).toEqual([]);

    await setSessionMessages(
      [assistantMessage('a1')],
      {
        a1: [
          readToolPart('a1', 'c1', '.agents/skills/skill-0/SKILL.md'),
          {
            id: 'a1:c2',
            sessionID: SESSION_ID,
            messageID: 'a1',
            type: 'tool',
            callID: 'c2',
            tool: 'skill',
            state: {
              status: 'completed',
              input: { id: 'builtin-mobile' },
              output: '<skill_content/>',
              metadata: { name: 'builtin-mobile', directory: 'skill://builtin-mobile' },
              time: { start: 12, end: 13 },
            },
          },
        ],
      },
    );

    const openMemoryBtn = harness.host.querySelector<HTMLButtonElement>('button[aria-label="Open AGENTS.md"]');
    const openSkillBtn = harness.host.querySelector<HTMLButtonElement>('button[aria-label="Open skill skill-0"]');
    const openBuiltinBtn = harness.host.querySelector<HTMLButtonElement>('button[aria-label="Open skill builtin-mobile"]');

    await act(async () => { openMemoryBtn?.click(); });
    await act(async () => { openSkillBtn?.click(); });
    expect(openFilesTabCalls).toBe(2);
    expect(leaveCalls).toBe(0);
    expect(openedFiles).toEqual([
      [DIRECTORY, `${DIRECTORY}/AGENTS.md`],
      [DIRECTORY, `${DIRECTORY}/.agents/skills/skill-0/SKILL.md`],
    ]);

    await act(async () => { openBuiltinBtn?.click(); });
    expect(leaveCalls).toBe(1);
    expect(openedSettings).toEqual([['skills.installed', 'skills.list']]);
  });

  test('refetches after manual compaction completes and on equal-length idle branch switches without keeping stale used buckets', async () => {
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
        { id: 'memory_files', kind: 'used', tokens: 2_200 },
        { id: 'mcp_tools_deferred', kind: 'deferred', tokens: 31_100 },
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
    const text = harness.host.textContent ?? '';
    expect(text).toContain('Compacted');
    expect(text).not.toContain('Free space');
    expect(text).not.toContain('Messages');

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
