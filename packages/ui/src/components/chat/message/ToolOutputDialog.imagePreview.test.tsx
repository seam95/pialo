import { afterEach, beforeEach, expect, test } from 'bun:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { Window } from 'happy-dom';

let dom: Window;
let host: HTMLDivElement;
let root: Root;
const globals = new Map<string, PropertyDescriptor | undefined>();

let I18nProvider: typeof import('@/lib/i18n').I18nProvider;
let ToolOutputDialog: typeof import('./ToolOutputDialog').default;
let KeepAlive: typeof import('@/components/ui/KeepAlive').KeepAlive;
let useUIStore: typeof import('@/stores/useUIStore').useUIStore;

const badge = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jGfQAAAAASUVORK5CYII=';

class MockIntersectionObserver implements IntersectionObserver {
  readonly root: Element | Document | null = null;
  readonly rootMargin = '';
  readonly scrollMargin = '';
  readonly thresholds: ReadonlyArray<number> = [];
  constructor(private readonly callback: IntersectionObserverCallback) {}
  observe(target: Element) {
    const emptyRect = target.getBoundingClientRect();
    const entry: IntersectionObserverEntry = {
      boundingClientRect: emptyRect,
      intersectionRatio: 1,
      intersectionRect: emptyRect,
      isIntersecting: true,
      rootBounds: null,
      target,
      time: 0,
    };
    this.callback([entry], this);
  }
  unobserve() {}
  disconnect() {}
  takeRecords(): IntersectionObserverEntry[] { return []; }
}

const flushMicrotasksAndFrames = async () => {
  await act(async () => {
    await Promise.resolve();
    await new Promise<void>((resolve) => {
      dom.requestAnimationFrame(() => dom.requestAnimationFrame(() => resolve()));
    });
  });
};

beforeEach(async () => {
  dom = new Window({ url: 'http://localhost', width: 1280, height: 800 });
  dom.happyDOM.setViewport({ width: 1280, height: 800 });
  const values = {
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    Node: dom.Node,
    Text: dom.Text,
    Element: dom.Element,
    HTMLElement: dom.HTMLElement,
    HTMLInputElement: dom.HTMLInputElement,
    HTMLButtonElement: dom.HTMLButtonElement,
    HTMLCanvasElement: dom.HTMLCanvasElement,
    SVGElement: dom.SVGElement,
    Event: dom.Event,
    CustomEvent: dom.CustomEvent,
    UIEvent: dom.UIEvent,
    MouseEvent: dom.MouseEvent,
    PointerEvent: dom.PointerEvent,
    TouchEvent: dom.TouchEvent,
    WheelEvent: dom.WheelEvent,
    KeyboardEvent: dom.KeyboardEvent,
    FocusEvent: dom.FocusEvent,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    ResizeObserver: dom.ResizeObserver,
    IntersectionObserver: MockIntersectionObserver,
    MutationObserver: dom.MutationObserver,
    customElements: dom.customElements,
    matchMedia: dom.matchMedia.bind(dom),
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [name, value] of Object.entries(values)) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  ({ I18nProvider } = await import('@/lib/i18n'));
  ({ default: ToolOutputDialog } = await import('./ToolOutputDialog'));
  ({ KeepAlive } = await import('@/components/ui/KeepAlive'));
  ({ useUIStore } = await import('@/stores/useUIStore'));
  useUIStore.getState().setImagePreviewOpen(false);
  const { createRoot } = await import('react-dom/client');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  if (root) {
    await act(async () => root.unmount());
  }
  host?.remove();
  useUIStore?.getState().setImagePreviewOpen(false);
  for (const [name, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  globals.clear();
  await dom.happyDOM.abort();
  dom.close();
});

const loadCurrentImage = async (width: number, height: number) => {
  const img = document.querySelector('body img');
  if (!img) throw new Error('Missing preview image');
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: width });
  Object.defineProperty(img, 'naturalHeight', { configurable: true, value: height });
  await act(async () => { img.dispatchEvent(new Event('load')); });
};

test('desktop card viewer zooms, steps back on Escape before closing, switches gallery items, and dismisses on backdrop click', async () => {
  const openChanges: boolean[] = [];
  const popup = {
    open: true,
    title: 'first.png',
    content: '',
    image: {
      url: badge,
      filename: 'first.png',
      mimeType: 'image/png',
      gallery: [
        { url: badge, filename: 'first.png', mimeType: 'image/png' },
        { url: `${badge}#second`, filename: 'second.png', mimeType: 'image/png' },
      ],
      index: 0,
    },
  };

  await act(async () => {
    root.render(
      <I18nProvider>
        <ToolOutputDialog popup={popup} onOpenChange={(open) => openChanges.push(open)} isMobile={false} />
      </I18nProvider>,
    );
  });
  await flushMicrotasksAndFrames();
  await loadCurrentImage(1600, 900);

  const card = document.querySelector('[data-image-viewer="card"]');
  expect(card).not.toBeNull();
  const strip = document.querySelector('[data-image-strip]');
  expect(strip).not.toBeNull();

  const zoomInButton = document.querySelector<HTMLButtonElement>('button[aria-label="Zoom in"]');
  if (!zoomInButton) throw new Error('Missing zoom in button');
  await act(async () => { zoomInButton.click(); });

  const frame = document.querySelector<HTMLElement>('[data-image-frame]');
  expect(frame?.classList.contains('cursor-grab')).toBe(true);

  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  expect(openChanges).toEqual([]);
  expect(frame?.classList.contains('cursor-grab')).toBe(false);

  const secondThumb = strip?.querySelectorAll<HTMLButtonElement>('button')[1];
  if (!secondThumb) throw new Error('Missing second thumbnail');
  await act(async () => { secondThumb.click(); });
  expect(document.querySelector('[data-image-title-row]')?.textContent).toContain('second.png');

  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  expect(openChanges).toEqual([false]);
});

