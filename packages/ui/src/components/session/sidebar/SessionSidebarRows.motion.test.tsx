import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Window } from 'happy-dom';
import { SessionSidebarRows } from './SessionSidebarRows';
import type { SessionSidebarRow, SessionSidebarRowModel } from './sessionSidebarRowModel';

const GLOBAL_NAMES = [
  'window',
  'document',
  'navigator',
  'Node',
  'Element',
  'HTMLElement',
  'DOMRect',
  'ResizeObserver',
  'MutationObserver',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

const makeModel = (expanded: boolean, count: number): SessionSidebarRowModel => {
  const header: SessionSidebarRow = {
    kind: 'caption',
    key: 'caption:projects',
    caption: 'projects',
    collapsed: !expanded,
    estimateSize: 30,
  };
  const items: SessionSidebarRow[] = expanded
    ? Array.from({ length: count }, (_, index) => ({
      kind: 'empty',
      key: `item:${index}`,
      emptyKind: 'sidebar',
      estimateSize: 30,
    }))
    : [];
  const trailing: SessionSidebarRow[] = Array.from({ length: 40 }, (_, index) => ({
    kind: 'empty',
    key: `tail:${index}`,
    emptyKind: 'sidebar',
    estimateSize: 30,
  }));
  const rows = [header, ...items, ...trailing];
  return {
    rows,
    selectionEntries: [],
    selectionDescendantIds: [],
    rowIndexByKey: new Map(rows.map((row, index) => [row.key, index])),
    stickyHeaders: [],
    folderDropTargets: [],
    folderAuthorityByOwner: new Map(),
    sessionById: new Map(),
    folderOwnerKeyBySessionId: new Map(),
    selectionWorks: [],
  };
};

describe('SessionSidebarRows disclosure motion', () => {
  let win: Window;
  let globals: Map<string, PropertyDescriptor | undefined>;
  let root: Root;
  let host: HTMLDivElement;
  let scroller: HTMLDivElement;
  let animatedKeys: string[];

  beforeEach(() => {
    win = new Window({ url: 'http://localhost' });
    globals = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    const values = {
      window: win,
      document: win.document,
      navigator: win.navigator,
      Node: win.Node,
      Element: win.Element,
      HTMLElement: win.HTMLElement,
      DOMRect: win.DOMRect,
      ResizeObserver: win.ResizeObserver,
      MutationObserver: win.MutationObserver,
      getComputedStyle: win.getComputedStyle.bind(win),
      requestAnimationFrame: win.requestAnimationFrame.bind(win),
      cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [name, value] of Object.entries(values)) {
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }
    animatedKeys = [];
    Object.defineProperty(win, 'matchMedia', {
      configurable: true,
      value: () => ({
        matches: false,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }),
    });
    Object.defineProperty(win.HTMLElement.prototype, 'animate', {
      configurable: true,
      writable: true,
      value(this: HTMLElement) {
        animatedKeys.push(this.dataset.sidebarRowKey ?? '');
        return {
          finished: Promise.resolve(),
          cancel: () => undefined,
        };
      },
    });
    scroller = document.createElement('div');
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 180 });
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 6000 });
    Object.defineProperty(scroller, 'scrollTop', { configurable: true, writable: true, value: 0 });
    scroller.getBoundingClientRect = () => new DOMRect(0, 0, 280, 180);
    Object.defineProperty(win.HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (this === scroller) return 180;
        if (this.hasAttribute('data-sidebar-row-key')) return 30;
        return 0;
      },
    });
    Object.defineProperty(win.HTMLElement.prototype, 'getBoundingClientRect', {
      configurable: true,
      value(this: HTMLElement) {
        if (this === scroller) return new DOMRect(0, 0, 280, 180);
        if (this.hasAttribute('data-sidebar-row-key')) return new DOMRect(0, 0, 280, 30);
        return new DOMRect(0, 0, 0, 0);
      },
    });
    host = document.createElement('div');
    scroller.appendChild(host);
    document.body.appendChild(scroller);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    scroller.remove();
    await win.happyDOM.close();
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  test('bounds disclosure reveal animations to rows near the viewport instead of every expanded row', async () => {
    const noop = () => undefined;
    const pinned = new Set<number>();
    const renderRow = (row: SessionSidebarRow) => <div>{row.key}</div>;

    await act(async () => {
      root.render(
        <SessionSidebarRows
          model={makeModel(false, 120)}
          scrollElement={scroller}
          pinnedRowIndexes={pinned}
          renderRow={renderRow}
          onFirstVisibleIndexChange={noop}
        />,
      );
    });
    animatedKeys.length = 0;

    await act(async () => {
      root.render(
        <SessionSidebarRows
          model={makeModel(true, 120)}
          scrollElement={scroller}
          pinnedRowIndexes={pinned}
          renderRow={renderRow}
          onFirstVisibleIndexChange={noop}
        />,
      );
    });

    const animatedItemKeys = animatedKeys.filter((key) => key.startsWith('item:'));
    expect(animatedItemKeys.length).toBeGreaterThan(0);
    expect(animatedItemKeys.length).toBeLessThan(30);
    expect(animatedKeys.some((key) => key === 'item:119')).toBe(false);
  });
});
