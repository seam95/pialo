import { describe, expect, test } from 'vitest';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';

import { CACHE_TTL_MS, scanBranchCacheMisses, type ModelPriceSource } from './context-cache-stats.js';

const cacheReadPrice: ModelPriceSource = {
  getModel: () => ({ cost: { cacheRead: 3 } }),
};

function assistantEntry(
  id: string,
  timestamp: string,
  usage: { input: number; cacheRead: number; cacheWrite?: number },
  model = 'gpt-5',
): SessionEntry {
  // SAFETY: the fixture builds the assistant message with the usage fields the scanner reads.
  return {
    type: 'message',
    id,
    parentId: null,
    timestamp,
    message: {
      role: 'assistant',
      content: [{ type: 'text', text: 'ok' }],
      api: 'openai-responses',
      provider: 'openai',
      model,
      usage: {
        input: usage.input,
        output: 10,
        cacheRead: usage.cacheRead,
        cacheWrite: usage.cacheWrite ?? 0,
        totalTokens: usage.input + usage.cacheRead + (usage.cacheWrite ?? 0) + 10,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: 'stop',
      timestamp: Date.parse(timestamp),
    },
  } as SessionEntry;
}

function compactionEntry(id: string, timestamp: string): SessionEntry {
  // SAFETY: the fixture builds the compaction entry fields the scanner resets on.
  return {
    type: 'compaction',
    id,
    parentId: null,
    timestamp,
    summary: 'compacted',
    firstKeptEntryId: 'kept',
    tokensBefore: 50_000,
  } as SessionEntry;
}

function cacheWarmEntry(id: string, timestamp: string, input: number): SessionEntry {
  // SAFETY: the fixture builds the usage entry fields the scanner refreshes on.
  return {
    type: 'usage',
    id,
    parentId: null,
    timestamp,
    kind: 'cache_warm',
    provider: 'openai',
    model: 'gpt-5',
    usage: {
      input,
      output: 0,
      cacheRead: input,
      cacheWrite: 0,
      totalTokens: input * 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  } as SessionEntry;
}

function forkEntry(id: string, timestamp: string, customType: string): SessionEntry {
  // SAFETY: the fixture builds the custom fork boundary the scanner resets on.
  return {
    type: 'custom',
    id,
    parentId: null,
    timestamp,
    customType,
    data: { sourceSessionId: 'parent' },
  } as SessionEntry;
}

describe('scanBranchCacheMisses', () => {
  const start = Date.parse('2026-12-01T10:00:00.000Z');
  const at = (ms: number) => new Date(start + ms).toISOString();

  test('ignores a cache shortfall at or below the noise floor', () => {
    const result = scanBranchCacheMisses([
      assistantEntry('a1', at(0), { input: 1_000, cacheRead: 9_000 }),
      assistantEntry('a2', at(60_000), { input: 1_050, cacheRead: 9_450 }),
    ], cacheReadPrice);

    expect(result.totals.missCount).toBe(0);
    expect(result.missesByEntryId.size).toBe(0);
    expect(result.reportedCache).toBe(true);
  });

  test('attributes an expired prefix after the five-minute TTL with its idle time and cost', () => {
    const result = scanBranchCacheMisses([
      assistantEntry('a1', at(0), { input: 1_000, cacheRead: 9_000 }),
      assistantEntry('a2', at(CACHE_TTL_MS + 100_000), { input: 10_500, cacheRead: 0 }),
    ], cacheReadPrice);

    expect(result.totals.missCount).toBe(1);
    expect(result.totals.missedTokens).toBe(10_000);
    expect(result.totals.missedCost).toBeCloseTo(0.03, 6);
    const miss = result.missesByEntryId.get('a2');
    expect(miss).toMatchObject({ entryId: 'a2', missedTokens: 10_000, modelChanged: false });
    expect(miss?.idleMs).toBeGreaterThan(300_000);
  });

  test('marks a model switch as the cause and counts it in the totals', () => {
    const result = scanBranchCacheMisses([
      assistantEntry('a1', at(0), { input: 10_000, cacheRead: 9_000 }, 'gpt-5'),
      assistantEntry('a2', at(60_000), { input: 10_500, cacheRead: 0 }, 'claude-sonnet-4-6'),
    ], cacheReadPrice);

    expect(result.totals.missCount).toBe(1);
    expect(result.missesByEntryId.get('a2')?.modelChanged).toBe(true);
  });

  test('keeps reporting after compaction and refreshes the baseline on a cache warm', () => {
    const compacted = scanBranchCacheMisses([
      assistantEntry('a1', at(0), { input: 10_000, cacheRead: 9_000 }),
      compactionEntry('c1', at(60_000)),
      assistantEntry('a2', at(120_000), { input: 10_000, cacheRead: 0 }),
      assistantEntry('a3', at(180_000), { input: 10_000, cacheRead: 0 }),
    ], cacheReadPrice);
    expect(compacted.totals.missCount).toBe(1);
    expect(compacted.missesByEntryId.has('a2')).toBe(false);
    expect(compacted.missesByEntryId.get('a3')?.missedTokens).toBe(10_000);

    const warmed = scanBranchCacheMisses([
      assistantEntry('a1', at(0), { input: 10_000, cacheRead: 9_000 }),
      cacheWarmEntry('w1', at(240_000), 10_000),
      assistantEntry('a2', at(300_000), { input: 10_000, cacheRead: 0 }),
    ], cacheReadPrice);
    expect(warmed.missesByEntryId.get('a2')?.idleMs).toBe(60_000);
  });

  test('drops parent misses at a fork boundary and never produces NaN', () => {
    const result = scanBranchCacheMisses([
      assistantEntry('a1', at(0), { input: 10_000, cacheRead: 9_000 }),
      assistantEntry('a2', at(60_000), { input: 10_000, cacheRead: 0 }),
      forkEntry('f1', at(70_000), 'pialo:subsession-fork'),
      assistantEntry('a3', 'not-a-date', { input: 12_000, cacheRead: 0 }),
      assistantEntry('a4', at(90_000), { input: 12_000, cacheRead: 0 }),
    ]);

    expect(result.totals.missCount).toBe(1);
    expect(result.missesByEntryId.has('a2')).toBe(false);
    expect(result.missesByEntryId.has('a3')).toBe(false);
    expect(result.missesByEntryId.get('a4')).toMatchObject({ missedTokens: 12_000, missedCost: 0 });
    expect(Number.isFinite(result.missesByEntryId.get('a4')?.idleMs)).toBe(true);
    expect(Number.isFinite(result.totals.missedCost)).toBe(true);
  });

  test('stays silent for a provider that never reported cache traffic', () => {
    const result = scanBranchCacheMisses([
      assistantEntry('a1', at(0), { input: 10_000, cacheRead: 0 }),
      assistantEntry('a2', at(60_000), { input: 10_000, cacheRead: 0 }),
    ], cacheReadPrice);

    expect(result.totals).toEqual({ missedTokens: 0, missedCost: 0, missCount: 0 });
    expect(result.reportedCache).toBe(false);
  });
});
