import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { z } from 'zod';

import type { DesktopKeepAwakeMode } from '@/lib/desktop';
import { I18nProvider } from '@/lib/i18n';
import { switchRuntimeEndpoint } from '@/lib/runtime-switch';

type KeepAwakeReply = {
  supported: boolean;
  supportsPowerSource: boolean;
  mode: DesktopKeepAwakeMode;
  active: boolean;
};

type ServerServiceReply = {
  supported: boolean;
  keepRunning: boolean;
  blockedReason: 'unsupported' | 'appimage' | null;
  running: boolean;
  startedAt: number | null;
};

type AutoUpdateReply = { enabled: boolean; supported: boolean };
type InvokeArgs = { mode?: string; enabled?: boolean };
type InvokeReply = KeepAwakeReply | ServerServiceReply | AutoUpdateReply | { keepRunning: boolean } | { supported: boolean; enabled: boolean } | boolean | null;

describe('DesktopAppSettings keep-awake selector', () => {
  let windowInstance: Window;
  let host: HTMLDivElement;
  let root: Root | null = null;
  let Component: React.ComponentType | null = null;
  let calls: Array<{ command: string; args?: InvokeArgs }>;
  let status: KeepAwakeReply;
  let serverStatus: ServerServiceReply;
  let autoUpdateStatus: AutoUpdateReply;
  let setReply: (nextMode: string) => Promise<InvokeReply>;
  let setKeepRunningReply: (enabled: boolean) => Promise<InvokeReply>;
  let setAutoUpdateReply: (enabled: boolean) => Promise<InvokeReply>;
  let saveStates: string[];
  let saveStateListener: ((event: Event) => void) | null = null;
  const globalNames = [
    'window',
    'document',
    'HTMLElement',
    'Element',
    'Node',
    'Event',
    'CustomEvent',
    'MutationObserver',
    'ResizeObserver',
    'localStorage',
    'sessionStorage',
    'IS_REACT_ACT_ENVIRONMENT',
    'PointerEvent',
    'MouseEvent',
    'KeyboardEvent',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'getComputedStyle',
    'fetch',
  ];
  let globalDescriptors: Map<string, PropertyDescriptor | undefined>;

  const invoke = async (command: string, args?: InvokeArgs): Promise<InvokeReply> => {
    calls.push({ command, args });
    switch (command) {
      case 'desktop_get_launch_at_login':
      case 'desktop_get_minimize_to_tray':
        return { supported: false, enabled: false };
      case 'desktop_get_keep_awake':
        return { ...status };
      case 'desktop_set_keep_awake':
        return setReply(args?.mode ?? '');
      case 'desktop_server_service_status':
        return { ...serverStatus };
      case 'desktop_server_set_keep_running':
        return setKeepRunningReply(args?.enabled === true);
      case 'desktop_get_auto_update':
        return { ...autoUpdateStatus };
      case 'desktop_set_auto_update':
        return setAutoUpdateReply(args?.enabled === true);
      default:
        return null;
    }
  };

  const render = async () => {
    const Target = Component;
    const currentRoot = root;
    if (!Target || !currentRoot) throw new Error('component not loaded');
    await act(async () => currentRoot.render(
      <I18nProvider>
        <Target />
      </I18nProvider>,
    ));
    await act(async () => {});
  };

  const openTrigger = async () => {
    const trigger = host.querySelector<HTMLButtonElement>('[aria-label="Keep computer awake"]');
    if (!trigger) throw new Error('keep-awake trigger not found');
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
      trigger.click();
    });
    await act(async () => {});
    return trigger;
  };

  const optionTexts = () => [...document.body.querySelectorAll('[role="option"]')]
    .map((entry) => entry.textContent?.trim() ?? '');

  const selectOption = async (label: string) => {
    const option = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')]
      .find((entry) => entry.textContent?.trim() === label);
    if (!option) throw new Error(`option not found: ${label}`);
    await act(async () => {
      option.click();
    });
    await act(async () => {});
  };

  beforeEach(async () => {
    windowInstance = new Window();
    calls = [];
    saveStates = [];
    status = {
      supported: true,
      supportsPowerSource: true,
      mode: 'working',
      active: false,
    };
    serverStatus = {
      supported: false,
      keepRunning: false,
      blockedReason: 'unsupported',
      running: false,
      startedAt: null,
    };
    autoUpdateStatus = { enabled: true, supported: false };
    setAutoUpdateReply = async (enabled) => {
      autoUpdateStatus = { ...autoUpdateStatus, enabled };
      return { ...autoUpdateStatus };
    };
    setKeepRunningReply = async (enabled) => {
      serverStatus = { ...serverStatus, keepRunning: enabled };
      return { keepRunning: enabled };
    };
    setReply = async (nextMode) => {
      const mode: DesktopKeepAwakeMode = nextMode === 'off'
        || nextMode === 'working'
        || nextMode === 'plugged'
        || nextMode === 'working-or-plugged'
        || nextMode === 'always'
        ? nextMode
        : 'off';
      status = { ...status, mode, active: mode === 'always' };
      return { ...status };
    };
    globalDescriptors = new Map(globalNames.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    Object.assign(globalThis, {
      window: windowInstance,
      document: windowInstance.document,
      HTMLElement: windowInstance.HTMLElement,
      Element: windowInstance.Element,
      Node: windowInstance.Node,
      Event: windowInstance.Event,
      CustomEvent: windowInstance.CustomEvent,
      MutationObserver: windowInstance.MutationObserver,
      ResizeObserver: windowInstance.ResizeObserver,
      localStorage: windowInstance.localStorage,
      sessionStorage: windowInstance.sessionStorage,
      IS_REACT_ACT_ENVIRONMENT: true,
      PointerEvent: windowInstance.PointerEvent,
      MouseEvent: windowInstance.MouseEvent,
      KeyboardEvent: windowInstance.KeyboardEvent,
      requestAnimationFrame: windowInstance.requestAnimationFrame,
      cancelAnimationFrame: windowInstance.cancelAnimationFrame,
      getComputedStyle: windowInstance.getComputedStyle.bind(windowInstance),
      fetch: async () => new Response(JSON.stringify({ home: '/tmp' }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    });
    Object.assign(windowInstance, {
      __PIALO_ELECTRON__: { runtime: 'electron' },
      __PIALO_PLATFORM__: 'darwin',
      __PIALO_LOCAL_ORIGIN__: 'http://127.0.0.1:51761',
      __PIALO_API_BASE_URL__: 'http://127.0.0.1:51761',
      __PIALO_DESKTOP__: { invoke },
    });
    switchRuntimeEndpoint({ apiBaseUrl: 'http://127.0.0.1:51761', runtimeKey: 'local' });
    saveStateListener = (event) => {
      if (!(event instanceof CustomEvent)) return;
      const parsed = z.string().safeParse(event.detail);
      if (parsed.success) saveStates.push(parsed.data);
    };
    window.addEventListener('pialo:settings-save-state', saveStateListener);
    const module = await import('./DesktopAppSettings');
    Component = module.DesktopAppSettings;
    document.body.innerHTML = '';
    host = document.createElement('div');
    document.body.append(host);
    const { createRoot } = await import('react-dom/client');
    root = createRoot(host);
  });

  afterEach(async () => {
    if (saveStateListener) {
      window.removeEventListener('pialo:settings-save-state', saveStateListener);
      saveStateListener = null;
    }
    try {
      const currentRoot = root;
      if (currentRoot) await act(async () => currentRoot.unmount());
    } finally {
      switchRuntimeEndpoint({ apiBaseUrl: 'http://127.0.0.1:51761', runtimeKey: 'local' });
      windowInstance.close();
      for (const [name, descriptor] of globalDescriptors) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });

  test('displays the initial mode and offers all five options when power source is supported', async () => {
    await render();
    const trigger = await openTrigger();
    expect(trigger.textContent).toContain('While working');
    expect(optionTexts()).toEqual([
      'Off',
      'While working',
      'When plugged in',
      'While working or plugged in',
      'Always',
    ]);
  });

  test('hides power-source modes when supportsPowerSource is false', async () => {
    status = { supported: true, supportsPowerSource: false, mode: 'working', active: false };
    await render();
    await openTrigger();
    expect(optionTexts()).toEqual(['Off', 'While working', 'Always']);
  });

  test('saves the selected mode over IPC and updates the trigger label', async () => {
    await render();
    const trigger = await openTrigger();
    await selectOption('Always');
    expect(calls.filter((entry) => entry.command === 'desktop_set_keep_awake')).toEqual([
      { command: 'desktop_set_keep_awake', args: { mode: 'always' } },
    ]);
    expect(trigger.textContent).toContain('Always');
    expect(saveStates).toEqual(['saving', 'saved']);
  });

  test('rolls back to the previous mode and reports an error when IPC returns null', async () => {
    setReply = async () => null;
    await render();
    const trigger = await openTrigger();
    await selectOption('When plugged in');
    expect(trigger.textContent).toContain('While working');
    expect(saveStates).toEqual(['saving', 'error']);
    expect(host.textContent).toContain('Failed to update keep awake setting');
  });

  test('toggles background server keep-running mode and keeps server actions out of settings', async () => {
    serverStatus = {
      supported: true,
      keepRunning: false,
      blockedReason: null,
      running: true,
      startedAt: 1000,
    };
    await render();
    const checkbox = host.querySelector<HTMLElement>('[aria-label="Keep background server running after quit"]');
    if (!checkbox) throw new Error('keep-running checkbox not found');
    expect(host.textContent).not.toContain('Restart server');
    expect(host.textContent).not.toContain('Quit and stop server');
    await act(async () => {
      checkbox.click();
    });
    await act(async () => {});
    expect(calls.filter((entry) => entry.command === 'desktop_server_set_keep_running')).toEqual([
      { command: 'desktop_server_set_keep_running', args: { enabled: true } },
    ]);
    expect(saveStates).toEqual(['saving', 'saved']);
    expect(host.textContent).not.toContain('Restart server');
    expect(host.textContent).not.toContain('Quit and stop server');
    expect(calls.some((entry) => entry.command === 'desktop_server_restart' || entry.command === 'desktop_server_quit_and_stop')).toBe(false);
  });

  test('disables keep-running toggle and explains why on AppImage builds', async () => {
    serverStatus = {
      supported: false,
      keepRunning: false,
      blockedReason: 'appimage',
      running: false,
      startedAt: null,
    };
    await render();
    const checkbox = host.querySelector<HTMLElement>('[aria-label="Keep background server running after quit"]');
    if (!checkbox) throw new Error('keep-running checkbox not found');
    expect(checkbox.getAttribute('aria-disabled') === 'true' || checkbox.hasAttribute('disabled') || checkbox.hasAttribute('data-disabled')).toBe(true);
    expect(host.textContent).toContain('AppImage builds unmount when closed');
  });

  test('rolls back keep-running mode and reports an error when IPC returns null', async () => {
    serverStatus = {
      supported: true,
      keepRunning: false,
      blockedReason: null,
      running: true,
      startedAt: 1000,
    };
    setKeepRunningReply = async () => null;
    await render();
    const checkbox = host.querySelector<HTMLElement>('[aria-label="Keep background server running after quit"]');
    if (!checkbox) throw new Error('keep-running checkbox not found');
    await act(async () => {
      checkbox.click();
    });
    await act(async () => {});
    expect(saveStates).toEqual(['saving', 'error']);
    expect(host.textContent).toContain('Failed to update background server setting.');
  });

  test('toggles automatic background downloads and rolls back on IPC failure', async () => {
    autoUpdateStatus = { enabled: true, supported: true };
    await render();
    const checkbox = host.querySelector<HTMLElement>('[aria-label="Download updates automatically"]');
    if (!checkbox) throw new Error('auto-update checkbox not found');
    await act(async () => {
      checkbox.click();
    });
    await act(async () => {});
    expect(calls.filter((entry) => entry.command === 'desktop_set_auto_update')).toEqual([
      { command: 'desktop_set_auto_update', args: { enabled: false } },
    ]);
    expect(saveStates).toEqual(['saving', 'saved']);

    setAutoUpdateReply = async () => null;
    await act(async () => {
      checkbox.click();
    });
    await act(async () => {});
    expect(saveStates).toEqual(['saving', 'saved', 'saving', 'error']);
    expect(host.textContent).toContain('Failed to update automatic download setting.');
  });

  test('hides automatic background downloads when unsupported', async () => {
    autoUpdateStatus = { enabled: true, supported: false };
    await render();
    expect(host.querySelector('[aria-label="Download updates automatically"]')).toBeNull();
  });

  test('retains Desktop app section on remount inside SettingsDataCacheProvider and clears on runtime switch', async () => {
    const { SettingsDataCacheProvider } = await import('@/lib/settings/SettingsDataCacheProvider');
    const Target = Component;
    const currentRoot = root;
    if (!Target || !currentRoot) throw new Error('component not loaded');
    autoUpdateStatus = { enabled: true, supported: true };

    const Tree: React.FC<{ visible: boolean }> = ({ visible }) => (
      <I18nProvider>
        <SettingsDataCacheProvider>
          {visible ? <Target /> : null}
        </SettingsDataCacheProvider>
      </I18nProvider>
    );

    await act(async () => currentRoot.render(<Tree visible />));
    await act(async () => {});
    expect(host.querySelector('[aria-label="Keep computer awake"]')).not.toBeNull();

    await act(async () => currentRoot.render(<Tree visible={false} />));
    expect(host.querySelector('[aria-label="Keep computer awake"]')).toBeNull();

    const releaseChecks: Array<() => void> = [];
    Object.assign(windowInstance, {
      __PIALO_DESKTOP__: {
        invoke: (command: string, args?: InvokeArgs) => new Promise<InvokeReply>((resolve) => {
          releaseChecks.push(() => {
            void invoke(command, args).then(resolve);
          });
        }),
      },
    });
    try {
      await act(async () => currentRoot.render(<Tree visible />));
      expect(host.querySelector('[aria-label="Keep computer awake"]')).not.toBeNull();

      await act(async () => currentRoot.render(<Tree visible={false} />));
      await act(async () => {
        switchRuntimeEndpoint({ apiBaseUrl: 'http://127.0.0.1:59999', runtimeKey: 'url:http://127.0.0.1:59999' });
      });
      await act(async () => currentRoot.render(<Tree visible />));
      expect(host.querySelector('[aria-label="Keep computer awake"]')).toBeNull();
    } finally {
      Object.assign(windowInstance, { __PIALO_DESKTOP__: { invoke } });
      for (const release of releaseChecks) release();
    }
  });
});
