import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { Window } from 'happy-dom';

let dom: Window;
let root: Root;
let host: HTMLDivElement;
const globals = new Map<string, PropertyDescriptor | undefined>();

let Popover: typeof import('./popover').Popover;
let PopoverTrigger: typeof import('./popover').PopoverTrigger;
let PopoverContent: typeof import('./popover').PopoverContent;
let PopoverTitle: typeof import('./popover').PopoverTitle;
let OverlayContainerContext: typeof import('./overlay-container').OverlayContainerContext;

beforeEach(async () => {
  dom = new Window({ url: 'http://localhost' });
  const values = {
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    Node: dom.Node,
    Element: dom.Element,
    HTMLElement: dom.HTMLElement,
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
  ({ Popover, PopoverTrigger, PopoverContent, PopoverTitle } = await import('./popover'));
  ({ OverlayContainerContext } = await import('./overlay-container'));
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

describe('Popover', () => {
  test('opens with z-popover stacking, respects OverlayContainerContext, and closes on Escape', async () => {
    const portalHost = document.createElement('div');
    document.body.append(portalHost);
    try {
      await act(async () => {
        root.render(
          <OverlayContainerContext.Provider value={portalHost}>
            <Popover>
              <PopoverTrigger>Open</PopoverTrigger>
              <PopoverContent>
                <PopoverTitle>Details</PopoverTitle>
              </PopoverContent>
            </Popover>
          </OverlayContainerContext.Provider>,
        );
      });

      const trigger = host.querySelector<HTMLButtonElement>('[data-slot="popover-trigger"]');
      expect(trigger).not.toBeNull();
      await act(async () => {
        trigger!.click();
      });

      const popup = portalHost.querySelector<HTMLElement>('[data-slot="popover-content"]');
      expect(popup).not.toBeNull();
      expect(popup?.parentElement?.className.split(/\s+/)).toContain('z-popover');
      expect(document.documentElement.hasAttribute('data-glass-redraw-guard')).toBe(true);

      await act(async () => {
        const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
        popup!.dispatchEvent(escape);
      });

      expect(portalHost.querySelector('[data-slot="popover-content"]')).toBeNull();
      expect(document.documentElement.hasAttribute('data-glass-redraw-guard')).toBe(false);
    } finally {
      portalHost.remove();
    }
  });

  test('replaces the default z-popover class when positionerClassName sets another layer token', async () => {
    await act(async () => {
      root.render(
        <Popover open>
          <PopoverTrigger>Open</PopoverTrigger>
          <PopoverContent positionerClassName="z-modal">Nested host</PopoverContent>
        </Popover>,
      );
    });
    const popup = document.body.querySelector<HTMLElement>('[data-slot="popover-content"]');
    const classes = popup?.parentElement?.className.split(/\s+/) ?? [];
    expect(classes).toContain('z-modal');
    expect(classes).not.toContain('z-popover');
  });
});
