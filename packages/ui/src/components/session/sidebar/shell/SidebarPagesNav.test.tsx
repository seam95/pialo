import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { Window } from 'happy-dom';

// React reads the DOM once when react-dom loads, so the globals go in before
// react-dom and the components that import it.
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
  InputEvent: browser.InputEvent,
  KeyboardEvent: browser.KeyboardEvent,
  ResizeObserver: browser.ResizeObserver,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
  cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  descriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true });
}
const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');
const { TooltipProvider } = await import('@/components/ui/tooltip');
const { SidebarPagesNav } = await import('./SidebarPagesNav');
const { useUIStore } = await import('@/stores/useUIStore');

let host: HTMLDivElement;
let root: Root;

const render = (node: React.ReactNode) => act(async () => root.render(<I18nProvider><TooltipProvider>{node}</TooltipProvider></I18nProvider>));
const pageLabels = () => [...document.querySelectorAll('[data-sidebar-page]')].map((item) => item.textContent?.trim());
const pageButton = (id: string) => document.querySelector<HTMLButtonElement>(`[data-sidebar-page="${id}"]`);

beforeEach(() => {
  useUIStore.setState({ isArchivePageOpen: false, isScheduledTasksDialogOpen: false });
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

describe('SidebarPagesNav', () => {
  test('a row opens its page, and pressing the open row closes it again', async () => {
    await render(<SidebarPagesNav />);
    expect(pageLabels()).toEqual(['Archive', 'Scheduled tasks', 'Stats']);

    await act(async () => { pageButton('archive')?.click(); });
    expect(useUIStore.getState().isArchivePageOpen).toBe(true);
    await act(async () => { pageButton('archive')?.click(); });
    expect(useUIStore.getState().isArchivePageOpen).toBe(false);

    await act(async () => { pageButton('scheduledTasks')?.click(); });
    expect(useUIStore.getState().isScheduledTasksDialogOpen).toBe(true);
    expect(useUIStore.getState().isArchivePageOpen).toBe(false);
    await act(async () => { pageButton('scheduledTasks')?.click(); });
    expect(useUIStore.getState().isScheduledTasksDialogOpen).toBe(false);
  });

  test('the stats row opens alone and closes on a second press', async () => {
    await render(<SidebarPagesNav />);
    await act(async () => { pageButton('archive')?.click(); });
    await act(async () => { pageButton('scheduledTasks')?.click(); });
    await act(async () => { pageButton('usageStats')?.click(); });
    expect(useUIStore.getState().isUsageStatsPageOpen).toBe(true);
    expect(useUIStore.getState().isArchivePageOpen).toBe(false);
    expect(useUIStore.getState().isScheduledTasksDialogOpen).toBe(false);
    expect(pageButton('usageStats')?.getAttribute('aria-current')).toBe('page');

    await act(async () => { pageButton('usageStats')?.click(); });
    expect(useUIStore.getState().isUsageStatsPageOpen).toBe(false);
  });

  test('the open page is marked, and a closed one is not', async () => {
    await render(<SidebarPagesNav />);
    expect(pageButton('archive')?.getAttribute('aria-current')).toBeNull();
    expect(pageButton('archive')?.querySelector('[data-surface-accent="number"]')).not.toBeNull();
    expect(pageButton('scheduledTasks')?.querySelector('[data-surface-accent="keyword"]')).not.toBeNull();
    expect(pageButton('usageStats')?.querySelector('[data-surface-accent="type"]')).not.toBeNull();

    await act(async () => { useUIStore.setState({ isArchivePageOpen: true }); });
    expect(pageButton('archive')?.getAttribute('aria-current')).toBe('page');
    expect(pageButton('archive')?.getAttribute('data-accent-active')).toBe('true');
    expect(pageButton('scheduledTasks')?.getAttribute('aria-current')).toBeNull();
    expect(pageButton('scheduledTasks')?.getAttribute('data-accent-active')).toBeNull();
  });
});
