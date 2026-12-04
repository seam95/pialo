import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { SessionTodoItem, SessionTodosSnapshot } from '@pialo/contracts';

import { PresenceContext } from '@/components/chat/work-status/presenceContext';
import { I18nProvider } from '@/lib/i18n';
import { useSessionTodosStore, type SessionTodosApi } from '@/stores/useSessionTodosStore';
import { useUIStore } from '@/stores/useUIStore';
import { useSessionUIStore } from '@/sync/session-ui-store';

import { WorkStatusTasksSection } from './WorkStatusTasksSection';

const scope = { sessionId: 'ses_a', directory: '/project' };

const item = (content: string, status: SessionTodoItem['status'], activeForm: string): SessionTodoItem => ({ content, status, activeForm });

const snapshot = (todos: SessionTodoItem[], revision = 1): SessionTodosSnapshot => ({ revision, todos });

const openList = (): SessionTodosSnapshot => snapshot([
  item('Ship it', 'pending', 'Shipping it'),
  item('Write parser', 'in_progress', 'Writing parser'),
  item('Add tests', 'completed', 'Adding tests'),
]);

interface Harness {
  host: HTMLDivElement;
  root: Root | null;
  dom: Window;
  globals: Map<string, PropertyDescriptor | undefined>;
  reports: Array<[string, boolean]>;
  reads: number;
}

const GLOBAL_NAMES = ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'IS_REACT_ACT_ENVIRONMENT'] as const;

const createHarness = (): Harness => {
  const dom = new Window({ url: 'http://tasks.test' });
  const globals = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const values = {
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    HTMLElement: dom.HTMLElement,
    HTMLInputElement: dom.HTMLInputElement,
    Element: dom.Element,
    Node: dom.Node,
    Event: dom.Event,
    KeyboardEvent: dom.KeyboardEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [name, value] of Object.entries(values)) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const host = document.createElement('div');
  document.body.append(host);
  return { host, root: null, dom, globals, reports: [], reads: 0 };
};

