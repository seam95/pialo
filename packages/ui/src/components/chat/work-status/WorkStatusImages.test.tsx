import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import type { SessionImageItem } from './sessionImages';

const PNG_ONE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jGfQAAAAASUVORK5CYII=';
const PNG_TWO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const GLOBAL_NAMES = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'HTMLButtonElement',
  'HTMLImageElement',
  'Image',
  'Element',
  'Node',
  'SVGElement',
  'Text',
  'Event',
  'CustomEvent',
  'KeyboardEvent',
  'MouseEvent',
  'PointerEvent',
  'DOMRect',
  'MutationObserver',
  'ResizeObserver',
  'IntersectionObserver',
  'XMLSerializer',
  'customElements',
  'createImageBitmap',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'getComputedStyle',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

class MockIntersectionObserver implements IntersectionObserver {
  readonly root: Element | Document | null;
  readonly rootMargin: string;
  readonly scrollMargin = '';
  readonly thresholds: readonly number[] = [];
  private readonly callback: IntersectionObserverCallback;

  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.callback = callback;
    this.root = options?.root ?? null;
    this.rootMargin = options?.rootMargin ?? '0px';
  }

  observe(target: Element): void {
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

  unobserve(_target: Element): void {}

  disconnect(): void {}

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

const SAMPLE_ITEMS: SessionImageItem[] = [
  {
    id: `m2:${PNG_TWO}`,
    url: PNG_TWO,
    messageId: 'm2',
    filename: 'second.png',
    mimeType: 'image/png',
    sourceKind: 'inline',
  },
  {
    id: `m1:${PNG_ONE}`,
    url: PNG_ONE,
    messageId: 'm1',
    filename: 'first.png',
    mimeType: 'image/png',
    sourceKind: 'inline',
  },
];

describe('WorkStatusImages', () => {
  let dom: Window;
  let host: HTMLDivElement;
  let root: Root | null = null;
  let globals: Map<string, PropertyDescriptor | undefined>;
  let I18nProvider: typeof import('@/lib/i18n').I18nProvider;
  let LeaveWorkStatusContext: typeof import('./leaveWorkStatus').LeaveWorkStatusContext;
  let WorkStatusImages: typeof import('./WorkStatusImages').WorkStatusImages;
  let messageFocus: typeof import('@/lib/router/messageFocus');

  beforeEach(async () => {
    dom = new Window({ url: 'http://work-status-images.test', width: 1280, height: 800 });
    dom.happyDOM.setViewport({ width: 1280, height: 800 });
    globals = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    const values = {
      window: dom,
      document: dom.document,
      navigator: dom.navigator,
      HTMLElement: dom.HTMLElement,
      HTMLButtonElement: dom.HTMLButtonElement,
      HTMLImageElement: dom.HTMLImageElement,
      Image: dom.Image,
      Element: dom.Element,
      Node: dom.Node,
      SVGElement: dom.SVGElement,
      Text: dom.Text,
      Event: dom.Event,
      CustomEvent: dom.CustomEvent,
      KeyboardEvent: dom.KeyboardEvent,
      MouseEvent: dom.MouseEvent,
      PointerEvent: dom.PointerEvent,
      DOMRect: dom.DOMRect,
      MutationObserver: dom.MutationObserver,
      ResizeObserver: dom.ResizeObserver,
      IntersectionObserver: MockIntersectionObserver,
      XMLSerializer: dom.XMLSerializer,
      customElements: dom.customElements,
      createImageBitmap: async () => ({ width: 1, height: 1, close() {} }),
      requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
      cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
      getComputedStyle: dom.getComputedStyle.bind(dom),
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [name, value] of Object.entries(values)) {
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }
    ({ I18nProvider } = await import('@/lib/i18n'));
    ({ LeaveWorkStatusContext } = await import('./leaveWorkStatus'));
    ({ WorkStatusImages } = await import('./WorkStatusImages'));
    messageFocus = await import('@/lib/router/messageFocus');
    await import('../message/ToolOutputDialog');
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root?.unmount();
    });
    root = null;
    host?.remove();
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  const flushMicrotasksAndFrames = async () => {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await new Promise<void>((resolve) => {
        dom.requestAnimationFrame(() => dom.requestAnimationFrame(() => resolve()));
      });
    });
  };

  const renderGallery = async (sessionId: string, onLeave?: () => void) => {
    await act(async () => {
      root?.render(
        <I18nProvider>
          <LeaveWorkStatusContext.Provider value={onLeave ?? null}>
            <WorkStatusImages items={SAMPLE_ITEMS} sessionId={sessionId} directory="/repo" />
          </LeaveWorkStatusContext.Provider>
        </I18nProvider>,
      );
    });
    await flushMicrotasksAndFrames();
  };

  test('starts collapsed, resets on session switch, and opens lightbox with full gallery', async () => {
    await renderGallery('ses_1');
    const toggle = host.querySelector<HTMLButtonElement>('button[aria-expanded]');
    expect(toggle ?? null).not.toBeNull();
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(host.textContent).toContain('Images · 2');
    expect(host.querySelector('button[aria-label="second.png"]')).toBeNull();
    const row = toggle?.parentElement;
    const svgs = row?.querySelectorAll('svg') ?? [];
    expect(svgs[0]?.querySelector('use')?.getAttribute('href') ?? '').toContain('image');
    expect(svgs[1]?.querySelector('use')?.getAttribute('href') ?? '').toContain('arrow-right-s');
    expect(svgs[1]?.getAttribute('class') ?? '').toContain('group-hover/row:opacity-100');

    await act(async () => {
      toggle?.click();
    });
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    expect(row?.querySelectorAll('svg')[1]?.querySelector('use')?.getAttribute('href') ?? '').toContain('arrow-down-s');
    const firstTile = host.querySelector<HTMLButtonElement>('button[aria-label="second.png"]');
    expect(firstTile ?? null).not.toBeNull();
    expect(firstTile?.className).toContain('tr-tile');

    await act(async () => {
      firstTile?.click();
    });
    await flushMicrotasksAndFrames();
    expect(document.querySelector('[data-image-frame]') ?? null).not.toBeNull();
    const strip = document.querySelector('[data-image-strip]');
    expect(strip ?? null).not.toBeNull();
    expect(strip?.querySelectorAll('button').length).toBe(2);
    expect(strip?.querySelector('button[aria-label="second.png"]')?.getAttribute('aria-current')).toBe('true');
    expect(strip?.querySelector('button[aria-label="first.png"]') ?? null).not.toBeNull();

    await renderGallery('ses_2');
    const resetToggle = host.querySelector<HTMLButtonElement>('button[aria-expanded]');
    expect(resetToggle?.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('button[aria-label="second.png"]')).toBeNull();
  });

  test('context menu reveals the source message and leaves the panel', async () => {
    const focusSpy = spyOn(messageFocus, 'requestMessageFocus').mockImplementation(() => {});
    let leaveCalls = 0;
    try {
      await renderGallery('ses_1', () => {
        leaveCalls += 1;
      });
      await act(async () => {
        host.querySelector<HTMLButtonElement>('button[aria-expanded]')?.click();
      });
      const tile = host.querySelector<HTMLButtonElement>('button[aria-label="first.png"]');
      expect(tile ?? null).not.toBeNull();

      await act(async () => {
        tile?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 10, clientY: 10 }));
        await Promise.resolve();
        await Promise.resolve();
      });

      const popup = document.querySelector('[data-work-status-popup]');
      expect(popup ?? null).not.toBeNull();
      const item = popup?.querySelector<HTMLElement>('[role="menuitem"]');
      expect(item ?? null).not.toBeNull();

      await act(async () => {
        item?.click();
        await Promise.resolve();
      });

      expect(focusSpy.mock.calls).toEqual([['ses_1', 'm1']]);
      expect(leaveCalls).toBe(1);
    } finally {
      focusSpy.mockRestore();
    }
  });
});
