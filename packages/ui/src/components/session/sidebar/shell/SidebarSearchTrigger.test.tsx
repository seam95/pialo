import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { Window } from 'happy-dom';

const browser = new Window({ url: 'http://localhost' });
const descriptors = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  localStorage: browser.localStorage,
  Element: browser.Element,
  HTMLElement: browser.HTMLElement,
  Node: browser.Node,
  Event: browser.Event,
  MouseEvent: browser.MouseEvent,
  KeyboardEvent: browser.KeyboardEvent,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  descriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true });
}
const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');
const { SidebarSearchTrigger } = await import('./SidebarSearchTrigger');
const { useUIStore } = await import('@/stores/useUIStore');

let host: HTMLDivElement;
let root: Root;

const render = (node: React.ReactNode) => act(async () => root.render(<I18nProvider>{node}</I18nProvider>));

beforeEach(() => {
  useUIStore.setState({ isCommandPaletteOpen: false });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

afterAll(async () => {
  await browser.happyDOM.close();
  for (const [key, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

describe('SidebarSearchTrigger', () => {
  test('shows the search placeholder and shortcut, and opens the command palette', async () => {
    await render(<SidebarSearchTrigger />);
    const button = document.querySelector<HTMLButtonElement>('button');
    expect(button?.getAttribute('aria-label')).toBe('Search sessions');
    expect(button?.textContent).toContain('Search sessions...');
    expect(button?.querySelector('kbd')?.textContent).toBeTruthy();

    await act(async () => { button?.click(); });
    expect(useUIStore.getState().isCommandPaletteOpen).toBe(true);
  });
});
