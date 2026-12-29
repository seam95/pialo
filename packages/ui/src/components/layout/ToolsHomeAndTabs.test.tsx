import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

const dom = new Window({ url: 'http://tools-home-tabs.test', width: 1280, height: 800 });
const GLOBAL_NAMES = [
  'window', 'document', 'location', 'navigator', 'localStorage', 'HTMLElement', 'HTMLButtonElement',
  'HTMLInputElement', 'Element', 'Node', 'Text', 'SVGElement', 'Event', 'CustomEvent', 'MouseEvent',
  'PointerEvent', 'KeyboardEvent', 'DOMRect', 'MutationObserver', 'ResizeObserver',
  'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'IS_REACT_ACT_ENVIRONMENT',
] as const;

const savedGlobals = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
for (const [name, value] of Object.entries({
  window: dom, document: dom.document, location: dom.location, navigator: dom.navigator,
  localStorage: dom.localStorage, HTMLElement: dom.HTMLElement, HTMLButtonElement: dom.HTMLButtonElement,
  HTMLInputElement: dom.HTMLInputElement, Element: dom.Element, Node: dom.Node, Text: dom.Text,
  SVGElement: dom.SVGElement, Event: dom.Event, CustomEvent: dom.CustomEvent, MouseEvent: dom.MouseEvent,
  PointerEvent: dom.PointerEvent ?? dom.MouseEvent, KeyboardEvent: dom.KeyboardEvent,
  DOMRect: dom.DOMRect, MutationObserver: dom.MutationObserver, ResizeObserver: dom.ResizeObserver,
  getComputedStyle: dom.getComputedStyle.bind(dom),
  requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
  cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');
const { TooltipProvider } = await import('@/components/ui/tooltip');
const { SyncRuntimeContext } = await import('@/sync/sync-runtime-context');
const { ChildStoreManager } = await import('@/sync/child-store');
const { setSyncRefs } = await import('@/sync/sync-refs');
const { keepFileDraft, useFileDraftsStore } = await import('@/lib/fileDrafts');
const { useBtwStore } = await import('@/stores/useBtwStore');
const { useFileSearchStore } = await import('@/stores/useFileSearchStore');
const { usePiSubagentsStore } = await import('@/stores/usePiSubagentsStore');
const { useBackgroundShellsStore } = await import('@/sync/background-shells');
const { useUIStore } = await import('@/stores/useUIStore');
const { useSessionUIStore } = await import('@/sync/session-ui-store');
const { useGlobalSessionsStore } = await import('@/stores/useGlobalSessionsStore');
const { piClient } = await import('@/lib/pi/client');
const { btwPendingComposerKey } = await import('@/lib/btw');
const { createChatDraftIdentity, writeChatDraft } = await import('@/lib/chatDraftPersistence');
const { getRuntimeKey } = await import('@/lib/runtime-switch');
const { ToolsHomeView } = await import('./tools-home/ToolsHomeView');
const { useGuardedTabClose } = await import('./useGuardedTabClose');
const { QuickOpenFileDialog } = await import('./QuickOpenFileDialog');

const DIR = '/repo/tools-test';
const childStores = new ChildStoreManager();
setSyncRefs({}, childStores, DIR);
// SAFETY: ToolsHomeView only reads runtimeKey and childStores via useSessionMessagesSelector in this unit test.
const syncRuntime: React.ComponentProps<typeof SyncRuntimeContext.Provider>['value'] = {
  childStores,
  runtimeKey: 'test',
  currentDirectory: { get: () => DIR, subscribe: () => () => {} },
} as never;

const EMPTY_TABS: readonly import('@/stores/ui/types').ContextPanelTab[] = [];

const GuardHarness: React.FC<{ ids: string[] }> = ({ ids }) => {
  const tabs = useUIStore((state) => state.contextPanelByDirectory[DIR]?.tabs ?? EMPTY_TABS);
  const { requestCloseTabs, dialog } = useGuardedTabClose(DIR, tabs);
  return (
    <>
      <button type="button" data-close-btn="true" onClick={() => requestCloseTabs(ids)}>Close</button>
      {dialog}
    </>
  );
};

describe('ToolsHomeView, QuickOpenFileDialog & useGuardedTabClose', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    useUIStore.setState({
      contextPanelByDirectory: {},
      closedRightTabsByDirectory: {},
      recentFilesByDirectory: { [DIR]: ['/repo/tools-test/a.ts', '/repo/tools-test/b.ts'] },
      toolsHomeSections: { subagents: true, tasks: true, recent: true },
      toolsHomeCollapsedGroups: { subagents: false, tasks: false, recent: false },
    });
    usePiSubagentsStore.setState({ bySession: {} });
    useBackgroundShellsStore.setState({ byId: new Map(), ended: new Map() });
    useSessionUIStore.setState({ currentSessionId: 'ses_1' });
    // SAFETY: minimal session entity fixture for ToolsHomeView tests.
    useGlobalSessionsStore.setState({ entityById: new Map([['ses_1', { id: 'ses_1', directory: DIR, title: 'Main' } as never]]) });
    // SAFETY: resetting drafts map to empty object for test isolation.
    useFileDraftsStore.setState({ drafts: {} } as never);
    useBtwStore.setState({ byParent: {} });
    useFileSearchStore.setState({
      searchFiles: async () => [{ name: 'alpha.ts', path: `${DIR}/alpha.ts`, relativePath: 'alpha.ts', extension: 'ts' }],
    // SAFETY: overriding only searchFiles method needed by QuickOpen and ToolsHome tests.
    } as never);
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  afterAll(async () => {
    await dom.happyDOM.close();
    for (const [name, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  test('clears search query on first Esc event and hides empty-state tools heading and bottom hints', async () => {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    await act(async () => {
      root.render(
        <SyncRuntimeContext.Provider value={syncRuntime}>
          <I18nProvider>
            <TooltipProvider>
              <ToolsHomeView directoryKey={DIR} effectiveDirectory={DIR} visible openTabs={[]} tabLabels={new Map()} />
            </TooltipProvider>
          </I18nProvider>
        </SyncRuntimeContext.Provider>,
      );
    });

    expect(host.querySelector('[data-tools-home-hints="true"]')).toBeNull();
    expect(host.querySelector('[data-tools-home-group="tools"] > button')).toBeNull();
    expect(host.querySelectorAll('[data-active="true"]')).toHaveLength(0);
    expect(host.querySelector('[data-tools-home-count="recent"]')).toBeNull();
    expect(host.querySelector('[data-tools-home-menu="true"]')).not.toBeNull();

    const input = host.querySelector<HTMLInputElement>('input');
    await act(async () => {
      input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    });
    expect(host.querySelectorAll('[data-active="true"]')).toHaveLength(1);

    const recentHeader = host.querySelector<HTMLButtonElement>('[data-tools-home-group="recent"] > button');
    await act(async () => { recentHeader?.click(); });
    expect(host.querySelector('[data-tools-home-count="recent"]')).toBeNull();
    expect(host.querySelectorAll('[data-tools-home-group="recent"] .space-y-0\\.5 > button')).toHaveLength(0);
    expect(host.querySelectorAll('[data-active="true"]')).toHaveLength(1);

    const setter = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(input, 'zzz-no-match');
      input?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.textContent).toContain('No matching items');
    expect(host.querySelector('[data-tools-home-menu="true"]')).toBeNull();

    await act(async () => {
      setter?.call(input, 'diff');
      input?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelectorAll('[data-active="true"]')).toHaveLength(1);
    const clearButton = host.querySelector<HTMLButtonElement>('button[aria-label="Clear search"]');
    expect(clearButton).not.toBeNull();
    clearButton?.focus();

    const escEvent = new CustomEvent('pialo:tools-home-escape', { cancelable: true });
    await act(async () => { window.dispatchEvent(escEvent); });
    expect(escEvent.defaultPrevented).toBe(true);
    expect(input?.value).toBe('');
    expect(document.activeElement).toBe(input);
    expect(host.querySelectorAll('[data-active="true"]')).toHaveLength(0);
    expect(host.querySelector('[data-tools-home-menu="true"]')).not.toBeNull();

    const secondEsc = new CustomEvent('pialo:tools-home-escape', { cancelable: true });
    await act(async () => { window.dispatchEvent(secondEsc); });
    expect(secondEsc.defaultPrevented).toBe(false);
  });

  test('opens QuickOpenFileDialog via pialo:quick-open-file event and opens selected file', async () => {
    await act(async () => {
      root.render(
        <I18nProvider>
          <QuickOpenFileDialog directory={DIR} />
        </I18nProvider>,
      );
    });
    await act(async () => {
      window.dispatchEvent(new CustomEvent('pialo:quick-open-file'));
    });
    const dialog = document.querySelector('[data-quick-open-dialog="true"]');
    expect(dialog).not.toBeNull();
    const fileBtn = [...dialog!.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('a.ts'));
    await act(async () => { fileBtn?.click(); });
    expect(useUIStore.getState().contextPanelByDirectory[DIR]?.tabs.some((tab) => tab.targetPath === `${DIR}/a.ts`)).toBe(true);
  });

  test('batches unsaved file and active btw confirmation once, keeping btw tab when remote delete fails', async () => {
    const filePath = `${DIR}/dirty.ts`;
    const fileTabId = `file:${filePath}`;
    const btwTabId = 'chat:btw:ses_1';
    useUIStore.getState().openContextFile(DIR, filePath);
    useUIStore.getState().openContextPanelTab(DIR, { mode: 'chat', dedupeKey: 'btw:ses_1', ownerSessionId: 'ses_1' });
    keepFileDraft(filePath, { draft: 'unsaved', lineEnding: '\n' });
    const childStore = childStores.ensureChild(DIR, { bootstrap: false });
    childStore.setState((state) => ({
      ...state,
      // SAFETY: minimal session record in child store so getBtwSessionID finds the linked fork.
      session: [{ id: 'ses_1', directory: DIR, title: 'Main', metadata: { pialo: { btwSessionID: 'btw_1' } } } as never],
    }));
    const pendingIdentity = createChatDraftIdentity(getRuntimeKey(), DIR, btwPendingComposerKey('ses_1'));
    writeChatDraft(pendingIdentity, 'draft question', []);
    useBtwStore.setState({ byParent: { ses_1: { creating: true, replacing: true } } });

    const deleteSpy = spyOn(piClient, 'deleteSession').mockRejectedValue(new Error('network down'));
    try {
      await act(async () => {
        root.render(
          <I18nProvider>
            <GuardHarness ids={[fileTabId, btwTabId]} />
          </I18nProvider>,
        );
      });
      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-close-btn="true"]')?.click();
      });
      const dialogs = document.querySelectorAll('[data-guarded-close-dialog="true"]');
      expect(dialogs).toHaveLength(1);
      expect(dialogs[0]?.textContent).toContain('1 file');
      expect(dialogs[0]?.textContent).not.toContain('file(s)');
      expect(dialogs[0]?.textContent).toContain('1 side conversation branch');
      expect(dialogs[0]?.textContent).not.toContain('branch(es)');

      const confirmBtn = [...dialogs[0]!.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('Close anyway'));
      await act(async () => {
        confirmBtn?.click();
        await Promise.resolve();
        await Promise.resolve();
      });

      const remaining = useUIStore.getState().contextPanelByDirectory[DIR]?.tabs.map((t) => t.id) ?? [];
      expect(remaining).not.toContain(fileTabId);
      expect(remaining).toContain(btwTabId);
    } finally {
      deleteSpy.mockRestore();
    }
  });

  test('guards unsent btw composer draft even before fork creation', async () => {
    const btwTabId = 'chat:btw:ses_1';
    useUIStore.getState().openContextPanelTab(DIR, { mode: 'chat', dedupeKey: 'btw:ses_1', ownerSessionId: 'ses_1' });
    const pendingIdentity = createChatDraftIdentity(getRuntimeKey(), DIR, btwPendingComposerKey('ses_1'));
    writeChatDraft(pendingIdentity, 'unsent question', []);

    await act(async () => {
      root.render(
        <I18nProvider>
          <GuardHarness ids={[btwTabId]} />
        </I18nProvider>,
      );
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-close-btn="true"]')?.click();
    });
    expect(document.querySelector('[data-guarded-close-dialog="true"]')).not.toBeNull();
  });

  test('renders subagents and background tasks groups with View all controls', async () => {
    const makeSubagent = (index: number, status: 'running' | 'completed') => ({
      childSessionId: `child-${index}`,
      executionId: `exec-${index}`,
      name: `agent-${index}`,
      role: 'Explore',
      description: `Inspect step ${index}`,
      status,
      startedAt: 1000 + index,
      background: true,
      canResume: false,
    });
    usePiSubagentsStore.setState({
      bySession: {
        ses_1: {
          subagents: [
            makeSubagent(1, 'completed'),
            makeSubagent(2, 'completed'),
            makeSubagent(3, 'completed'),
            makeSubagent(4, 'running'),
          ],
          resources: null,
          loaded: true,
          loading: false,
          error: null,
        },
      },
    });
    useBackgroundShellsStore.setState({
      byId: new Map([
        ['sh_run', { id: 'sh_run', sessionID: 'ses_1', command: 'bun test', file: '/tmp/sh_run.log', background: true, source: 'background_command', startedAt: 10, directory: DIR }],
      ]),
      ended: new Map([
        ['sh_1', { id: 'sh_1', sessionID: 'ses_1', command: 'echo 1', file: '/tmp/sh_1.log', background: true, status: 'exited', source: 'background_command', startedAt: 1, endedAt: 2, directory: DIR }],
        ['sh_2', { id: 'sh_2', sessionID: 'ses_1', command: 'echo 2', file: '/tmp/sh_2.log', background: true, status: 'exited', source: 'background_command', startedAt: 3, endedAt: 4, directory: DIR }],
        ['sh_3', { id: 'sh_3', sessionID: 'ses_1', command: 'echo 3', file: '/tmp/sh_3.log', background: true, status: 'exited', source: 'background_command', startedAt: 5, endedAt: 6, directory: DIR }],
      ]),
    });

    await act(async () => {
      root.render(
        <SyncRuntimeContext.Provider value={syncRuntime}>
          <I18nProvider>
            <TooltipProvider>
              <ToolsHomeView directoryKey={DIR} effectiveDirectory={DIR} visible openTabs={[]} tabLabels={new Map()} />
            </TooltipProvider>
          </I18nProvider>
        </SyncRuntimeContext.Provider>,
      );
    });

    expect(host.querySelector('[data-tools-home-count="subagents"]')).toBeNull();
    expect(host.querySelectorAll('[data-tools-home-group="subagents"] .space-y-0\\.5 > div')).toHaveLength(3);
    expect(host.querySelector('[data-tools-home-count="tasks"]')).toBeNull();
    expect(host.querySelectorAll('[data-tools-home-group="tasks"] .space-y-0\\.5 > button')).toHaveLength(3);
    expect(host.querySelector('[data-tools-home-group="subagents"] .space-y-0\\.5 > div [data-tools-home-subagent-summary="true"]')?.textContent).toContain('Inspect step 4');

    const viewAllSubagents = host.querySelector<HTMLButtonElement>('[data-tools-home-view-all="subagents"]');
    await act(async () => { viewAllSubagents?.click(); });
    expect(host.querySelectorAll('[data-tools-home-group="subagents"] .space-y-0\\.5 > div')).toHaveLength(4);

    const firstSubagentBtn = host.querySelector<HTMLButtonElement>('[data-tools-home-group="subagents"] .space-y-0\\.5 > div button');
    await act(async () => { firstSubagentBtn?.click(); });
    expect(useUIStore.getState().contextPanelByDirectory[DIR]?.tabs.some((tab) => tab.dedupeKey === 'pi-subagent:ses_1:child-4')).toBe(true);

    const viewAllTasks = host.querySelector<HTMLButtonElement>('[data-tools-home-view-all="tasks"]');
    await act(async () => { viewAllTasks?.click(); });
    expect(useUIStore.getState().contextPanelByDirectory[DIR]?.tabs.some((tab) => tab.mode === 'tasks' && tab.dedupeKey === 'tasks')).toBe(true);
  });

  test('groups multiple pending subagent approvals into a compact queue that expands in place', async () => {
    const childStore = childStores.ensureChild(DIR, { bootstrap: false });
    childStore.setState((state) => ({
      ...state,
      // SAFETY: minimal child sessions and pending permissions to exercise the compact approval queue.
      session: [
        { id: 'sub_a', parentID: 'ses_1', directory: DIR, title: 'Runner A', time: { created: 100, updated: 100 } } as never,
        { id: 'sub_b', parentID: 'ses_1', directory: DIR, title: 'Runner B', time: { created: 200, updated: 200 } } as never,
      ],
      permission: {
        // SAFETY: minimal permission request fixtures containing only fields read by ToolsHomeApprovalQueue.
        sub_a: [{ id: 'perm_1', sessionID: 'sub_a', action: 'bash', resources: ['bun test'], metadata: { command: 'bun test' } } as never],
        // SAFETY: minimal permission request fixtures containing only fields read by ToolsHomeApprovalQueue.
        sub_b: [{ id: 'perm_2', sessionID: 'sub_b', action: 'edit', resources: ['src/app.ts'], metadata: {} } as never],
      },
      form: {},
    }));
    await act(async () => {
      root.render(
        <SyncRuntimeContext.Provider value={syncRuntime}>
          <I18nProvider>
            <TooltipProvider>
              <ToolsHomeView directoryKey={DIR} effectiveDirectory={DIR} visible openTabs={[]} tabLabels={new Map()} />
            </TooltipProvider>
          </I18nProvider>
        </SyncRuntimeContext.Provider>,
      );
    });

    const queue = host.querySelector('[data-tools-home-approval-queue="true"]');
    expect(queue).not.toBeNull();
    expect(queue?.textContent).toContain('2 approvals waiting');
    expect(queue?.textContent).toContain('bun test');
    expect(queue?.textContent).toContain('src/app.ts');
    expect(queue?.querySelectorAll('[data-tools-home-approval-item]')).toHaveLength(2);
    expect(queue?.querySelector('[aria-expanded="true"]')).toBeNull();

    const firstToggle = queue?.querySelector<HTMLButtonElement>('[data-tools-home-approval-item] button[aria-expanded]');
    await act(async () => { firstToggle?.click(); });
    expect(firstToggle?.getAttribute('aria-expanded')).toBe('true');
  });

  test('renders tools as flat monochrome rows and keeps keyboard navigation contiguous', async () => {
    useUIStore.getState().openContextDiff(DIR, 'src/app.ts');
    const openTabs = useUIStore.getState().contextPanelByDirectory[DIR]?.tabs ?? [];
    const diffTabId = openTabs[0]?.id ?? 'diff';
    await act(async () => {
      root.render(
        <SyncRuntimeContext.Provider value={syncRuntime}>
          <I18nProvider>
            <TooltipProvider>
              <ToolsHomeView
                directoryKey={DIR}
                effectiveDirectory={DIR}
                visible
                openTabs={openTabs}
                tabLabels={new Map([[diffTabId, 'Changes']])}
              />
            </TooltipProvider>
          </I18nProvider>
        </SyncRuntimeContext.Provider>,
      );
    });

    const toolRows = [...host.querySelectorAll<HTMLButtonElement>('[data-tools-home-group="tools"] .space-y-0\\.5 > button')];
    expect(toolRows).toHaveLength(4);
    expect(host.querySelector('[data-tools-home-primary-tools="true"]')).toBeNull();
    expect(host.querySelector('[data-surface-accent]')).toBeNull();
    expect(toolRows.every((row) => row.querySelectorAll('span').length === 1 && row.querySelectorAll('svg').length === 1)).toBe(true);
    const highlight = host.querySelector<HTMLDivElement>('[data-tools-home-highlight="true"]');
    expect(highlight).not.toBeNull();
    const listContainer = highlight?.parentElement;
    if (listContainer) {
      listContainer.getBoundingClientRect = () => ({ top: 100, left: 0, right: 300, bottom: 300, width: 300, height: 200, x: 0, y: 100, toJSON: () => ({}) });
    }
    toolRows.forEach((row, index) => {
      row.getBoundingClientRect = () => ({ top: 100 + index * 38, left: 0, right: 300, bottom: 136 + index * 38, width: 300, height: 36, x: 0, y: 100 + index * 38, toJSON: () => ({}) });
    });

    const input = host.querySelector<HTMLInputElement>('input');
    for (let step = 0; step < 4; step += 1) {
      await act(async () => {
        input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      });
    }
    expect(toolRows[3]?.getAttribute('data-active')).toBe('true');
    expect(highlight?.style.opacity).toBe('1');
    expect(highlight?.style.transform).toBe('translate3d(0, 114px, 0)');
    expect(highlight?.style.height).toBe('36px');
    expect(highlight?.dataset.sliding).toBe('true');

    await act(async () => {
      toolRows[3]?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: null }));
    });
    expect(toolRows[3]?.getAttribute('data-active')).toBe('true');

    await act(async () => {
      toolRows[1]?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    expect(toolRows[1]?.getAttribute('data-active')).toBe('true');
    expect(highlight?.style.transform).toBe('translate3d(0, 38px, 0)');

    await act(async () => {
      toolRows[1]?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: null }));
    });
    expect(host.querySelectorAll('[data-active="true"]')).toHaveLength(0);
    expect(highlight?.style.opacity).toBe('0');
    expect(highlight?.dataset.sliding).toBe('false');

    const setter = Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(input, 'Changes');
      input?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const openDiffIcon = host.querySelector('[data-tools-home-group="openTabs"] use');
    expect(openDiffIcon?.getAttribute('href') ?? openDiffIcon?.getAttribute('xlink:href')).toBe('#tr-file-diff');
  });

  test('displays relative parent folder and full path title for recent files and labels side chat distinctly', async () => {
    useUIStore.setState({
      recentFilesByDirectory: { [DIR]: [`${DIR}/src/components/App.tsx`, `${DIR}/README.md`, '/foo.ts'] },
    });
    const childStore = childStores.ensureChild(DIR, { bootstrap: false });
    childStore.setState((state) => ({
      ...state,
      // SAFETY: minimal session/message fixtures so visibleToolsHomeSurfaces includes the side chat entry.
      message: { ses_1: [{ id: 'msg_1', sessionID: 'ses_1', role: 'user' } as never] },
    }));
    await act(async () => {
      root.render(
        <SyncRuntimeContext.Provider value={syncRuntime}>
          <I18nProvider>
            <TooltipProvider>
              <ToolsHomeView directoryKey={DIR} effectiveDirectory={DIR} visible openTabs={[]} tabLabels={new Map()} />
            </TooltipProvider>
          </I18nProvider>
        </SyncRuntimeContext.Provider>,
      );
    });

    const recentButtons = [...host.querySelectorAll<HTMLButtonElement>('[data-tools-home-group="recent"] .space-y-0\\.5 > button')];
    expect(recentButtons).toHaveLength(3);
    expect(recentButtons[0]?.querySelector('[title="src/components/App.tsx"]')).not.toBeNull();
    expect(recentButtons[0]?.textContent).toContain('App.tsx');
    expect(recentButtons[0]?.textContent).toContain('src/components');
    expect(recentButtons[1]?.querySelector('[title="README.md"]')).not.toBeNull();
    expect(recentButtons[1]?.textContent).toBe('README.md');
    expect(recentButtons[2]?.querySelector('[title="/foo.ts"]')).not.toBeNull();
    expect(recentButtons[2]?.textContent).toContain('foo.ts');
    expect(recentButtons[2]?.textContent).toContain('/');

    const toolLabels = [...host.querySelectorAll<HTMLButtonElement>('[data-tools-home-group="tools"] .space-y-0\\.5 > button')]
      .map((btn) => btn.textContent?.trim());
    expect(toolLabels).toContain('Side chat');
  });

  test('renders QuickOpenFileDialog and ToolsHomeView safely when recentFilesByDirectory has no entry for current directory', async () => {
    useUIStore.setState({ recentFilesByDirectory: {} });
    await act(async () => {
      root.render(
        <SyncRuntimeContext.Provider value={syncRuntime}>
          <I18nProvider>
            <TooltipProvider>
              <QuickOpenFileDialog directory="/repo/missing-recent" />
              <ToolsHomeView directoryKey="/repo/missing-recent" effectiveDirectory="/repo/missing-recent" visible openTabs={[]} tabLabels={new Map()} />
            </TooltipProvider>
          </I18nProvider>
        </SyncRuntimeContext.Provider>,
      );
    });
    expect(host.querySelector('[data-tools-home="true"]')).not.toBeNull();
  });
});
