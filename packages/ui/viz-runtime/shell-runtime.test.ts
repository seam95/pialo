import { afterEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

import { mountVisualizationShell } from './shell-runtime';

let dom: Window | null = null;
let dispose: (() => void) | null = null;

afterEach(() => {
  dispose?.();
  dispose = null;
  dom?.happyDOM.close();
  dom = null;
});

const mount = (win: Window, markup: string): Document => {
  Object.assign(globalThis, {
    window: win,
    document: win.document,
    Event: win.Event,
    MouseEvent: win.MouseEvent,
    KeyboardEvent: win.KeyboardEvent,
    HTMLElement: win.HTMLElement,
    Element: win.Element,
    Node: win.Node,
  });
  document.body.innerHTML = markup;
  dispose = mountVisualizationShell(document);
  return document;
};

const click = (target: Element | null | undefined): void => {
  target?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
};

const mouse = (target: Element, type: string): void => {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true }));
};

const keydown = (target: Element | null, key: string): void => {
  target?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
};

const tabMarkup = (direction?: string): string => `
  <div class="nav" role="tablist"${direction === undefined ? '' : ` dir="${direction}"`}>
    <button type="button" role="tab" aria-controls="panel-a" aria-selected="true">A</button>
    <button type="button" role="tab" aria-controls="panel-b">B</button>
    <button type="button" role="tab" aria-controls="panel-c">C</button>
  </div>
  <section id="panel-a"></section>
  <section id="panel-b" hidden></section>
  <section id="panel-c" hidden></section>
`;

describe('shell tooltips', () => {
  test('a tooltip opens on hover and focus and closes on Escape', () => {
    const win = new Window({ url: 'http://localhost/' });
    const doc = mount(win, '<button type="button" data-tooltip="Save changes">S</button>');
    const trigger = doc.querySelector('button');
    if (!trigger) throw new Error('missing trigger');

    mouse(trigger, 'mouseover');
    expect(doc.querySelector('.viz-tooltip')?.textContent).toBe('Save changes');

    mouse(trigger, 'mouseout');
    expect(doc.querySelector('.viz-tooltip')).toBeNull();

    trigger.dispatchEvent(new Event('focusin', { bubbles: true }));
    expect(doc.querySelector('.viz-tooltip')?.textContent).toBe('Save changes');

    keydown(doc.body, 'Escape');
    expect(doc.querySelector('.viz-tooltip')).toBeNull();
  });

  test('a tooltip never shifts the positioned ancestor it opens over', () => {
    const win = new Window({ url: 'http://localhost/' });
    const doc = mount(win, '<div class="layer" style="position:absolute;translate:11px 7px"><button type="button" data-tooltip="Save">S</button></div>');
    const layer = doc.querySelector<HTMLElement>('.layer');
    const trigger = doc.querySelector('button');
    if (!layer || !trigger) throw new Error('missing layer');
    Object.defineProperty(doc.documentElement, 'clientWidth', { value: 1024 });
    Object.defineProperty(layer, 'getBoundingClientRect', {
      value: () => ({ x: 4900, y: 10, left: 4900, right: 5000, top: 10, bottom: 40, width: 100, height: 30, toJSON: () => ({}) }),
    });

    mouse(trigger, 'mouseover');

    expect(layer.style.translate).toBe('11px 7px');
  });
});

