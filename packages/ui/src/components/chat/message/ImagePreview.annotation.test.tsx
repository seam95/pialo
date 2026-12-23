import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { Window } from 'happy-dom';

import { clearChatDraft, createChatDraftIdentity, readChatDraft } from '@/lib/chatDraftPersistence';
import { useInputStore } from '@/sync/input-store';

let dom: Window;
let host: HTMLDivElement;
let root: Root;
const globals = new Map<string, PropertyDescriptor | undefined>();

let I18nProvider: typeof import('@/lib/i18n').I18nProvider;
let ToolOutputDialog: typeof import('./ToolOutputDialog').default;
let useUIStore: typeof import('@/stores/useUIStore').useUIStore;

const badge = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jGfQAAAAASUVORK5CYII=';

class MockIntersectionObserver implements IntersectionObserver {
  readonly root: Element | Document | null = null;
  readonly rootMargin = '';
  readonly scrollMargin = '';
  readonly thresholds: ReadonlyArray<number> = [];
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords(): IntersectionObserverEntry[] { return []; }
}

const flushFrames = async () => {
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
    HTMLTextAreaElement: dom.HTMLTextAreaElement,
    HTMLButtonElement: dom.HTMLButtonElement,
    HTMLCanvasElement: dom.HTMLCanvasElement,
    HTMLImageElement: dom.HTMLImageElement,
    Image: dom.Image,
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
    XMLSerializer: dom.XMLSerializer,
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
  ({ useUIStore } = await import('@/stores/useUIStore'));
  useUIStore.getState().setImagePreviewOpen(false);
  const target = createChatDraftIdentity('local', '/repo', 'ses-1');
  if (target) {
    clearChatDraft(target);
    useInputStore.getState().setComposerAddress({ inline: { directory: '/repo', sessionKey: 'ses-1' }, attachments: target });
    useInputStore.getState().selectAttachmentDraft(target);
    useInputStore.getState().setAttachedFiles([], target);
  }
  useInputStore.getState().setPendingInputText(null);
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
  useInputStore.getState().setComposerAddress(null);
  useInputStore.getState().setPendingInputText(null);
  for (const [name, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  globals.clear();
  await dom.happyDOM.abort();
  dom.close();
});

const openViewerWithLoadedImage = async (onOpenChange: (open: boolean) => void = () => {}) => {
  await act(async () => {
    root.render(
      <I18nProvider>
        <ToolOutputDialog
          popup={{
            open: true,
            title: 'shot.png',
            content: '',
            image: { url: badge, filename: 'shot.png', mimeType: 'image/png' },
          }}
          onOpenChange={onOpenChange}
          isMobile={false}
        />
      </I18nProvider>,
    );
  });
  await flushFrames();
  const img = document.querySelector('body img');
  if (!img) throw new Error('Missing preview image');
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 400 });
  Object.defineProperty(img, 'naturalHeight', { configurable: true, value: 300 });
  await act(async () => { img.dispatchEvent(new Event('load')); });
};

const drawStroke = async () => {
  const svg = document.querySelector<SVGSVGElement>('svg[data-image-annotations]');
  if (!svg) throw new Error('Missing annotation svg');
  svg.getBoundingClientRect = () => new dom.DOMRect(0, 0, 400, 300);
  await act(async () => {
    svg.dispatchEvent(new PointerEvent('pointerdown', { button: 0, clientX: 20, clientY: 20, pointerId: 1, bubbles: true }));
    svg.dispatchEvent(new PointerEvent('pointermove', { button: 0, clientX: 80, clientY: 90, pointerId: 1, bubbles: true }));
    svg.dispatchEvent(new PointerEvent('pointerup', { button: 0, clientX: 80, clientY: 90, pointerId: 1, bubbles: true }));
  });
  return svg;
};

test('annotating draws marks, supports undo/redo, and guards closing with confirmation dialog', async () => {
  const openChanges: boolean[] = [];
  await openViewerWithLoadedImage((open) => openChanges.push(open));

  const toggle = document.querySelector<HTMLButtonElement>('[data-image-annotator-toggle]');
  expect(toggle ?? null).not.toBeNull();
  await act(async () => { toggle?.click(); });

  const svg = await drawStroke();
  expect(svg.querySelectorAll('g[data-mark]').length).toBe(1);

  const undo = document.querySelector<HTMLButtonElement>('button[aria-label="Undo"]');
  const redo = document.querySelector<HTMLButtonElement>('button[aria-label="Redo"]');
  await act(async () => { undo?.click(); });
  expect(svg.querySelectorAll('g[data-mark]').length).toBe(0);
  await act(async () => { redo?.click(); });
  expect(svg.querySelectorAll('g[data-mark]').length).toBe(1);

  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  expect(openChanges).toEqual([]);
  expect(document.body.textContent).toContain('Keep your annotations?');

  const keep = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Keep editing'));
  await act(async () => { keep?.click(); });
  expect(openChanges).toEqual([]);

  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  const discard = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Discard'));
  await act(async () => { discard?.click(); });
  expect(openChanges).toEqual([false]);
});

test('attaching annotations exports the marked image and appends its citation to the composer draft', async () => {
  const target = createChatDraftIdentity('local', '/repo', 'ses-1');
  if (!target) throw new Error('Missing target');
  const originalDecode = dom.HTMLImageElement.prototype.decode;
  const originalToBlob = dom.HTMLCanvasElement.prototype.toBlob;
  dom.HTMLImageElement.prototype.decode = async () => undefined;
  const mockContext = new Proxy({}, { get: () => () => undefined, set: () => true });
  const originalGetContext = dom.HTMLCanvasElement.prototype.getContext;
  Reflect.set(dom.HTMLCanvasElement.prototype, 'getContext', () => mockContext);
  dom.HTMLCanvasElement.prototype.toBlob = (callback) => {
    callback(new dom.Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }));
  };
  const attachedFiles: File[] = [];
  const addSpy = spyOn(useInputStore.getState(), 'addAttachedFile').mockImplementation(async (file, _target, onAttached) => {
    attachedFiles.push(file);
    onAttached?.([{
      id: 'att-1',
      file,
      dataUrl: badge,
      mimeType: file.type,
      filename: file.name,
      size: file.size,
      source: 'local',
    }]);
    return true;
  });

  try {
    await openViewerWithLoadedImage();
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-image-annotator-toggle]')?.click();
    });
    await drawStroke();

    const add = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Add to chat'));
    expect(add ?? null).not.toBeNull();
    await act(async () => { add?.click(); });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    await flushFrames();

    expect(attachedFiles.length).toBe(1);
    expect(attachedFiles[0].name).toBe('shot-annotated.png');
    expect(useInputStore.getState().pendingInputText).toBe('[shot-annotated.png]');
    expect(useInputStore.getState().pendingInputMode).toBe('append-inline');
    expect(readChatDraft(target).text).toBe('');
  } finally {
    addSpy.mockRestore();
    dom.HTMLImageElement.prototype.decode = originalDecode;
    dom.HTMLCanvasElement.prototype.getContext = originalGetContext;
    dom.HTMLCanvasElement.prototype.toBlob = originalToBlob;
  }
});
