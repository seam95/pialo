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

const channels = (value: string): [number, number, number, number] | null => {
  const match = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(value);
  if (match === null) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3]), 255];
};

const probePaint = (): (() => void) => {
  const prototype = win.HTMLCanvasElement.prototype;
  const original = Object.getOwnPropertyDescriptor(prototype, 'getContext')?.value;
  const probe = {
    fillStyle: '',
    pixel: [0, 0, 0, 255] as [number, number, number, number],
    clearRect: (): void => {},
    fillRect(this: { fillStyle: string; pixel: [number, number, number, number] }): void {
      const parsed = channels(this.fillStyle);
      if (parsed !== null) this.pixel = parsed;
    },
    getImageData(this: { pixel: [number, number, number, number] }): { data: [number, number, number, number] } {
      return { data: this.pixel };
    },
  };
  const paint = {
    get fillStyle(): string {
      return probe.fillStyle;
    },
    set fillStyle(next: string) {
      const resolved = RESOLVED.get(next);
      if (resolved !== undefined) probe.fillStyle = resolved;
      else if (/^(?:#|rgb)/.test(next)) probe.fillStyle = next;
    },
    clearRect: probe.clearRect,
    fillRect: probe.fillRect.bind(probe),
    getImageData: probe.getImageData.bind(probe),
  };
  Object.defineProperty(prototype, 'getContext', { value: () => paint, writable: true, configurable: true });
  return () => {
    if (original === undefined) Reflect.deleteProperty(prototype, 'getContext');
    else Object.defineProperty(prototype, 'getContext', { value: original, writable: true, configurable: true });
  };
};

test('a css system color keyword becomes a color ECharts can parse', () => {
  const restore = probePaint();
  const variables = new Map([
    ['--viz-series-1', 'LinkText'],
    ['--viz-series-2', 'color-mix(in srgb, LinkText 60%, CanvasText)'],
  ]);
  const element = document.createElement('div');
  const readStyle = (name: string): string => variables.get(name) ?? '';
  const original = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({
    getPropertyValue: readStyle,
  });
  try {
    const palette = resolveChartPalette(element);
    expect(palette.series[0]).toBe('#0000ee');
    expect(palette.series[1]).toBe('#66668a');
  } finally {
    globalThis.getComputedStyle = original;
    restore();
  }
});
