import React, { act } from 'react';
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

const dom = new Window({ url: 'http://localhost' });
const globals = new Map<string, PropertyDescriptor | undefined>();
const values = {
  window: dom,
  document: dom.document,
  navigator: dom.navigator,
  localStorage: dom.localStorage,
  sessionStorage: dom.sessionStorage,
  Node: dom.Node,
  Element: dom.Element,
  HTMLElement: dom.HTMLElement,
  HTMLButtonElement: dom.HTMLButtonElement,
  SVGElement: dom.SVGElement,
  Document: dom.Document,
  ShadowRoot: dom.ShadowRoot,
  Event: dom.Event,
  MouseEvent: dom.MouseEvent,
  PointerEvent: dom.PointerEvent,
  KeyboardEvent: dom.KeyboardEvent,
  CustomEvent: dom.CustomEvent,
  MutationObserver: dom.MutationObserver,
  ResizeObserver: dom.ResizeObserver,
  getComputedStyle: dom.getComputedStyle.bind(dom),
  requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
  cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
  IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [name, value] of Object.entries(values)) {
  globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');
const { RevertMessageDialog } = await import('./RevertMessageDialog');

const host = document.createElement('div');
document.body.append(host);
const root = createRoot(host);
let confirmCount = 0;

const render = async (props: { open: boolean; previewText: string; submitting?: boolean }) => {
  await act(async () => {
    root.render(
      <I18nProvider>
        <RevertMessageDialog
          {...props}
          onOpenChange={() => undefined}
          onConfirm={() => { confirmCount += 1; }}
        />
      </I18nProvider>,
    );
  });
};

const button = (label: string): HTMLButtonElement => {
  const element = [...document.querySelectorAll<HTMLButtonElement>('button')]
    .find((candidate) => candidate.textContent?.trim() === label);
  if (!element) throw new Error(`Missing button ${label}`);
  return element;
};

const settle = async () => {
  for (let round = 0; round < 6; round += 1) {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }
};

beforeEach(async () => {
  confirmCount = 0;
  await act(async () => root.render(null));
});

afterAll(async () => {
  await act(async () => root.unmount());
  host.remove();
  await dom.happyDOM.close();
  for (const [name, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

describe('RevertMessageDialog', () => {
  test('states that workspace files on disk are unchanged and confirms rollback', async () => {
    await render({ open: true, previewText: 'Refactor the parser loop' });
    expect(document.body.textContent).toContain('Roll back conversation to here?');
    expect(document.body.textContent).toContain('Refactor the parser loop');
    const description = document.querySelector('[data-slot="dialog-description"]');
    expect(description?.textContent).toContain('Files on disk in your workspace are not changed.');
    expect(description?.className).toContain('sr-only');
    expect(document.querySelector('[data-slot="tooltip-content"]')).toBeNull();

    const hintButton = document.querySelector<HTMLButtonElement>('button[aria-label="More information"]');
    if (!hintButton) throw new Error('Missing revert info hint');
    await act(async () => { hintButton.click(); });
    await settle();
    const hint = document.querySelector('[data-slot="tooltip-content"]');
    expect(hint?.textContent).toContain('Files on disk in your workspace are not changed.');

    await act(async () => button('Roll back').click());
    expect(confirmCount).toBe(1);
  });

  test('locks buttons and ignores clicks while submitting', async () => {
    await render({ open: true, previewText: '   ', submitting: true });
    expect(button('Cancel').disabled).toBe(true);
    expect(button('Rolling back…').disabled).toBe(true);
    await act(async () => button('Rolling back…').click());
    expect(confirmCount).toBe(0);
  });
});
