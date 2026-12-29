import { describe, expect, test } from 'bun:test';

import type { UsageStats, UsageTokens } from '@pialo/contracts';

import {
  activeDayLevels,
  averagePer,
  buildActivitySeries,
  cacheHitRate,
  costPerMillionTokens,
  groupModelsByModelID,
  hasAnyCost,
  isEmptyReport,
  isSameLocalDay,
  periodDelta,
  previousRangeWindow,
  projectDisplayName,
  rangeStart,
  reasoningShare,
  tokenSegments,
  toolSuccessRate,
} from './usageStatsModel';

const tokens = (overrides: Partial<UsageTokens> = {}): UsageTokens => ({
  input: 100,
  output: 50,
  reasoning: 10,
  reasoningReportedOutput: 50,
  cacheRead: 25,
  cacheWrite: 25,
  total: 200,
  ...overrides,
});

const stats = (overrides: Partial<UsageStats> = {}): UsageStats => ({
  range: { from: new Date(2026, 0, 1).getTime(), to: new Date(2026, 0, 5).getTime() },
  sessions: 1,
  subagents: 0,
  prompts: 2,
  steps: 3,
  tokens: tokens(),
  cost: 1,
  tools: { mode: 'none' },
  activeDays: 3,
  streak: 2,
  activity: [
    { date: '2026-01-01', steps: 1, tokens: 10 },
    { date: '2026-01-03', steps: 2, tokens: 20 },
  ],
  models: [],
  ...overrides,
});

