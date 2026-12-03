import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import type { SessionStats } from '@pialo/contracts';

import { piClient } from '@/lib/pi/client';
import { useConfigStore } from '@/stores/useConfigStore';
import { SyncProvider } from '@/sync/sync-context';

const DIRECTORY = '/repo/app';
const GLOBAL_NAMES = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'Element',
  'Node',
  'Event',
  'CustomEvent',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

const statsOf = (sessionId: string, totalMessages: number): SessionStats => ({
  sessionId,
  totalMessages,
  tokens: { input: 10, output: 5, cacheRead: 20, cacheWrite: 1, reasoning: 2, total: 36 },
  cost: 0.25,
  contextUsage: { tokens: 36, contextWindow: 200_000, percent: 0.018 },
});

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

let host: HTMLDivElement;
let root: Root | null;
let dom: Window;
let globals: Map<string, PropertyDescriptor | undefined>;
let spies: Array<{ mockRestore: () => void }>;
let useSessionStats: typeof import('./useSessionStats')['useSessionStats'];

const Probe: React.FC<{ sessionId: string | null; directory: string | null }> = ({ sessionId, directory }) => {
  const { stats, loading, error } = useSessionStats(sessionId, directory);
  if (loading) return <span>loading</span>;
  if (error) return <span>{`error:${error}`}</span>;
  if (!stats) return <span>idle</span>;
  return <span>{`stats:${stats.totalMessages}:${stats.tokens.reasoning ?? '-'}`}</span>;
};

const render = async (sessionId: string | null, directory: string | null = DIRECTORY): Promise<void> => {
  if (!root) {
    const { createRoot } = await import('react-dom/client');
    root = createRoot(host);
  }
  await act(async () => {
    root?.render(
      <SyncProvider sdk={{}} directory={DIRECTORY}>
        <Probe sessionId={sessionId} directory={directory} />
      </SyncProvider>,
    );
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

beforeEach(async () => {
  dom = new Window({ url: 'http://session-stats.test' });
  globals = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const values = {
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    HTMLElement: dom.HTMLElement,
    Element: dom.Element,
    Node: dom.Node,
    Event: dom.Event,
    CustomEvent: dom.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const name of GLOBAL_NAMES) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: values[name] });
  }
  host = document.createElement('div');
  document.body.append(host);
  root = null;
  useConfigStore.setState({ currentProviderId: 'anthropic', currentModelId: 'claude-sonnet-4-6' });
  useSessionStats = (await import('./useSessionStats')).useSessionStats;
  spies = [
    spyOn(piClient, 'subscribeStatus').mockImplementation(() => () => undefined),
    spyOn(piClient, 'subscribePushes').mockImplementation(() => () => undefined),
  ];
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  for (const spy of spies) spy.mockRestore();
  await dom.happyDOM.close();
  for (const [name, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  host.remove();
});

describe('useSessionStats', () => {
  test('reads the authoritative stats for the scoped session and directory', async () => {
    const getStats = spyOn(piClient, 'getStats').mockResolvedValue(statsOf('session-1', 12));
    spies.push(getStats);
    await render('session-1');
    expect(host.textContent).toBe('stats:12:2');
    expect(getStats.mock.calls[0]).toEqual(['session-1', DIRECTORY]);
  });

  test('keeps an explicit error instead of a zeroed total', async () => {
    const getStats = spyOn(piClient, 'getStats').mockRejectedValue(new Error('host is down'));
    spies.push(getStats);
    await render('session-1');
    expect(host.textContent).toBe('error:host is down');
  });

  test('drops a response that arrives after the session switched', async () => {
    const first = deferred<SessionStats>();
    const second = deferred<SessionStats>();
    const getStats = spyOn(piClient, 'getStats').mockImplementation((sessionId: string) => (
      sessionId === 'session-1' ? first.promise : second.promise
    ));
    spies.push(getStats);

    await render('session-1');
    await render('session-2');
    await act(async () => {
      first.resolve(statsOf('session-1', 99));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(host.textContent).toBe('loading');

    await act(async () => {
      second.resolve(statsOf('session-2', 3));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(host.textContent).toBe('stats:3:2');
  });
});
