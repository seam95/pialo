import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Window } from 'happy-dom';
import { I18nProvider } from '@/lib/i18n';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useUIStore } from '@/stores/useUIStore';
import { Sidebar } from './Sidebar';
import { TitlebarLeftControls } from './TitlebarLeftControls';

let browser: Window;
let root: Root;
const descriptors = new Map<string, PropertyDescriptor | undefined>();

const OVERLAY_SELECTOR = 'div.app-region-no-drag.absolute.inset-s-0.top-0';

beforeEach(() => {
  browser = new Window({ url: 'http://localhost' });
  for (const [key, value] of Object.entries({
    window: browser,
    document: browser.document,
    navigator: browser.navigator,
    Element: browser.Element,
    HTMLElement: browser.HTMLElement,
    InputEvent: browser.InputEvent,
    KeyboardEvent: browser.KeyboardEvent,
    PointerEvent: browser.PointerEvent,
    MouseEvent: browser.MouseEvent,
    ResizeObserver: browser.ResizeObserver,
    MutationObserver: browser.MutationObserver,
    requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
    cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
    getComputedStyle: browser.getComputedStyle.bind(browser),
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    descriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true });
  }
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  await browser.happyDOM.close();
  for (const [key, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

async function renderControls() {
  await act(async () => root.render(
    <I18nProvider>
      <TooltipProvider>
        <TitlebarLeftControls />
      </TooltipProvider>
    </I18nProvider>,
  ));
}

describe('TitlebarLeftControls', () => {
  test('caps the overlay to the sidebar width when the sidebar is open', async () => {
    useUIStore.getState().setSidebarOpen(true);
    await renderControls();

    const overlay = document.querySelector<HTMLElement>(OVERLAY_SELECTOR);
    expect(overlay).not.toBeNull();
    expect(overlay!.style.maxWidth).toBe('var(--tr-left-sidebar-width, 100%)');
  });

  test('is reachable by the attribute the sidebar drag writes to', async () => {
    useUIStore.getState().setSidebarOpen(true);
    await renderControls();

    // `Sidebar.applyLiveWidth` finds the overlay by this attribute during a
    // drag. A rename would leave the drag working and the overlay snapping
    // only at settle, with every test green.
    const overlay = document.querySelector<HTMLElement>('[data-titlebar-left-controls]');
    expect(overlay).not.toBeNull();
    expect(overlay).toBe(document.querySelector(OVERLAY_SELECTOR));
  });

  test('keeps its cap after a sidebar drag settles', async () => {
    useUIStore.getState().setSidebarOpen(true);
    useUIStore.getState().setSidebarWidth(300);
    await act(async () => root.render(
      <I18nProvider>
        <TooltipProvider>
          <TitlebarLeftControls />
          <Sidebar isOpen isMobile={false}>content</Sidebar>
        </TooltipProvider>
      </I18nProvider>,
    ));

    const overlay = document.querySelector<HTMLElement>(OVERLAY_SELECTOR);
    const handle = document.querySelector<HTMLElement>('[role="separator"]');
    expect(overlay).not.toBeNull();
    expect(handle).not.toBeNull();
    const pointer = (type: string, clientX: number) => new PointerEvent(type, { bubbles: true, pointerId: 1, clientX });
    await act(async () => { handle!.dispatchEvent(pointer('pointerdown', 100)); });
    await act(async () => { handle!.dispatchEvent(pointer('pointermove', 160)); });
    // During the drag the overlay carries the live width itself.
    expect(overlay!.style.getPropertyValue('--tr-left-sidebar-width')).toBe('360px');
    await act(async () => { handle!.dispatchEvent(pointer('pointerup', 160)); });

    // Settled: the root variable is the source again and the cap is intact.
    expect(overlay!.style.getPropertyValue('--tr-left-sidebar-width')).toBe('');
    expect(overlay!.style.maxWidth).toBe('var(--tr-left-sidebar-width, 100%)');
    expect(document.documentElement.style.getPropertyValue('--tr-left-sidebar-width')).toBe('360px');
  });

  test('drops the cap when the sidebar is closed', async () => {
    useUIStore.getState().setSidebarOpen(false);
    await renderControls();

    const overlay = document.querySelector<HTMLElement>(OVERLAY_SELECTOR);
    expect(overlay).not.toBeNull();
    expect(overlay!.style.maxWidth).toBe('');
  });

  for (const open of [true, false]) test(`New session is the same icon button with the sidebar ${open ? 'open' : 'closed'}`, async () => {
    useUIStore.getState().setSidebarOpen(open);
    await renderControls();

    const button = document.querySelector<HTMLButtonElement>('button[aria-label="New session"]');
    expect(button).not.toBeNull();
    expect(button!.textContent?.trim()).toBe('');
    expect(button!.classList.contains('shrink-0')).toBe(true);
    expect(button!.querySelector('use')?.getAttribute('href')).toBe('#tr-edit-box');
  });

  for (const open of [true, false]) {
    for (const tabsEnabled of [true, false]) {
      test(`Search is an icon button right after the sidebar toggle with sidebar ${open ? 'open' : 'closed'} and tabs ${tabsEnabled ? 'on' : 'off'}`, async () => {
        const previousTabsEnabled = useUIStore.getState().sessionTabsEnabled;
        useUIStore.getState().setSidebarOpen(open);
        useUIStore.setState({ sessionTabsEnabled: tabsEnabled, isCommandPaletteOpen: false });
        try {
          await renderControls();

          const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-titlebar-left-controls] button'));
          const toggleIndex = buttons.findIndex((button) => button.hasAttribute('data-sidebar-toggle'));
          const searchButton = document.querySelector<HTMLButtonElement>('button[aria-label="Search conversations"]');
          expect(searchButton).not.toBeNull();
          expect(buttons.indexOf(searchButton!)).toBe(toggleIndex + 1);
          expect(searchButton!.textContent?.trim()).toBe('');
          expect(searchButton!.querySelector('use')?.getAttribute('href')).toBe('#tr-search');
        } finally {
          useUIStore.setState({ sessionTabsEnabled: previousTabsEnabled, isCommandPaletteOpen: false });
        }
      });
    }
  }

  test('clicking the titlebar search icon opens the command palette', async () => {
    useUIStore.setState({ isCommandPaletteOpen: false });
    try {
      await renderControls();

      const searchButton = document.querySelector<HTMLButtonElement>('button[aria-label="Search conversations"]');
      expect(searchButton).not.toBeNull();
      await act(async () => { searchButton!.click(); });

      expect(useUIStore.getState().isCommandPaletteOpen).toBe(true);
    } finally {
      useUIStore.setState({ isCommandPaletteOpen: false });
    }
  });

  test('publishes the header height to macOS Electron once --tr-header-height is set', async () => {
    type DesktopInvokeArgs = { height?: number; locale?: string };
    const calls: Array<{ cmd: string; args?: DesktopInvokeArgs }> = [];
    Object.assign(window, {
      __PIALO_PLATFORM__: 'darwin',
      __PIALO_ELECTRON__: { runtime: 'electron' },
      __PIALO_DESKTOP__: {
        invoke: async (cmd: string, args?: DesktopInvokeArgs): Promise<null> => {
          calls.push({ cmd, args });
          return null;
        },
      },
    });
    document.documentElement.style.setProperty('--tr-header-height', '52px');
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function rect() {
      if (this.hasAttribute('data-titlebar-left-controls')) {
        return { x: 0, y: 0, top: 0, left: 0, right: 120, bottom: 52, width: 120, height: 52, toJSON() {} };
      }
      return originalRect.call(this);
    };
    try {
      await renderControls();
      expect(calls.filter((call) => call.cmd === 'desktop_set_traffic_light_header_height')).toEqual([
        { cmd: 'desktop_set_traffic_light_header_height', args: { height: 52 } },
      ]);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalRect;
      document.documentElement.style.removeProperty('--tr-header-height');
    }
  });
});