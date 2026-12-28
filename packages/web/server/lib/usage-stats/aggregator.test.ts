import { describe, expect, test } from 'vitest';

import { aggregateUsageStats, type ExtractedSessionUsage, type UsageEventRecord } from './aggregator.js';

const usageEvent = (overrides: Partial<UsageEventRecord> = {}): UsageEventRecord => ({
  ts: 1_000,
  kind: 'step',
  providerID: 'anthropic',
  modelID: 'claude-sonnet-4',
  variant: null,
  input: 10,
  output: 20,
  cacheRead: 0,
  cacheWrite: 0,
  cost: 0.01,
  ...overrides,
});

const session = (overrides: Partial<ExtractedSessionUsage> = {}): ExtractedSessionUsage => ({
  kind: 'session',
  sessionId: 'ses_1',
  ownerSessionId: null,
  cwd: '/project',
  promptTimestamps: [],
  usageEvents: [],
  toolEvents: [],
  ...overrides,
});

const aggregate = (
  records: ExtractedSessionUsage[],
  options: { from?: number; to: number; timezone?: string; tools?: 'none' | 'detail' },
) => aggregateUsageStats(records, {
  timezone: 'UTC',
  tools: 'none',
  ...options,
});

describe('aggregating Pi usage records', () => {
  test('never counts reasoning twice and only divides by output that reported it', () => {
    const stats = aggregate([
      session({
        usageEvents: [
          usageEvent({ ts: 1_000, output: 100, reasoning: 40 }),
          usageEvent({ ts: 2_000, providerID: 'openai', modelID: 'gpt-5', output: 300 }),
        ],
      }),
    ], { to: 10_000 });

    expect(stats.tokens).toEqual({
      input: 20,
      output: 400,
      reasoning: 40,
      reasoningReportedOutput: 100,
      cacheRead: 0,
      cacheWrite: 0,
      total: 420,
    });
    expect(stats.models).toHaveLength(2);
    expect(stats.models[0]?.tokens.total).toBe(110);
    expect(stats.models[1]?.tokens.total).toBe(310);
  });

  test('keeps zero-only reasoning out of the denominator', () => {
    const stats = aggregate([
      session({
        usageEvents: [
          usageEvent({ ts: 1_000, providerID: 'openai', modelID: 'gpt-5', reasoning: 0, output: 100 }),
          usageEvent({ ts: 2_000, providerID: 'anthropic', modelID: 'claude-sonnet-4', reasoning: 40, output: 300 }),
        ],
      }),
    ], { to: 10_000 });

    expect(stats.tokens.reasoning).toBe(40);
    expect(stats.tokens.reasoningReportedOutput).toBe(300);
    const gpt = stats.models.find((model) => model.modelID === 'gpt-5');
    const claude = stats.models.find((model) => model.modelID === 'claude-sonnet-4');
    expect(gpt?.tokens.reasoningReportedOutput).toBe(0);
    expect(claude?.tokens.reasoningReportedOutput).toBe(300);
  });

  test('filters by the half-open window and derives the start from the earliest event', () => {
    const stats = aggregate([
      session({
        promptTimestamps: [1_500, 4_000],
        usageEvents: [usageEvent({ ts: 1_000 }), usageEvent({ ts: 5_000 })],
      }),
      session({
        sessionId: 'ses_2',
        promptTimestamps: [2_000],
        usageEvents: [usageEvent({ ts: 2_000 })],
      }),
      session({ sessionId: 'ses_idle' }),
      session({ sessionId: 'sa_1', kind: 'subagent', usageEvents: [usageEvent({ ts: 3_000 })] }),
    ], { to: 4_000 });

    expect(stats.range).toEqual({ from: 1_000, to: 4_000 });
    expect(stats.sessions).toBe(2);
    expect(stats.subagents).toBe(1);
    expect(stats.prompts).toBe(2);
    expect(stats.steps).toBe(3);

    const later = aggregate([
      session({ usageEvents: [usageEvent({ ts: 1_000 })] }),
    ], { from: 2_000, to: 3_000 });
    expect(later.range).toEqual({ from: 2_000, to: 3_000 });
    expect(later.sessions).toBe(0);
  });

  test('counts a session only when it has activity inside the window', () => {
    const stats = aggregate([
      session({ promptTimestamps: [500] }),
      session({ sessionId: 'other', promptTimestamps: [5_000] }),
    ], { from: 1_000, to: 6_000 });

    expect(stats.sessions).toBe(1);
    expect(stats.prompts).toBe(1);
  });

  test('maps steps onto the local calendar of the requested timezone', () => {
    const timestamp = Date.UTC(2026, 0, 1, 20, 0, 0);
    const records = [session({ usageEvents: [usageEvent({ ts: timestamp })] })];

    expect(aggregate(records, { to: timestamp + 1 }).activity).toEqual([{
      date: '2026-01-01',
      steps: 1,
      tokens: 30,
      models: [{ providerID: 'anthropic', modelID: 'claude-sonnet-4', tokens: 30 }],
    }]);
    expect(aggregate(records, { to: timestamp + 1, timezone: 'Asia/Shanghai' }).activity)
      .toEqual([{
        date: '2026-01-02',
        steps: 1,
        tokens: 30,
        models: [{ providerID: 'anthropic', modelID: 'claude-sonnet-4', tokens: 30 }],
      }]);
  });

  test('breaks daily activity tokens down by provider and model sorted descending', () => {
    const day = Date.UTC(2026, 0, 2, 10, 0, 0);
    const stats = aggregate([
      session({
        usageEvents: [
          usageEvent({ ts: day, providerID: 'openai', modelID: 'gpt-5', input: 10, output: 10 }),
          usageEvent({ ts: day + 1_000, providerID: 'anthropic', modelID: 'claude-sonnet-4', variant: 'high', input: 30, output: 20 }),
          usageEvent({ ts: day + 2_000, providerID: 'anthropic', modelID: 'claude-sonnet-4', variant: 'low', input: 15, output: 15 }),
        ],
      }),
    ], { to: day + 10_000 });

    expect(stats.activity[0]).toEqual({
      date: '2026-01-02',
      steps: 3,
      tokens: 100,
      models: [
        { providerID: 'anthropic', modelID: 'claude-sonnet-4', tokens: 80 },
        { providerID: 'openai', modelID: 'gpt-5', tokens: 20 },
      ],
    });
  });

  test('keeps a streak across daylight-saving changes', () => {
    const spring = [Date.UTC(2026, 2, 7, 20, 0), Date.UTC(2026, 2, 8, 20, 0), Date.UTC(2026, 2, 9, 19, 0)];
    const autumn = [Date.UTC(2026, 9, 31, 19, 0), Date.UTC(2026, 10, 1, 20, 0)];
    const stats = aggregate([session({
      usageEvents: [...spring, ...autumn].map((ts) => usageEvent({ ts })),
    })], { to: Date.UTC(2027, 0, 1), timezone: 'America/Los_Angeles' });

    expect(stats.activeDays).toBe(5);
    expect(stats.activity.map((day) => day.date)).toEqual([
      '2026-03-07',
      '2026-03-08',
      '2026-03-09',
      '2026-10-31',
      '2026-11-01',
    ]);
    expect(stats.streak).toBe(3);
  });

  test('counts a tool call finished after the window as completed', () => {
    const stats = aggregate([
      session({
        toolEvents: [
          { ts: 1_500, name: 'read', status: 'succeeded', durationMs: 10 },
          { ts: 1_600, name: 'edit', status: 'failed', durationMs: 20 },
          { ts: 1_700, name: 'bash', status: 'unfinished', durationMs: null },
        ],
      }),
    ], { from: 1_000, to: 5_000, tools: 'detail' });

    expect(stats.tools).toEqual({
      mode: 'detail',
      totals: { calls: 3, succeeded: 1, failed: 1, unfinished: 1 },
      usage: [
        { name: 'bash', calls: 1, succeeded: 0, failed: 0, unfinished: 1, durationP50: null },
        { name: 'edit', calls: 1, succeeded: 0, failed: 1, unfinished: 0, durationP50: 20 },
        { name: 'read', calls: 1, succeeded: 1, failed: 0, unfinished: 0, durationP50: 10 },
      ],
    });
  });

  test('returns no tool detail when the request omits it', () => {
    const stats = aggregate([session({
      toolEvents: [{ ts: 1_500, name: 'read', status: 'succeeded', durationMs: 10 }],
    })], { to: 5_000 });
    expect(stats.tools).toEqual({ mode: 'none' });
  });

  test('computes the median duration for odd and even samples and groups calls by name', () => {
    const events = [
      ...[10, 20, 30, 40, 100].map((durationMs) => ({ ts: 1_000, name: 'odd', status: 'succeeded' as const, durationMs })),
      ...[10, 20, 30, 40].map((durationMs) => ({ ts: 1_100, name: 'even', status: 'succeeded' as const, durationMs })),
      ...[5, 15].map((durationMs) => ({ ts: 1_200, name: 'even', status: 'failed' as const, durationMs })),
    ];
    const stats = aggregate([session({ toolEvents: events })], { to: 5_000, tools: 'detail' });
    if (stats.tools.mode !== 'detail') throw new Error('expected detail tools');

    const byName = new Map(stats.tools.usage.map((entry) => [entry.name, entry]));
    expect(byName.get('odd')).toMatchObject({ calls: 5, succeeded: 5, durationP50: 30 });
    expect(byName.get('even')).toMatchObject({ calls: 6, succeeded: 4, failed: 2, durationP50: 17.5 });
    expect(stats.tools.usage.map((entry) => entry.name)).toEqual(['even', 'odd']);
  });
});
