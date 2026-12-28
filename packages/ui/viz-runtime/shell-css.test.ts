import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { Window } from 'happy-dom';

const read = (name: string): Promise<string> => readFile(new URL(name, import.meta.url), 'utf8');

const shellWindow = async (width: number, height: number, markup: string, maxTouchPoints = 0): Promise<Window> => {
  const win = new Window({ width, height, settings: { navigator: { maxTouchPoints } } });
  const style = win.document.createElement('style');
  const css = await read('./shell.css');
  style.textContent = css.replace(/@layer [^;{]+;/g, '').replace(/@layer [^{]+\{/g, '@media all {');
  win.document.head.append(style);
  win.document.body.innerHTML = markup;
  return win;
};

test('initial and inserted range tracks stay inside their inputs when the form value changes', async () => {
  const win = await shellWindow(320, 240, '<form><input type="range" name="score" min="-20" max="20" value="-10"></form>');
  try {
    const form = win.document.querySelector('form');
    const score = win.document.querySelector('input');
    if (!form || !score) throw new Error('Missing range form');
    expect(win.getComputedStyle(score).overflow).toBe('hidden');
    score.value = '8';
    expect(new win.FormData(form).get('score')).toBe('8');
    const added = win.document.createElement('input');
    added.type = 'range';
    added.name = 'level';
    added.dir = 'rtl';
    form.append(added);
    added.valueAsNumber = 75;
    added.dispatchEvent(new win.Event('input', { bubbles: true }));
    expect(win.getComputedStyle(added).overflow).toBe('hidden');
    expect(new win.FormData(form).get('level')).toBe('75');
  } finally {
    await win.happyDOM.close();
  }
});

test('only ordinary single selects opt into the themed picker in a roomy non-touch frame', async () => {
  const markup = `
    <select></select><select class="tr-input" size="1"></select>
    <select multiple></select><select size="4"></select><select class="viz-carousel-select"></select>
  `;
  for (const [width, height, touchPoints, themed] of [
    [640, 400, 0, true],
    [640, 120, 0, false],
    [240, 400, 0, false],
    [640, 400, 5, false],
  ] as const) {
    const win = await shellWindow(width, height, markup, touchPoints);
    try {
      const enhanced = [...win.document.querySelectorAll('select')].map((select) => win.getComputedStyle(select).appearance === 'base-select');
      expect(enhanced).toEqual([themed, themed, false, false, false]);
    } finally {
      await win.happyDOM.close();
    }
  }
});

test('card styles apply to semantic tabs, stat labels and values, and wrapping controls', async () => {
  const win = await shellWindow(280, 400, `
    <div class="tabs" role="tablist"><button role="tab" disabled>A</button></div>
    <div class="tabs"></div>
    <div class="viz-grid"><div class="stat"><span>Views</span><strong>1,234</strong></div></div>
    <div class="viz-controls"></div>
  `);
  const style = (selector: string) => {
    const element = win.document.querySelector(selector);
    if (!element) throw new Error(`Missing ${selector}`);
    return win.getComputedStyle(element);
  };
  try {
    expect(style('[role="tablist"]').display).toBe('inline-flex');
    expect(style('[role="tab"]').cursor).toBe('default');
    expect(style('.tabs:not([role])').display).toBe('block');
    expect(style('.viz-grid').display).toBe('grid');
    expect(style('.stat > span').fontSize).not.toBe(style('.stat > strong').fontSize);
    expect(style('.stat > strong').fontVariantNumeric).toBe('tabular-nums');
    expect(style('.viz-controls').flexWrap).toBe('wrap');
  } finally {
    await win.happyDOM.close();
  }
});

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

test('bare element defaults keep zero specificity inside the shell layer', async () => {
  const css = await read('./shell.css');
  const pialoStart = css.indexOf('@layer pialo {');
  expect(pialoStart).toBeGreaterThan(-1);
  const pialo = css.slice(pialoStart);
  for (const selector of [
    ':where(button',
    ':where(input:not(',
    ':where(select)',
    ':where(textarea)',
    ':where(input[type="range"])',
    ':where(input[type="checkbox"], input[type="radio"], progress)',
    ':where(table)',
    ':where(th, td)',
    ':where(hr)',
    ':where(fieldset)',
    ':where(legend)',
    ':where(summary)',
  ]) {
    expect(pialo).toContain(selector);
  }
  expect(/(^|\n)\s*(button|input|select|textarea|table|th|td|hr|fieldset|legend|summary)\s*[{,]/.test(css)).toBe(false);
  expect(css).toContain(':where(button:not(.tr-button, .tr-option, .tr-segmented > button, .viz-carousel-step, .tr-chat-quote-capsule, [role="tab"]), input[type="button"]');
  expect(css.includes(':where(button, ')).toBe(false);
});

test('carousel controls use neutral elevated surfaces and a custom RTL-aware select arrow', async () => {
  const css = await read('./shell.css');
  const step = /\.viz-carousel-step\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  expect(step).toContain('background-color: var(--card)');
  expect(step).not.toContain('--tr-button-bg');

  const select = /\.viz-carousel-select\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  expect(select).toContain('appearance: none');
  expect(select).toContain('padding-inline-end');
  expect(select).toContain('background-image:');

  const selectHover = /\.viz-carousel-select:hover:not\(:focus\)\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  expect(selectHover).not.toContain('background-image');

  const selectRtl = /\.viz-carousel-select:dir\(rtl\)\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  expect(selectRtl).toContain('background-position');
});
