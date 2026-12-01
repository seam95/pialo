import { afterAll, expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Window } from 'happy-dom';

const browser = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
  window: browser, document: browser.document, Event: browser.Event,
  HTMLElement: browser.HTMLElement, Element: browser.Element, Node: browser.Node,
  IS_REACT_ACT_ENVIRONMENT: true,
});

const { useWindowPointerRelease } = await import('./useWindowPointerRelease');

const Harness = ({ pointerId, onRelease }: { pointerId: number | null; onRelease: () => void }) => {
  useWindowPointerRelease({ pointerId, onRelease });
  return <div>{pointerId ?? 'idle'}</div>;
};

const host = document.createElement('div');
document.body.append(host);
const root = createRoot(host);

afterAll(async () => {
  await act(() => root.unmount());
  browser.happyDOM.abort();
});

const pointerEvent = (type: string, pointerId: number) => {
  const event = new Event(type, { bubbles: true });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  return event;
};

test('releases on a matching window pointerup and ignores other pointers', async () => {
  const released: string[] = [];
  await act(() => root.render(<Harness pointerId={7} onRelease={() => released.push('release')} />));

  await act(() => { window.dispatchEvent(pointerEvent('pointerup', 3)); });
  expect(released).toEqual([]);

  await act(() => { window.dispatchEvent(pointerEvent('pointerup', 7)); });
  expect(released).toEqual(['release']);
});

test('releases on pointercancel and window blur', async () => {
  const released: string[] = [];
  await act(() => root.render(<Harness pointerId={2} onRelease={() => released.push('release')} />));

  await act(() => { window.dispatchEvent(pointerEvent('pointercancel', 2)); });
  await act(() => { window.dispatchEvent(new Event('blur')); });

  expect(released).toEqual(['release', 'release']);
});

test('does nothing while no pointer is active', async () => {
  const released: string[] = [];
  await act(() => root.render(<Harness pointerId={null} onRelease={() => released.push('release')} />));

  await act(() => { window.dispatchEvent(pointerEvent('pointerup', 1)); });
  await act(() => { window.dispatchEvent(new Event('blur')); });

  expect(released).toEqual([]);
});
