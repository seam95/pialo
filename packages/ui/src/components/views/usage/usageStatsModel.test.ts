import { describe, expect, test } from 'bun:test';

import type { UsageStats, UsageTokens } from '@pialo/contracts';

import {
  averagePer,
  buildActivitySeries,
  cacheHitRate,
  costPerMillionTokens,
  isEmptyReport,
  isSameLocalDay,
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

  test('fills empty days and folds long spans into weeks', () => {
    const short = buildActivitySeries(stats());
    expect(short.weekly).toBe(false);
    expect(short.bars).toEqual([
      { date: '2026-01-01', steps: 1, tokens: 10 },
      { date: '2026-01-02', steps: 0, tokens: 0 },
      { date: '2026-01-03', steps: 2, tokens: 20 },
      { date: '2026-01-04', steps: 0, tokens: 0 },
    ]);

    const long = buildActivitySeries(stats({
      range: { from: new Date(2026, 0, 1).getTime(), to: new Date(2026, 5, 1).getTime() },
      activity: [
        { date: '2026-01-01', steps: 1, tokens: 100 },
        { date: '2026-01-08', steps: 2, tokens: 200 },
      ],
    }));
    expect(long.weekly).toBe(true);
    expect(long.bars[0]).toEqual({ date: '2026-01-01', steps: 1, tokens: 100 });
    expect(long.bars[1]).toEqual({ date: '2026-01-08', steps: 2, tokens: 200 });
    expect(long.bars).toHaveLength(22);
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
