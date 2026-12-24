import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { Root } from 'react-dom/client';
import type { I18nProvider as I18nProviderComponent } from '@/lib/i18n';
import type { TooltipProvider as TooltipProviderComponent } from '@/components/ui/tooltip';
import type { OpenInAppButton as OpenInAppButtonComponent } from './OpenInAppButton';
import type { useOpenInAppsStore as useOpenInAppsStoreHook } from '@/stores/useOpenInAppsStore';

type InvokeArgs = { projectPath?: string; appId?: string; appName?: string; path?: string; app?: string; apps?: string[] };
type Invoke = { command: string; args: InvokeArgs };

const INSTALLED_APPS = ['Finder', 'Terminal', 'Visual Studio Code', 'Otty', 'winc', 'OpenIDEA'];
const PROJECT = '/Users/dev/project';
const invokes: Invoke[] = [];

let browser: Window;
let root: Root;
let act: typeof import('react').act;
let I18nProvider: typeof I18nProviderComponent;
let TooltipProvider: typeof TooltipProviderComponent;
let OpenInAppButton: typeof OpenInAppButtonComponent;
let useOpenInAppsStore: typeof useOpenInAppsStoreHook;
const descriptors = new Map<string, PropertyDescriptor | undefined>();

const installDesktopBridge = (openInApp: 'ok' | 'fails') => {
  Object.defineProperty(browser, '__PIALO_DESKTOP__', {
    configurable: true,
    value: {
      invoke: async (command: string, args: InvokeArgs = {}) => {
        invokes.push({ command, args });
        if (command === 'desktop_get_installed_apps') {
          return { apps: INSTALLED_APPS.map((name) => ({ name })), success: true, hasCache: false, isCacheStale: false };
        }
        if (command === 'desktop_open_in_app' && openInApp === 'fails') throw new Error('unsupported');
        return null;
      },
    },
  });
};

const mount = async () => {
  const host = document.createElement('div');
  document.body.append(host);
  root = (await import('react-dom/client')).createRoot(host);
  await act(async () => root.render(
    <I18nProvider>
      <TooltipProvider>
        <OpenInAppButton directory={PROJECT} buttonClassName="inline-flex h-6" />
      </TooltipProvider>
    </I18nProvider>,
  ));
  await act(async () => {
    await useOpenInAppsStore.getState().loadInstalledApps();
    while (!useOpenInAppsStore.getState().hasLoadedApps) {
      await Promise.resolve();
    }
  });
  return host;
};

const buttonByLabel = (host: HTMLElement, label: string) => {
  const button = [...host.querySelectorAll<HTMLButtonElement>('button')].find((entry) => entry.getAttribute('aria-label') === label);
  if (!button) throw new Error(`Missing button: ${label}`);
  return button;
};

const menuItem = (text: string) => {
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((entry) => entry.textContent?.includes(text));
  if (!item) throw new Error(`Missing menu item: ${text}`);
  return item;
};

const BUTTON_COMMANDS = new Set(['desktop_get_installed_apps', 'desktop_open_in_app', 'desktop_open_path']);
const buttonInvokes = () => invokes.filter((entry) => BUTTON_COMMANDS.has(entry.command));

