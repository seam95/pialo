import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Window } from 'happy-dom';

let I18nProvider: typeof import('@/lib/i18n').I18nProvider;
let ContextMenuItem: typeof import('./context-menu').ContextMenuItem;
let SortableTabsStrip: typeof import('./sortable-tabs-strip').SortableTabsStrip;

describe('tab strip wheel scrolling', () => {
  let dom: Window;
  let root: Root;
  let host: HTMLDivElement;
  let restoreGlobals: () => void;
  let selections: string[];
  let reorders: string[][];

  beforeEach(async () => {
    dom = new Window({ url: 'http://localhost' });
    const globals = {
      window: dom, document: dom.document, navigator: dom.navigator,
      Node: dom.Node, Element: dom.Element, HTMLElement: dom.HTMLElement,
      MouseEvent: dom.MouseEvent, WheelEvent: dom.WheelEvent,
      Event: dom.Event, CustomEvent: dom.CustomEvent,
      KeyboardEvent: dom.KeyboardEvent, DOMRect: dom.DOMRect,
      MutationObserver: dom.MutationObserver, ResizeObserver: dom.ResizeObserver,
      getComputedStyle: dom.getComputedStyle.bind(dom),
      requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
      cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    const previous = Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
    for (const [name, value] of Object.entries(globals)) {
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }
    restoreGlobals = () => {
      for (const [name, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    };
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    selections = [];
    reorders = [];
    // Base UI reads the DOM globals when its modules load.
    ({ I18nProvider } = await import('@/lib/i18n'));
    ({ ContextMenuItem } = await import('./context-menu'));
    ({ SortableTabsStrip } = await import('./sortable-tabs-strip'));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    await dom.happyDOM.close();
    restoreGlobals();
  });

  const render = async (options: Pick<React.ComponentProps<typeof SortableTabsStrip>, 'scrollWithWheel' | 'layoutMode' | 'tabContextMenu'> = { scrollWithWheel: true }) => {
    await act(async () => root.render(
      <I18nProvider>
        <SortableTabsStrip
          items={[{ id: 'first', label: 'first.ts' }, { id: 'second', label: 'second.ts' }]}
          activeId="first"
          onSelect={(id) => selections.push(id)}
          onReorder={(active, over) => reorders.push([active, over])}
          {...options}
        />
      </I18nProvider>,
    ));
    const strip = host.querySelector<HTMLDivElement>('[role="tablist"]');
    if (!strip) throw new Error('Expected a tab strip');
    return strip;
  };

  const wheel = async (strip: HTMLDivElement, init: WheelEventInit) => {
    const tab = strip.querySelector('[role="tab"]');
    if (!tab) throw new Error('Expected a tab');
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
    // happy-dom's WheelEvent omits the mouse modifier fields.
    Object.defineProperties(event, {
      shiftKey: { value: init.shiftKey ?? false },
      ctrlKey: { value: init.ctrlKey ?? false },
      metaKey: { value: init.metaKey ?? false },
    });
    await act(async () => { tab.dispatchEvent(event); });
    return event;
  };

  test('scrolls in both directions from a tab without selecting or reordering files', async () => {
    const strip = await render();
    const event = await wheel(strip, { deltaY: 120 });
    expect(strip.scrollLeft).toBe(120);
    await wheel(strip, { deltaY: -40 });
    expect(strip.scrollLeft).toBe(80);
    expect(selections).toEqual([]);
    expect(reorders).toEqual([]);
    expect(event.defaultPrevented).toBe(false);
  });

  test('converts line deltas and scrolls toward later tabs in RTL', async () => {
    host.dir = 'rtl';
    const strip = await render();
    await wheel(strip, { deltaY: 3, deltaMode: WheelEvent.DOM_DELTA_LINE });
    expect(strip.scrollLeft).toBe(-48);
    await wheel(strip, { deltaY: -1, deltaMode: WheelEvent.DOM_DELTA_LINE });
    expect(strip.scrollLeft).toBe(-32);
  });

  test('leaves horizontal gestures and modified wheels to the browser', async () => {
    const strip = await render();
    strip.scrollLeft = 100;
    for (const init of [
      { deltaX: 120, deltaY: 0 },
      { deltaX: 120, deltaY: 40 },
      { deltaX: 40, deltaY: 40 },
      { deltaY: 120, shiftKey: true },
      { deltaY: 120, ctrlKey: true },
      { deltaY: 120, metaKey: true },
    ]) {
      const event = await wheel(strip, init);
      expect(strip.scrollLeft).toBe(100);
      expect(event.defaultPrevented).toBe(false);
    }
  });

  test('keeps wheel mapping opt-in and disabled for fitted strips', async () => {
    for (const options of [{}, { scrollWithWheel: true, layoutMode: 'fit' as const }]) {
      const strip = await render(options);
      await wheel(strip, { deltaY: 120 });
      expect(strip.scrollLeft).toBe(0);
    }
  });

  test('does not scroll the strip from a portalled tab menu', async () => {
    const strip = await render({ scrollWithWheel: true, tabContextMenu: () => <ContextMenuItem>Menu item</ContextMenuItem> });
    const tab = strip.querySelector('[role="tab"]');
    if (!tab) throw new Error('Expected a tab');
    await act(async () => { tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, button: 2 })); });
    const menu = document.querySelector<HTMLElement>('[role="menu"]');
    if (!menu) throw new Error('Expected a tab menu');
    expect(strip.contains(menu)).toBe(false);
    await act(async () => { menu.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 120 })); });
    expect(strip.scrollLeft).toBe(0);
    expect(selections).toEqual([]);
  });

  test('uses mask fade variables instead of opaque overlays and supports WAI-ARIA keyboard navigation and closing', async () => {
    const closed: string[] = [];
    const Harness: React.FC<{ initialActive?: string }> = ({ initialActive = 'first' }) => {
      const [active, setActive] = React.useState(initialActive);
      const [tabItems, setTabItems] = React.useState([
        { id: 'first', label: 'first.ts' },
        { id: 'second', label: 'second.ts' },
        { id: 'third', label: 'third.ts' },
      ]);
      return (
        <I18nProvider>
          <SortableTabsStrip
            items={tabItems}
            activeId={active}
            variant="active-pill"
            showInactiveDividers
            elevatedActivePill
            fadeOverflowLabel
            onSelect={(id) => {
              selections.push(id);
              setActive(id);
            }}
            onClose={(id) => {
              closed.push(id);
              setTabItems((prev) => prev.filter((item) => item.id !== id));
              if (active === id) setActive('third');
            }}
          />
        </I18nProvider>
      );
    };

    await act(async () => root.render(<Harness />));

    const strip = host.querySelector<HTMLDivElement>('[role="tablist"]');
    if (!strip) throw new Error('Expected tablist');
    expect(strip.classList.contains('sortable-tabs-scroller--fade')).toBe(true);
    expect(host.querySelector('.from-\\[var\\(--surface-background\\)\\]')).toBeNull();
    expect(strip.querySelector('.tab-strip-dividers')).not.toBeNull();

    Object.defineProperty(strip, 'clientWidth', { configurable: true, value: 120 });
    Object.defineProperty(strip, 'scrollWidth', { configurable: true, value: 300 });
    strip.scrollLeft = 20;
    await act(async () => { strip.dispatchEvent(new Event('scroll')); });
    expect(strip.style.getPropertyValue('--tr-tab-fade-start')).toBe('20px');
    expect(strip.style.getPropertyValue('--tr-tab-fade-end')).toBe('32px');

    const tabs = () => [...strip.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs().map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
    expect(tabs()[0]?.textContent).toBe('first.ts');

    tabs()[0]?.focus();
    await act(async () => {
      tabs()[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(selections.at(-1)).toBe('second');
    expect(document.activeElement).toBe(tabs()[1]);
    expect(tabs().map((tab) => tab.tabIndex)).toEqual([-1, 0, -1]);

    await act(async () => {
      tabs()[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    });
    expect(selections.at(-1)).toBe('third');
    expect(document.activeElement).toBe(tabs()[2]);

    await act(async () => {
      tabs()[2]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    });
    expect(selections.at(-1)).toBe('first');
    expect(document.activeElement).toBe(tabs()[0]);

    await act(async () => {
      tabs()[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(document.activeElement).toBe(tabs()[1]);

    await act(async () => {
      tabs()[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    });
    expect(closed).toEqual(['second']);
    expect(tabs().map((tab) => tab.dataset.tabId)).toEqual(['first', 'third']);
    expect(document.activeElement).toBe(tabs()[1]);
  });

  test('uses focus-visible for close overlays, sets dir on fade container, and preserves focus on cancelled or MRU tab close', async () => {
    let allowClose = false;
    const Harness: React.FC = () => {
      const [active, setActive] = React.useState('second');
      const [tabItems, setTabItems] = React.useState([
        { id: 'first', label: 'first.ts', icon: <span data-icon="first" /> },
        { id: 'second', label: 'second.ts', icon: <span data-icon="second" /> },
        { id: 'third', label: 'third.ts', icon: <span data-icon="third" /> },
      ]);
      return (
        <I18nProvider>
          <SortableTabsStrip
            items={tabItems}
            activeId={active}
            variant="active-pill"
            fadeOverflowLabel
            onSelect={setActive}
            onClose={(id) => {
              if (!allowClose) return;
              setTabItems((prev) => prev.filter((item) => item.id !== id));
              if (id === 'second') setActive('first');
            }}
          />
        </I18nProvider>
      );
    };

    await act(async () => root.render(<Harness />));
    const strip = host.querySelector<HTMLDivElement>('[role="tablist"]');
    if (!strip) throw new Error('Expected tablist');

    const closeTrigger = strip.querySelector<HTMLElement>('[role="button"][aria-label*="second.ts"]');
    expect(closeTrigger?.className).toContain('group-has-[:focus-visible]:opacity-100');
    expect(closeTrigger?.className).not.toContain('group-focus-within:opacity-100');
    expect(strip.querySelector('.tab-label-fade')?.getAttribute('dir')).toBe('auto');

    const tabs = () => [...strip.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    tabs()[1]?.focus();
    await act(async () => {
      tabs()[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    });
    expect(tabs().map((tab) => tab.dataset.tabId)).toEqual(['first', 'second', 'third']);
    expect(document.activeElement).toBe(tabs()[1]);

    allowClose = true;
    await act(async () => {
      tabs()[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    });
    expect(tabs().map((tab) => tab.dataset.tabId)).toEqual(['first', 'third']);
    expect(document.activeElement).toBe(tabs()[0]);
  });
});
