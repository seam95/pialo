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
  HTMLInputElement: dom.HTMLInputElement,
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
const { ForkMessageDialog } = await import('./ForkMessageDialog');
const { customForkTitle } = await import('./forkDialogTitle');

const host = document.createElement('div');
document.body.append(host);
const root = createRoot(host);
const confirmations: Array<string | undefined> = [];

const render = async (props: { open: boolean; initialTitle: string; submitting?: boolean }) => {
  await act(async () => {
    root.render(
      <I18nProvider>
        <ForkMessageDialog
          {...props}
          onOpenChange={() => undefined}
          onConfirm={(title) => { confirmations.push(title); }}
        />
      </I18nProvider>,
    );
  });
};

const input = (): HTMLInputElement => {
  const element = document.querySelector<HTMLInputElement>('input');
  if (!element) throw new Error('Missing fork title input');
  return element;
};

const button = (label: string): HTMLButtonElement => {
  const element = [...document.querySelectorAll<HTMLButtonElement>('button')]
    .find((candidate) => candidate.textContent?.trim() === label);
  if (!element) throw new Error(`Missing button ${label}`);
  return element;
};

const typeTitle = async (title: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input(), title);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
};

const settle = async () => {
  for (let round = 0; round < 6; round += 1) {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }
};

const pressEnter = async () => {
  await act(async () => {
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
};

beforeEach(async () => {
  confirmations.length = 0;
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

describe('customForkTitle', () => {
  test('sends a title only after an edit leaves non-empty text', () => {
    expect(customForkTitle('Source (fork)', false)).toBeUndefined();
    expect(customForkTitle('   ', true)).toBeUndefined();
    expect(customForkTitle('  New direction  ', true)).toBe('New direction');
  });
});

describe('ForkMessageDialog', () => {
  test('keeps the fork explanation behind the info hint', async () => {
    await render({ open: true, initialTitle: 'Source (fork)' });
    const description = document.querySelector('[data-slot="dialog-description"]');
    expect(description?.textContent).toContain('Creates a new session with the conversation up to this reply.');
    expect(description?.className).toContain('sr-only');
    expect(document.querySelector('[data-slot="tooltip-content"]')).toBeNull();

    const hintButton = document.querySelector<HTMLButtonElement>('button[aria-label="More information"]');
    if (!hintButton) throw new Error('Missing fork info hint');
    await act(async () => { hintButton.click(); });
    await settle();
    const hint = document.querySelector('[data-slot="tooltip-content"]');
    expect(hint?.textContent).toContain('Creates a new session with the conversation up to this reply.');
  });

  test('prefills the suggested title and sends no custom title before an edit', async () => {
    await render({ open: true, initialTitle: 'Source (fork)' });
    expect(input().value).toBe('Source (fork)');

    await act(async () => button('Create fork').click());
    expect(confirmations).toEqual([undefined]);
  });

  test('submits an edited title and an empty edit sends no title', async () => {
    await render({ open: true, initialTitle: 'Source (fork)' });
    await typeTitle('New direction');
    await act(async () => button('Create fork').click());
    expect(confirmations).toEqual(['New direction']);

    await typeTitle('');
    await pressEnter();
    expect(confirmations).toEqual(['New direction', undefined]);
  });

  test('submits with Enter and locks the controls while creating', async () => {
    await render({ open: true, initialTitle: 'Source (fork)' });
    await typeTitle('Typed title');
    await pressEnter();
    expect(confirmations).toEqual(['Typed title']);

    confirmations.length = 0;
    await render({ open: true, initialTitle: 'Source (fork)', submitting: true });
    expect(input().disabled).toBe(true);
    expect(button('Cancel').disabled).toBe(true);
    expect(button('Creating…').disabled).toBe(true);
    await act(async () => button('Creating…').click());
    expect(confirmations).toEqual([]);
  });
});
