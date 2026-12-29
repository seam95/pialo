import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

const dom = new Window({ url: 'http://context-panel-header-host.test', width: 1280, height: 800 });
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
    if (url.includes('/api/fs/home')) {
      return Promise.resolve(new Response('{"home":"/Users/dev"}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }
    if (url.includes('/api/fs/git-dirs')) {
      return Promise.resolve(new Response('{"repositories":[]}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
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
const { useUIStore } = await import('@/stores/useUIStore');
const { useSessionUIStore } = await import('@/sync/session-ui-store');
const { useGlobalSessionsStore } = await import('@/stores/useGlobalSessionsStore');
const { usePiSubagentsStore } = await import('@/stores/usePiSubagentsStore');
const { useBackgroundShellsStore } = await import('@/sync/background-shells');
const { useFileDraftsStore } = await import('@/lib/fileDrafts');
const { useBtwStore } = await import('@/stores/useBtwStore');
const { ChildStoreManager } = await import('@/sync/child-store');
const { SessionMessageLoader } = await import('@/sync/session-message-loader');
const { SyncRuntimeContext } = await import('@/sync/sync-runtime-context');
const { setSyncRefs } = await import('@/sync/sync-refs');
const { setContextPanelOwnerSessionId } = await import('@/stores/ui/contextPanelSession');
const { ContextPanel } = await import('./ContextPanel');
const { useRightSlotStore } = await import('./rightSlot');
const { invokeCloseTabTarget } = await import('@/lib/closeTabTarget');

const DIR = '/repo/context-panel-host';
const runtimeAPIs = createWebAPIs();

const childStores = new ChildStoreManager();
setSyncRefs({}, childStores, DIR);
// SAFETY: ContextPanel and its home view only read childStores and runtimeKey from this test fixture.
const syncRuntime: React.ComponentProps<typeof SyncRuntimeContext.Provider>['value'] = {
  childStores,
  messageLoader: new SessionMessageLoader(childStores, { sdk: { getSessionMessages: async () => ({ items: [], cursor: {} }) }, runtimeKey: 'test' }),
  sdk: { getSessionMessages: async () => ({ items: [], cursor: {} }) },
  runtimeKey: 'test',
  currentDirectory: { get: () => DIR, subscribe: () => () => undefined },
} as never;

const initialDirectory = useDirectoryStore.getState();
const initialUI = useUIStore.getState();
const initialSessionUI = useSessionUIStore.getState();
const initialSessions = useGlobalSessionsStore.getState();
const initialPiSubagents = usePiSubagentsStore.getState();
const initialBackgroundShells = useBackgroundShellsStore.getState();
const initialFileDrafts = useFileDraftsStore.getState();
const initialBtw = useBtwStore.getState();
const initialRightSlot = useRightSlotStore.getState();

let host: HTMLDivElement;
let headerHost: HTMLDivElement;
let root: Root;

const renderPanel = async () => {
  await act(async () => {
    root.render(
      <RuntimeAPIContext.Provider value={runtimeAPIs}>
        <SyncRuntimeContext.Provider value={syncRuntime}>
          <I18nProvider>
            <TooltipProvider>
              <ContextPanel />
            </TooltipProvider>
          </I18nProvider>
        </SyncRuntimeContext.Provider>
      </RuntimeAPIContext.Provider>,
    );
  });
};

beforeEach(() => {
  useDirectoryStore.setState({ ...initialDirectory, homeDirectory: '/Users/dev', currentDirectory: DIR });
  useUIStore.setState({
    ...initialUI,
    contextPanelByDirectory: {},
    closedRightTabsByDirectory: {},
    contextZoneSizes: { right: 520 },
    expandedContextZone: null,
  });
  // SAFETY: minimal closed draft shape; the panel only reads open here.
  useSessionUIStore.setState({
    ...initialSessionUI,
    currentSessionId: null,
    currentSessionDirectory: DIR,
    newSessionDraft: { open: false } as never,
  });
  useGlobalSessionsStore.setState({ ...initialSessions, activeSessions: [], archivedSessions: [], entityById: new Map() });
  usePiSubagentsStore.setState(initialPiSubagents);
  useBackgroundShellsStore.setState(initialBackgroundShells);
  useFileDraftsStore.setState(initialFileDrafts);
  useBtwStore.setState(initialBtw);
  useRightSlotStore.setState({
    ...initialRightSlot,
    rightToolsHeaderHost: null,
    rightToolsHeaderVisible: false,
  });

  host = document.createElement('div');
  document.body.append(host);
  headerHost = document.createElement('div');
  // SAFETY: the header host is an empty portal target in this test fixture.
  setContextPanelOwnerSessionId(null);
  useRightSlotStore.setState({ rightToolsHeaderHost: headerHost });
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  headerHost.remove();
  document.documentElement.style.removeProperty('--tr-right-tools-width');
  useDirectoryStore.setState(initialDirectory);
  useUIStore.setState(initialUI);
  useSessionUIStore.setState(initialSessionUI);
  useGlobalSessionsStore.setState(initialSessions);
  usePiSubagentsStore.setState(initialPiSubagents);
  useBackgroundShellsStore.setState(initialBackgroundShells);
  useFileDraftsStore.setState(initialFileDrafts);
  useBtwStore.setState(initialBtw);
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

describe('ContextPanel right tools header host', () => {
  test('portals the tools strip into the header host and publishes its width instead of rendering a panel row', async () => {
    useUIStore.getState().openToolsHome(DIR);
    await renderPanel();

    const strip = headerHost.querySelector<HTMLElement>('[data-right-tools-header="true"]');
    expect(strip).not.toBeNull();
    expect(host.querySelector('[data-right-tools-header="true"]')).toBeNull();
    expect(useRightSlotStore.getState().rightToolsHeaderVisible).toBe(true);
    expect(document.documentElement.style.getPropertyValue('--tr-right-tools-width')).toBe('520px');

    const close = headerHost.querySelector<HTMLButtonElement>('[data-right-tools-collapse="true"]');
    expect(close).not.toBeNull();
    await act(async () => { close?.click(); });

    expect(headerHost.querySelector('[data-right-tools-header="true"]')).toBeNull();
    expect(useRightSlotStore.getState().rightToolsHeaderVisible).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--tr-right-tools-width')).toBe('0px');
  });

  test('hides the header strip while the bottom zone covers the panel', async () => {
    useUIStore.getState().openToolsHome(DIR);
    await act(async () => {
      root.render(
        <RuntimeAPIContext.Provider value={runtimeAPIs}>
          <SyncRuntimeContext.Provider value={syncRuntime}>
            <I18nProvider>
              <TooltipProvider>
                <ContextPanel hiddenByBottomExpand />
              </TooltipProvider>
            </I18nProvider>
          </SyncRuntimeContext.Provider>
        </RuntimeAPIContext.Provider>,
      );
    });

    expect(headerHost.querySelector('[data-right-tools-header="true"]')).toBeNull();
    expect(useRightSlotStore.getState().rightToolsHeaderVisible).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--tr-right-tools-width')).toBe('0px');
  });

  test('registers the header strip as a right-zone close target so the focused panel tab closes', async () => {
    useUIStore.getState().openToolsHome(DIR);
    await renderPanel();
    const strip = headerHost.querySelector<HTMLElement>('[data-right-tools-header="true"]');
    expect(strip).not.toBeNull();

    await act(async () => {
      strip?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    });
    let closed = false;
    await act(async () => {
      closed = invokeCloseTabTarget();
    });

    expect(closed).toBe(true);
    expect(useUIStore.getState().contextPanelByDirectory[DIR]?.isOpen).toBe(false);
  });

  test('keeps full tab labels for CSS fade truncation and marks header container for narrow collapse', async () => {
    const longFileName = 'VeryLongComponentFileNameBeyondTwentyFourChars.tsx';
    useUIStore.getState().openContextPanelTab(DIR, {
      mode: 'file',
      targetPath: `${DIR}/src/${longFileName}`,
      dedupeKey: `${DIR}/src/${longFileName}`,
    });
    await renderPanel();

    const header = headerHost.querySelector<HTMLElement>('[data-right-tools-header="true"]');
    expect(header?.className).toContain('@container/right-tools-header');
    const expandButton = headerHost.querySelector<HTMLButtonElement>('[data-right-tools-expand="true"]');
    expect(expandButton?.className).toContain('@[420px]/right-tools-header:inline-flex');

    const activeTab = headerHost.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]');
    expect(activeTab?.textContent).toBe(longFileName);
    expect(activeTab?.querySelector('.tab-label-fade')).not.toBeNull();
  });

  test('keeps focus sink outside inert card during opening animation, preserves fixed card width, and restores width after drag collapse', async () => {
    await renderPanel();
    const aside = host.querySelector<HTMLElement>('[data-context-panel="true"]');
    const card = host.querySelector<HTMLElement>('[data-context-panel-card="true"]');
    expect(aside?.hasAttribute('inert')).toBe(true);
    expect(card?.classList.contains('flex-1')).toBe(false);
    expect(card?.classList.contains('shrink-0')).toBe(true);
    expect(card?.style.width).toBe('var(--tr-right-zone-size, 100%)');

    await act(async () => {
      useUIStore.getState().openToolsHome(DIR);
    });
    expect(aside?.hasAttribute('inert')).toBe(false);

    const sizer = host.querySelector<HTMLDivElement>('[data-workspace-sizer="right"]');
    const pointer = (type: string, clientX: number) => new PointerEvent(type, { bubbles: true, pointerId: 9, clientX, button: 0 });
    await act(async () => { sizer?.dispatchEvent(pointer('pointerdown', 600)); });
    await act(async () => { window.dispatchEvent(pointer('pointermove', 1050)); });
    expect(sizer?.getAttribute('data-collapse-armed')).toBe('true');
    await act(async () => { window.dispatchEvent(pointer('pointerup', 1050)); });
    expect(useUIStore.getState().contextPanelByDirectory[DIR]?.isOpen).toBe(false);

    await act(async () => {
      useUIStore.getState().openToolsHome(DIR);
    });
    expect(aside?.getAttribute('data-zone-size')).toBe('520');
  });
});
