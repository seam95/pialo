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

describe('UpdateDialog', () => {
  test('renders safe illustration, keeps notes readable while downloading, and falls back on malformed art', async () => {
    const { I18nProvider, useI18nStore } = await import('@/lib/i18n');
    const { SyncRuntimeContext } = await import('@/sync/sync-runtime-context');
    const { ChildStoreManager } = await import('@/sync/child-store');
    const { SessionMessageLoader } = await import('@/sync/session-message-loader');
    const { piClient } = await import('@/lib/pi/client');
    await useI18nStore.getState().setLocale('en');
    const { UpdateDialog } = await import('./UpdateDialog');

    const childStores = new ChildStoreManager();
    const syncRuntime = {
      childStores,
      messageLoader: new SessionMessageLoader(childStores, { sdk: piClient, runtimeKey: 'test-runtime' }),
      runtimeKey: 'test-runtime',
      sdk: piClient,
      currentDirectory: { get: () => '', subscribe: () => () => {} },
    };

    const validArt = JSON.stringify({
      icons: ['terminal'],
      viewBox: { width: 220, height: 112 },
      paths: [{ d: 'M10 20 L80 60', stroke: 'accent' }],
    });

    await act(async () => {
      root.render(
        React.createElement(
          SyncRuntimeContext.Provider,
          { value: syncRuntime },
          React.createElement(
            I18nProvider,
            null,
            React.createElement(UpdateDialog, {
              open: true,
              onOpenChange: () => {},
              info: {
                available: true,
                currentVersion: '0.3.0',
                version: '0.4.0',
                body: `## [0.4.0] - 2026-12-22\n\n<!--pialo-art:${validArt}-->\n\n**Faster terminal**\n\n### New\n\n- **Shell:** keeps logs alive.`,
              },
              downloading: true,
              downloaded: false,
              progress: { downloaded: 512, total: 1024 },
              error: null,
              onDownload: () => {},
              onRestart: () => {},
              runtimeType: 'desktop',
            }),
          ),
        ),
      );
      await Promise.resolve();
    });

    const bodyText = win.document.body.textContent ?? '';
    expect(bodyText).toContain('Faster terminal');
    expect(bodyText).toContain('50%');
    expect(win.document.querySelector('svg[viewBox="0 0 220 112"]')).not.toBeNull();
    expect(win.document.querySelector('progress')).not.toBeNull();

    await act(async () => {
      root.render(
        React.createElement(
          SyncRuntimeContext.Provider,
          { value: syncRuntime },
          React.createElement(
            I18nProvider,
            null,
            React.createElement(UpdateDialog, {
              key: 'malformed',
              open: true,
              onOpenChange: () => {},
              info: {
                available: true,
                currentVersion: '0.3.0',
                version: '0.4.1',
                body: '## [0.4.1] - 2026-12-22\n\n<!--pialo-art:{"icons":["bad"],"paths":[{"d":"alert(1)"}]}-->\n\n**Plain notes**\n\n### New\n\n- **Safe:** still renders.',
              },
              downloading: false,
              downloaded: true,
              progress: null,
              error: null,
              onDownload: () => {},
              onRestart: () => {},
              runtimeType: 'desktop',
            }),
          ),
        ),
      );
      await Promise.resolve();
    });

    expect(win.document.body.textContent ?? '').toContain('Plain notes');
    expect(win.document.querySelector('svg[viewBox="0 0 220 112"]')).toBeNull();
    const restartButton = [...win.document.querySelectorAll('button')].find((btn) =>
      btn.textContent?.includes('Restart to Update'),
    );
    expect(restartButton?.getAttribute('data-slot')).toBe('button');
    expect(restartButton?.className).toContain('bg-foreground');
    expect(restartButton?.className).not.toContain('bg-[var(--status-success)]');
  });
});
