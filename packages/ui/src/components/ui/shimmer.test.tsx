import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { ClockPausedContext } from '@/hooks/clockPausedContext';
import { useSessionDisplayStore } from '@/stores/useSessionDisplayStore';
import { ShimmerText } from './shimmer-text';

const GLOBAL_NAMES = ['window', 'document', 'HTMLElement', 'Element', 'Node', 'IS_REACT_ACT_ENVIRONMENT'];

let dom: Window;
let host: HTMLDivElement;
let root: Root;
let initialAnimated: boolean;
let savedDescriptors: Map<string, PropertyDescriptor | undefined>;

beforeEach(() => {
  dom = new Window();
  savedDescriptors = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.assign(globalThis, {
    window: dom,
    document: dom.document,
    HTMLElement: dom.HTMLElement,
    Element: dom.Element,
    Node: dom.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  initialAnimated = useSessionDisplayStore.getState().animatedActivityIndicators;
  useSessionDisplayStore.setState({ animatedActivityIndicators: false });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  try {
    await act(async () => root.unmount());
  } finally {
    useSessionDisplayStore.setState({ animatedActivityIndicators: initialAnimated });
    await dom.happyDOM.close();
    for (const [name, descriptor] of savedDescriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});

test('toggles data-tr-shimmer with animatedActivityIndicators', async () => {
  await act(async () => root.render(<ShimmerText>Thinking</ShimmerText>));
  const span = host.querySelector('span');
  expect(span?.hasAttribute('data-tr-shimmer')).toBe(false);

  await act(async () => useSessionDisplayStore.setState({ animatedActivityIndicators: true }));
  expect(span?.hasAttribute('data-tr-shimmer')).toBe(true);

  await act(async () => useSessionDisplayStore.setState({ animatedActivityIndicators: false }));
  expect(span?.hasAttribute('data-tr-shimmer')).toBe(false);
});

test('omits data-tr-shimmer when still or clock is paused, and detaches on unmount', async () => {
  useSessionDisplayStore.setState({ animatedActivityIndicators: true });
  await act(async () => root.render(
    <>
      <ShimmerText still>Waiting</ShimmerText>
      <ClockPausedContext.Provider value={true}>
        <ShimmerText>Hidden</ShimmerText>
      </ClockPausedContext.Provider>
    </>,
  ));
  expect(host.querySelectorAll('[data-tr-shimmer]')).toHaveLength(0);

  await act(async () => root.render(<ShimmerText>Live</ShimmerText>));
  const liveSpan = host.querySelector('span');
  expect(liveSpan?.hasAttribute('data-tr-shimmer')).toBe(true);

  await act(async () => root.unmount());
  expect(liveSpan?.hasAttribute('data-tr-shimmer')).toBe(false);
  await act(async () => useSessionDisplayStore.setState({ animatedActivityIndicators: false }));
  await act(async () => useSessionDisplayStore.setState({ animatedActivityIndicators: true }));
  expect(liveSpan?.hasAttribute('data-tr-shimmer')).toBe(false);
});
