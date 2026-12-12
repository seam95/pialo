import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';

const read = (name: string): Promise<string> => readFile(new URL(name, import.meta.url), 'utf8');

test('the shell defines series fallbacks so an offline export keeps its colors', async () => {
  const css = await read('./shell.css');
  for (let index = 1; index <= 6; index += 1) {
    expect(new RegExp(`--viz-series-${index}:\\s*var\\(--chart-${index}\\)`).test(css)).toBe(true);
  }
});

test('the widgets read a series color with a fallback', async () => {
  const [waterfall, calendar] = await Promise.all([read('./widgets/waterfall.ts'), read('./widgets/calendar.ts')]);
  for (const source of [waterfall, calendar]) {
    expect(source.match(/var\(--viz-series-\d\)/g) ?? []).toEqual([]);
  }
});

test('hovering a field does not repaint the select arrow', async () => {
  const css = await read('./shell.css');
  const hover = /\.tr-input:hover:not\(:focus\)\s*\{([^}]*)\}/.exec(css);
  expect(hover?.[1] ?? '').not.toContain('background-image');
});

test('the switch keeps a visible focus ring', async () => {
  const css = await read('./shell.css');
  const body = /\.tr-switch:focus-visible\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  expect(/outline:\s*2px solid/.test(body)).toBe(true);
  expect(body).toContain('outline-offset');
  expect(body).not.toContain('border-color');
});

test('inline scroll containers keep overscroll chaining open to the host transcript', async () => {
  const css = await read('./shell.css');
  const standaloneRule = /html\[data-pialo-standalone\]\s*\{([^}]*)\}/.exec(css);
  expect(standaloneRule).not.toBeNull();
  expect(standaloneRule?.[1]).toContain('overscroll-behavior-x: none');

  const inlineCss = css.replace(/html\[data-pialo-standalone\]\s*\{[^}]*\}/g, '');
  expect(inlineCss).not.toContain('overscroll-behavior');
});
