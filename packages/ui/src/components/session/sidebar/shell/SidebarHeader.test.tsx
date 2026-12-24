import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { Window } from 'happy-dom';

// React reads the DOM once when react-dom loads (input-event support among it),
// so the globals go in before react-dom and the components that import it.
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
const { SidebarHeader } = await import('./SidebarHeader');
const { useSessionDisplayStore } = await import('@/stores/useSessionDisplayStore');
const { closeSectionsManager, useSidebarSectionsUiStore } = await import('../sections/sectionActions');

type HeaderProps = React.ComponentProps<typeof SidebarHeader>;

const baseProps: HeaderProps = {
  hideDirectoryControls: false,
  headerActionIconClass: 'h-4.5 w-4.5',
  headerActionButtonClass: 'inline-flex h-6 w-6',
  collapseAll: () => undefined,
  expandAll: () => undefined,
};

let host: HTMLDivElement;
let root: Root;

const render = (node: React.ReactNode) => act(async () => root.render(<I18nProvider><TooltipProvider>{node}</TooltipProvider></I18nProvider>));
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((item) => item.textContent?.trim());

beforeEach(() => {
  closeSectionsManager();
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

describe('SidebarHeader', () => {
  test('Customize sections opens the manager in one click', async () => {
    await render(<SidebarHeader {...baseProps} />);
    const customize = document.querySelector<HTMLButtonElement>('[aria-label="Customize sections"]');
    await act(async () => { customize?.click(); });
    expect(useSidebarSectionsUiStore.getState().managerOpen).toBe(true);
    closeSectionsManager();

  });

  test('the display menu holds the list controls, without the pages or Customize sections', async () => {
    await render(<SidebarHeader {...baseProps} />);
    const trigger = document.querySelector<HTMLButtonElement>('[aria-label="Display mode"]');
    await act(async () => { trigger?.click(); });
    const items = menuItems();
    expect(items[0]).toBe('Select sessions');
    expect(items).toContain('Show session time');
    expect(items).toContain('Collapse all');
    expect(items).toContain('Mark all as read');
    for (const page of ['Issues and PRs', 'Scheduled tasks', 'Archive', 'Stats', 'Overview']) expect(items).not.toContain(page);
    expect(items.some((item) => item?.startsWith('Customize sections'))).toBe(false);
  });

  test('Show session time toggles the sidebar display store preference', async () => {
    const previous = useSessionDisplayStore.getState().showSessionTime;
    useSessionDisplayStore.getState().setShowSessionTime(true);
    try {
      await render(<SidebarHeader {...baseProps} />);
      const trigger = document.querySelector<HTMLButtonElement>('[aria-label="Display mode"]');
      await act(async () => { trigger?.click(); });
      const toggle = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
        .find((item) => item.textContent?.trim() === 'Show session time');
      expect(toggle).toBeTruthy();
      await act(async () => { toggle?.click(); });
      expect(useSessionDisplayStore.getState().showSessionTime).toBe(false);
      await act(async () => { toggle?.click(); });
      expect(useSessionDisplayStore.getState().showSessionTime).toBe(true);
    } finally {
      useSessionDisplayStore.getState().setShowSessionTime(previous);
    }
  });

  test('Group sessions in worktrees defaults off and toggles the sidebar display store preference', async () => {
    const previous = useSessionDisplayStore.getState().groupWorktreeSessions;
    expect(useSessionDisplayStore.getInitialState().groupWorktreeSessions).toBe(false);
    useSessionDisplayStore.getState().setGroupWorktreeSessions(false);
    try {
      await render(<SidebarHeader {...baseProps} />);
      const trigger = document.querySelector<HTMLButtonElement>('[aria-label="Display mode"]');
      await act(async () => { trigger?.click(); });
      const toggle = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
        .find((item) => item.textContent?.trim() === 'Group sessions in worktrees');
      expect(toggle).toBeTruthy();
      await act(async () => { toggle?.click(); });
      expect(useSessionDisplayStore.getState().groupWorktreeSessions).toBe(true);
      await act(async () => { toggle?.click(); });
      expect(useSessionDisplayStore.getState().groupWorktreeSessions).toBe(false);
    } finally {
      useSessionDisplayStore.getState().setGroupWorktreeSessions(previous);
    }
  });

  test('the compact header has no search field', async () => {
    await render(<SidebarHeader {...baseProps} hideDirectoryControls />);
    expect(document.querySelectorAll('input')).toHaveLength(0);
  });

  test('with a titlebar slot the controls move there and the header keeps no row of its own', async () => {
    const slot = document.createElement('div');
    document.body.append(slot);
    await render(<SidebarHeader {...baseProps} listControlsSlot={slot} />);
    expect(host.querySelectorAll('button')).toHaveLength(0);
    expect([...slot.querySelectorAll('button')].map((button) => button.getAttribute('aria-label')))
      .toEqual(['Customize sections', 'Display mode']);
    slot.remove();
  });
});
