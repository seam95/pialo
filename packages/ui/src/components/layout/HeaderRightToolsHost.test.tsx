import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

const dom = new Window({ url: 'http://header-right-tools.test' });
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

const originalFetch = globalThis.fetch;
globalThis.fetch = Object.assign(
  (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes('/api/fs/git-dirs')) {
      return Promise.resolve(new Response('{"repositories":[]}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }
    if (url.includes('/api/fs/home')) {
      return Promise.resolve(new Response('{"home":"/Users/dev"}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }
    return Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
  },
  originalFetch,
);

const { createRoot } = await import('react-dom/client');
const { RuntimeAPIContext } = await import('@/contexts/runtimeAPIContext');
const { createWebAPIs } = await import('../../../../web/src/api/index');
const { I18nProvider } = await import('@/lib/i18n');
const { TooltipProvider } = await import('@/components/ui/tooltip');
const { useDirectoryStore } = await import('@/stores/useDirectoryStore');
const { useGlobalSessionsStore } = await import('@/stores/useGlobalSessionsStore');
const { useProjectsStore } = await import('@/stores/useProjectsStore');
const { useUIStore } = await import('@/stores/useUIStore');
const { useSessionUIStore } = await import('@/sync/session-ui-store');
const { ChildStoreManager } = await import('@/sync/child-store');
const { SessionMessageLoader } = await import('@/sync/session-message-loader');
const { SyncRuntimeContext } = await import('@/sync/sync-runtime-context');
const { Header } = await import('./Header');
const { ProjectActionsRunnerContext } = await import('./projectActionsRunnerContext');
const { useRightSlotStore } = await import('./rightSlot');
const { WorkStatusPanel } = await import('@/components/chat/work-status/WorkStatusPanel');
const { WORK_STATUS_ITEM_IDS } = await import('@/components/chat/work-status/sections');
const { useOpenInAppsStore } = await import('@/stores/useOpenInAppsStore');
const { shortcutRegistry } = await import('@/lib/shortcuts/registry');

const runtimeAPIs = createWebAPIs();

const createSyncRuntime = (directory: string) => {
  const childStores = new ChildStoreManager();
  const sdk = { getSessionMessages: async () => ({ items: [], cursor: {} }) };
  const messageLoader = new SessionMessageLoader(childStores, { sdk, runtimeKey: 'test' });
  return {
    childStores,
    messageLoader,
    sdk,
    runtimeKey: 'test',
    currentDirectory: { get: () => directory, subscribe: () => () => undefined },
  };
};

const initialDirectory = useDirectoryStore.getState();
const initialSessions = useGlobalSessionsStore.getState();
const initialProjects = useProjectsStore.getState();
const initialUI = useUIStore.getState();
const initialSessionUI = useSessionUIStore.getState();
const initialRightSlot = useRightSlotStore.getState();

const DIR = '/Users/dev/repo';
let host: HTMLDivElement;
let root: Root;

const renderHeader = async (props: React.ComponentProps<typeof Header> = {}) => {
  const runtime = createSyncRuntime(DIR);
  await act(async () => {
    root.render(
      <RuntimeAPIContext.Provider value={runtimeAPIs}>
        <SyncRuntimeContext.Provider value={runtime}>
          <I18nProvider>
            <TooltipProvider>
              <Header {...props} />
            </TooltipProvider>
          </I18nProvider>
        </SyncRuntimeContext.Provider>
      </RuntimeAPIContext.Provider>,
    );
  });
};

beforeEach(() => {
  useDirectoryStore.setState({ homeDirectory: '/Users/dev', currentDirectory: DIR });
  useProjectsStore.setState({
    projects: [{ id: 'proj:repo', path: DIR, label: 'repo' }],
    activeProjectId: 'proj:repo',
  });
  useGlobalSessionsStore.setState({ activeSessions: [], archivedSessions: [], entityById: new Map() });
  useUIStore.setState({
    ...initialUI,
    sessionTabsEnabled: false,
    expandedContextZone: null,
    workStatusPanelVisible: false,
  });
  // SAFETY: minimal closed draft shape; the header only reads open here.
  useSessionUIStore.setState({
    ...initialSessionUI,
    currentSessionId: null,
    currentSessionDirectory: DIR,
    newSessionDraft: { open: false } as never,
  });
  useRightSlotStore.setState({
    ...initialRightSlot,
    rightToolsHeaderHost: null,
    rightToolsHeaderVisible: false,
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  useDirectoryStore.setState(initialDirectory);
  useGlobalSessionsStore.setState(initialSessions);
  useProjectsStore.setState(initialProjects);
  useUIStore.setState(initialUI);
  useSessionUIStore.setState(initialSessionUI);
  useRightSlotStore.setState(initialRightSlot);
});

afterAll(async () => {
  globalThis.fetch = originalFetch;
  await dom.happyDOM.close();
  for (const [name, descriptor] of savedGlobals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

describe('header right tools slot', () => {
  test('renders the tools strip host at the header end while the panel is open and exposes it for the panel portal', async () => {
    useRightSlotStore.setState({
      rightToolsHeaderVisible: true,
      rightToolsHeaderHost: null,
    });
    await renderHeader();

    const hostEl = host.querySelector<HTMLElement>('[data-right-tools-header-host="inline"]');
    expect(hostEl).not.toBeNull();
    expect(useRightSlotStore.getState().rightToolsHeaderHost).toBe(hostEl);
    expect(hostEl?.getAttribute('data-context-zone')).toBe('right');
    expect(hostEl?.style.width).toContain('--tr-right-tools-width');
    expect(hostEl?.style.paddingInlineEnd).not.toBe('');
    expect(hostEl?.getAttribute('data-right-tools-divider')).toBe('inline');
    expect(hostEl?.className).toContain('before:h-[18px]');
    expect(host.querySelector('[data-header-workspace-toggles="true"]')).toBeNull();
    expect(host.querySelector('[data-header-overflow-toggle="true"]')).not.toBeNull();

    const header = host.querySelector('header');
    expect(header?.className).not.toContain('pe-2.5');

    await act(async () => {
      useRightSlotStore.setState({ rightToolsHeaderVisible: false, rightToolsHeaderHost: null });
    });
    expect(host.querySelector('[data-right-tools-header-host]')).toBeNull();
    expect(host.querySelector('[data-header-overflow-toggle="true"]')).toBeNull();
    expect(host.querySelector('[data-header-workspace-toggles="true"]')).not.toBeNull();
    expect(useRightSlotStore.getState().rightToolsHeaderHost).toBeNull();
  });

  test('overflow menu keeps search, work status, terminal, open-in-app, project actions, run dot, and toggle_work_status shortcut working while tools panel is open', async () => {
    const previousOpenInApps = useOpenInAppsStore.getState();
    const savedDesktop = Object.getOwnPropertyDescriptor(window, '__PIALO_DESKTOP__');
    const savedElectron = Object.getOwnPropertyDescriptor(window, '__PIALO_ELECTRON__');
    const savedLocalOrigin = Object.getOwnPropertyDescriptor(window, '__PIALO_LOCAL_ORIGIN__');
    const savedApiBase = Object.getOwnPropertyDescriptor(window, '__PIALO_API_BASE_URL__');
    const toggledActions: string[] = [];
    const devAction = {
      id: 'dev',
      name: 'Dev',
      command: 'bun run dev',
      source: 'personal' as const,
    };
    const activeRun = {
      directory: DIR,
      actionId: 'dev',
      tabId: 'tab-1',
      sessionId: 'term-1',
      executionId: 'exec-1',
      status: 'running' as const,
    };
    const runner = {
      available: true,
      actions: [devAction],
      shown: devAction,
      isLoading: false,
      observe: () => () => undefined,
      runOf: (action: { id: string }) => (action.id === 'dev' ? activeRun : null),
      select: () => undefined,
      run: () => undefined,
      stop: () => undefined,
      toggle: (action: { id: string }) => { toggledActions.push(action.id); },
      openSettings: () => undefined,
    };

    Object.defineProperty(window, '__PIALO_ELECTRON__', { configurable: true, value: { runtime: 'electron' } });
    Object.defineProperty(window, '__PIALO_API_BASE_URL__', { configurable: true, value: 'http://header-right-tools.test' });
    Object.defineProperty(window, '__PIALO_LOCAL_ORIGIN__', { configurable: true, value: 'http://header-right-tools.test' });
    Object.defineProperty(window, '__PIALO_DESKTOP__', {
      configurable: true,
      value: {
        invoke: async () => null,
      },
    });
    useOpenInAppsStore.setState({
      selectedAppId: 'vscode',
      availableApps: [{ id: 'vscode', label: 'VS Code', icon: 'app-vscode', appName: 'Visual Studio Code' }],
      hasLoadedApps: true,
      isCacheStale: false,
      isScanning: false,
    });
    useRightSlotStore.setState({ rightToolsHeaderVisible: true });
    useUIStore.setState({
      isCommandPaletteOpen: false,
      workStatusPanelEnabled: false,
      workStatusPanelFits: true,
      workStatusOverlayOpen: false,
      contextPanelByDirectory: {},
    });

    const runtime = createSyncRuntime(DIR);
    try {
      await act(async () => {
        root.render(
          <RuntimeAPIContext.Provider value={runtimeAPIs}>
            <SyncRuntimeContext.Provider value={runtime}>
              <I18nProvider>
                <TooltipProvider>
                  <ProjectActionsRunnerContext.Provider value={runner}>
                    <Header />
                  </ProjectActionsRunnerContext.Provider>
                </TooltipProvider>
              </I18nProvider>
            </SyncRuntimeContext.Provider>
          </RuntimeAPIContext.Provider>,
        );
      });

      const trigger = host.querySelector<HTMLButtonElement>('[data-header-overflow-toggle="true"]');
      expect(trigger).not.toBeNull();
      expect(trigger?.querySelector('[data-header-overflow-run-dot="running"]')).not.toBeNull();
      expect(host.querySelector('[aria-label="Open search"]')).toBeNull();

      const handlers = shortcutRegistry.getAll('toggle_work_status');
      expect(handlers.length).toBeGreaterThan(0);
      await act(async () => {
        handlers[0]?.(new window.KeyboardEvent('keydown', { key: 'b', altKey: true, ctrlKey: true }));
      });
      expect(useUIStore.getState().workStatusPanelEnabled).toBe(true);

      await act(async () => { trigger?.click(); });
      const menuLabels = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((item) => item.textContent ?? '');
      expect(menuLabels.some((label) => label.includes('Search'))).toBe(true);
      expect(menuLabels.some((label) => label.includes('Hide work status'))).toBe(true);
      expect(menuLabels.some((label) => label.includes('Terminal'))).toBe(true);
      expect(menuLabels.some((label) => label.includes('Open in VS Code'))).toBe(true);
      expect(menuLabels.some((label) => label.includes('Choose app'))).toBe(true);
      expect(menuLabels.some((label) => label.includes('Stop Dev'))).toBe(true);
      expect(menuLabels.some((label) => label.includes('All actions'))).toBe(true);

      const terminalItem = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent?.includes('Terminal'));
      await act(async () => { terminalItem?.click(); });
      expect(useUIStore.getState().contextPanelByDirectory[DIR]?.bottomTerminal?.isOpen).toBe(true);

      await act(async () => { trigger?.click(); });
      const stopDevItem = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent?.includes('Stop Dev'));
      await act(async () => { stopDevItem?.click(); });
      expect(toggledActions).toEqual(['dev']);

      await act(async () => { trigger?.click(); });
      const searchItem = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent?.includes('Search'));
      await act(async () => { searchItem?.click(); });
      expect(useUIStore.getState().isCommandPaletteOpen).toBe(true);
    } finally {
      await act(async () => {
        useOpenInAppsStore.setState(previousOpenInApps);
        useUIStore.setState({ isCommandPaletteOpen: false });
      });
      for (const [key, descriptor] of [
        ['__PIALO_DESKTOP__', savedDesktop],
        ['__PIALO_ELECTRON__', savedElectron],
        ['__PIALO_LOCAL_ORIGIN__', savedLocalOrigin],
        ['__PIALO_API_BASE_URL__', savedApiBase],
      ] as const) {
        if (descriptor) Object.defineProperty(window, key, descriptor);
        else Reflect.deleteProperty(window, key);
      }
    }
  });

  test('overflow menu closes an open work-status overlay without reopening it and prioritizes stopping run dots', async () => {
    const devAction = { id: 'dev', name: 'Dev', command: 'bun run dev', source: 'personal' as const };
    const apiAction = { id: 'api', name: 'API', command: 'bun run api', source: 'personal' as const };
    const runs = {
      dev: {
        directory: DIR,
        actionId: 'dev',
        tabId: 'tab-1',
        sessionId: 'term-1',
        executionId: 'exec-1',
        status: 'running' as const,
      },
      api: {
        directory: DIR,
        actionId: 'api',
        tabId: 'tab-2',
        sessionId: 'term-2',
        executionId: 'exec-2',
        status: 'stopping' as const,
      },
    };
    const runner = {
      available: true,
      actions: [devAction, apiAction],
      shown: apiAction,
      isLoading: false,
      observe: () => () => undefined,
      runOf: (action: { id: string }) => runs[action.id as keyof typeof runs] ?? null,
      select: () => undefined,
      run: () => undefined,
      stop: () => undefined,
      toggle: () => undefined,
      openSettings: () => undefined,
    };

    useRightSlotStore.setState({ rightToolsHeaderVisible: true });
    useUIStore.setState({
      workStatusPanelEnabled: true,
      workStatusPanelFits: false,
      workStatusOverlayOpen: true,
      workStatusHiddenSections: [...WORK_STATUS_ITEM_IDS],
    });

    const runtime = createSyncRuntime(DIR);
    await act(async () => {
      root.render(
        <RuntimeAPIContext.Provider value={runtimeAPIs}>
          <SyncRuntimeContext.Provider value={runtime}>
            <I18nProvider>
              <TooltipProvider>
                <ProjectActionsRunnerContext.Provider value={runner}>
                  <Header />
                  <WorkStatusPanel
                    overlay
                    visible
                    sessionId={null}
                    directory={null}
                    repositoryEnabled={false}
                  />
                </ProjectActionsRunnerContext.Provider>
              </TooltipProvider>
            </I18nProvider>
          </SyncRuntimeContext.Provider>
        </RuntimeAPIContext.Provider>,
      );
    });

    const trigger = host.querySelector<HTMLButtonElement>('[data-header-overflow-toggle="true"]');
    expect(trigger).not.toBeNull();
    expect(trigger?.querySelector('[data-header-overflow-run-dot="stopping"]')).not.toBeNull();

    const PointerCtor = globalThis.PointerEvent;
    await act(async () => {
      trigger?.dispatchEvent(new PointerCtor('pointerdown', { bubbles: true }));
    });
    expect(useUIStore.getState().workStatusOverlayOpen).toBe(true);
    await act(async () => {
      trigger?.click();
    });

    const workStatusItem = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent?.includes('Hide work status'));
    expect(workStatusItem).toBeDefined();
    await act(async () => {
      workStatusItem?.dispatchEvent(new PointerCtor('pointerdown', { bubbles: true }));
    });
    expect(useUIStore.getState().workStatusOverlayOpen).toBe(true);
    await act(async () => {
      workStatusItem?.click();
    });
    expect(useUIStore.getState().workStatusOverlayOpen).toBe(false);
    expect(useUIStore.getState().workStatusPanelEnabled).toBe(true);
  });

  test('keeps the same host element and portal target when the strip switches between inline and full header', async () => {
    useRightSlotStore.setState({ rightToolsHeaderVisible: true });
    await renderHeader();
    const inlineHost = host.querySelector<HTMLElement>('[data-right-tools-header-host="inline"]');
    expect(inlineHost).not.toBeNull();

    await act(async () => {
      useUIStore.setState({ expandedContextZone: 'right' });
    });
    const fullHost = host.querySelector<HTMLElement>('[data-right-tools-header-host="full"]');
    expect(fullHost).toBe(inlineHost);
    expect(useRightSlotStore.getState().rightToolsHeaderHost).toBe(inlineHost);
  });

  test('replaces the whole header with the tools strip in narrow single view and when the right zone is expanded', async () => {
    useRightSlotStore.setState({ rightToolsHeaderVisible: true });
    await renderHeader({ narrowSingleView: true });

    expect(host.querySelector('[data-right-tools-header-host="full"]')).not.toBeNull();
    expect(host.querySelector('[data-header-workspace-toggles="true"]')).toBeNull();
    expect(host.textContent).not.toContain('Pialo');

    await act(async () => {
      useRightSlotStore.setState({ rightToolsHeaderVisible: true });
      useUIStore.setState({ expandedContextZone: 'right' });
    });
    await renderHeader();

    expect(host.querySelector('[data-right-tools-header-host="full"]')).not.toBeNull();
    expect(host.querySelector('[data-header-workspace-toggles="true"]')).toBeNull();
  });
});
