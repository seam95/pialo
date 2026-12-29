import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import { buildTickerParts } from '@/hooks/useNumberTicker';
import { NumberTicker } from './number-ticker';

const GLOBAL_NAMES = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'Element',
  'Node',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'setTimeout',
  'clearTimeout',
  'matchMedia',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

describe('buildTickerParts', () => {
  test('rolls changed digits while keeping symbols and unchanged digits static', () => {
    const parts = buildTickerParts('89.6%', '80.0%');
    expect(parts).toEqual([
      { kind: 'static', key: 'r:0:i:1', text: '8' },
      { kind: 'digit', key: 'r:0:i:0', from: '9', to: '0', direction: 'down' },
      { kind: 'static', key: 'r:0:dot', text: '.' },
      { kind: 'digit', key: 'r:0:f:0', from: '6', to: '0', direction: 'down' },
      { kind: 'static', key: 't:1:%', text: '%' },
    ]);
  });

  test('aligns integer digits from the right and rolls upward on increase', () => {
    const parts = buildTickerParts('$0.03', '$0.12');
    expect(parts).toEqual([
      { kind: 'static', key: 't:0:$', text: '$' },
      { kind: 'static', key: 'r:0:i:0', text: '0' },
      { kind: 'static', key: 'r:0:dot', text: '.' },
      { kind: 'digit', key: 'r:0:f:0', from: '0', to: '1', direction: 'up' },
      { kind: 'digit', key: 'r:0:f:1', from: '3', to: '2', direction: 'up' },
    ]);
  });

  test('handles multiple number runs separated by punctuation', () => {
    const parts = buildTickerParts('10.0K / 200', '12.0K / 240');
    const digits = parts.filter((part) => part.kind === 'digit');
    expect(digits.map((part) => `${part.from}->${part.to}:${part.direction}`)).toEqual([
      '0->2:up',
      '0->4:up',
    ]);
  });
});

describe('NumberTicker', () => {
  let dom: Window;
  let host: HTMLDivElement;
  let root: Root | null;
  let globals: Map<string, PropertyDescriptor | undefined>;
  let frames: Array<() => void>;
  let timers: Array<() => void>;
  let reducedMotion: boolean;

  beforeEach(() => {
    dom = new Window({ url: 'http://number-ticker.test' });
    globals = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    frames = [];
    timers = [];
    reducedMotion = false;

    const values = {
      window: dom,
      document: dom.document,
      navigator: dom.navigator,
      HTMLElement: dom.HTMLElement,
      Element: dom.Element,
      Node: dom.Node,
      requestAnimationFrame: (callback: FrameRequestCallback) => {
        const index = frames.push(() => callback(0));
        return index;
      },
      cancelAnimationFrame: () => undefined,
      setTimeout: (callback: () => void) => {
        const index = timers.push(callback);
        return index;
      },
      clearTimeout: () => undefined,
      matchMedia: () => ({
        matches: reducedMotion,
        media: '(prefers-reduced-motion: reduce)',
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }),
      IS_REACT_ACT_ENVIRONMENT: true,
    };

    for (const name of GLOBAL_NAMES) {
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: values[name] });
    }

    host = document.createElement('div');
    document.body.append(host);
    root = null;
  });

  afterEach(async () => {
    if (root) await act(async () => root?.unmount());
    await dom.happyDOM.close();
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    host.remove();
  });

  test('renders plain text at rest, rolls changed digits on update, and settles back to plain text', async () => {
    const { createRoot } = await import('react-dom/client');
    root = createRoot(host);

    await act(async () => {
      root?.render(<NumberTicker value="10.0K / 200" />);
    });
    expect(host.querySelector('.tr-number-ticker')?.getAttribute('dir')).toBe('ltr');
    expect(host.textContent).toBe('10.0K / 200');
    expect(host.querySelectorAll('.tr-number-ticker__slot')).toHaveLength(0);

    await act(async () => {
      root?.render(<NumberTicker value="12.0K / 240" />);
    });
    expect(host.querySelector('.sr-only')?.textContent).toBe('12.0K / 240');
    expect(host.querySelector('[aria-hidden="true"]')?.className).toContain('whitespace-pre');
    expect(host.querySelectorAll('.tr-number-ticker__slot')).toHaveLength(2);

    await act(async () => {
      const pendingFrames = frames.splice(0);
      for (const run of pendingFrames) run();
    });
    expect(host.querySelector('.tr-number-ticker__reel--rolling')).not.toBeNull();

    await act(async () => {
      const pendingTimers = timers.splice(0);
      for (const run of pendingTimers) run();
    });
    expect(host.querySelectorAll('.tr-number-ticker__slot')).toHaveLength(0);
    expect(host.textContent).toBe('12.0K / 240');
  });

  test('skips rolling when reduced motion is enabled', async () => {
    reducedMotion = true;
    const { createRoot } = await import('react-dom/client');
    root = createRoot(host);

    await act(async () => {
      root?.render(<NumberTicker value="60.0K" />);
    });
    await act(async () => {
      root?.render(<NumberTicker value="30.0K" />);
    });
    expect(host.querySelectorAll('.tr-number-ticker__slot')).toHaveLength(0);
    expect(host.textContent).toBe('30.0K');
  });
});
