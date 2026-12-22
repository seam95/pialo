import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Session } from '@/lib/pi/model';
import { I18nProvider } from '@/lib/i18n';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { ChildStoreManager } from '@/sync/child-store';
import { SessionMessageLoader } from '@/sync/session-message-loader';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { SyncContext, SyncRuntimeContext, type SyncRuntime } from '@/sync/sync-runtime-context';
import { SubagentsPanel } from './SubagentsPanel';

const GLOBAL_NAMES = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'Element',
  'Node',
  'SVGElement',
  'Event',
  'ResizeObserver',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

const makeSession = (id: string, parentID?: string): Session => ({
  id,
  projectID: 'project',
  directory: '/project',
  title: `Session ${id}`,
  time: { created: 1, updated: 1 },
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  parentID,
});

describe('SubagentsPanel virtualized scrollMargin', () => {
  let dom: Window;
  let host: HTMLDivElement;
  let root: Root | null;
  let globals: Map<string, PropertyDescriptor | undefined>;
  let observers: Array<{ callback: ResizeObserverCallback; targets: Element[]; instance: ResizeObserver }>;
  let rafQueue: FrameRequestCallback[];
  let previousSessionId: string | null;
  let previousGlobalState: ReturnType<typeof useGlobalSessionsStore.getState>;

  beforeEach(() => {
    dom = new Window({ url: 'http://subagents-panel.test' });
    observers = [];
    rafQueue = [];

    class MockResizeObserver implements ResizeObserver {
      readonly entry: { callback: ResizeObserverCallback; targets: Element[]; instance: ResizeObserver };
      constructor(callback: ResizeObserverCallback) {
        this.entry = { callback, targets: [], instance: this };
        observers.push(this.entry);
      }
      observe(target: Element) {
        this.entry.targets.push(target);
      }
      unobserve(target: Element) {
        this.entry.targets = this.entry.targets.filter((item) => item !== target);
      }
      disconnect() {
        this.entry.targets = [];
      }
    }

    globals = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    const values = {
      window: dom,
      document: dom.document,
      navigator: dom.navigator,
      HTMLElement: dom.HTMLElement,
      Element: dom.Element,
      Node: dom.Node,
      SVGElement: dom.SVGElement,
      Event: dom.Event,
      ResizeObserver: MockResizeObserver,
      getComputedStyle: dom.getComputedStyle.bind(dom),
      requestAnimationFrame: (callback: FrameRequestCallback) => {
        rafQueue.push(callback);
        return rafQueue.length;
      },
      cancelAnimationFrame: () => undefined,
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [name, value] of Object.entries(values)) {
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }
    host = document.createElement('div');
    document.body.append(host);
    root = null;
    previousSessionId = useSessionUIStore.getState().currentSessionId;
    previousGlobalState = useGlobalSessionsStore.getState();
    useGlobalSessionsStore.getState().applySnapshot([], []);
    useSessionUIStore.setState({ currentSessionId: 'root' });
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
    }
    useSessionUIStore.setState({ currentSessionId: previousSessionId });
    useGlobalSessionsStore.getState().applySnapshot(
      previousGlobalState.activeSessions,
      previousGlobalState.archivedSessions,
    );
    await dom.happyDOM.close();
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  test('recomputes virtual list scrollMargin when header resizes without unmounting the list', async () => {
    const childStores = new ChildStoreManager();
    const dirStore = childStores.ensureChild('/project', { bootstrap: false });
    const children = Array.from({ length: 30 }, (_, index) => makeSession(`child-${index}`, 'root'));
    dirStore.setState((state) => ({ ...state, session: [makeSession('root'), ...children] }));
    const runtime: SyncRuntime = {
      childStores,
      messageLoader: new SessionMessageLoader(childStores, {
        sdk: { getSessionMessages: async () => ({ items: [], cursor: {} }) },
        runtimeKey: 'test-runtime',
      }),
      runtimeKey: 'test-runtime',
      sdk: {},
      currentDirectory: { get: () => '/project', subscribe: () => () => undefined },
    };

    let listTopOffset = 40;
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function rect() {
      if (this.style.position === 'relative' && this.querySelector('[data-index]')) {
        // SAFETY: returning a DOMRect created from the test Window matches the HTMLElement prototype contract.
        return new dom.DOMRect(0, listTopOffset, 320, 1680) as never;
      }
      if (this.classList.contains('overlay-scrollbar-target')) {
        // SAFETY: returning a DOMRect created from the test Window matches the HTMLElement prototype contract.
        return new dom.DOMRect(0, 0, 320, 200) as never;
      }
      if (this.hasAttribute('data-index')) {
        // SAFETY: returning a DOMRect created from the test Window matches the HTMLElement prototype contract.
        return new dom.DOMRect(0, 0, 320, 56) as never;
      }
      return originalRect.call(this);
    };
    const originalOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get() {
        if (this.classList.contains('overlay-scrollbar-target')) return 200;
        if (this.hasAttribute('data-index')) return 56;
        return 0;
      },
    });
    const originalClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get() {
        if (this.classList.contains('overlay-scrollbar-target')) return 200;
        if (this.hasAttribute('data-index')) return 56;
        return 0;
      },
    });

    try {
      root = createRoot(host);
      await act(async () => {
        root?.render(
          React.createElement(
            I18nProvider,
            null,
            React.createElement(
              SyncRuntimeContext.Provider,
              { value: runtime },
              React.createElement(
                SyncContext.Provider,
                { value: { ...runtime, directory: '/project' } },
                React.createElement(SubagentsPanel, { directory: '/project' }),
              ),
            ),
          ),
        );
      });

      const listContainer = host.querySelector<HTMLDivElement>('div[style*="position: relative"]');
      expect(listContainer).not.toBeNull();
      const firstRowBefore = listContainer?.querySelector<HTMLDivElement>('[data-index="0"]');
      expect(firstRowBefore?.style.transform).toBe('translateY(0px)');

      const flushRaf = async () => {
        await act(async () => {
          const pending = rafQueue.splice(0, rafQueue.length);
          for (const callback of pending) callback(16);
        });
      };
      await flushRaf();
      const scrollEl = listContainer?.closest<HTMLElement>('.overlay-scrollbar-target') ?? null;
      expect(scrollEl !== null).toBe(true);
      if (scrollEl) {
        Object.defineProperty(scrollEl, 'scrollTop', { configurable: true, writable: true, value: 900 });
        await act(async () => {
          scrollEl.dispatchEvent(new dom.Event('scroll'));
        });
        await flushRaf();
      }
      const renderedIndexesBefore = Array.from(listContainer?.querySelectorAll('[data-index]') ?? [])
        .map((node) => node.getAttribute('data-index'));
      expect(renderedIndexesBefore).not.toContain('0');

      const headerEl = listContainer?.previousElementSibling ?? null;
      expect(headerEl !== null).toBe(true);
      const headerObservers = observers.filter((entry) => headerEl !== null && entry.targets.includes(headerEl));
      expect(headerObservers.length).toBeGreaterThan(0);

      listTopOffset = 0;
      await act(async () => {
        for (const observer of headerObservers) {
          observer.callback([], observer.instance);
        }
      });
      await flushRaf();

      const listContainerAfter = host.querySelector<HTMLDivElement>('div[style*="position: relative"]');
      expect(listContainerAfter === listContainer).toBe(true);
      const renderedIndexesAfter = Array.from(listContainer?.querySelectorAll('[data-index]') ?? [])
        .map((node) => node.getAttribute('data-index'));
      expect(renderedIndexesAfter).toContain('0');
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalRect;
      if (originalOffsetHeight) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', originalOffsetHeight);
      else Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight');
      if (originalClientHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalClientHeight);
      else Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
    }
  });
});
