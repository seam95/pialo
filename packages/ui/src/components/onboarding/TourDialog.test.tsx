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

describe('TourDialog', () => {
  test('filters enterprise steps, supports RTL arrow navigation, and finishes with add project', async () => {
    const { I18nProvider, useI18nStore } = await import('@/lib/i18n');
    await useI18nStore.getState().setLocale('en');
    const { TourDialog } = await import('./TourDialog');

    let closed = 0;
    let addedProject = 0;
    let openedProviders = 0;

    await act(async () => {
      root.render(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(TourDialog, {
            hidden: false,
            enterpriseMode: true,
            remoteAccessRestricted: true,
            onClose: () => { closed += 1; },
            onLocale: () => {},
            onOpenProviders: () => { openedProviders += 1; },
            onAddProject: () => { addedProject += 1; },
          }),
        ),
      );
    });

    const stepDots = [...document.querySelectorAll('button[aria-label]')].filter((el) => el.querySelector('.pialo-tour-dot'));
    expect(stepDots).toHaveLength(4);

    const dialog = document.querySelector('.pialo-tour');
    if (!dialog) throw new Error('Tour dialog did not render');

    expect(dialog.querySelector('use[href="#tr-pialo"]')).not.toBeNull();
    expect(dialog.querySelector('use[href="#tr-sparkling"]')).toBeNull();

    await act(async () => {
      const event = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true });
      dialog.dispatchEvent(event);
    });
    const firstTitleAfterRight = document.querySelector('.pialo-tour-title')?.textContent;
    expect(firstTitleAfterRight).toBeTruthy();

    await act(async () => {
      await useI18nStore.getState().setLocale('ar');
    });
    await act(async () => {
      const event = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true });
      dialog.dispatchEvent(event);
    });
    const titleAfterRtlRight = document.querySelector('.pialo-tour-title')?.textContent;
    expect(titleAfterRtlRight).not.toBe(firstTitleAfterRight);

    await act(async () => {
      await useI18nStore.getState().setLocale('en');
    });

    const lastDot = stepDots.at(-1);
    if (!(lastDot instanceof HTMLButtonElement)) throw new Error('Last step button missing');
    await act(async () => {
      lastDot.click();
    });

    const finishBtn = [...document.querySelectorAll('button')].at(-1);
    if (!(finishBtn instanceof HTMLButtonElement)) throw new Error('Finish button missing');
    await act(async () => {
      finishBtn.click();
    });

    expect(closed).toBe(1);
    expect(addedProject).toBe(1);
    expect(openedProviders).toBe(0);
  });
});
