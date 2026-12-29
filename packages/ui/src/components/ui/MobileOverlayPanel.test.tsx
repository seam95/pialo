import { afterAll, expect, test } from 'bun:test';
import React, { act } from 'react';
import { Window } from 'happy-dom';

const dom = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
  window: dom,
  document: dom.document,
  navigator: dom.navigator,
  Node: dom.Node,
  Element: dom.Element,
  HTMLElement: dom.HTMLElement,
  Event: dom.Event,
  KeyboardEvent: dom.KeyboardEvent,
  MouseEvent: dom.MouseEvent,
  IS_REACT_ACT_ENVIRONMENT: true,
  localStorage: dom.localStorage,
  getComputedStyle: dom.getComputedStyle.bind(dom),
  requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
  cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
});

const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');
const { MobileOverlayPanel } = await import('./MobileOverlayPanel');

afterAll(async () => {
  await dom.happyDOM.close();
});

const dispatchTab = (shiftKey = false) => {
  const event = new dom.KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
  dom.document.dispatchEvent(event);
  return event;
};

test('moves focus into the panel, traps Tab inside it, and restores focus on close', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);

  const Harness: React.FC<{ initialFocus?: boolean }> = ({ initialFocus = false }) => {
    const [open, setOpen] = React.useState(false);
    const secondRef = React.useRef<HTMLButtonElement | null>(null);
    return (
      <I18nProvider>
        <button type="button" data-trigger="" onClick={() => setOpen(true)}>Open</button>
        <MobileOverlayPanel
          open={open}
          title="Options"
          onClose={() => setOpen(false)}
          initialFocusRef={initialFocus ? secondRef : undefined}
        >
          <button type="button" data-first="">First</button>
          <button type="button" data-second="" ref={secondRef}>Second</button>
        </MobileOverlayPanel>
      </I18nProvider>
    );
  };

  try {
    await act(async () => {
      root.render(<Harness />);
    });
    const trigger = container.querySelector<HTMLButtonElement>('[data-trigger]');
    expect(trigger).not.toBeNull();
    trigger!.focus();
    await act(async () => {
      trigger!.click();
    });

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    const closeButton = dialog?.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
    const secondButton = dialog?.querySelector<HTMLButtonElement>('[data-second]');
    expect(dialog).not.toBeNull();
    expect(closeButton).not.toBeNull();
    expect(secondButton).not.toBeNull();
    expect(document.activeElement).toBe(closeButton!);

    const backward = dispatchTab(true);
    expect(backward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(secondButton!);

    const forward = dispatchTab(false);
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(closeButton!);

    await act(async () => {
      closeButton!.click();
    });
    expect(document.activeElement).toBe(trigger!);

    await act(async () => {
      root.render(<Harness initialFocus />);
    });
    trigger!.focus();
    await act(async () => {
      trigger!.click();
    });
    const requestedSecond = document.body.querySelector<HTMLButtonElement>('[data-second]');
    expect(document.activeElement).toBe(requestedSecond!);
  } finally {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  }
});
