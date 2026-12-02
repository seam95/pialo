import { describe, expect, test } from 'bun:test';
import type { SessionContextBreakdown } from '@pialo/contracts';

import {
  CONTEXT_BREAKDOWN_LABEL_KEYS,
  buildContextBreakdownView,
  formatPercentNumber,
} from './contextBreakdownView';

const makeBreakdown = (overrides: Partial<SessionContextBreakdown> = {}): SessionContextBreakdown => ({
  model: 'anthropic/claude-sonnet-4',
  contextWindow: 100_000,
  usedTokens: 57_000,
  compacted: false,
  measured: true,
  categories: [
    { id: 'mcp_instructions', kind: 'used', tokens: 500 },
    { id: 'messages', kind: 'used', tokens: 30_000 },
    { id: 'skills', kind: 'used', tokens: 8_000 },
    { id: 'system_prompt', kind: 'used', tokens: 7_000 },
    { id: 'mcp_tools', kind: 'used', tokens: 6_000 },
    { id: 'memory_files', kind: 'used', tokens: 3_500 },
    { id: 'system_tools', kind: 'used', tokens: 2_000 },
    { id: 'free_space', kind: 'free', tokens: 43_000 },
    { id: 'mcp_tools_deferred', kind: 'deferred', tokens: 12_000 },
    { id: 'system_tools_deferred', kind: 'deferred', tokens: 4_000 },
  ],
  memoryFiles: [],
  mcpTools: [],
  mcpInstructions: [],
  skills: [],
  ...overrides,
});

describe('buildContextBreakdownView', () => {
  test('sorts active used categories descending, limits bar to top 5 + other, and keeps all used rows', () => {
    const view = buildContextBreakdownView(makeBreakdown());

    expect(view.usedRows.map((row) => row.id)).toEqual([
      'messages',
      'skills',
      'system_prompt',
      'mcp_tools',
      'memory_files',
      'system_tools',
      'mcp_instructions',
    ]);
    expect(view.usedRows.slice(0, 5).map((row) => row.color)).toEqual([
      'var(--chart-1)',
      'var(--chart-2)',
      'var(--chart-3)',
      'var(--chart-4)',
      'var(--chart-5)',
    ]);
    expect(view.usedRows[5]?.color).toBe('var(--muted-foreground)');
    expect(view.usedRows[6]?.color).toBe('var(--muted-foreground)');

    expect(view.segments.map((segment) => ({ id: segment.id, tokens: segment.tokens, color: segment.color }))).toEqual([
      { id: 'messages', tokens: 30_000, color: 'var(--chart-1)' },
      { id: 'skills', tokens: 8_000, color: 'var(--chart-2)' },
      { id: 'system_prompt', tokens: 7_000, color: 'var(--chart-3)' },
      { id: 'mcp_tools', tokens: 6_000, color: 'var(--chart-4)' },
      { id: 'memory_files', tokens: 3_500, color: 'var(--chart-5)' },
      { id: 'other', tokens: 2_500, color: 'var(--muted-foreground)' },
    ]);
    expect(view.percentUsed).toBeCloseTo(57);
  });

  test('computes since_last_update delta and deducts it from free_space clamped at zero', () => {
    const view = buildContextBreakdownView(makeBreakdown(), 60_000);
    expect(view.totalTokens).toBe(60_000);
    expect(view.percentUsed).toBeCloseTo(60);
    expect(view.usedRows.at(-1)).toEqual({
      id: 'since_last_update',
      kind: 'used',
      tokens: 3_000,
      percent: 3,
      color: 'color-mix(in srgb, var(--foreground) 32%, transparent)',
    });
    expect(view.segments.at(-1)?.id).toBe('since_last_update');
    expect(view.freeRow?.tokens).toBe(40_000);
    expect(view.freeRow?.percent).toBeCloseTo(40);

    const overflowView = buildContextBreakdownView(makeBreakdown(), 120_000);
    expect(overflowView.freeRow?.tokens).toBe(0);
    expect(overflowView.freeRow?.percent).toBe(0);

    const lowerLiveView = buildContextBreakdownView(makeBreakdown(), 50_000);
    expect(lowerLiveView.usedRows.some((row) => row.id === 'since_last_update')).toBe(false);
    expect(lowerLiveView.freeRow?.tokens).toBe(43_000);
  });

  test('omits free_space, percentUsed, and delta when compacted', () => {
    const view = buildContextBreakdownView(
      makeBreakdown({
        compacted: true,
        measured: false,
        usedTokens: 27_000,
        categories: [
          { id: 'skills', kind: 'used', tokens: 8_000 },
          { id: 'system_prompt', kind: 'used', tokens: 7_000 },
          { id: 'mcp_tools_deferred', kind: 'deferred', tokens: 12_000 },
        ],
      }),
      60_000,
    );

    expect(view.compacted).toBe(true);
    expect(view.percentUsed).toBeNull();
    expect(view.freeRow).toBeNull();
    expect(view.usedRows.some((row) => row.id === 'since_last_update')).toBe(false);
    expect(view.usedRows.map((row) => row.id)).toEqual(['skills', 'system_prompt']);
  });

  test('places deferred categories in deferredRows with null percent and excludes them from bar segments', () => {
    const view = buildContextBreakdownView(makeBreakdown());
    expect(view.deferredRows).toEqual([
      {
        id: 'mcp_tools_deferred',
        kind: 'deferred',
        tokens: 12_000,
        percent: null,
        color: 'color-mix(in srgb, var(--muted-foreground) 45%, transparent)',
      },
      {
        id: 'system_tools_deferred',
        kind: 'deferred',
        tokens: 4_000,
        percent: null,
        color: 'color-mix(in srgb, var(--muted-foreground) 45%, transparent)',
      },
    ]);
    expect(view.segments.some((segment) => segment.id === 'mcp_tools_deferred' || segment.id === 'system_tools_deferred')).toBe(false);
  });

  test('handles zero contextWindow cleanly without segments or percentages', () => {
    const view = buildContextBreakdownView(makeBreakdown({ contextWindow: 0 }));
    expect(view.segments).toEqual([]);
    expect(view.percentUsed).toBeNull();
    expect(view.usedRows.every((row) => row.percent === null)).toBe(true);
    expect(view.freeRow?.percent).toBeNull();
  });

  test('formats bounded percentages and maps all segment labels', () => {
    expect(formatPercentNumber(-2)).toBe('0.0');
    expect(formatPercentNumber(6.04)).toBe('6.0');
    expect(formatPercentNumber(1200)).toBe('999.0');
    expect(Object.keys(CONTEXT_BREAKDOWN_LABEL_KEYS).length).toBe(12);
  });
});
