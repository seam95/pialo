import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { useShownSessionSelection } from './useShownSessionSelection';

type Selection = { sessionId: string | null; directory: string | null };

const globals = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'] as const;
const originals = new Map<string, PropertyDescriptor | undefined>();
let root: Root;

beforeEach(() => {
  const dom = new Window({ url: 'http://selection.test' });
  const values = { window: dom, document: dom.document, IS_REACT_ACT_ENVIRONMENT: true };
  for (const name of globals) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: values[name] });
  }
  root = createRoot(document.createElement('div'));
});

afterEach(() => {
  act(() => root.unmount());
  for (const name of globals) {
    const original = originals.get(name);
    if (original) Object.defineProperty(globalThis, name, original);
    else Reflect.deleteProperty(globalThis, name);
  }
});

const renderShown = (steps: Selection[]): Selection[] => {
  const rendered: Selection[] = [];
  const Probe = ({ target }: { target: Selection }) => {
    const { sessionId, directory } = useShownSessionSelection(target);
    rendered.push({ sessionId, directory });
    return null;
  };
  for (const target of steps) {
    act(() => root.render(<Probe target={target} />));
  }
  return rendered;
};

const renderSelections = (steps: Selection[]): Array<string | null> =>
  renderShown(steps).map((selection) => selection.sessionId);

test('a session arriving from nothing renders at once', () => {
  const rendered = renderSelections([
    { sessionId: null, directory: null },
    { sessionId: 'ses_new', directory: '/repo' },
  ]);

  // The submitted draft's session replaces the empty selection in the same
  // commit; a lagging null here unmounted the whole chat column.
  expect(rendered.slice(1).every((sessionId) => sessionId === 'ses_new')).toBe(true);
});

test('switching between sessions still shows the previous one first', () => {
  const rendered = renderSelections([
    { sessionId: 'ses_a', directory: '/repo' },
    { sessionId: 'ses_b', directory: '/repo' },
  ]);

  expect(rendered).toEqual(['ses_a', 'ses_a', 'ses_b']);
});

test('a session moved to another directory renders there at once', () => {
  const rendered = renderShown([
    { sessionId: 'ses_a', directory: '/repo/worktree' },
    { sessionId: 'ses_a', directory: '/repo' },
  ]);

  // The move already emptied the old directory's store; a commit still naming
  // it had the chat read the session back into the directory it left.
  expect(rendered.slice(1).every((shown) => shown.sessionId === 'ses_a' && shown.directory === '/repo')).toBe(true);
});

test('a run of switches ends on the last target and never falls back', () => {
  const rendered = renderSelections([
    { sessionId: 'ses_a', directory: '/repo' },
    { sessionId: 'ses_b', directory: '/repo' },
    { sessionId: 'ses_c', directory: '/repo' },
  ]);

  expect(rendered.at(-1)).toBe('ses_c');
  const lastIndexA = rendered.lastIndexOf('ses_a');
  const lastIndexC = rendered.lastIndexOf('ses_c');
  expect(lastIndexC).toBeGreaterThan(lastIndexA);
});

test('clearing the selection never commits a stale session', () => {
  const rendered = renderSelections([
    { sessionId: 'ses_a', directory: '/repo' },
    { sessionId: null, directory: null },
  ]);

  expect(rendered.at(-1)).toBeNull();
});

test('clearing after a starved switch never flashes back to the previous stale session', async () => {
  const originalSetTimeout = globalThis.setTimeout;
  const scheduledDelays: number[] = [];
  const callbacks: Array<() => void> = [];
  globalThis.setTimeout = ((cb: (...args: unknown[]) => void, delay?: number) => {
    scheduledDelays.push(delay ?? 0);
    callbacks.push(() => cb());
    return 1 as unknown as ReturnType<typeof setTimeout>;
  }) as unknown as typeof setTimeout;

  try {
    const seen: Array<string | null> = [];
    const Probe = ({ target }: { target: Selection }) => {
      const shown = useShownSessionSelection(target);
      seen.push(shown.sessionId);
      return null;
    };

    act(() => root.render(<Probe target={{ sessionId: 'ses_a', directory: '/repo' }} />));
    expect(seen.at(-1)).toBe('ses_a');

    // Render B, simulate starved >300ms timer firing before deferred value catches up.
    act(() => root.render(<Probe target={{ sessionId: 'ses_b', directory: '/repo' }} />));
    for (const cb of callbacks.splice(0)) {
      act(() => cb());
    }
    expect(seen.at(-1)).toBe('ses_b');

    scheduledDelays.length = 0;
    // Clear selection to null (New Session); should not schedule a 300ms timer and must end at null without reverting to ses_a.
    act(() => root.render(<Probe target={{ sessionId: null, directory: null }} />));
    expect(scheduledDelays).toEqual([]);
    expect(seen).not.toContain(undefined);
    expect(seen.at(-1)).toBeNull();
  } finally {
    globalThis.setTimeout = originalSetTimeout;
  }
});
