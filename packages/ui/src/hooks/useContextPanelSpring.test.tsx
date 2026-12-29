import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Window } from 'happy-dom';
import { useContextPanelSpring } from './useContextPanelSpring';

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

type PanelRefs = {
  panel: HTMLElement | null;
  card: HTMLDivElement | null;
};

describe('useContextPanelSpring', () => {
  let win: Window;
  let globals: Map<string, PropertyDescriptor | undefined>;
  let root: Root;
  let host: HTMLDivElement;
  let frames: Map<number, FrameRequestCallback>;
  let nextId: number;

  beforeEach(() => {
    win = new Window({ url: 'http://localhost' });
    globals = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    frames = new Map();
    nextId = 1;
    const values = {
      window: win,
      document: win.document,
      navigator: win.navigator,
      Node: win.Node,
      Element: win.Element,
      HTMLElement: win.HTMLElement,
      requestAnimationFrame: (callback: FrameRequestCallback) => {
        const id = nextId++;
        frames.set(id, callback);
        return id;
      },
      cancelAnimationFrame: (id: number) => {
        frames.delete(id);
      },
      matchMedia: () => ({ matches: false }),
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

  const makeHarness = (refs: PanelRefs) => {
    const Harness: React.FC<{
      targetSize: number;
      cardSize?: number;
      slotSize?: string;
      cardOffsetPx?: number;
      isOpen: boolean;
      isVertical?: boolean;
      isResizing?: boolean;
      skipAnimation?: boolean;
    }> = ({
      targetSize,
      cardSize = targetSize,
      slotSize = 'calc(var(--tr-right-zone-size) + 272px)',
      cardOffsetPx = 0,
      isOpen,
      isVertical = false,
      isResizing = false,
      skipAnimation = false,
    }) => {
      const panelRef = React.useRef<HTMLElement | null>(null);
      const cardRef = React.useRef<HTMLDivElement | null>(null);
      useContextPanelSpring({
        panelRef,
        cardRef,
        targetSize,
        cardSize,
        slotSize,
        sizeVariable: '--tr-right-zone-size',
        cardOffsetPx,
        isOpen,
        isVertical,
        isResizing,
        skipAnimation,
      });
      return (
        <aside ref={(node) => { panelRef.current = node; refs.panel = node; }}>
          <div ref={(node) => { cardRef.current = node; refs.card = node; }}>
            <button type="button">Focus me</button>
          </div>
        </aside>
      );
    };
    return Harness;
  };

  test('does not snap or overwrite live drag width while resizing', async () => {
    const refs: PanelRefs = { panel: null, card: null };
    const Harness = makeHarness(refs);

    await act(async () => {
      root.render(<Harness isOpen targetSize={400} />);
    });
    if (!refs.panel || !refs.card) throw new Error('Expected panel and card refs');
    refs.panel.style.width = '475px';

    await act(async () => {
      root.render(<Harness isOpen targetSize={400} isResizing />);
    });
    expect(refs.panel.style.width).toBe('475px');
    expect(refs.panel.hasAttribute('data-spring-animating')).toBe(false);
  });

  test('animates programmatic resize while open, keeps card opaque, and restores slotSize at settle', async () => {
    const refs: PanelRefs = { panel: null, card: null };
    const Harness = makeHarness(refs);

    await act(async () => {
      root.render(<Harness isOpen targetSize={672} cardSize={400} cardOffsetPx={272} />);
    });
    if (!refs.panel || !refs.card) throw new Error('Expected panel and card refs');

    await act(async () => {
      root.render(<Harness isOpen targetSize={872} cardSize={600} cardOffsetPx={272} />);
    });
    expect(refs.panel.hasAttribute('data-spring-animating')).toBe(true);
    expect(refs.panel.style.width).toBe('672px');
    expect(refs.panel.style.getPropertyValue('--tr-right-zone-size')).toBe('400px');
    expect(refs.card.style.opacity).toBe('1');

    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) {
      callback(performance.now() + 1000);
    }
    expect(refs.panel.hasAttribute('data-spring-animating')).toBe(false);
    expect(refs.panel.style.width).toBe('calc(var(--tr-right-zone-size) + 272px)');
    expect(refs.panel.style.getPropertyValue('--tr-right-zone-size')).toBe('600px');
  });

  test('blurs focused descendant on close without writing card contentVisibility directly', async () => {
    const refs: PanelRefs = { panel: null, card: null };
    const Harness = makeHarness(refs);

    await act(async () => {
      root.render(<Harness isOpen targetSize={400} />);
    });
    const button = refs.card?.querySelector('button');
    if (!button || !refs.card) throw new Error('Expected button inside card');
    button.focus();
    expect(document.activeElement).toBe(button);

    await act(async () => {
      root.render(<Harness isOpen={false} targetSize={0} />);
    });
    expect(document.activeElement).not.toBe(button);
    expect(refs.card.style.contentVisibility).toBe('');

    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) {
      callback(performance.now() + 1000);
    }
    expect(refs.card.style.contentVisibility).toBe('');
  });

  test('notifies onFrameSize during spring animation and on settle', async () => {
    const reported: Array<{ size: number; settled: boolean; open: boolean }> = [];
    const Harness: React.FC<{ isOpen: boolean; targetSize: number }> = ({ isOpen, targetSize }) => {
      const panelRef = React.useRef<HTMLElement | null>(null);
      const cardRef = React.useRef<HTMLDivElement | null>(null);
      useContextPanelSpring({
        panelRef,
        cardRef,
        targetSize,
        cardSize: targetSize,
        slotSize: isOpen ? `${targetSize}px` : '0px',
        sizeVariable: '--tr-right-zone-size',
        cardOffsetPx: 0,
        isOpen,
        isVertical: false,
        isResizing: false,
        skipAnimation: false,
        onFrameSize: (size, settled, open) => {
          reported.push({ size, settled, open });
        },
      });
      return (
        <aside ref={panelRef}>
          <div ref={cardRef} />
        </aside>
      );
    };

    await act(async () => {
      root.render(<Harness isOpen={false} targetSize={0} />);
    });
    reported.length = 0;

    await act(async () => {
      root.render(<Harness isOpen targetSize={480} />);
    });
    expect(reported.length).toBeGreaterThan(0);
    expect(reported.at(-1)?.settled).toBe(false);

    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) {
      callback(performance.now() + 1000);
    }
    expect(reported.at(-1)).toEqual({ size: 480, settled: true, open: true });
  });
});
