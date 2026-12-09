import { afterAll, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

const win = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
  window: win,
  document: win.document,
  HTMLElement: win.HTMLElement,
  Element: win.Element,
  Node: win.Node,
  Event: win.Event,
  CustomEvent: win.CustomEvent,
  getComputedStyle: win.getComputedStyle.bind(win),
});

const { resolveChartPalette } = await import('./themeAdapter');

afterAll(() => {
  win.happyDOM.close();
});

const RESOLVED = new Map([
  ['LinkText', 'rgb(0, 0, 238)'],
  ['color-mix(in srgb, LinkText 60%, CanvasText)', 'rgb(102, 102, 138)'],
]);

interface PixelSnapshot {
  data: number[];
}

interface ProbeContext {
  fillStyle: string;
  pixel: number[];
  clearRect: () => void;
  fillRect: () => void;
  getImageData: () => PixelSnapshot;
}

const channels = (value: string): number[] | null => {
  const match = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(value);
  if (match === null) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3]), 255];
};

const probePaint = (): (() => void) => {
  const prototype = win.HTMLCanvasElement.prototype;
  const original = Object.getOwnPropertyDescriptor(prototype, 'getContext')?.value;
  const context: ProbeContext = {
    fillStyle: '',
    pixel: [0, 0, 0, 255],
    clearRect: (): void => {},
    fillRect: (): void => {
      const parsed = channels(context.fillStyle);
      if (parsed !== null) context.pixel = parsed;
    },
    getImageData: (): PixelSnapshot => ({ data: context.pixel }),
  };
  const paint = {
    get fillStyle(): string {
      return context.fillStyle;
    },
    set fillStyle(next: string) {
      const resolved = RESOLVED.get(next);
      if (resolved !== undefined) context.fillStyle = resolved;
      else if (/^(?:#|rgb)/.test(next)) context.fillStyle = next;
    },
    clearRect: context.clearRect,
    fillRect: context.fillRect,
    getImageData: context.getImageData,
  };
  Object.defineProperty(prototype, 'getContext', { value: () => paint, writable: true, configurable: true });
  return () => {
    if (original === undefined) Reflect.deleteProperty(prototype, 'getContext');
    else Object.defineProperty(prototype, 'getContext', { value: original, writable: true, configurable: true });
  };
};

test('a css system color keyword becomes a color ECharts can parse', () => {
  const restore = probePaint();
  const element = document.createElement('div');
  element.style.setProperty('--viz-series-1', 'LinkText');
  element.style.setProperty('--viz-series-2', 'color-mix(in srgb, LinkText 60%, CanvasText)');
  document.body.append(element);
  try {
    const palette = resolveChartPalette(element);
    expect(palette.series[0]).toBe('#0000ee');
    expect(palette.series[1]).toBe('#66668a');
  } finally {
    element.remove();
    restore();
  }
});

test('a value the canvas cannot read falls back to the palette default', () => {
  const restore = probePaint();
  const element = document.createElement('div');
  element.style.setProperty('--viz-series-1', 'not-a-color');
  document.body.append(element);
  try {
    expect(resolveChartPalette(element).series[0]).toBe('#2563eb');
  } finally {
    element.remove();
    restore();
  }
});
