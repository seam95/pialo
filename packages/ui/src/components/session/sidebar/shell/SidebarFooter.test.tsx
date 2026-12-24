import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import { GlobalWindow } from 'happy-dom';
import { createRoot, type Root } from 'react-dom/client';

let win: GlobalWindow;
let container: HTMLDivElement;
let root: Root;

const restoreGlobals = new Map<string, PropertyDescriptor | undefined>();
const globalKeys = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'HTMLButtonElement',
  'Element',
  'Node',
  'Event',
  'CustomEvent',
  'KeyboardEvent',
  'MouseEvent',
  'DOMRect',
  'MutationObserver',
  'ResizeObserver',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'customElements',
  'localStorage',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

beforeEach(() => {
  win = new GlobalWindow({ url: 'http://localhost:5280' });
  for (const key of globalKeys) {
    if (!restoreGlobals.has(key)) {
      restoreGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    }
  }
  Object.defineProperties(globalThis, {
    window: { value: win, configurable: true, writable: true },
    document: { value: win.document, configurable: true, writable: true },
    navigator: { value: win.navigator, configurable: true, writable: true },
    HTMLElement: { value: win.HTMLElement, configurable: true, writable: true },
    HTMLButtonElement: { value: win.HTMLButtonElement, configurable: true, writable: true },
    Element: { value: win.Element, configurable: true, writable: true },
    Node: { value: win.Node, configurable: true, writable: true },
    Event: { value: win.Event, configurable: true, writable: true },
    CustomEvent: { value: win.CustomEvent, configurable: true, writable: true },
    KeyboardEvent: { value: win.KeyboardEvent, configurable: true, writable: true },
    MouseEvent: { value: win.MouseEvent, configurable: true, writable: true },
    DOMRect: { value: win.DOMRect, configurable: true, writable: true },
    MutationObserver: { value: win.MutationObserver, configurable: true, writable: true },
    ResizeObserver: {
      value: class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
      configurable: true,
      writable: true,
    },
    getComputedStyle: { value: win.getComputedStyle.bind(win), configurable: true, writable: true },
    requestAnimationFrame: { value: (cb: FrameRequestCallback) => queueMicrotask(() => cb(Date.now())), configurable: true, writable: true },
    cancelAnimationFrame: { value: () => {}, configurable: true, writable: true },
    customElements: { value: win.customElements, configurable: true, writable: true },
    localStorage: { value: win.localStorage, configurable: true, writable: true },
    IS_REACT_ACT_ENVIRONMENT: { value: true, configurable: true, writable: true },
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  for (const [key, desc] of restoreGlobals.entries()) {
    if (desc) Object.defineProperty(globalThis, key, desc);
    else Reflect.deleteProperty(globalThis, key);
  }
  await win.close();
});

describe('SidebarFooter update indicator', () => {
  test('shows download progress percentage, ready state, and error state', async () => {
    const { I18nProvider, useI18nStore } = await import('@/lib/i18n');
    await useI18nStore.getState().setLocale('en');
    const { TooltipProvider } = await import('@/components/ui/tooltip');
    const { useUpdateStore } = await import('@/stores/useUpdateStore');
    const { SidebarFooter } = await import('./SidebarFooter');

    const renderFooter = () => act(async () => {
      root.render(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(
            TooltipProvider,
            null,
            React.createElement(SidebarFooter, {
              onOpenSettings: () => {},
              onOpenUpdate: () => {},
              showUpdateButton: true,
            }),
          ),
        ),
      );
    });

    await act(async () => {
      useUpdateStore.setState({ downloading: true, downloaded: false, installing: false, error: null, progress: { downloaded: 400, total: 1000 } });
    });
    await renderFooter();
    expect(container.textContent).toContain('40%');
    expect(container.querySelector('svg circle')).not.toBeNull();

    await act(async () => {
      useUpdateStore.setState({ downloading: false, downloaded: true, installing: false, error: null, progress: null });
    });
    await renderFooter();
    const readyButton = [...container.querySelectorAll('button')].at(-1);
    expect(readyButton?.getAttribute('aria-label')).toBe('Ready to restart');

    await act(async () => {
      useUpdateStore.setState({ downloading: false, downloaded: false, installing: false, error: 'Network error', progress: null });
    });
    await renderFooter();
    const failedButton = [...container.querySelectorAll('button')].at(-1);
    expect(failedButton?.getAttribute('aria-label')).toBe('Update failed');

    useUpdateStore.getState().reset();
  });
});
