import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import type { UsageStats } from '@pialo/contracts';

import { fetchUsageStats, fetchUsageTools, UsageStatsUnsupportedError } from './usageStatsApi';

const originalFetch = globalThis.fetch;
let requests: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
let nextResponse: () => Response = () => new Response(null, { status: 500 });

const stats: UsageStats = {
  range: { from: 1_000, to: 2_000 },
  sessions: 1,
  subagents: 1,
  prompts: 2,
  steps: 3,
  tokens: {
    input: 10,
    output: 20,
    reasoning: 5,
    reasoningReportedOutput: 20,
    cacheRead: 1,
    cacheWrite: 2,
    total: 33,
  },
  cost: 0.5,
  tools: {
    mode: 'detail',
    totals: { calls: 1, succeeded: 1, failed: 0, unfinished: 0 },
    usage: [{ name: 'read', calls: 1, succeeded: 1, failed: 0, unfinished: 0, durationP50: 12 }],
  },
  activeDays: 1,
  streak: 1,
  activity: [{ date: '2026-01-01', steps: 3, tokens: 12 }],
  models: [{
    providerID: 'fixture',
    modelID: 'model',
    variant: null,
    steps: 3,
    tokens: {
      input: 10,
      output: 20,
      reasoning: 5,
      reasoningReportedOutput: 20,
      cacheRead: 1,
      cacheWrite: 2,
      total: 33,
    },
    cost: 0.5,
  }],
};

beforeEach(() => {
  requests = [];
  nextResponse = () => new Response(null, { status: 500 });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({ input, init });
    return nextResponse();
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('the usage stats client', () => {
  test('posts the request and parses the report', async () => {
    nextResponse = () => Response.json(stats);
    const controller = new AbortController();
    const result = await fetchUsageStats({
      from: 1_000,
      to: 2_000,
      projectId: 'project-a',
      timezone: 'Asia/Shanghai',
      tools: 'none',
    }, controller.signal);

    expect(result).toEqual(stats);
    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(String(request?.input)).toContain('/api/pialo/usage-stats');
    expect(request?.init?.method).toBe('POST');
    expect(request?.init?.signal).toBe(controller.signal);
    expect(JSON.parse(String(request?.init?.body))).toEqual({
      from: 1_000,
      to: 2_000,
      projectId: 'project-a',
      timezone: 'Asia/Shanghai',
      tools: 'none',
    });
  });

  test('reports an unsupported host when the route is missing or unhandled', async () => {
    for (const status of [404, 405, 501]) {
      nextResponse = () => new Response('<html>Not Found</html>', { status });
      await expect(fetchUsageStats({ to: 1, timezone: 'UTC' })).rejects.toBeInstanceOf(UsageStatsUnsupportedError);
    }
    nextResponse = () => new Response('Not Found', { status: 404 });
    await expect(fetchUsageStats({ to: 1, timezone: 'UTC' })).rejects.toBeInstanceOf(UsageStatsUnsupportedError);
  });

  test('keeps a structured project error apart from an unsupported host', async () => {
    nextResponse = () => Response.json(
      { error: { code: 'USAGE_STATS_PROJECT_NOT_FOUND', message: 'Unknown project' } },
      { status: 404 },
    );
    const failure = await fetchUsageStats({ to: 1, timezone: 'UTC', projectId: 'missing' })
      .then(() => null, (error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe('Unknown project');
    expect(failure instanceof UsageStatsUnsupportedError).toBe(false);
  });

  test('fills daily tokens for a host that predates the column', async () => {
    nextResponse = () => Response.json({ ...stats, activity: [{ date: '2026-01-01', steps: 3 }] });
    const result = await fetchUsageStats({ to: 2_000, timezone: 'UTC' });
    expect(result.activity[0]).toEqual({ date: '2026-01-01', steps: 3, tokens: 0 });
  });

  test('rejects a malformed report instead of passing it through', async () => {
    nextResponse = () => Response.json({ ...stats, sessions: 'many' });
    await expect(fetchUsageStats({ to: 2_000, timezone: 'UTC' })).rejects.toThrow();
  });

  test('requests tool detail on demand', async () => {
    nextResponse = () => Response.json(stats);
    const tools = await fetchUsageTools({ from: 1_000, to: 2_000, timezone: 'UTC', tools: 'none' });
    expect(tools).toEqual(stats.tools);
    expect(JSON.parse(String(requests[0]?.init?.body)).tools).toBe('detail');
  });
});
