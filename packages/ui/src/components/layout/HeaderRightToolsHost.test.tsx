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
const { useRightSlotStore } = await import('./rightSlot');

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
    expect(hostEl?.className).toContain('border-s');
    expect(host.querySelector('[data-header-workspace-toggles="true"]')).not.toBeNull();

    const header = host.querySelector('header');
    expect(header?.className).not.toContain('pe-2.5');

    await act(async () => {
      useRightSlotStore.setState({ rightToolsHeaderVisible: false, rightToolsHeaderHost: null });
    });
    expect(host.querySelector('[data-right-tools-header-host]')).toBeNull();
    expect(useRightSlotStore.getState().rightToolsHeaderHost).toBeNull();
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