describe('shell tabs', () => {
  test('clicking a tab activates it and reveals its panel', () => {
    const win = new Window({ url: 'http://localhost/' });
    const doc = mount(win, tabMarkup());
    const tabs = doc.querySelectorAll('[role="tab"]');

    click(tabs.item(1));

    expect(tabs.item(1).getAttribute('aria-selected')).toBe('true');
    expect(tabs.item(0).getAttribute('aria-selected')).toBe('false');
    expect(doc.getElementById('panel-b')?.hasAttribute('hidden')).toBe(false);
    expect(doc.getElementById('panel-a')?.hasAttribute('hidden')).toBe(true);
  });

  test('tabs skip disabled choices on click, arrows, Home and End', () => {
    const win = new Window({ url: 'http://localhost/' });
    const doc = mount(win, `
      <div class="tabs" role="tablist" dir="rtl">
        <button role="tab" disabled>First</button>
        <button role="tab" aria-controls="panel-a" aria-selected="true">A</button>
        <button role="tab" disabled>Unavailable</button>
        <button role="tab" aria-disabled="true" aria-controls="panel-b"><span>B</span></button>
        <button role="tab" aria-controls="panel-c">C</button>
        <button role="tab" aria-disabled="true">Last</button>
      </div>
      <section id="panel-a"></section>
      <section id="panel-b" hidden></section>
      <section id="panel-c" hidden></section>
    `);
    const tabs = doc.querySelectorAll('[role="tab"]');
    const a = tabs.item(1);
    const c = tabs.item(4);

    click(doc.querySelector('span'));
    expect(a.getAttribute('aria-selected')).toBe('true');
    expect(doc.getElementById('panel-b')?.hidden).toBe(true);
    keydown(a, 'ArrowLeft');
    expect(doc.activeElement).toBe(c);
    expect(c.getAttribute('tabindex')).toBe('0');
    expect(c.hasAttribute('data-active')).toBe(true);
    expect(doc.getElementById('panel-c')?.hidden).toBe(false);
    expect(doc.getElementById('panel-a')?.hidden).toBe(true);
    keydown(c, 'ArrowRight');
    expect(doc.activeElement).toBe(a);
    keydown(a, 'End');
    expect(doc.activeElement).toBe(c);
    keydown(c, 'Home');
    expect(doc.activeElement).toBe(a);
    keydown(a, 'ArrowRight');
    expect(doc.activeElement).toBe(a);
  });

  test('arrow keys follow a direction inherited from an ancestor', () => {
    const win = new Window({ url: 'http://localhost/' });
    const doc = mount(win, `<div style="direction:rtl">${tabMarkup()}</div>`);
    const tabs = doc.querySelectorAll('[role="tab"]');

    keydown(tabs.item(0), 'ArrowLeft');
    expect(tabs.item(1).getAttribute('aria-selected')).toBe('true');
  });

  test('arrow keys move between tabs and follow the reading direction', () => {
    const win = new Window({ url: 'http://localhost/' });
    const doc = mount(win, tabMarkup());
    const tabs = doc.querySelectorAll('[role="tab"]');

    keydown(tabs.item(0), 'ArrowRight');
    expect(tabs.item(1).getAttribute('aria-selected')).toBe('true');
    expect(doc.activeElement).toBe(tabs.item(1));

    keydown(tabs.item(2), 'End');
    expect(tabs.item(2).getAttribute('aria-selected')).toBe('true');

    keydown(tabs.item(0), 'ArrowLeft');
    expect(tabs.item(0).getAttribute('aria-selected')).toBe('true');

    dom?.happyDOM.close();
    const rtl = new Window({ url: 'http://localhost/' });
    dom = rtl;
    const rtlDoc = mount(rtl, tabMarkup('rtl'));
    const rtlTabs = rtlDoc.querySelectorAll('[role="tab"]');
    keydown(rtlTabs.item(0), 'ArrowLeft');
    expect(rtlTabs.item(1).getAttribute('aria-selected')).toBe('true');
  });
});