describe('the usage stats model', () => {
  test('starts each range at the viewer local midnight', () => {
    const now = new Date(2026, 0, 15, 18, 30).getTime();
    expect(rangeStart('1d', now)).toBe(new Date(2026, 0, 15).getTime());
    expect(rangeStart('7d', now)).toBe(new Date(2026, 0, 9).getTime());
    expect(rangeStart('30d', now)).toBe(new Date(2025, 11, 17).getTime());
    expect(rangeStart('90d', now)).toBe(new Date(2025, 9, 18).getTime());
    expect(rangeStart('all', now)).toBeUndefined();
  });

  test('computes the immediately preceding equal-length calendar window and period deltas', () => {
    const now = new Date(2026, 0, 15, 18, 30).getTime();
    expect(previousRangeWindow('1d', now)).toEqual({
      from: new Date(2026, 0, 14).getTime(),
      to: new Date(2026, 0, 15).getTime(),
    });
    expect(previousRangeWindow('7d', now)).toEqual({
      from: new Date(2026, 0, 2).getTime(),
      to: new Date(2026, 0, 9).getTime(),
    });
    expect(previousRangeWindow('30d', now)).toEqual({
      from: new Date(2025, 10, 17).getTime(),
      to: new Date(2025, 11, 17).getTime(),
    });
    expect(previousRangeWindow('all', now)).toBeUndefined();

    expect(periodDelta(150, 100)).toBe(0.5);
    expect(periodDelta(75, 100)).toBe(-0.25);
    expect(periodDelta(100, 100)).toBe(0);
    expect(periodDelta(100, 0)).toBeNull();
    expect(periodDelta(100, undefined)).toBeNull();

    expect(activeDayLevels([
      { date: '2026-01-01', tokens: 0, segments: [] },
      { date: '2026-01-02', tokens: 20, segments: [] },
      { date: '2026-01-03', tokens: 50, segments: [] },
      { date: '2026-01-04', tokens: 100, segments: [] },
    ])).toEqual([0, 1, 2, 3]);
    expect(activeDayLevels([
      { date: '2026-01-01', tokens: 10, segments: [] },
      { date: '2026-01-02', tokens: 50, segments: [] },
      { date: '2026-01-03', tokens: 100, segments: [] },
    ], 2)).toEqual([2, 3]);
  });

  test('fills empty days, folds long spans into weeks, and stacks top two models plus other', () => {
    const short = buildActivitySeries(stats());
    expect(short.weekly).toBe(false);
    expect(short.hasBreakdown).toBe(false);
    expect(short.bars).toEqual([
      { date: '2026-01-01', tokens: 10, segments: [{ key: 'top1', tokens: 10 }] },
      { date: '2026-01-02', tokens: 0, segments: [] },
      { date: '2026-01-03', tokens: 20, segments: [{ key: 'top1', tokens: 20 }] },
      { date: '2026-01-04', tokens: 0, segments: [] },
    ]);

    const stacked = buildActivitySeries(stats({
      activity: [
        {
          date: '2026-01-01',
          steps: 3,
          tokens: 100,
          models: [
            { providerID: 'p1', modelID: 'm-alpha', tokens: 50 },
            { providerID: 'p2', modelID: 'm-alpha', tokens: 10 },
            { providerID: 'p1', modelID: 'm-beta', tokens: 25 },
            { providerID: 'p1', modelID: 'm-gamma', tokens: 15 },
          ],
        },
        {
          date: '2026-01-03',
          steps: 1,
          tokens: 40,
          models: [
            { providerID: 'p1', modelID: 'm-beta', tokens: 30 },
            { providerID: 'p1', modelID: 'm-delta', tokens: 10 },
          ],
        },
      ],
    }));
    expect(stacked.hasBreakdown).toBe(true);
    expect(stacked.hasOther).toBe(true);
    expect(stacked.topModels).toEqual([
      { key: 'top1', providerID: 'p1', modelID: 'm-alpha', tokens: 60 },
      { key: 'top2', providerID: 'p1', modelID: 'm-beta', tokens: 55 },
    ]);
    expect(stacked.bars[0]).toEqual({
      date: '2026-01-01',
      tokens: 100,
      segments: [
        { key: 'top1', tokens: 60 },
        { key: 'top2', tokens: 25 },
        { key: 'other', tokens: 15 },
      ],
    });
    expect(stacked.bars[2]).toEqual({
      date: '2026-01-03',
      tokens: 40,
      segments: [
        { key: 'top2', tokens: 30 },
        { key: 'other', tokens: 10 },
      ],
    });

    const long = buildActivitySeries(stats({
      range: { from: new Date(2026, 0, 1).getTime(), to: new Date(2026, 5, 1).getTime() },
      activity: [
        { date: '2026-01-01', steps: 1, tokens: 100, models: [{ providerID: 'p1', modelID: 'm-alpha', tokens: 100 }] },
        { date: '2026-01-02', steps: 1, tokens: 50, models: [{ providerID: 'p1', modelID: 'm-beta', tokens: 50 }] },
        { date: '2026-01-08', steps: 2, tokens: 200, models: [{ providerID: 'p1', modelID: 'm-alpha', tokens: 200 }] },
      ],
    }));
    expect(long.weekly).toBe(true);
    expect(long.bars[0]).toEqual({
      date: '2026-01-01',
      tokens: 150,
      segments: [
        { key: 'top1', tokens: 100 },
        { key: 'top2', tokens: 50 },
      ],
    });
    expect(long.bars[1]).toEqual({
      date: '2026-01-08',
      tokens: 200,
      segments: [{ key: 'top1', tokens: 200 }],
    });
    expect(long.bars).toHaveLength(22);
  });

  test('groups model rows by modelID and detects whether any cost was reported', () => {
    const grouped = groupModelsByModelID([
      { providerID: 'p1', modelID: 'm-a', variant: 'high', steps: 5, tokens: tokens({ total: 200 }), cost: 1 },
      { providerID: 'p2', modelID: 'm-a', variant: 'low', steps: 3, tokens: tokens({ input: 50, output: 10, cacheRead: 20, cacheWrite: 20, total: 100 }), cost: 0.5 },
      { providerID: 'p1', modelID: 'm-b', variant: null, steps: 2, tokens: tokens({ total: 100 }), cost: 0 },
    ]);
    expect(grouped).toHaveLength(2);
    expect(grouped[0]).toMatchObject({
      modelID: 'm-a',
      primaryProviderID: 'p1',
      steps: 8,
      cost: 1.5,
      tokens: { input: 150, output: 60, cacheRead: 45, cacheWrite: 45, total: 300 },
    });
    expect(grouped[0]?.children).toHaveLength(2);
    expect(hasAnyCost({ cost: 0, models: [] })).toBe(false);
    expect(hasAnyCost({ cost: 0, models: [{ providerID: 'p1', modelID: 'm-a', variant: null, steps: 1, tokens: tokens(), cost: 0.1 }] })).toBe(true);
  });

  test('derives efficiency figures without counting reasoning twice', () => {
    const value = tokens();
    expect(cacheHitRate(value)).toBe(25 / 150);
    expect(cacheHitRate(tokens({ input: 0, cacheRead: 0, cacheWrite: 0 }))).toBeNull();
    expect(averagePer(10, 4)).toBe(2.5);
    expect(averagePer(10, 0)).toBeNull();
    expect(costPerMillionTokens(2, tokens({ total: 1_000_000 }))).toBe(2);
    expect(costPerMillionTokens(2, tokens({ total: 0 }))).toBeNull();
    expect(reasoningShare(value)).toBe(0.2);
    expect(reasoningShare(tokens({ reasoning: 100, reasoningReportedOutput: 40 }))).toBe(1);
    expect(reasoningShare(tokens({ reasoningReportedOutput: 0 }))).toBeNull();
    expect(toolSuccessRate({ calls: 4, succeeded: 3, failed: 1, unfinished: 0 })).toBe(0.75);
    expect(toolSuccessRate({ calls: 0, succeeded: 0, failed: 0, unfinished: 0 })).toBeNull();
  });

  test('splits the token bar into four segments that add up to the total', () => {
    const segments = tokenSegments(tokens());
    expect(segments.map((segment) => segment.key)).toEqual(['input', 'output', 'cacheRead', 'cacheWrite']);
    expect(segments.map((segment) => segment.value)).toEqual([100, 50, 25, 25]);
    expect(segments.reduce((sum, segment) => sum + segment.value, 0)).toBe(tokens().total);
    expect(segments[1]?.share).toBe(0.25);
  });

  test('recognizes an empty report and project names', () => {
    expect(isEmptyReport(stats())).toBe(false);
    expect(isEmptyReport(stats({ prompts: 0, steps: 0, tokens: tokens({ total: 0 }) }))).toBe(true);
    expect(projectDisplayName({ label: ' Pialo ', path: '/work/pialo' })).toBe('Pialo');
    expect(projectDisplayName({ path: '/work/pialo/' })).toBe('pialo');
    expect(projectDisplayName({ path: 'C:\\work\\pialo' })).toBe('pialo');
    expect(isSameLocalDay(new Date(2026, 0, 1, 1).getTime(), new Date(2026, 0, 1, 23).getTime())).toBe(true);
    expect(isSameLocalDay(new Date(2026, 0, 1).getTime(), new Date(2026, 0, 2).getTime())).toBe(false);
  });
});
