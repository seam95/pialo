import { afterEach, beforeEach, expect, test } from 'bun:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { Window } from 'happy-dom';

let dismissLayers: typeof import('./usePreviewDismissLayer');
let dom: Window;
let root: Root;
const globals = new Map<string, PropertyDescriptor | undefined>();

beforeEach(async () => {
  dom = new Window({ url: 'http://localhost' });
  const values = {
    window: dom, document: dom.document, navigator: dom.navigator,
    Node: dom.Node, Element: dom.Element, HTMLElement: dom.HTMLElement,
    Event: dom.Event, KeyboardEvent: dom.KeyboardEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [name, value] of Object.entries(values)) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  dismissLayers = await import('./usePreviewDismissLayer');
  const host = document.createElement('div');
  document.body.append(host);
  const { createRoot } = await import('react-dom/client');
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  for (const [name, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  globals.clear();
  await dom.happyDOM.abort();
  dom.close();
});

const PreviewLayer = ({ open, onDismiss }: { open: boolean; onDismiss: () => void }) => {
  dismissLayers.usePreviewDismissLayer(open, onDismiss);
  return null;
};

const pressEscape = async () => {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
};

test('Escape closes the topmost preview first, and reaches the page once every layer is gone', async () => {
  const dismissed: string[] = [];
  const underlying = () => dismissed.push('underlying');
  window.addEventListener('keydown', underlying);

  await act(async () => root.render(
    <>
      <PreviewLayer open onDismiss={() => dismissed.push('page')} />
      <PreviewLayer open onDismiss={() => dismissed.push('diagram')} />
    </>,
  ));
  expect(dismissLayers.hasPreviewDismissLayer()).toBe(true);

  await pressEscape();
  expect(dismissed).toEqual(['diagram']);

  await act(async () => root.render(
    <>
      <PreviewLayer open onDismiss={() => dismissed.push('page')} />
      <PreviewLayer open={false} onDismiss={() => dismissed.push('diagram')} />
    </>,
  ));
  await pressEscape();
  expect(dismissed).toEqual(['diagram', 'page']);

  await act(async () => root.render(
    <>
      <PreviewLayer open={false} onDismiss={() => dismissed.push('page')} />
      <PreviewLayer open={false} onDismiss={() => dismissed.push('diagram')} />
    </>,
  ));
  expect(dismissLayers.hasPreviewDismissLayer()).toBe(false);
  await pressEscape();
  expect(dismissed).toEqual(['diagram', 'page', 'underlying']);

  window.removeEventListener('keydown', underlying);
});

test('another key leaves the preview open', async () => {
  const dismissed: string[] = [];
  await act(async () => root.render(<PreviewLayer open onDismiss={() => dismissed.push('page')} />));
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  expect(dismissed).toEqual([]);
  expect(dismissLayers.hasPreviewDismissLayer()).toBe(true);
});
