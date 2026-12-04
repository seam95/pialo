import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import type { UsageStats } from '@pialo/contracts';

import { switchRuntimeEndpoint } from '@/lib/runtime-switch';
import { useUsageStatsStore } from '@/stores/useUsageStatsStore';
import { useUsageStats } from './useUsageStats';
import type { UsageRange } from '@/components/views/usage/usageStatsModel';

const stats: UsageStats = {
  range: { from: 0, to: 1_000 },
  sessions: 1,
  subagents: 0,
  prompts: 1,
  steps: 1,
  tokens: {
    input: 1,
    output: 1,
    reasoning: 0,
    reasoningReportedOutput: 0,
    cacheRead: 0,
    cacheWrite: 0,
    total: 2,
  },
  cost: 0.01,
  tools: { mode: 'none' },
  activeDays: 1,
  streak: 1,
  activity: [{ date: '2026-01-01', steps: 1, tokens: 2 }],
  models: [],
};

let dom: Window;
let root: Root;
let host: HTMLElement;
let usageCalls = 0;
let intervals: Array<() => void> = [];
let clearedIntervals: number[] = [];
let nextHandle = 1;
const originalFetch = globalThis.fetch;
const originalSetInterval = globalThis.setInterval;
const originalClearInterval = globalThis.clearInterval;
const originalNow = Date.now;
const originals = new Map<string, PropertyDescriptor | undefined>();

const flush = async (): Promise<void> => {
  for (let index = 0; index < 12; index += 1) await Promise.resolve();
};

const Probe: React.FC<{ range: UsageRange }> = ({ range }) => {
  const { entry } = useUsageStats({ range, projectId: null });
  return <span>{entry?.stats?.sessions ?? -1}</span>;
};

beforeEach(() => {
  dom = new Window({ url: 'http://localhost' });
  const globals = {
    window: dom,
    document: dom.document,
    Event: dom.Event,
    CustomEvent: dom.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [name, value] of Object.entries(globals)) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  host = document.createElement('div');
  root = createRoot(host);
  usageCalls = 0;
  intervals = [];
  clearedIntervals = [];
  nextHandle = 1;
  useUsageStatsStore.getState().reset();
  globalThis.fetch = async (input: RequestInfo | URL) => {
    if (String(input).includes('/api/pialo/usage-stats')) {
      usageCalls += 1;
      return Response.json(stats);
    }
    return new Response(null, { status: 404 });
  };
  // SAFETY: this suite drives the repeating timer's callback directly; the handle is never dereferenced.
  globalThis.setInterval = ((callback: () => void) => {
    intervals.push(callback);
    const handle = nextHandle;
    nextHandle += 1;
    return handle;
  }) as typeof setInterval;
  // SAFETY: clearInterval only records the handle this suite minted above.
  globalThis.clearInterval = ((handle: number) => {
    clearedIntervals.push(handle);
  }) as typeof clearInterval;
  switchRuntimeEndpoint({ apiBaseUrl: 'https://runtime-a.example', runtimeKey: 'runtime-a' });
});

afterEach(async () => {
  await act(async () => root.unmount());
  useUsageStatsStore.getState().reset();
  dom.close();
  globalThis.fetch = originalFetch;
  globalThis.setInterval = originalSetInterval;
  globalThis.clearInterval = originalClearInterval;
  Date.now = originalNow;
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

describe('useUsageStats', () => {
  test('loads once on mount before the first paint', async () => {
    await act(async () => { root.render(<Probe range="30d" />); });
    await act(flush);
    expect(usageCalls).toBe(1);
    expect(host.textContent).toBe('1');
  });

  test('reloads when the runtime endpoint changes', async () => {
    await act(async () => { root.render(<Probe range="30d" />); });
    await act(flush);
    expect(usageCalls).toBe(1);
    await act(async () => {
      switchRuntimeEndpoint({ apiBaseUrl: 'https://runtime-b.example', runtimeKey: 'runtime-b' });
    });
    await act(flush);
    expect(usageCalls).toBe(2);
  });

  test('checks for a new local day only while today is selected', async () => {
    await act(async () => { root.render(<Probe range="30d" />); });
    await act(flush);
    expect(intervals).toHaveLength(0);

    await act(async () => { root.render(<Probe range="1d" />); });
    await act(flush);
    expect(intervals).toHaveLength(1);
    const callsBefore = usageCalls;

    const nextDay = new Date(2026, 5, 2, 9).getTime();
    Date.now = () => nextDay;
    await act(async () => {
      intervals[0]?.();
    });
    await act(flush);
    expect(usageCalls).toBe(callsBefore + 1);
  });

  test('stops the day check when unmounted', async () => {
    await act(async () => { root.render(<Probe range="1d" />); });
    await act(flush);
    expect(intervals).toHaveLength(1);
    await act(async () => root.unmount());
    expect(clearedIntervals).toHaveLength(1);
  });
});
