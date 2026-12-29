import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

let dom: Window;
const globals = new Map<string, PropertyDescriptor | undefined>();

beforeEach(() => {
  dom = new Window({ url: 'http://localhost/' });
  const values = {
    window: dom,
    document: dom.document,
    HTMLMetaElement: dom.HTMLMetaElement,
    localStorage: dom.localStorage,
  };
  for (const [name, value] of Object.entries(values)) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
});

afterEach(async () => {
  for (const [name, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  globals.clear();
  await dom.happyDOM.abort();
  dom.close();
});

test('applyMobileKeyboardMode keeps pinch-to-zoom enabled for both modes', async () => {
  const { applyMobileKeyboardMode } = await import('./mobileKeyboardMode');
  const meta = document.createElement('meta');
  meta.setAttribute('name', 'viewport');
  meta.setAttribute('content', 'width=device-width, initial-scale=1.0, viewport-fit=cover');
  document.head.appendChild(meta);

  applyMobileKeyboardMode('resize-content');
  const resizeContent = meta.getAttribute('content') ?? '';
  expect(resizeContent).toContain('interactive-widget=resizes-content');
  expect(resizeContent).not.toContain('user-scalable=no');
  expect(resizeContent).not.toContain('maximum-scale=1.0');

  applyMobileKeyboardMode('native');
  const nativeContent = meta.getAttribute('content') ?? '';
  expect(nativeContent).not.toContain('interactive-widget=');
  expect(nativeContent).not.toContain('user-scalable=no');
  expect(nativeContent).not.toContain('maximum-scale=1.0');
});
