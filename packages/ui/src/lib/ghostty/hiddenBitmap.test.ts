import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { observeTerminalViewport } from './hiddenBitmap';

const originalDescriptors = new Map<string, PropertyDescriptor | undefined>();
let dom: Window;
let frames: Array<() => void> = [];
let intersectionCallback: ((entries: Array<{ intersectionRect: { width: number; height: number } }>) => void) | null = null;

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

class FakeIntersectionObserver {
  constructor(callback: (entries: Array<{ intersectionRect: { width: number; height: number } }>) => void) {
    intersectionCallback = callback;
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  frames = [];
  intersectionCallback = null;
  dom = new Window();
  const globals = {
    window: dom,
    document: dom.document,
    HTMLElement: dom.HTMLElement,
    ResizeObserver: FakeResizeObserver,
    IntersectionObserver: FakeIntersectionObserver,
    requestAnimationFrame: (callback: () => void) => {
      frames.push(callback);
      return frames.length;
    },
    cancelAnimationFrame: (id: number) => {
      if (id > 0 && id <= frames.length) frames[id - 1] = () => {};
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    originalDescriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
});

afterEach(() => {
  for (const [key, descriptor] of originalDescriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  originalDescriptors.clear();
  dom.happyDOM.close();
});

describe('observeTerminalViewport', () => {
  test('releases canvas backing store once hidden and leaves it intact while visible', async () => {
    const mount = document.createElement('div');
    const canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 400;
    let visible = true;
    const viewport = observeTerminalViewport(mount, canvas, () => visible, () => {});

    intersectionCallback?.([{ intersectionRect: { width: 0, height: 0 } }]);
    expect(canvas.width).toBe(800);

    visible = false;
    viewport.recheck();
    intersectionCallback?.([{ intersectionRect: { width: 0, height: 0 } }]);
    expect(canvas.width).toBe(0);

    canvas.width = 640;
    Object.defineProperty(mount, 'checkVisibility', { configurable: true, value: () => false });
    viewport.recheck();
    for (const frame of frames.splice(0)) frame();
    await Promise.resolve();
    await Promise.resolve();
    expect(canvas.width).toBe(0);

    viewport.disconnect();
  });
});
