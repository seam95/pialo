import { afterEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { resolveShadowSelectionRange } from '../shadowSelection';

let dom: Window | null = null;
let prevDocument: PropertyDescriptor | undefined;
let prevWindow: PropertyDescriptor | undefined;

afterEach(() => {
  if (prevDocument) Object.defineProperty(globalThis, 'document', prevDocument);
  else Reflect.deleteProperty(globalThis, 'document');
  if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow);
  else Reflect.deleteProperty(globalThis, 'window');
  prevDocument = undefined;
  prevWindow = undefined;
  dom?.close();
  dom = null;
});

describe('resolveShadowSelectionRange', () => {
  test('falls back to getComposedRanges when shadowRoot.getSelection is unavailable', () => {
    dom = new Window({ url: 'http://localhost' });
    prevDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
    prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: dom });
    Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: dom.document });

    const container = document.createElement('div');
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'open' });
    const text = document.createTextNode('added diff line');
    shadow.appendChild(text);
    container.appendChild(host);
    document.body.appendChild(container);

    const staticRange = {
      startContainer: text,
      startOffset: 0,
      endContainer: text,
      endOffset: 5,
      collapsed: false,
    };
    const fakeSelection = {
      getComposedRanges: () => [staticRange],
    };
    Object.defineProperty(shadow, 'getSelection', { value: undefined, configurable: true });
    Object.defineProperty(document, 'getSelection', { value: () => fakeSelection, configurable: true });

    const hostRange = document.createRange();
    hostRange.setStart(container, 0);
    hostRange.setEnd(container, 1);

    const resolved = resolveShadowSelectionRange(hostRange, 'added');
    expect(resolved?.startContainer).toBe(text);
    expect(resolved?.startOffset).toBe(0);
    expect(resolved?.endOffset).toBe(5);
  });
});
