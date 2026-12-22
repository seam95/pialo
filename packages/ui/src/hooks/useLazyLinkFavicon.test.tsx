import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

const browser = new Window({ url: 'http://localhost/' });
const originals = new Map<string, PropertyDescriptor | undefined>();
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  HTMLElement: browser.HTMLElement,
  Element: browser.Element,
  Node: browser.Node,
  Event: browser.Event,
  CustomEvent: browser.CustomEvent,
  IS_REACT_ACT_ENVIRONMENT: true,
};

for (const [key, value] of Object.entries(globals)) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}

const { useLazyLinkFavicon } = await import('./useLazyLinkFavicon');
const { initializeRuntimeEndpoint, switchRuntimeEndpoint } = await import('@/lib/runtime-switch');

class MockIntersectionObserver implements IntersectionObserver {
  static last: MockIntersectionObserver | null = null;
  readonly root: Element | Document | null = null;
  readonly rootMargin = '';
  readonly scrollMargin = '';
  readonly thresholds: ReadonlyArray<number> = [];
  callback: IntersectionObserverCallback;
  disconnected = false;
  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
    MockIntersectionObserver.last = this;
  }
  observe() {}
  unobserve() {}
  disconnect() { this.disconnected = true; }
  takeRecords(): IntersectionObserverEntry[] { return []; }
  trigger(isIntersecting: boolean) {
    const entry: IntersectionObserverEntry = {
      boundingClientRect: new browser.DOMRect(),
      intersectionRatio: isIntersecting ? 1 : 0,
      intersectionRect: new browser.DOMRect(),
      isIntersecting,
      rootBounds: null,
      target: document.createElement('span'),
      time: 0,
    };
    this.callback([entry], this);
  }
}

type FakeImage = {
  src: string;
  referrerPolicy: string;
  decoding: string;
  onload: (() => void) | null;
  onerror: (() => void) | null;
};

let createdImages: FakeImage[] = [];
let latest: ReturnType<typeof useLazyLinkFavicon> | null = null;
let root: ReturnType<typeof createRoot> | null = null;
let mount: HTMLDivElement | null = null;

const Probe: React.FC<{ src: string | null }> = ({ src }) => {
  const result = useLazyLinkFavicon(src);
  latest = result;
  return <span ref={result.hostRef} />;
};

beforeEach(() => {
  createdImages = [];
  latest = null;
  MockIntersectionObserver.last = null;
  initializeRuntimeEndpoint({ apiBaseUrl: 'http://localhost:3000', runtimeKey: 'local' });
  Object.defineProperty(globalThis, 'IntersectionObserver', { configurable: true, writable: true, value: MockIntersectionObserver });
  Object.defineProperty(globalThis, 'Image', {
    configurable: true,
    writable: true,
    value: class {
      src = '';
      referrerPolicy = '';
      decoding = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        createdImages.push(this);
      }
    },
  });
  mount = document.createElement('div');
  document.body.appendChild(mount);
  root = createRoot(mount);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  mount?.remove();
  root = null;
  mount = null;
});

describe('useLazyLinkFavicon', () => {
  test('loads only after intersection and does not refetch after clearLoaded', async () => {
    await act(async () => root?.render(<Probe src="https://example.org/favicon.ico" />));
    expect(createdImages).toHaveLength(0);

    await act(async () => MockIntersectionObserver.last?.trigger(true));
    expect(createdImages).toHaveLength(1);
    expect(createdImages[0]?.referrerPolicy).toBe('no-referrer');

    await act(async () => createdImages[0]?.onload?.());
    expect(latest?.loadedSrc).toBe('https://example.org/favicon.ico');

    await act(async () => latest?.clearLoaded());
    expect(latest?.loadedSrc).toBeNull();
    expect(createdImages).toHaveLength(1);
  });

  test('discards stale onload callbacks after a runtime switch', async () => {
    await act(async () => root?.render(<Probe src="https://example.org/favicon.ico" />));
    await act(async () => MockIntersectionObserver.last?.trigger(true));
    expect(createdImages).toHaveLength(1);

    switchRuntimeEndpoint({ apiBaseUrl: 'http://localhost:4000', runtimeKey: 'host:other' });
    await act(async () => createdImages[0]?.onload?.());
    expect(latest?.loadedSrc).toBeNull();
  });
});

process.on('exit', () => {
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});
