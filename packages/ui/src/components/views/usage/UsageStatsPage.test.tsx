import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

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
  CustomEvent: browser.CustomEvent,
  MouseEvent: browser.MouseEvent,
  KeyboardEvent: browser.KeyboardEvent,
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: (_callback: FrameRequestCallback): number => 0,
  cancelAnimationFrame: () => {},
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  descriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true });
}

const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');
const { TooltipProvider } = await import('@/components/ui/tooltip');
const { UsageStatsPage } = await import('./UsageStatsPage');
const { useUIStore } = await import('@/stores/useUIStore');

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  useUIStore.setState({ isUsageStatsPageOpen: false });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  host.remove();
});

afterAll(async () => {
  await browser.happyDOM.close();
  for (const [key, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

describe('the usage stats page wrapper', () => {
  test('renders nothing while the page is closed', async () => {
    await act(async () => {
      root.render(<I18nProvider><TooltipProvider><UsageStatsPage /></TooltipProvider></I18nProvider>);
    });
    expect(host.innerHTML).toBe('');
  });

  test('covers the chat area while the page is open', async () => {
    useUIStore.setState({ isUsageStatsPageOpen: true });
    await act(async () => {
      root.render(<I18nProvider><TooltipProvider><UsageStatsPage /></TooltipProvider></I18nProvider>);
    });
    const overlay = host.firstElementChild;
    expect(overlay?.className).toContain('absolute');
    expect(overlay?.className).toContain('inset-0');
    expect(overlay?.textContent).toContain('Today');
  });
});