describe('shell carousel', () => {
  const markup = `
    <div class="viz-carousel">
      <div data-variant="Default">Default screen</div>
      <div data-variant="Empty">Empty screen</div>
      <div data-variant="Loading">Loading screen</div>
    </div>
  `;

  test('the variant navigation keeps every variant in the DOM', () => {
    const win = new Window({ url: 'http://localhost/' });
    const doc = mount(win, markup);
    const carousel = doc.querySelector('.viz-carousel');
    const variants = doc.querySelectorAll('[data-variant]');
    if (!carousel) throw new Error('missing carousel');

    expect(variants.length).toBe(3);
    expect(variants.item(0).hasAttribute('hidden')).toBe(false);
    expect(variants.item(1).hasAttribute('hidden')).toBe(true);

    click(carousel.querySelector('[data-viz-carousel-next]'));
    expect(variants.item(1).hasAttribute('hidden')).toBe(false);
    expect(variants.item(0).hasAttribute('hidden')).toBe(true);

    click(carousel.querySelector('[data-viz-carousel-previous]'));
    expect(variants.item(0).hasAttribute('hidden')).toBe(false);

    expect(carousel.querySelectorAll('[data-variant]').length).toBe(3);
  });

  test('the carousel flips its arrows in a right-to-left document', () => {
    const win = new Window({ url: 'http://localhost/' });
    const doc = mount(win, markup.replace('class="viz-carousel"', 'class="viz-carousel" style="direction:rtl"'));
    const previous = doc.querySelector('[data-viz-carousel-previous] svg');
    const next = doc.querySelector('[data-viz-carousel-next] svg');

    expect(previous?.getAttribute('data-lucide')).toBe('chevron-right');
    expect(next?.getAttribute('data-lucide')).toBe('chevron-left');
  });

  test('the variant dropdown selects a variant without detaching the others', () => {
    const win = new Window({ url: 'http://localhost/' });
    const doc = mount(win, markup);
    const carousel = doc.querySelector('.viz-carousel');
    const select = carousel?.querySelector('select');
    if (!carousel || !select) throw new Error('missing carousel select');

    expect(select.options.length).toBe(3);
    expect(select.options.item(2)?.textContent).toBe('Loading');

    select.value = '2';
    select.dispatchEvent(new Event('change', { bubbles: true }));

    const variants = carousel.querySelectorAll('[data-variant]');
    expect(variants.item(2).hasAttribute('hidden')).toBe(false);
    expect(variants.item(0).hasAttribute('hidden')).toBe(true);
    expect(variants.length).toBe(3);
  });
});

describe('shell tables', () => {
  test('a bare table is wrapped in a scroll container without replacing the table', () => {
    const win = new Window({ url: 'http://localhost/' });
    const doc = mount(win, '<table id="bare"><tbody><tr><td>Cell</td></tr></tbody></table>');
    const table = doc.getElementById('bare');

    expect(table?.parentElement?.classList.contains('tr-table')).toBe(true);
    expect(doc.querySelector('.tr-table > table#bare')).toBe(table);
  });

  test('a table inside a .tr-table ancestor is left alone', () => {
    const win = new Window({ url: 'http://localhost/' });
    const doc = mount(win, '<div class="tr-table"><table id="styled"><tbody><tr><td>Cell</td></tr></tbody></table></div>');

    expect(doc.querySelectorAll('.tr-table').length).toBe(1);
    expect(doc.getElementById('styled')?.parentElement?.classList.contains('tr-table')).toBe(true);
  });

  test('a table inserted after mount is wrapped too', async () => {
    const win = new Window({ url: 'http://localhost/' });
    const doc = mount(win, '<div id="host"></div>');
    const host = doc.getElementById('host');
    if (!host) throw new Error('missing host');
    const table = doc.createElement('table');
    host.append(table);
    await Promise.resolve();
    await Promise.resolve();

    expect(table.parentElement?.classList.contains('tr-table')).toBe(true);
    expect(doc.querySelectorAll('.tr-table').length).toBe(1);
  });
});

describe('shell icons', () => {
  test('a data-lucide placeholder becomes an inline svg', () => {
    const win = new Window({ url: 'http://localhost/' });
    const doc = mount(win, '<button type="button" aria-label="Copy"><span data-lucide="copy"></span></button>');

    const icon = doc.querySelector('svg[data-lucide="copy"]');
    expect(icon).not.toBeNull();
    expect(icon?.parentElement?.tagName).toBe('BUTTON');
    expect(doc.querySelector('span[data-lucide]')).toBeNull();
  });

  test('a placeholder mounted as the changed node itself is replaced', async () => {
    const win = new Window({ url: 'http://localhost/' });
    const doc = mount(win, '<div id="host"></div>');
    const host = doc.getElementById('host');
    if (!host) throw new Error('missing host');
    const placeholder = doc.createElement('span');
    placeholder.setAttribute('data-lucide', 'copy');
    host.append(placeholder);
    await Promise.resolve();
    await Promise.resolve();

    expect(doc.querySelector('#host > svg[data-lucide="copy"]')).not.toBeNull();
    expect(doc.querySelector('span[data-lucide]')).toBeNull();
  });
});
