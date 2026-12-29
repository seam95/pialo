import React, { act } from 'react';
import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { I18nProvider } from '@/lib/i18n';
import { SessionSidebarFolderItem } from './SessionSidebarFolderItem';

test('keys on a folder action button do not toggle the folder', async () => {
  const dom = new Window({ url: 'http://localhost' });
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    window: dom, document: dom.document, navigator: dom.navigator,
    Node: dom.Node, Element: dom.Element, HTMLElement: dom.HTMLElement,
    KeyboardEvent: dom.KeyboardEvent, MouseEvent: dom.MouseEvent,
    MutationObserver: dom.MutationObserver, ResizeObserver: dom.ResizeObserver,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom), IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const { createRoot } = await import('react-dom/client');
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  let toggles = 0;
  try {
    await act(async () => root.render(
      <I18nProvider><SessionSidebarFolderItem
        folder={{ id: 'folder', name: 'Folder', createdAt: 1, sessionIds: [] }}
        sessions={[]} activityNodes={[]}
        isCollapsed={false} alwaysShowActions
        onToggle={() => { toggles += 1; }}
        onRename={() => undefined}
        onDelete={() => undefined}
        onNewSession={() => undefined}
      /></I18nProvider>,
    ));
    const rename = container.querySelector<HTMLButtonElement>('button[aria-label="Rename folder Folder"]');
    expect(rename).not.toBeNull();
    await act(async () => {
      rename?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    expect(toggles).toBe(0);
    const row = container.querySelector<HTMLElement>('[role="button"][aria-label="Collapse folder Folder"]');
    expect(row).not.toBeNull();
    await act(async () => {
      row?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    expect(toggles).toBe(1);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    await dom.happyDOM.abort();
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});