test('phone viewer renders full-screen controls, toggles 1:1 size, and hides chrome on tap', async () => {
  dom.happyDOM.setViewport({ width: 390, height: 844 });
  const popup = {
    open: true,
    title: 'tall.png',
    content: '',
    image: { url: badge, filename: 'tall.png', mimeType: 'image/png' },
  };

  await act(async () => {
    root.render(
      <I18nProvider>
        <ToolOutputDialog popup={popup} onOpenChange={() => {}} isMobile />
      </I18nProvider>,
    );
  });
  await flushMicrotasksAndFrames();
  await loadCurrentImage(1600, 1200);

  const phone = document.querySelector('[data-image-viewer="phone"]');
  expect(phone).not.toBeNull();
  const actualButton = document.querySelector<HTMLButtonElement>('button[aria-label="Show the image at its actual size"]');
  expect(actualButton).not.toBeNull();
  await act(async () => { actualButton?.click(); });
  expect(document.querySelector('button[aria-pressed="true"]')?.textContent?.trim()).toBe('1:1');

  const frame = document.querySelector('[data-image-frame]');
  if (!frame) throw new Error('Missing frame');
  await act(async () => {
    frame.dispatchEvent(new PointerEvent('pointerdown', { button: 0, clientX: 100, clientY: 200, pointerId: 1, bubbles: true }));
    frame.dispatchEvent(new PointerEvent('pointerup', { button: 0, clientX: 100, clientY: 200, pointerId: 1, bubbles: true }));
  });
  expect(document.querySelector('[data-image-title-row]')?.hasAttribute('inert')).toBe(true);
});

test('protected images load through their loader, retry after failure, and oversized images show the too-large state', async () => {
  let attempts = 0;
  const load = async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('network error');
    return new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
  };
  const popup = {
    open: true,
    title: 'secure.png',
    content: '',
    image: { url: '/api/pi/images/s1/' + 'a'.repeat(64), filename: 'secure.png', mimeType: 'image/png', protected: true, load },
  };

  await act(async () => {
    root.render(
      <I18nProvider>
        <ToolOutputDialog popup={popup} onOpenChange={() => {}} isMobile={false} />
      </I18nProvider>,
    );
  });
  await flushMicrotasksAndFrames();
  expect(document.body.textContent).toContain("Image couldn't load");

  const retryButton = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Retry'));
  expect(retryButton ?? null).not.toBeNull();
  await act(async () => { retryButton?.click(); });
  await flushMicrotasksAndFrames();
  expect(attempts).toBe(2);

  await act(async () => {
    root.render(
      <I18nProvider>
        <ToolOutputDialog
          popup={{
            open: true,
            title: 'huge.png',
            content: '',
            image: { url: `${badge}#huge`, filename: 'huge.png', mimeType: 'image/png' },
          }}
          onOpenChange={() => {}}
          isMobile={false}
        />
      </I18nProvider>,
    );
  });
  await flushMicrotasksAndFrames();
  await loadCurrentImage(12_000, 12_000);
  expect(document.body.textContent).toContain('This picture is too large to preview');
});

test('an image preview open in a session the user leaves is hidden with it and returns with it', async () => {
  const popup = {
    open: true,
    title: 'build-passing.png',
    content: '',
    image: { url: badge, filename: 'build-passing.png', mimeType: 'image/png' },
  };
  const show = (session: string) => act(async () => {
    root.render(
      <I18nProvider>
        <KeepAlive cacheKey={session} capacity={2}>
          {session === 'pictures' ? <ToolOutputDialog popup={popup} onOpenChange={() => {}} isMobile={false} /> : null}
        </KeepAlive>
      </I18nProvider>,
    );
  });
  const hidden = () => Boolean(document.querySelector('body img')?.closest('[hidden]'));

  await show('pictures');
  expect(document.querySelector('body img')).not.toBeNull();
  expect(hidden()).toBe(false);
  expect(useUIStore.getState().isImagePreviewOpen).toBe(true);

  await show('other');
  expect(hidden()).toBe(true);
  expect(useUIStore.getState().isImagePreviewOpen).toBe(false);

  await show('pictures');
  expect(hidden()).toBe(false);
  expect(useUIStore.getState().isImagePreviewOpen).toBe(true);
});
