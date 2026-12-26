import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

const dom = new Window({ url: 'http://bottom-terminal-dock.test', width: 1280, height: 800 });
const GLOBAL_NAMES = [
  'window', 'document', 'location', 'navigator', 'localStorage', 'HTMLElement', 'HTMLButtonElement',
  'HTMLInputElement', 'Element', 'Node', 'Text', 'SVGElement', 'Event', 'CustomEvent', 'MouseEvent',
  'PointerEvent', 'KeyboardEvent', 'DOMRect', 'MutationObserver', 'ResizeObserver', 'getComputedStyle',
  'requestAnimationFrame', 'cancelAnimationFrame', 'IS_REACT_ACT_ENVIRONMENT',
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
const { useDirectoryStore } = await import('@/stores/useDirectoryStore');
const { useTerminalStore } = await import('@/stores/useTerminalStore');
const { useUIStore } = await import('@/stores/useUIStore');
const { BottomTerminalDock } = await import('./BottomTerminalDock');

const DIR = '/repo/term-dock';
// SAFETY: BottomTerminalDock only accesses runtimeKey and childStores via hooks in this unit test.
const syncRuntime: React.ComponentProps<typeof SyncRuntimeContext.Provider>['value'] = {
  childStores: new ChildStoreManager(),
  runtimeKey: 'test',
  currentDirectory: { get: () => DIR, subscribe: () => () => {} },
} as never;

describe('BottomTerminalDock', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    useDirectoryStore.setState({ currentDirectory: DIR });
    useTerminalStore.getState().clearAll();
    useTerminalStore.getState().ensureDirectory(DIR);
    useUIStore.setState({
      contextPanelByDirectory: {},
      contextZoneSizes: {},
      expandedContextZone: null,
    });
    useUIStore.getState().toggleBottomTerminal(DIR, { open: true, targetDirectory: DIR });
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

  const renderDock = async () => {
    await act(async () => {
      root.render(
        <SyncRuntimeContext.Provider value={syncRuntime}>
          <I18nProvider>
            <TooltipProvider>
              <BottomTerminalDock />
            </TooltipProvider>
          </I18nProvider>
        </SyncRuntimeContext.Provider>,
      );
    });
  };

  test('confirms before closing running terminal, closes idle/exited directly, and collapses when last closes', async () => {
    const firstId = useTerminalStore.getState().getDirectoryState(DIR)!.tabs[0]!.id;
    useTerminalStore.getState().setTabLifecycle(DIR, firstId, 'running');
    const secondId = useTerminalStore.getState().createTab(DIR);
    useTerminalStore.getState().setTabLifecycle(DIR, secondId, 'exited');

    await renderDock();
    expect(host.querySelector('[data-bottom-terminal-header="true"]')).not.toBeNull();

    const closeSecond = host.querySelector<HTMLButtonElement>(`[data-bottom-terminal-tab="${secondId}"] button[aria-label^="Close"]`);
    await act(async () => { closeSecond?.click(); });
    expect(document.querySelector('[data-terminal-close-dialog="true"]')).toBeNull();
    expect(useTerminalStore.getState().getDirectoryState(DIR)?.tabs.map((t) => t.id)).toEqual([firstId]);

    const closeFirst = host.querySelector<HTMLButtonElement>(`[data-bottom-terminal-tab="${firstId}"] button[aria-label^="Close"]`);
    await act(async () => { closeFirst?.click(); });
    const dialog = document.querySelector('[data-terminal-close-dialog="true"]');
    expect(dialog).not.toBeNull();

    const confirmBtn = [...dialog!.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('Close anyway'));
    await act(async () => { confirmBtn?.click(); });
    expect(useUIStore.getState().contextPanelByDirectory[DIR]?.bottomTerminal?.isOpen).toBe(false);
  });

  test('clears active terminal buffer from header clear button without resetting lastSequence', async () => {
    const firstId = useTerminalStore.getState().getDirectoryState(DIR)!.tabs[0]!.id;
    useTerminalStore.getState().appendToBuffer(DIR, firstId, 'output\n', 99);
    await renderDock();

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-bottom-terminal-clear="true"]')?.click();
    });
    expect(useTerminalStore.getState().getBuffer(DIR, firstId).chunks).toEqual([]);
    expect(useTerminalStore.getState().getBuffer(DIR, firstId).lastSequence).toBe(99);
  });
});
