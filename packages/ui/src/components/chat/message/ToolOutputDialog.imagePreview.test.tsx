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

beforeEach(async () => {
  dom = new Window({ url: 'http://localhost', width: 360, height: 844 });
  dom.happyDOM.setViewport({ width: 360, height: 844 });
  const values = {
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    Node: dom.Node,
    Element: dom.Element,
    HTMLElement: dom.HTMLElement,
    HTMLInputElement: dom.HTMLInputElement,
    HTMLButtonElement: dom.HTMLButtonElement,
    Event: dom.Event,
    MouseEvent: dom.MouseEvent,
    PointerEvent: dom.PointerEvent,
    KeyboardEvent: dom.KeyboardEvent,
    FocusEvent: dom.FocusEvent,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    ResizeObserver: dom.ResizeObserver,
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

test('a small image on a phone keeps its natural size and only the side margins dismiss', async () => {
  const openChanges: boolean[] = [];
  const onOpenChange = (open: boolean) => { openChanges.push(open); };
  const popup = {
    open: true,
    title: 'build-passing.png',
    content: '',
    image: { url: badge, filename: 'build-passing.png', mimeType: 'image/png' },
  };

  await act(async () => {
    root.render(
      <I18nProvider>
        <ToolOutputDialog popup={popup} onOpenChange={onOpenChange} isMobile />
      </I18nProvider>,
    );
  });

  const img = document.querySelector('body img');
  if (!img) throw new Error('Missing preview image');
  Object.defineProperty(img, 'naturalWidth', { value: 88 });
  Object.defineProperty(img, 'naturalHeight', { value: 24 });
  await act(async () => { img.dispatchEvent(new Event('load')); });

  const picture = document.querySelector('body img')?.parentElement;
  const column = picture?.parentElement;
  const header = column?.firstElementChild;
  if (!(picture instanceof HTMLElement) || !(column instanceof HTMLElement) || !(header instanceof HTMLElement)) {
    throw new Error('Missing preview layout');
  }

  expect(picture.style.width).toBe('88px');
  expect(picture.style.height).toBe('24px');
  expect(column.style.width).toBe('240px');
  expect(header.querySelectorAll('button')).toHaveLength(2);
  expect(column.classList.contains('pointer-events-none')).toBe(true);
  expect([...column.classList].some((name) => /^gap(-|$)/.test(name))).toBe(false);
  expect(header.classList.contains('pointer-events-auto')).toBe(true);
  expect(header.classList.contains('pb-2')).toBe(true);
  expect(picture.classList.contains('pointer-events-auto')).toBe(true);

  await act(async () => { header.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
  expect(openChanges).toEqual([]);

  const backdrop = document.querySelector('.tr-glass-backdrop');
  if (!(backdrop instanceof HTMLElement)) throw new Error('Missing backdrop');
  await act(async () => { backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
  expect(openChanges).toEqual([false]);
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
