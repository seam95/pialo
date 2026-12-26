import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

const dom = new Window({ url: 'http://header-work-status-toggle.test' });
const GLOBAL_NAMES = [
  'window',
  'document',
  'location',
  'navigator',
  'localStorage',
  'HTMLElement',
  'Element',
  'Node',
  'SVGElement',
  'Event',
  'CustomEvent',
  'MouseEvent',
  'PointerEvent',
  'KeyboardEvent',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

const savedGlobals = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
for (const [name, value] of Object.entries({
  window: dom,
  document: dom.document,
  location: dom.location,
  navigator: dom.navigator,
  localStorage: dom.localStorage,
  HTMLElement: dom.HTMLElement,
  Element: dom.Element,
  Node: dom.Node,
  SVGElement: dom.SVGElement,
  Event: dom.Event,
  CustomEvent: dom.CustomEvent,
  MouseEvent: dom.MouseEvent,
  PointerEvent: dom.PointerEvent ?? dom.MouseEvent,
  KeyboardEvent: dom.KeyboardEvent,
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

const readSettingsSaveState = (event: Event): string | null => (
  event instanceof globalThis.CustomEvent ? String(event.detail) : null
);

let latestSettingsSaveState = 'saved';
const onSettingsSaveState = (event: Event) => {
  const detail = readSettingsSaveState(event);
  if (detail) latestSettingsSaveState = detail;
};
window.addEventListener('pialo:settings-save-state', onSettingsSaveState);

const { createRoot } = await import('react-dom/client');
const { RuntimeAPIContext } = await import('@/contexts/runtimeAPIContext');
const { createWebAPIs } = await import('../../../../web/src/api/index');
const { I18nProvider } = await import('@/lib/i18n');
const { TooltipProvider } = await import('@/components/ui/tooltip');
const { useUIStore } = await import('@/stores/useUIStore');
const { WORK_STATUS_ITEM_IDS } = await import('@/components/chat/work-status/sections');
const { WorkStatusPanel } = await import('@/components/chat/work-status/WorkStatusPanel');
const { HeaderWorkspaceToggles } = await import('./HeaderWorkspaceToggles');
const { SidebarPagesNav } = await import('@/components/session/sidebar/shell/SidebarPagesNav');
const { useBackgroundShellsStore } = await import('@/sync/background-shells');
const { useSessionUIStore } = await import('@/sync/session-ui-store');
const { useDirectoryStore } = await import('@/stores/useDirectoryStore');
const { SyncRuntimeContext } = await import('@/sync/sync-runtime-context');
const { ChildStoreManager } = await import('@/sync/child-store');
const { isEditableEventTarget } = await import('@/hooks/keyboard-shortcut-dom');

// SAFETY: SidebarPagesNav and WorkStatusPanel only read childStores/runtimeKey in this test fixture.
const syncRuntime: React.ComponentProps<typeof SyncRuntimeContext.Provider>['value'] = {
  childStores: new ChildStoreManager(),
  runtimeKey: 'test',
  currentDirectory: { get: () => '/workspace-toggle-test', subscribe: () => () => {} },
} as never;

const runtimeAPIs = createWebAPIs();

const pressToggleButton = async (button: HTMLButtonElement) => {
  await act(async () => {
    const PointerCtor = globalThis.PointerEvent;
    button.dispatchEvent(new PointerCtor('pointerdown', { bubbles: true }));
  });
  await act(async () => {
    button.click();
  });
};

const OverlayHarness: React.FC = () => {
  const overlayOpen = useUIStore((state) => state.workStatusOverlayOpen);
  return (
    <RuntimeAPIContext.Provider value={runtimeAPIs}>
      <SyncRuntimeContext.Provider value={syncRuntime}>
        <I18nProvider>
          <TooltipProvider>
            <div>
              <HeaderWorkspaceToggles buttonClassName="h-6 w-6" />
              <button type="button" data-outside="true">Outside</button>
              <WorkStatusPanel
                overlay
                visible={overlayOpen}
                sessionId={null}
                directory={null}
                repositoryEnabled={false}
              />
            </div>
          </TooltipProvider>
        </I18nProvider>
      </SyncRuntimeContext.Provider>
    </RuntimeAPIContext.Provider>
  );
};

describe('HeaderWorkspaceToggles', () => {
  let host: HTMLDivElement;
  let root: Root;
  let previousState: Pick<
    ReturnType<typeof useUIStore.getState>,
    'workStatusPanelEnabled' | 'workStatusPanelFits' | 'workStatusOverlayOpen' | 'workStatusHiddenSections'
  >;

  beforeEach(() => {
    const state = useUIStore.getState();
    previousState = {
      workStatusPanelEnabled: state.workStatusPanelEnabled,
      workStatusPanelFits: state.workStatusPanelFits,
      workStatusOverlayOpen: state.workStatusOverlayOpen,
      workStatusHiddenSections: state.workStatusHiddenSections,
    };
    useUIStore.setState({
      workStatusPanelEnabled: true,
      workStatusPanelFits: true,
      workStatusOverlayOpen: false,
      workStatusHiddenSections: [...WORK_STATUS_ITEM_IDS],
    });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    useUIStore.setState(previousState);
  });

  afterAll(async () => {
    if (latestSettingsSaveState === 'saving') {
      await new Promise<void>((resolve) => {
        const onSettled = (event: Event) => {
          const detail = readSettingsSaveState(event);
          if (detail === 'saved' || detail === 'error') {
            window.removeEventListener('pialo:settings-save-state', onSettled);
            resolve();
          }
        };
        window.addEventListener('pialo:settings-save-state', onSettled);
        window.dispatchEvent(new globalThis.Event('beforeunload'));
      });
    }
    window.removeEventListener('pialo:settings-save-state', onSettingsSaveState);
    globalThis.fetch = originalFetch;
    for (const [name, descriptor] of savedGlobals.entries()) {
      if (descriptor) {
        Object.defineProperty(globalThis, name, descriptor);
      } else {
        Reflect.deleteProperty(globalThis, name);
      }
    }
    dom.happyDOM.close();
  });

  test('toggles the docked panel preference when the viewport fits it', async () => {
    await act(async () => {
      root.render(
        <SyncRuntimeContext.Provider value={syncRuntime}>
          <I18nProvider>
            <TooltipProvider>
              <HeaderWorkspaceToggles buttonClassName="h-6 w-6" />
            </TooltipProvider>
          </I18nProvider>
        </SyncRuntimeContext.Provider>,
      );
    });

    const button = host.querySelector<HTMLButtonElement>('[data-work-status-toggle="true"]');
    expect(button).not.toBeNull();
    expect(button?.getAttribute('aria-pressed')).toBe('true');

    await act(async () => {
      button?.click();
    });
    expect(useUIStore.getState().workStatusPanelEnabled).toBe(false);
    expect(button?.getAttribute('aria-pressed')).toBe('false');

    await act(async () => {
      button?.click();
    });
    expect(useUIStore.getState().workStatusPanelEnabled).toBe(true);
    expect(button?.getAttribute('aria-pressed')).toBe('true');
  });

  test('enables and opens the overlay in one click when disabled in a narrow viewport', async () => {
    useUIStore.setState({
      workStatusPanelEnabled: false,
      workStatusPanelFits: false,
      workStatusOverlayOpen: false,
    });

    await act(async () => {
      root.render(
        <SyncRuntimeContext.Provider value={syncRuntime}>
          <I18nProvider>
            <TooltipProvider>
              <HeaderWorkspaceToggles buttonClassName="h-6 w-6" />
            </TooltipProvider>
          </I18nProvider>
        </SyncRuntimeContext.Provider>,
      );
    });

    const button = host.querySelector<HTMLButtonElement>('[data-work-status-toggle="true"]');
    expect(button?.getAttribute('aria-pressed')).toBe('false');

    await act(async () => {
      button?.click();
    });
    expect(useUIStore.getState().workStatusPanelEnabled).toBe(true);
    expect(useUIStore.getState().workStatusOverlayOpen).toBe(true);
    expect(button?.getAttribute('aria-pressed')).toBe('true');
  });

  test('closes an open overlay on toggle press without immediately reopening it', async () => {
    useUIStore.setState({
      workStatusPanelEnabled: true,
      workStatusPanelFits: false,
      workStatusOverlayOpen: true,
    });

    await act(async () => {
      root.render(<OverlayHarness />);
    });

    const button = host.querySelector<HTMLButtonElement>('[data-work-status-toggle="true"]');
    const outside = host.querySelector<HTMLButtonElement>('[data-outside="true"]');
    expect(button).not.toBeNull();
    expect(outside).not.toBeNull();
    expect(button?.getAttribute('aria-pressed')).toBe('true');

    await pressToggleButton(button!);
    expect(useUIStore.getState().workStatusOverlayOpen).toBe(false);
    expect(useUIStore.getState().workStatusPanelEnabled).toBe(true);
    expect(button?.getAttribute('aria-pressed')).toBe('false');

    await pressToggleButton(button!);
    expect(useUIStore.getState().workStatusOverlayOpen).toBe(true);

    await act(async () => {
      const PointerCtor = globalThis.PointerEvent;
      outside?.dispatchEvent(new PointerCtor('pointerdown', { bubbles: true }));
    });
    expect(useUIStore.getState().workStatusOverlayOpen).toBe(false);
  });

  test('renders three workspace toggle buttons in order and updates aria-pressed for terminal and tools', async () => {
    const dir = '/workspace-toggle-test';
    useDirectoryStore.setState({ currentDirectory: dir });
    useUIStore.setState({ contextPanelByDirectory: {} });
    await act(async () => {
      root.render(
        <SyncRuntimeContext.Provider value={syncRuntime}>
          <I18nProvider>
            <TooltipProvider>
              <HeaderWorkspaceToggles buttonClassName="h-6 w-6" />
            </TooltipProvider>
          </I18nProvider>
        </SyncRuntimeContext.Provider>,
      );
    });
    const group = host.querySelector('[data-header-workspace-toggles="true"]');
    const buttons = [...(group?.querySelectorAll('button') ?? [])];
    expect(buttons.map((b) => b.dataset.workStatusToggle ? 'status' : b.dataset.terminalToggle ? 'terminal' : b.dataset.toolsToggle ? 'tools' : 'other')).toEqual([
      'status',
      'terminal',
      'tools',
    ]);
    expect(buttons.map((b) => b.textContent?.trim() ?? '')).toEqual(['', '', '']);
    await act(async () => { buttons[1].click(); });
    expect(buttons[1].getAttribute('aria-pressed')).toBe('true');
    await act(async () => { buttons[2].click(); });
    expect(buttons[2].getAttribute('aria-pressed')).toBe('true');
  });

  test('shows work status entry and running dot in SidebarPagesNav when current session has background shells', async () => {
    useSessionUIStore.setState({ currentSessionId: 'session-running' });
    useBackgroundShellsStore.setState({
      sessionIds: new Set(['session-running']),
      byId: new Map([
        ['job-running', {
          id: 'job-running',
          sessionID: 'session-running',
          directory: '/workspace-toggle-test',
          command: 'bun test',
          file: '',
          startedAt: Date.now(),
          background: true,
          source: 'background_command',
        }],
      ]),
    });
    await act(async () => {
      root.render(
        <I18nProvider>
          <TooltipProvider>
            <SidebarPagesNav />
          </TooltipProvider>
        </I18nProvider>,
      );
    });
    expect(host.querySelector('[data-sidebar-page="workStatus"]')).not.toBeNull();
    expect(host.querySelector('[data-sidebar-running-dot="true"]')).not.toBeNull();
  });

  test('recognizes input, CodeMirror, and xterm targets as editable for Alt shortcut protection', () => {
    const input = document.createElement('input');
    const cm = document.createElement('div');
    cm.className = 'cm-editor';
    const cmChild = document.createElement('span');
    cm.append(cmChild);
    const xterm = document.createElement('div');
    xterm.className = 'xterm';
    const xtermChild = document.createElement('textarea');
    xterm.append(xtermChild);
    const plain = document.createElement('div');
    expect(isEditableEventTarget(input)).toBe(true);
    expect(isEditableEventTarget(cmChild)).toBe(true);
    expect(isEditableEventTarget(xtermChild)).toBe(true);
    expect(isEditableEventTarget(plain)).toBe(false);
  });

  test('responds to the registered toggle_work_status shortcut handler', async () => {
    const { shortcutRegistry } = await import('@/lib/shortcuts/registry');
    useUIStore.setState({
      workStatusPanelEnabled: false,
      workStatusPanelFits: true,
      workStatusOverlayOpen: false,
    });

    await act(async () => {
      root.render(<OverlayHarness />);
    });

    const handlers = shortcutRegistry.getAll('toggle_work_status');
    expect(handlers.length).toBeGreaterThan(0);
    await act(async () => {
      handlers[0]?.(new window.KeyboardEvent('keydown', { key: 'b', altKey: true, ctrlKey: true }));
    });
    expect(useUIStore.getState().workStatusPanelEnabled).toBe(true);
  });
});
