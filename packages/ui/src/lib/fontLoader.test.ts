import { afterAll, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';

import { withAbortDeadline } from './timing/withAbortDeadline';

const dom = new Window({ url: 'http://localhost/' });

class FakeFontFace {
  family: string;
  source: string;
  descriptors: Record<string, string>;
  status = 'unloaded';
  constructor(family: string, source: string, descriptors: Record<string, string>) {
    this.family = family;
    this.source = source;
    this.descriptors = descriptors;
  }
  load() {
    this.status = 'loaded';
    return Promise.resolve(this);
  }
}

const loadedFontFaces = new Set<FakeFontFace>();
const fakeFonts = {
  add: (face: FakeFontFace) => { loadedFontFaces.add(face); },
  delete: (face: FakeFontFace) => { loadedFontFaces.delete(face); },
  ready: Promise.resolve(),
  [Symbol.iterator]: () => loadedFontFaces.values(),
};
Object.defineProperty(dom.document, 'fonts', { configurable: true, value: fakeFonts });

const installed = ['window', 'document', 'HTMLElement', 'Element', 'FontFace', 'CSSFontFaceRule', 'CSSGroupingRule'] as const;
const previous = new Map<string, PropertyDescriptor | undefined>();
const values = {
  window: dom,
  document: dom.document,
  HTMLElement: dom.HTMLElement,
  Element: dom.Element,
  FontFace: FakeFontFace,
  CSSFontFaceRule: dom.CSSFontFaceRule,
  CSSGroupingRule: dom.CSSGroupingRule,
};
for (const name of installed) {
  previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: values[name] });
}

const { inlineActiveWebFontRules, loadUiFont, prepareExportFontCss } = await import('./fontLoader');

afterAll(() => {
  for (const name of installed) {
    const descriptor = previous.get(name);
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  dom.happyDOM.close();
});

test('a deadline reports a settled value, a fallback and an abort apart', async () => {
  expect(await withAbortDeadline(Promise.resolve('done'), 'fallback', { timeoutMs: 50 }))
    .toEqual({ status: 'completed', value: 'done' });
  expect(await withAbortDeadline(Promise.reject(new Error('nope')), 'fallback', { timeoutMs: 50 }))
    .toEqual({ status: 'failed', value: 'fallback' });
  expect(await withAbortDeadline(new Promise<string>(() => undefined), 'fallback', { timeoutMs: 5 }))
    .toEqual({ status: 'timed-out', value: 'fallback' });

  const controller = new AbortController();
  const pending = withAbortDeadline(new Promise<string>(() => undefined), 'fallback', { timeoutMs: 50, signal: controller.signal });
  controller.abort();
  expect(await pending).toEqual({ status: 'aborted' });
});

test('only the font faces the rendered node uses are inlined', () => {
  const style = document.createElement('style');
  style.textContent = [
    '@font-face { font-family: "Pialo Sans"; src: url(https://cdn.test/pialo-sans.woff2) format(\'woff2\'); font-weight: 400; }',
    '@font-face { font-family: Unused Face; src: url(https://cdn.test/unused.woff2); }',
    '@media (min-width: 1px) { @font-face { font-family: "Nested Mono"; src: url(https://cdn.test/nested.woff2); } }',
  ].join('\n');
  document.head.append(style);
  const root = document.createElement('div');
  root.innerHTML = '<code>const value = 1;</code>';
  root.style.fontFamily = '"Pialo Sans", sans-serif';
  root.querySelector('code')?.setAttribute('style', 'font-family: "Nested Mono", monospace');
  document.body.append(root);

  const css = inlineActiveWebFontRules(root);
  expect(css).toContain('pialo-sans.woff2');
  expect(css).toContain('nested.woff2');
  expect(css).not.toContain('unused.woff2');
  expect(inlineActiveWebFontRules(document.createElement('div'))).toBe('');

  root.remove();
  style.remove();
});

test('a font loaded through the FontFace API is inlined by its own rule', async () => {
  await loadUiFont('inter');
  const root = document.createElement('div');
  root.style.fontFamily = '"Inter", sans-serif';
  document.body.append(root);

  const css = inlineActiveWebFontRules(root);
  expect(css).toContain('@font-face');
  expect(css).toContain('font-family: "Inter"');
  expect(css).toContain('inter-latin-wght-normal.woff2');

  root.remove();
});

test('preparing export fonts resolves to the active rules within the deadline', async () => {
  const style = document.createElement('style');
  style.textContent = '@font-face { font-family: "Export Face"; src: url(https://cdn.test/export.woff2); }';
  document.head.append(style);
  const root = document.createElement('div');
  root.style.fontFamily = '"Export Face"';
  document.body.append(root);

  expect(await prepareExportFontCss(root, { timeoutMs: 1000 })).toContain('export.woff2');

  root.remove();
  style.remove();
});

test('prepareExportFontCss proceeds to inline rules even if document.fonts.ready stalls', async () => {
  const previousReady = fakeFonts.ready;
  fakeFonts.ready = new Promise<void>(() => undefined);
  const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(
    Uint8Array.from([119, 79, 70, 50]),
    { status: 200, headers: { 'content-type': 'font/woff2' } },
  ));
  const style = document.createElement('style');
  style.textContent = '@font-face { font-family: "Stalled Ready"; src: url(https://cdn.test/stalled.woff2); }';
  document.head.append(style);
  const root = document.createElement('div');
  root.style.fontFamily = '"Stalled Ready"';
  document.body.append(root);

  try {
    const css = await prepareExportFontCss(root, { timeoutMs: 700 });
    expect(css).toContain('data:font/woff2;base64,');
  } finally {
    fakeFonts.ready = previousReady;
    fetchSpy.mockRestore();
    root.remove();
    style.remove();
  }
});

test('prepareExportFontCss inlines fetched font assets as data URIs and caches repeated URLs', async () => {
  let fetchCalls = 0;
  const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(async () => {
    fetchCalls += 1;
    return new Response(Uint8Array.from([119, 79, 70, 50]), {
      status: 200,
      headers: { 'content-type': 'font/woff2' },
    });
  });

  const style = document.createElement('style');
  style.textContent = '@font-face { font-family: "Cached Export"; src: url(https://cdn.test/cached-export.woff2); }';
  document.head.append(style);
  const root = document.createElement('div');
  root.style.fontFamily = '"Cached Export"';
  document.body.append(root);

  try {
    const first = await prepareExportFontCss(root, { timeoutMs: 1000 });
    const second = await prepareExportFontCss(root, { timeoutMs: 1000 });
    expect(first).toContain('data:font/woff2;base64,');
    expect(second).toBe(first);
    expect(fetchCalls).toBe(1);
  } finally {
    fetchSpy.mockRestore();
    root.remove();
    style.remove();
  }
});
