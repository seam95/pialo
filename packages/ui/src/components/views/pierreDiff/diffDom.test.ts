import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { waitForDiffReady } from './diffDom';

const originalDescriptors = new Map<string, PropertyDescriptor | undefined>();
let dom: Window;
let frames: Array<() => void> = [];

beforeEach(() => {
  frames = [];
  dom = new Window();
  const globals = {
    window: dom,
    document: dom.document,
    MutationObserver: dom.MutationObserver,
  };
  for (const [key, value] of Object.entries(globals)) {
    originalDescriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  Object.defineProperty(dom, 'requestAnimationFrame', {
    configurable: true,
    value: (callback: FrameRequestCallback) => {
      frames.push(() => callback(0));
      return frames.length;
    },
  });
  Object.defineProperty(dom, 'cancelAnimationFrame', {
    configurable: true,
    value: (id: number) => {
      if (id > 0 && id <= frames.length) frames[id - 1] = () => {};
    },
  });
});

afterEach(() => {
  for (const [key, descriptor] of originalDescriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  originalDescriptors.clear();
  dom.happyDOM.close();
});

describe('waitForDiffReady', () => {
  test('fires when lines render inside an already-mounted diffs-container shadow root', async () => {
    const container = document.createElement('div');
    const host = document.createElement('diffs-container');
    const shadow = host.attachShadow({ mode: 'open' });
    container.appendChild(host);

    let ready = 0;
    const cancel = waitForDiffReady(container, () => {
      ready += 1;
    });

    const line = document.createElement('div');
    line.setAttribute('data-line', '1');
    shadow.appendChild(line);

    await Promise.resolve();
    await Promise.resolve();
    while (frames.length > 0) {
      for (const frame of frames.splice(0)) frame();
    }

    expect(ready).toBe(1);
    cancel();
  });
});
