import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Window } from 'happy-dom';
import { useSidebarSpring } from './useSidebarSpring';

const GLOBAL_NAMES = [
  'window',
  'document',
  'navigator',
  'Node',
  'Element',
  'HTMLElement',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'matchMedia',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

type HarnessRefs = {
  sidebar: HTMLDivElement | null;
  aside: HTMLElement | null;
};

describe('useSidebarSpring', () => {
  let win: Window;
  let globals: Map<string, PropertyDescriptor | undefined>;
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    win = new Window({ url: 'http://localhost' });
    globals = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    const values = {
      window: win,
      document: win.document,
      navigator: win.navigator,
      Node: win.Node,
      Element: win.Element,
      HTMLElement: win.HTMLElement,
      requestAnimationFrame: win.requestAnimationFrame.bind(win),
      cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
      matchMedia: () => ({ matches: true }),
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [name, value] of Object.entries(values)) {
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    await win.happyDOM.close();
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  test('keeps aside width var intact, updates data-target-width, and clears overlay var at rest', async () => {
    const refs: HarnessRefs = { sidebar: null, aside: null };
    const overlayEl = document.createElement('div');
    let settledClosedCalls = 0;

    const Harness: React.FC<{ isOpen: boolean; targetWidth: number; peeking: boolean; isMobile?: boolean }> = ({
      isOpen,
      targetWidth,
      peeking,
      isMobile = false,
    }) => {
      const sidebarRef = React.useRef<HTMLDivElement | null>(null);
      const asideRef = React.useRef<HTMLElement | null>(null);
      const getOverlay = React.useCallback(() => overlayEl, []);
      const onSettledClosed = React.useCallback(() => { settledClosedCalls += 1; }, []);
      useSidebarSpring({
        sidebarRef,
        asideRef,
        getTitlebarOverlay: getOverlay,
        targetWidth,
        isOpen,
        isResizing: false,
        peeking,
        isMobile,
        onSettledClosed,
      });
      const sidebarStyle: React.CSSProperties & { '--tr-left-sidebar-width': string } = {
        '--tr-left-sidebar-width': '280px',
      };
      return (
        <div
          ref={(node) => {
            sidebarRef.current = node;
            refs.sidebar = node;
          }}
          style={sidebarStyle}
        >
          <aside
            ref={(node) => {
              asideRef.current = node;
              refs.aside = node;
            }}
          />
        </div>
      );
    };

    await act(async () => {
      root.render(<Harness isOpen targetWidth={280} peeking={false} />);
    });
    const sidebar = refs.sidebar;
    const aside = refs.aside;
    if (!sidebar || !aside) {
      throw new Error('Expected sidebar and aside refs to mount');
    }
    expect(sidebar.dataset.targetWidth).toBe('280');
    expect(sidebar.style.getPropertyValue('--tr-left-sidebar-width')).toBe('280px');
    expect(overlayEl.style.getPropertyValue('--tr-left-sidebar-width')).toBe('');

    await act(async () => {
      root.render(<Harness isOpen={false} targetWidth={0} peeking={false} />);
    });
    expect(sidebar.dataset.targetWidth).toBe('0');
    expect(sidebar.style.getPropertyValue('--tr-left-sidebar-width')).toBe('280px');
    expect(aside.style.opacity).toBe('0');
    expect(aside.style.contentVisibility).toBe('');
    expect(overlayEl.style.getPropertyValue('--tr-left-sidebar-width')).toBe('');
    expect(settledClosedCalls).toBe(1);

    await act(async () => {
      root.render(<Harness isOpen={false} targetWidth={0} peeking />);
    });
    expect(aside.style.opacity).toBe('');
    expect(aside.style.contentVisibility).toBe('');
  });

  test('animates overlay width, blurs focus on close, clears overlay on mobile, and avoids opacity flash when pinning from peek', async () => {
    const previousMatchMedia = globalThis.matchMedia;
    const previousRaf = globalThis.requestAnimationFrame;
    const previousCaf = globalThis.cancelAnimationFrame;
    const frames = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    Object.defineProperty(globalThis, 'matchMedia', { configurable: true, writable: true, value: () => ({ matches: false }) });
    Object.defineProperty(globalThis, 'requestAnimationFrame', {
      configurable: true,
      writable: true,
      value: (callback: FrameRequestCallback) => {
        const id = nextId++;
        frames.set(id, callback);
        return id;
      },
    });
    Object.defineProperty(globalThis, 'cancelAnimationFrame', {
      configurable: true,
      writable: true,
      value: (id: number) => {
        frames.delete(id);
      },
    });

    const refs: HarnessRefs = { sidebar: null, aside: null };
    const overlayEl = document.createElement('div');
    let settledClosedCalls = 0;
    const Harness: React.FC<{ isOpen: boolean; targetWidth: number; peeking: boolean; isMobile?: boolean }> = ({
      isOpen,
      targetWidth,
      peeking,
      isMobile = false,
    }) => {
      const sidebarRef = React.useRef<HTMLDivElement | null>(null);
      const asideRef = React.useRef<HTMLElement | null>(null);
      const getOverlay = React.useCallback(() => overlayEl, []);
      const onSettledClosed = React.useCallback(() => { settledClosedCalls += 1; }, []);
      useSidebarSpring({
        sidebarRef,
        asideRef,
        getTitlebarOverlay: getOverlay,
        targetWidth,
        isOpen,
        isResizing: false,
        peeking,
        isMobile,
        onSettledClosed,
      });
      return (
        <div ref={(node) => { sidebarRef.current = node; refs.sidebar = node; }}>
          <aside ref={(node) => { asideRef.current = node; refs.aside = node; }}>
            <button type="button">Inside</button>
          </aside>
        </div>
      );
    };

    try {
      await act(async () => {
        root.render(<Harness isOpen targetWidth={280} peeking={false} />);
      });
      const button = refs.aside?.querySelector('button');
      if (!button || !refs.aside) throw new Error('Expected button inside aside');
      button.focus();
      expect(document.activeElement).toBe(button);

      await act(async () => {
        root.render(<Harness isOpen={false} targetWidth={0} peeking={false} />);
      });
      expect(document.activeElement).not.toBe(button);
      expect(overlayEl.style.getPropertyValue('--tr-left-sidebar-width')).toBe('280px');
      expect(refs.aside.style.contentVisibility).toBe('');

      await act(async () => {
        root.render(<Harness isOpen={false} targetWidth={0} peeking={false} isMobile />);
      });
      expect(overlayEl.style.getPropertyValue('--tr-left-sidebar-width')).toBe('');

      await act(async () => {
        root.render(<Harness isOpen={false} targetWidth={0} peeking />);
      });
      await act(async () => {
        root.render(<Harness isOpen targetWidth={280} peeking={false} />);
      });
      expect(refs.aside.style.opacity).toBe('1');

      settledClosedCalls = 0;
      await act(async () => {
        root.render(<Harness isOpen={false} targetWidth={0} peeking={false} />);
      });
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) {
        callback(performance.now() + 1000);
      }
      expect(settledClosedCalls).toBe(1);
      expect(overlayEl.style.getPropertyValue('--tr-left-sidebar-width')).toBe('');
    } finally {
      Object.defineProperty(globalThis, 'matchMedia', { configurable: true, writable: true, value: previousMatchMedia });
      Object.defineProperty(globalThis, 'requestAnimationFrame', { configurable: true, writable: true, value: previousRaf });
      Object.defineProperty(globalThis, 'cancelAnimationFrame', { configurable: true, writable: true, value: previousCaf });
    }
  });
});
