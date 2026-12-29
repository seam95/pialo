import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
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
const { RuntimeAPIContext } = await import('@/contexts/runtimeAPIContext');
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
  let closeCalls: Array<[string, string | undefined]>;
  let runtimeAPIs: React.ComponentProps<typeof RuntimeAPIContext.Provider>['value'];

  beforeEach(() => {
    closeCalls = [];
    const close = mock(async (sessionId: string, directory?: string) => {
      closeCalls.push([sessionId, directory]);
    });
    // SAFETY: BottomTerminalDock calls only terminal.close in this unit test.
    runtimeAPIs = { terminal: { close } } as never;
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

  const renderDock = async (props: React.ComponentProps<typeof BottomTerminalDock> = {}) => {
    await act(async () => {
      root.render(
        <RuntimeAPIContext.Provider value={runtimeAPIs}>
          <SyncRuntimeContext.Provider value={syncRuntime}>
            <I18nProvider>
              <TooltipProvider>
                <BottomTerminalDock {...props} />
              </TooltipProvider>
            </I18nProvider>
          </SyncRuntimeContext.Provider>
        </RuntimeAPIContext.Provider>,
      );
    });
  };

  test('confirms before closing running terminal, closes backend PTY session, closes exited directly, and collapses when last closes', async () => {
    const firstTab = useTerminalStore.getState().getDirectoryState(DIR)!.tabs[0]!;
    const firstId = firstTab.id;
    useTerminalStore.getState().setTabSessionId(DIR, firstId, 'pty-1');
    useTerminalStore.getState().setTabLifecycle(DIR, firstId, 'running');
    const secondId = useTerminalStore.getState().createTab(DIR);
    useTerminalStore.getState().setTabLifecycle(DIR, secondId, 'exited');

    await renderDock();
    expect(host.querySelector('[data-bottom-terminal-header="true"]')).not.toBeNull();

    const secondLabel = useTerminalStore.getState().getDirectoryState(DIR)!.tabs.find((t) => t.id === secondId)!.label;
    const closeSecond = host.querySelector<HTMLElement>(`[aria-label="Close ${secondLabel} tab"]`);
    expect(closeSecond).not.toBeNull();
    await act(async () => { closeSecond?.click(); });
    expect(document.querySelector('[data-terminal-close-dialog="true"]')).toBeNull();
    expect(useTerminalStore.getState().getDirectoryState(DIR)?.tabs.map((t) => t.id)).toEqual([firstId]);

    const closeFirst = host.querySelector<HTMLElement>(`[aria-label="Close ${firstTab.label} tab"]`);
    expect(closeFirst).not.toBeNull();
    await act(async () => { closeFirst?.click(); });
    const dialog = document.querySelector('[data-terminal-close-dialog="true"]');
    expect(dialog).not.toBeNull();

    const confirmBtn = [...dialog!.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('Close anyway'));
    await act(async () => {
      confirmBtn?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(closeCalls).toEqual([['pty-1', DIR]]);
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

  test('completes multi-step sizer drag, restores prior height after drag-to-collapse, and avoids stale snap height class', async () => {
    useUIStore.getState().setContextZoneSize('bottom', 300);
    await renderDock({ availableHeight: 800 });

    const sizer = () => host.querySelector<HTMLDivElement>('[data-workspace-sizer="bottom"]');
    const aside = () => host.querySelector<HTMLElement>('[data-context-zone="bottom"]');
    const pointer = (type: string, clientY: number) => new PointerEvent(type, { bubbles: true, pointerId: 3, clientY, button: 0 });

    await act(async () => { sizer()?.dispatchEvent(pointer('pointerdown', 500)); });
    await act(async () => { window.dispatchEvent(pointer('pointermove', 470)); });
    await act(async () => { window.dispatchEvent(pointer('pointermove', 440)); });
    expect(aside()?.style.height).toBe('360px');
    await act(async () => { window.dispatchEvent(pointer('pointerup', 440)); });
    expect(useUIStore.getState().contextZoneSizes.bottom).toBe(360);

    await act(async () => { sizer()?.dispatchEvent(pointer('pointerdown', 440)); });
    await act(async () => { window.dispatchEvent(pointer('pointermove', 760)); });
    expect(sizer()?.getAttribute('data-collapse-armed')).toBe('true');
    await act(async () => { window.dispatchEvent(pointer('pointerup', 760)); });
    expect(useUIStore.getState().contextPanelByDirectory[DIR]?.bottomTerminal?.isOpen).toBe(false);

    await act(async () => {
      useUIStore.getState().toggleBottomTerminal(DIR, { open: true, targetDirectory: DIR });
    });
    expect(aside()?.style.height).toBe('360px');

    await act(async () => {
      sizer()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    });
    expect(aside()?.classList.contains('workspace-pane-snap-height')).toBe(true);

    await act(async () => {
      useUIStore.getState().toggleContextPanelExpanded(DIR, 'bottom');
    });
    await act(async () => {
      useUIStore.getState().toggleContextPanelExpanded(DIR, 'bottom');
    });
    expect(aside()?.classList.contains('workspace-pane-snap-height')).toBe(false);

    await renderDock({ availableHeight: 460 });
    await act(async () => {
      sizer()?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(aside()?.classList.contains('workspace-pane-snap-height')).toBe(false);
  });
});
