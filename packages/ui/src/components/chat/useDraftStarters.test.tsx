import { act } from 'react';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';

import type { DraftStarterRef } from '@/lib/draftStarters';

let useDraftStarters: typeof import('./useDraftStarters')['useDraftStarters'];
let setPiCatalog: typeof import('@/stores/piCatalog')['setPiCatalog'];
let usePiCatalogStore: typeof import('@/stores/piCatalog')['usePiCatalogStore'];
let useUIStore: typeof import('@/stores/useUIStore')['useUIStore'];
let useDirectoryStore: typeof import('@/stores/useDirectoryStore')['useDirectoryStore'];
let SyncProvider: typeof import('@/sync/sync-context')['SyncProvider'];
let dom: Window;
let root: Root;
let host: HTMLDivElement;
let restoreFetch: () => void;
const globals = new Map<string, PropertyDescriptor | undefined>();

const DIRECTORY = '/projects/catalog-refresh';

beforeEach(async () => {
  dom = new Window({ url: 'http://localhost' });
  const values = {
    window: dom, document: dom.document, navigator: dom.navigator,
    localStorage: dom.localStorage, sessionStorage: dom.sessionStorage,
    Node: dom.Node, Element: dom.Element, HTMLElement: dom.HTMLElement,
    HTMLInputElement: dom.HTMLInputElement, HTMLButtonElement: dom.HTMLButtonElement,
    SVGElement: dom.SVGElement, Document: dom.Document, ShadowRoot: dom.ShadowRoot,
    Event: dom.Event, MouseEvent: dom.MouseEvent, PointerEvent: dom.PointerEvent,
    KeyboardEvent: dom.KeyboardEvent, CustomEvent: dom.CustomEvent,
    MutationObserver: dom.MutationObserver, ResizeObserver: dom.ResizeObserver,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom), IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [name, value] of Object.entries(values)) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  // Stores the hook imports start bootstrap requests; keep them pending.
  const fetch = spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>(() => undefined));
  restoreFetch = () => fetch.mockRestore();
  ({ useDraftStarters } = await import('./useDraftStarters'));
  ({ setPiCatalog, usePiCatalogStore } = await import('@/stores/piCatalog'));
  ({ useUIStore } = await import('@/stores/useUIStore'));
  ({ useDirectoryStore } = await import('@/stores/useDirectoryStore'));
  ({ SyncProvider } = await import('@/sync/sync-context'));
  usePiCatalogStore.setState({ currentDirectory: null, revision: 0, directories: new Map() });
  useDirectoryStore.setState({ currentDirectory: DIRECTORY });
  host = document.createElement('div');
  document.body.appendChild(host);
  const { createRoot } = await import('react-dom/client');
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  restoreFetch();
  host.remove();
  await dom.happyDOM.close();
  for (const [name, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  globals.clear();
});

const Probe: React.FC = () => {
  const { global } = useDraftStarters();
  return <div>{global.map((starter) => starter.label).join('|')}</div>;
};

test('a pinned command chip appears once its catalog entry arrives', async () => {
  const pinned: DraftStarterRef = { type: 'command', name: 'my-command' };
  useUIStore.setState({ globalDraftStarters: [pinned] });

  await act(async () => root.render(<SyncProvider sdk={{}} directory={DIRECTORY}><Probe /></SyncProvider>));
  expect(host.textContent).toBe('');

  await act(async () => {
    setPiCatalog(DIRECTORY, [{ name: 'my-command', source: 'extension' }], []);
  });

  expect(host.textContent).toBe('My command');
});