describe('WorkStatusTasksSection', () => {
  let harness: Harness;
  let previousExpanded: ReturnType<typeof useUIStore.getState>['workStatusExpandedSections'];
  let previousPendingDraftSends: ReturnType<typeof useSessionUIStore.getState>['pendingDraftSends'];
  let responses: Array<{ snapshot: SessionTodosSnapshot } | { error: string }>;
  let api: SessionTodosApi;

  beforeEach(() => {
    harness = createHarness();
    previousExpanded = useUIStore.getState().workStatusExpandedSections;
    previousPendingDraftSends = useSessionUIStore.getState().pendingDraftSends;
    responses = [];
    api = {
      getSessionTodos: async () => {
        harness.reads += 1;
        const next = responses.shift();
        if (!next) throw new Error('no response queued');
        if ('error' in next) throw new Error(next.error);
        return next.snapshot;
      },
      subscribeSessionTodosChanged: () => () => undefined,
      subscribeSessionDeleted: () => () => undefined,
      subscribeStatus: () => () => undefined,
    };
    useSessionTodosStore.getState().resetForTests(api);
  });

  afterEach(async () => {
    if (harness.root) await act(async () => harness.root?.unmount());
    await act(async () => useUIStore.setState({ workStatusExpandedSections: previousExpanded }));
    await act(async () => useSessionUIStore.setState({ pendingDraftSends: previousPendingDraftSends }));
    useSessionTodosStore.getState().resetForTests(null);
    await harness.dom.happyDOM.close();
    for (const [name, descriptor] of harness.globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  const render = async (): Promise<void> => {
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(harness.host);
    harness.root = root;
    await act(async () => {
      root.render(
        <I18nProvider>
          <PresenceContext.Provider value={(id, present) => { harness.reports.push([id, present]); }}>
            <WorkStatusTasksSection sessionId={scope.sessionId} directory={scope.directory} />
          </PresenceContext.Provider>
        </I18nProvider>,
      );
    });
    await act(async () => { await Promise.resolve(); });
  };

  const setExpanded = async (expanded: boolean): Promise<void> => {
    await act(async () => useUIStore.setState({ workStatusExpandedSections: { tasks: expanded } }));
  };

  test('an empty list renders nothing and reports no presence', async () => {
    responses.push({ snapshot: snapshot([]) });
    await render();

    expect(harness.host.querySelector('section')).toBeNull();
    expect(harness.reports.at(-1)).toEqual(['tasks', false]);
  });

  test('lists items in submission order with progress and the active form', async () => {
    responses.push({ snapshot: openList() });
    await setExpanded(true);
    await render();

    const text = harness.host.textContent ?? '';
    expect(text).toContain('1/3');
    expect(text.indexOf('Ship it')).toBeLessThan(text.indexOf('Writing parser'));
    expect(text.indexOf('Writing parser')).toBeLessThan(text.indexOf('Add tests'));
    expect(harness.reports.at(-1)).toEqual(['tasks', true]);
    expect(harness.host.querySelector('input')).toBeNull();
    expect(harness.host.querySelector('button[aria-label^="Remove"]')).toBeNull();
    expect(text).not.toContain('Loose');
  });

  test('the item in progress is marked as the current step and fills the meter by completed over total', async () => {
    responses.push({ snapshot: openList() });
    await setExpanded(true);
    await render();

    const current = harness.host.querySelectorAll('[aria-current="step"]');
    expect(current).toHaveLength(1);
    expect(current[0]?.textContent).toContain('Writing parser');

    const fills = harness.host.querySelectorAll<HTMLElement>('[style*="width"]');
    expect(fills).toHaveLength(1);
    expect(Number.parseFloat(fills[0].style.width)).toBeCloseTo(100 / 3, 3);
  });

  test('completed items are struck through', async () => {
    responses.push({ snapshot: openList() });
    await setExpanded(true);
    await render();

    const struck = [...harness.host.querySelectorAll('span.line-through')].find((element) => element.textContent === 'Add tests');
    expect(struck === undefined).toBe(false);
    expect(harness.host.querySelectorAll('span.line-through')).toHaveLength(1);
  });

  test('defaults to expanded when stored expansion state is unset', async () => {
    responses.push({ snapshot: openList() });
    await act(async () => useUIStore.setState({ workStatusExpandedSections: {} }));
    await render();

    const toggle = harness.host.querySelector<HTMLButtonElement>('button[aria-expanded]');
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    expect(harness.host.textContent).toContain('Ship it');
    expect(harness.host.textContent).toContain('Writing parser');
    expect(harness.host.textContent).toContain('Add tests');
  });

  test('collapsed content names the item in progress by its active form', async () => {
    responses.push({ snapshot: openList() });
    await setExpanded(false);
    await render();

    const text = harness.host.textContent ?? '';
    expect(text).toContain('Writing parser');
    expect(text).not.toContain('Ship it');
  });

  test('a session still being created is not read and is read once it exists', async () => {
    await act(async () => useSessionUIStore.setState({
      pendingDraftSends: new Map([[scope.sessionId, { draftId: 1, sessionCreated: false }]]),
    }));
    responses.push({ snapshot: snapshot([]) });
    await render();

    expect(harness.reads).toBe(0);
    expect(harness.reports.at(-1)).toEqual(['tasks', false]);

    await act(async () => {
      useSessionUIStore.setState({
        pendingDraftSends: new Map([[scope.sessionId, { draftId: 1, sessionCreated: true }]]),
      });
    });
    await act(async () => { await Promise.resolve(); });

    expect(harness.reads).toBe(1);
    expect(harness.host.querySelector('section')).toBeNull();
  });

  test('a failed load reports presence and shows a retry that reads again', async () => {
    responses.push({ error: 'the session could not be read' }, { snapshot: openList() });
    await setExpanded(true);
    await render();

    expect(harness.host.textContent).toContain('The session todos could not be loaded.');
    expect(harness.reports.at(-1)).toEqual(['tasks', true]);
    const retry = [...harness.host.querySelectorAll('button')].find((button) => button.textContent?.includes('Try again'));
    if (!retry) throw new Error('the retry button did not render');
    await act(async () => retry.click());
    await act(async () => { await Promise.resolve(); });

    expect(harness.host.textContent).toContain('Writing parser');
    expect(harness.reads).toBe(2);
  });
});
