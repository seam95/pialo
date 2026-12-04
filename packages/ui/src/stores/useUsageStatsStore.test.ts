import { describe, expect, test } from 'bun:test';

import type { UsageStats, UsageStatsRequest, UsageTools } from '@pialo/contracts';

import { UsageStatsUnsupportedError } from '@/lib/usageStatsApi';
import { createUsageStatsStore } from './useUsageStatsStore';

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

const buildStats = (from = 0, to = 1_000): UsageStats => ({
  range: { from, to },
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
});

const toolDetail: UsageTools = {
  mode: 'detail',
  totals: { calls: 1, succeeded: 1, failed: 0, unfinished: 0 },
  usage: [{ name: 'read', calls: 1, succeeded: 1, failed: 0, unfinished: 0, durationP50: 5 }],
};

describe('the usage stats store', () => {
  test('reuses a fresh snapshot and keeps it when a forced refresh fails', async () => {
    let clock = 1_000;
    let calls = 0;
    let fail = false;
    const store = createUsageStatsStore({
      getRuntimeKey: () => 'runtime-a',
      now: () => clock,
      fetchStats: async () => {
        calls += 1;
        if (fail) throw new Error('network down');
        return buildStats(0, clock);
      },
      fetchTools: async () => toolDetail,
    });

    await store.getState().load({ range: '30d', projectId: null });
    const key = Object.keys(store.getState().entries)[0];
    if (key === undefined) throw new Error('missing entry');
    expect(store.getState().entries[key]?.stats?.sessions).toBe(1);
    expect(store.getState().entries[key]?.fetchedAt).toBe(1_000);

    await store.getState().load({ range: '30d', projectId: null });
    expect(calls).toBe(1);

    clock = 2_000;
    fail = true;
    await store.getState().load({ range: '30d', projectId: null }, { force: true });
    expect(store.getState().entries[key]?.stats?.sessions).toBe(1);
    expect(store.getState().entries[key]?.fetchedAt).toBe(1_000);
    expect(store.getState().entries[key]?.error).toBe('network down');
  });

  test('marks a host without the route as unsupported', async () => {
    const store = createUsageStatsStore({
      getRuntimeKey: () => 'runtime-a',
      fetchStats: async () => { throw new UsageStatsUnsupportedError('old host'); },
      fetchTools: async () => toolDetail,
    });
    await store.getState().load({ range: '30d', projectId: null });
    const key = Object.keys(store.getState().entries)[0];
    if (key === undefined) throw new Error('missing entry');
    expect(store.getState().entries[key]?.unsupported).toBe(true);
    expect(store.getState().entries[key]?.error).toBeUndefined();
  });

  test('clears yesterday before reloading today, even when the request fails', async () => {
    let clock = new Date(2026, 0, 1, 12).getTime();
    let fail = false;
    let tools = 0;
    const store = createUsageStatsStore({
      getRuntimeKey: () => 'runtime-a',
      now: () => clock,
      fetchStats: async () => {
        if (fail) throw new Error('network down');
        return buildStats(clock - 1_000, clock);
      },
      fetchTools: async () => {
        tools += 1;
        return toolDetail;
      },
    });

    await store.getState().load({ range: '1d', projectId: null });
    await store.getState().loadTools({ range: '1d', projectId: null });
    expect(tools).toBe(1);
    const key = Object.keys(store.getState().entries)[0];
    if (key === undefined) throw new Error('missing entry');
    expect(store.getState().entries[key]?.stats).toBeDefined();

    clock = new Date(2026, 0, 2, 9).getTime();
    fail = true;
    await store.getState().load({ range: '1d', projectId: null });

    expect(store.getState().entries[key]?.stats).toBeUndefined();
    expect(store.getState().entries[key]?.error).toBe('network down');
    expect(store.getState().toolEntries[key]).toBeUndefined();
  });

  test('drops an in-flight tool request when today rolls over', async () => {
    let clock = new Date(2026, 0, 1, 12).getTime();
    let fail = false;
    const tool = deferred<UsageTools>();
    const store = createUsageStatsStore({
      getRuntimeKey: () => 'runtime-a',
      now: () => clock,
      fetchStats: async () => {
        if (fail) throw new Error('network down');
        return buildStats(clock - 1_000, clock);
      },
      fetchTools: async () => tool.promise,
    });

    await store.getState().load({ range: '1d', projectId: null });
    const key = Object.keys(store.getState().entries)[0];
    if (key === undefined) throw new Error('missing entry');
    const pendingTools = store.getState().loadTools({ range: '1d', projectId: null });

    clock = new Date(2026, 0, 2, 9).getTime();
    fail = true;
    await store.getState().load({ range: '1d', projectId: null });
    tool.resolve(toolDetail);
    await pendingTools;
    expect(store.getState().toolEntries[key]).toBeUndefined();
  });

  test('reloads tool detail for a new range once it was requested', async () => {
    let clock = 1_000;
    const toolsCalls: UsageStatsRequest[] = [];
    const store = createUsageStatsStore({
      getRuntimeKey: () => 'runtime-a',
      now: () => clock,
      fetchStats: async () => buildStats(clock - 1_000, clock),
      fetchTools: async (toolRequest) => {
        toolsCalls.push(toolRequest);
        return toolDetail;
      },
    });

    await store.getState().load({ range: '30d', projectId: null });
    await store.getState().loadTools({ range: '30d', projectId: null });
    expect(toolsCalls).toHaveLength(1);
    expect(toolsCalls[0]?.from).toBe(0);
    expect(toolsCalls[0]?.to).toBe(1_000);

    clock = 2_000;
    await store.getState().load({ range: '7d', projectId: null });
    await Promise.resolve();
    expect(toolsCalls).toHaveLength(2);
    expect(toolsCalls[1]?.from).toBeDefined();
    expect(toolsCalls[1]?.to).toBe(2_000);
  });

  test('drops a late tool response instead of overwriting a newer one', async () => {
    const first = deferred<UsageTools>();
    const second = deferred<UsageTools>();
    let calls = 0;
    const store = createUsageStatsStore({
      getRuntimeKey: () => 'runtime-a',
      now: () => 1_000,
      fetchStats: async () => buildStats(0, 1_000),
      fetchTools: async () => {
        calls += 1;
        return calls === 1 ? first.promise : second.promise;
      },
    });

    await store.getState().load({ range: '30d', projectId: null });
    const key = Object.keys(store.getState().entries)[0];
    if (key === undefined) throw new Error('missing entry');
    const stale = store.getState().loadTools({ range: '30d', projectId: null });
    const fresh = store.getState().loadTools({ range: '30d', projectId: null });

    first.resolve(toolDetail);
    await stale;
    expect(store.getState().toolEntries[key]?.loading).toBe(true);

    second.resolve({
      mode: 'detail',
      totals: { calls: 2, succeeded: 2, failed: 0, unfinished: 0 },
      usage: [],
    });
    await fresh;
    const tools = store.getState().toolEntries[key]?.tools;
    expect(tools?.mode).toBe('detail');
    if (tools?.mode !== 'detail') throw new Error('expected tool detail');
    expect(tools.totals.calls).toBe(2);
  });

  test('reset aborts in-flight work and clears every key', async () => {
    const pending = deferred<UsageStats>();
    let signal: AbortSignal | undefined;
    const store = createUsageStatsStore({
      getRuntimeKey: () => 'runtime-a',
      fetchStats: async (_request, abort) => {
        signal = abort;
        return pending.promise;
      },
      fetchTools: async () => toolDetail,
    });

    const loading = store.getState().load({ range: '30d', projectId: null });
    await Promise.resolve();
    store.getState().reset();
    expect(signal?.aborted).toBe(true);
    expect(store.getState().entries).toEqual({});
    expect(store.getState().toolEntries).toEqual({});
    expect(store.getState().toolsRequested).toBe(false);
    pending.resolve(buildStats());
    await loading;
    expect(store.getState().entries).toEqual({});
  });
});