beforeEach(async () => {
  invokes.length = 0;
  browser = new Window({ url: 'http://localhost' });
  for (const [key, value] of Object.entries({
    window: browser,
    document: browser.document,
    navigator: browser.navigator,
    Element: browser.Element,
    HTMLElement: browser.HTMLElement,
    Node: browser.Node,
    Event: browser.Event,
    CustomEvent: browser.CustomEvent,
    MouseEvent: browser.MouseEvent,
    PointerEvent: browser.PointerEvent,
    localStorage: browser.localStorage,
    requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
    cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
    getComputedStyle: browser.getComputedStyle.bind(browser),
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    descriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  Object.assign(browser, {
    __PIALO_ELECTRON__: { runtime: 'electron' },
    __PIALO_PLATFORM__: 'darwin',
    __PIALO_API_BASE_URL__: 'http://localhost',
    __PIALO_LOCAL_ORIGIN__: 'http://localhost',
  });
  installDesktopBridge('ok');
  ({ act } = await import('react'));
  ({ I18nProvider } = await import('@/lib/i18n'));
  ({ TooltipProvider } = await import('@/components/ui/tooltip'));
  ({ useOpenInAppsStore } = await import('@/stores/useOpenInAppsStore'));
  ({ OpenInAppButton } = await import('./OpenInAppButton'));
  useOpenInAppsStore.setState({ selectedAppId: 'vscode', availableApps: [], hasLoadedApps: false, isCacheStale: false, isScanning: false });
});

afterEach(async () => {
  await act(async () => root.unmount());
  await browser.happyDOM.close();
  for (const [key, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

test('the icon opens the selected app and the arrow lists the installed apps', async () => {
  const host = await mount();

  const open = buttonByLabel(host, 'Open in VS Code');
  expect(open.querySelector('svg')).not.toBeNull();
  await act(async () => { open.click(); });
  expect(buttonInvokes().map((entry) => entry.command)).toEqual(['desktop_get_installed_apps', 'desktop_open_in_app']);
  expect(buttonInvokes()[1]?.args).toEqual({ projectPath: PROJECT, appId: 'vscode', appName: 'Visual Studio Code' });

  await act(async () => { buttonByLabel(host, 'Choose app').click(); });
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((entry) => entry.textContent);
  expect(items).toEqual(['Copy Path', 'Finder', 'Terminal', 'Otty', 'Winc', 'OpenIDEA', 'VS Code']);
});

test('choosing an app from the arrow menu opens the directory with it and remembers the choice', async () => {
  const host = await mount();
  invokes.length = 0;

  await act(async () => { buttonByLabel(host, 'Choose app').click(); });
  await act(async () => { menuItem('Terminal').click(); });

  expect(buttonInvokes()).toEqual([
    { command: 'desktop_open_in_app', args: { projectPath: PROJECT, appId: 'terminal', appName: 'Terminal' } },
  ]);
  expect(browser.localStorage.getItem('pialo.openInAppId')).toBe('terminal');
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(host.querySelector('[aria-label="Open in Terminal"]')).not.toBeNull();
});

test('the icon falls back to opening the path when the app cannot take it', async () => {
  installDesktopBridge('fails');
  const host = await mount();
  invokes.length = 0;

  await act(async () => { buttonByLabel(host, 'Open in VS Code').click(); });

  expect(buttonInvokes().map((entry) => entry.command)).toEqual(['desktop_open_in_app', 'desktop_open_path']);
  expect(buttonInvokes()[1]?.args).toEqual({ path: PROJECT, app: 'Visual Studio Code' });
});

test('a newly listed app opens with the bundle name the desktop shell looks for', async () => {
  const host = await mount();
  invokes.length = 0;

  await act(async () => { buttonByLabel(host, 'Choose app').click(); });
  expect(document.querySelectorAll('[role="menuitem"]').length).toBe(7);
  await act(async () => { menuItem('Winc').click(); });

  expect(buttonInvokes()).toEqual([
    { command: 'desktop_open_in_app', args: { projectPath: PROJECT, appId: 'winc', appName: 'winc' } },
  ]);
});

test('OpenIDEA opens with the bundle name the desktop shell looks for', async () => {
  const host = await mount();
  invokes.length = 0;

  await act(async () => { buttonByLabel(host, 'Choose app').click(); });
  await act(async () => { menuItem('OpenIDEA').click(); });

  expect(buttonInvokes()).toEqual([
    { command: 'desktop_open_in_app', args: { projectPath: PROJECT, appId: 'openidea', appName: 'OpenIDEA' } },
  ]);
});
