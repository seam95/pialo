import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { revealSearchMatchInMessage, scrollSearchRangeIntoView } from './scrollSearchMatch';

const rect = (top: number, height: number, left = 0, width = 100): DOMRect => ({
  top,
  height,
  bottom: top + height,
  left,
  right: left + width,
  width,
  x: left,
  y: top,
  toJSON: () => ({}),
});

const defineBoxScroll = (
  box: HTMLElement,
  clientWidth: number,
  scrollWidth: number,
  clientHeight = 200,
  scrollHeight = 200,
) => {
  let left = 0;
  let top = 0;
  const maxLeft = Math.max(0, scrollWidth - clientWidth);
  const maxTop = Math.max(0, scrollHeight - clientHeight);
  Object.defineProperties(box, {
    clientWidth: { configurable: true, get: () => clientWidth },
    scrollWidth: { configurable: true, get: () => scrollWidth },
    clientHeight: { configurable: true, get: () => clientHeight },
    scrollHeight: { configurable: true, get: () => scrollHeight },
    clientLeft: { configurable: true, get: () => 0 },
    scrollLeft: {
      configurable: true,
      get: () => left,
      set: (value: number) => { left = Math.max(0, Math.min(maxLeft, value)); },
    },
    scrollTop: {
      configurable: true,
      get: () => top,
      set: (value: number) => { top = Math.max(0, Math.min(maxTop, value)); },
    },
  });
};

describe('scrollSearchMatch', () => {
  let dom: Window;
  let chat: HTMLElement;
  const globals = new Map<string, PropertyDescriptor | undefined>();

  beforeEach(() => {
    dom = new Window({ url: 'http://localhost/' });
    const values = {
      window: dom,
      document: dom.document,
      CSS: dom.CSS,
      HTMLElement: dom.HTMLElement,
      Element: dom.Element,
      Node: dom.Node,
      NodeFilter: dom.NodeFilter,
      getComputedStyle: dom.getComputedStyle.bind(dom),
    };
    globals.clear();
    for (const [name, value] of Object.entries(values)) {
      globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }
    chat = document.createElement('div');
    document.body.append(chat);
    defineBoxScroll(chat, 400, 400, 400, 1200);
    Object.defineProperty(dom.HTMLElement.prototype, 'getBoundingClientRect', {
      configurable: true,
      value(this: HTMLElement) {
        if (this === chat) return rect(0, 400, 0, 400);
        if (this.hasAttribute('data-box')) {
          return rect(
            Number(this.getAttribute('data-box-top') ?? 100) - chat.scrollTop,
            Number(this.getAttribute('data-box-height') ?? 200),
            Number(this.getAttribute('data-box-left') ?? 0),
            Number(this.getAttribute('data-box-width') ?? 400),
          );
        }
        return rect(0, 20, 0, 100);
      },
    });
    Object.defineProperty(dom.Range.prototype, 'getBoundingClientRect', {
      configurable: true,
      value(this: Range) {
        const holder = this.startContainer.parentElement;
        const scroller = holder?.closest<HTMLElement>('[data-box]');
        const x = Number(holder?.getAttribute('data-x') ?? 0) - (scroller?.scrollLeft ?? 0);
        const boxTop = Number(scroller?.getAttribute('data-box-top') ?? 100) - chat.scrollTop;
        const y = boxTop + Number(holder?.getAttribute('data-y') ?? 90) - (scroller?.scrollTop ?? 0);
        return rect(y, 20, x, Number(holder?.getAttribute('data-w') ?? 80));
      },
    });
  });

  afterEach(async () => {
    await dom.happyDOM.close();
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    globals.clear();
  });

  test('scrolls a wide table horizontally to center an off-screen match', () => {
    chat.innerHTML = '<div data-message-id="m1"><div data-box data-box-width="400" data-box-height="200" style="overflow-x: auto; overflow-y: visible"><span data-x="900" data-w="80">needle</span></div></div>';
    const box = chat.querySelector<HTMLElement>('[data-box]');
    if (!box) throw new Error('Missing horizontal scroll box');
    defineBoxScroll(box, 400, 1600, 200, 200);
    const range = revealSearchMatchInMessage(chat, 'm1', 'needle');
    expect(range).not.toBeNull();
    expect(box.scrollLeft).toBe(740);
  });

  test('leaves horizontal scroll untouched when the match is already visible', () => {
    chat.innerHTML = '<div data-message-id="m1"><div data-box data-box-width="400" data-box-height="200" style="overflow-x: auto; overflow-y: visible"><span data-x="180" data-w="80">needle</span></div></div>';
    const box = chat.querySelector<HTMLElement>('[data-box]');
    if (!box) throw new Error('Missing horizontal scroll box');
    defineBoxScroll(box, 400, 1600, 200, 200);
    box.scrollLeft = 40;
    const text = box.querySelector('span')?.firstChild;
    if (!text) throw new Error('Missing text node');
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 6);
    scrollSearchRangeIntoView(chat, range);
    expect(box.scrollLeft).toBe(40);
  });

  test('scrolls both axes inside a 2D scroll container', () => {
    chat.innerHTML = '<div data-message-id="m1"><div data-box data-box-width="400" data-box-height="200" style="overflow-x: auto; overflow-y: auto"><span data-x="900" data-w="80" data-y="600">needle</span></div></div>';
    const box = chat.querySelector<HTMLElement>('[data-box]');
    if (!box) throw new Error('Missing 2D scroll box');
    defineBoxScroll(box, 400, 1600, 200, 1000);
    const found = revealSearchMatchInMessage(chat, 'm1', 'needle');
    expect(found).not.toBeNull();
    expect(box.scrollLeft).toBe(740);
    expect(box.scrollTop).toBe(510);
  });

  test('does not scroll an overflow-x hidden ancestor horizontally', () => {
    chat.innerHTML = '<div data-message-id="m1"><div data-box data-box-width="400" data-box-height="200" style="overflow-x: hidden; overflow-y: visible"><span data-x="900" data-w="80">needle</span></div></div>';
    const box = chat.querySelector<HTMLElement>('[data-box]');
    if (!box) throw new Error('Missing hidden box');
    defineBoxScroll(box, 400, 1200, 200, 200);
    revealSearchMatchInMessage(chat, 'm1', 'needle');
    expect(box.scrollLeft).toBe(0);
  });
});
