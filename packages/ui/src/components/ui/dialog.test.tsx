import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { Window } from 'happy-dom';

let dom: Window;
let root: Root;
let host: HTMLDivElement;
const globals = new Map<string, PropertyDescriptor | undefined>();

let Dialog: typeof import('./dialog').Dialog;
let DialogContent: typeof import('./dialog').DialogContent;
let OverlayContainerContext: typeof import('./overlay-container').OverlayContainerContext;
let KeepAlive: typeof import('./KeepAlive').KeepAlive;
let I18nProvider: typeof import('@/lib/i18n').I18nProvider;

beforeEach(async () => {
  dom = new Window({ url: 'http://localhost' });
  const values = {
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    Node: dom.Node,
    Element: dom.Element,
    HTMLElement: dom.HTMLElement,
    HTMLInputElement: dom.HTMLInputElement,
    HTMLButtonElement: dom.HTMLButtonElement,
    Event: dom.Event,
    MouseEvent: dom.MouseEvent,
    PointerEvent: dom.PointerEvent,
    KeyboardEvent: dom.KeyboardEvent,
    FocusEvent: dom.FocusEvent,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    ResizeObserver: dom.ResizeObserver,
    MutationObserver: dom.MutationObserver,
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [name, value] of Object.entries(values)) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  ({ Dialog, DialogContent } = await import('./dialog'));
  ({ OverlayContainerContext } = await import('./overlay-container'));
  ({ KeepAlive } = await import('./KeepAlive'));
  ({ I18nProvider } = await import('@/lib/i18n'));
  const { createRoot } = await import('react-dom/client');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  for (const [name, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  globals.clear();
  await dom.happyDOM.abort();
  dom.close();
});

describe('DialogContent', () => {
  test('portals into the provided OverlayContainerContext', async () => {
    const screen = document.createElement('div');
    document.body.append(screen);
    await act(async () => {
      root.render(
        <I18nProvider>
          <OverlayContainerContext.Provider value={screen}>
            <Dialog open>
              <DialogContent aria-label="Window">Body</DialogContent>
            </Dialog>
          </OverlayContainerContext.Provider>
        </I18nProvider>,
      );
    });
    expect(screen.querySelector('[data-slot="dialog-content"]')).not.toBeNull();
    expect(screen.querySelector('[data-slot="dialog-overlay"]')).not.toBeNull();
    screen.remove();
  });

  test('a dialog open in a retained screen leaves the window with it and returns with it', async () => {
    const show = (screen: string) => act(async () => root.render(
      <I18nProvider>
        <KeepAlive cacheKey={screen} capacity={2}>
          <Dialog open={screen === 'page'}>
            <DialogContent aria-label="Window">Body</DialogContent>
          </Dialog>
        </KeepAlive>
      </I18nProvider>,
    ));
    await show('page');
    const popup = document.querySelector('[data-slot="dialog-content"]');
    expect(popup).not.toBeNull();
    const hidden = () => Boolean(popup?.closest('[hidden]'));
    expect(hidden()).toBe(false);

    await show('other');
    expect(hidden()).toBe(true);
    expect(document.querySelector('[data-slot="dialog-overlay"]')?.closest('[hidden]')).not.toBeNull();

    await show('page');
    expect(document.querySelector('[data-slot="dialog-content"]')).toBe(popup);
    expect(hidden()).toBe(false);
  });
});
