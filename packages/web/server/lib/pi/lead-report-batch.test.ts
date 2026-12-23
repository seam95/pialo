import { describe, expect, test } from 'vitest';

import {
  appendBatchedLeadReport,
  batchedRecordToQueuedNote,
  createLeadReportBatcher,
  formatBatchedLeadReports,
  isRoutineLeadSettlement,
  LEAD_REPORT_BATCH_WINDOW_MS,
  LEAD_REPORT_IDLE_SETTLE_MS,
  nextBatchFlushDelayMs,
  type BatchedLeadReportRecord,
} from './lead-report-batch.js';

const record = (overrides: Partial<BatchedLeadReportRecord> = {}): BatchedLeadReportRecord => ({
  reportId: 'r-1',
  childSessionId: 'child-1',
  childTitle: 'Child 1',
  payload: '<subsession-report session="child-1" title="Child 1" ending="finished" origin="agent">\n  done\n</subsession-report>',
  leafId: 'leaf-1',
  createdAt: 10_000,
  ...overrides,
});

describe('lead-report-batch', () => {
  test('classifies only quiet finished managed child reports for a Lead parent as routine', () => {
    expect(isRoutineLeadSettlement({ parentIsLead: true, ownership: 'managed', ending: 'finished', waitsOnUser: false })).toBe(true);
    expect(isRoutineLeadSettlement({ parentIsLead: false, ownership: 'managed', ending: 'finished', waitsOnUser: false })).toBe(false);
    expect(isRoutineLeadSettlement({ parentIsLead: true, ownership: 'collaborative', ending: 'finished', waitsOnUser: false })).toBe(false);
    expect(isRoutineLeadSettlement({ parentIsLead: true, ownership: 'managed', ending: 'failed', waitsOnUser: false })).toBe(false);
    expect(isRoutineLeadSettlement({ parentIsLead: true, ownership: 'managed', ending: 'finished', waitsOnUser: true })).toBe(false);
    expect(isRoutineLeadSettlement({ parentIsLead: true, ownership: 'managed', ending: 'finished', waitsOnUser: false, userInterjections: ['hold'] })).toBe(false);
  });

  test('formats single report verbatim and wraps multiple reports chronologically', () => {
    const first = record({ reportId: 'r-1', createdAt: 100, payload: 'FIRST' });
    const second = record({ reportId: 'r-2', createdAt: 200, payload: 'SECOND' });
    expect(formatBatchedLeadReports([])).toBe('');
    expect(formatBatchedLeadReports([first])).toBe('FIRST');
    const batched = formatBatchedLeadReports([second, first]);
    expect(batched).toContain('<subsession-report-batch count="2">');
    expect(batched.indexOf('FIRST')).toBeLessThan(batched.indexOf('SECOND'));
    expect(batched).toContain('</subsession-report-batch>');
  });

  test('uses batch window while siblings run and idle settle delay when all finish', () => {
    const records = [record({ createdAt: 1_000 }), record({ reportId: 'r-2', createdAt: 5_000 })];
    expect(nextBatchFlushDelayMs(records, true, 6_000)).toBe(1_000 + LEAD_REPORT_BATCH_WINDOW_MS - 6_000);
    expect(nextBatchFlushDelayMs(records, false, 6_000)).toBe(5_000 + LEAD_REPORT_IDLE_SETTLE_MS - 6_000);
    expect(nextBatchFlushDelayMs(records, false, 50_000)).toBe(0);
  });

  test('deduplicates repeated child leaf entries and converts records to queued notes', () => {
    const first = record({ reportId: 'r-1', childSessionId: 'c1', leafId: 'l1' });
    const replacement = record({ reportId: 'r-2', childSessionId: 'c1', leafId: 'l1', payload: 'updated' });
    const other = record({ reportId: 'r-3', childSessionId: 'c2', leafId: 'l1' });
    const list = appendBatchedLeadReport(appendBatchedLeadReport([first], replacement), other);
    expect(list.map((item) => item.reportId)).toEqual(['r-2', 'r-3']);
    const note = batchedRecordToQueuedNote('lead-1', record({ name: 'worker', worktreeBranch: 'feat/a' }));
    expect(note.parentSessionId).toBe('lead-1');
    expect(note.noteId).toBe('r-1');
    expect(note.name).toBe('worker');
    expect(note.worktreeBranch).toBe('feat/a');
  });

  test('keeps records on flush failure, reports isFlushing, preserves concurrent enqueues, and reschedules fallback parent', async () => {
    let batches: Record<string, BatchedLeadReportRecord[]> = {};
    const scheduled: Array<{ delayMs: number; fn: () => void }> = [];
    let shouldFail = true;
    let resolveFlush: (() => void) | undefined;
    let flushedIds: string[] = [];
    const flushCalls: string[][] = [];

    const batcher = createLeadReportBatcher({
      getBatches: () => batches,
      setBatches: (next) => { batches = next; },
      hasOtherActive: () => false,
      later: (delayMs, fn) => { scheduled.push({ delayMs, fn }); },
      now: () => 1_000,
      onPersist: async () => {},
      onNotify: () => {},
      onFlush: async (_parentId, records) => {
        flushedIds = records.map((item) => item.reportId);
        flushCalls.push(flushedIds);
        if (shouldFail) throw new Error('delivery failed');
        if (flushedIds.includes('r-1')) {
          await new Promise<void>((resolve) => { resolveFlush = resolve; });
        }
      },
    });

    await batcher.enqueue('lead-1', record({ reportId: 'r-1', childSessionId: 'c1' }));
    await expect(batcher.flush('lead-1')).rejects.toThrow('delivery failed');
    expect(batches['lead-1']?.map((item) => item.reportId)).toEqual(['r-1']);
    expect(batcher.isFlushing('lead-1')).toBe(false);
    expect(scheduled.length).toBeGreaterThanOrEqual(2);

    shouldFail = false;
    flushCalls.length = 0;
    const flushing = batcher.flush('lead-1');
    expect(batcher.isFlushing('lead-1')).toBe(true);
    const waiterA = batcher.flush('lead-1');
    const waiterB = batcher.flush('lead-1');
    await batcher.enqueue('lead-1', record({ reportId: 'r-2', childSessionId: 'c2' }));
    resolveFlush?.();
    await Promise.all([flushing, waiterA, waiterB]);

    expect(flushCalls).toEqual([['r-1'], ['r-2']]);
    expect(batcher.isFlushing('lead-1')).toBe(false);
    expect(batches['lead-1']).toBeUndefined();

    await batcher.enqueue('lead-1', record({ reportId: 'r-3', childSessionId: 'c3' }));
    scheduled.length = 0;
    expect(batcher.removeChild('c-active', true, 'lead-1')).toBe(false);
    expect(scheduled.length).toBe(1);
  });

  test('cancels timers created by a prior flush before starting a queued flush and reschedules remaining after persist failure', async () => {
    let batches: Record<string, BatchedLeadReportRecord[]> = {};
    const scheduled: Array<{ cancelled: boolean; fn: () => void }> = [];
    let persistShouldFail = false;
    let releaseFirst: (() => void) | undefined;
    let releaseSecond: (() => void) | undefined;
    const flushCalls: string[][] = [];

    const batcher = createLeadReportBatcher({
      getBatches: () => batches,
      setBatches: (next) => { batches = next; },
      hasOtherActive: () => false,
      later: (_delayMs, fn) => {
        scheduled.push({ cancelled: false, fn });
      },
      now: () => 1_000,
      onPersist: async () => {
        if (persistShouldFail) throw new Error('disk full');
      },
      onNotify: () => {},
      onFlush: async (_parentId, records) => {
        const ids = records.map((item) => item.reportId);
        flushCalls.push(ids);
        if (ids.includes('r-1')) {
          await new Promise<void>((resolve) => { releaseFirst = resolve; });
        } else if (ids.includes('r-2')) {
          await new Promise<void>((resolve) => { releaseSecond = resolve; });
        }
      },
    });

    await batcher.enqueue('lead-1', record({ reportId: 'r-1', childSessionId: 'c1' }));
    const first = batcher.flush('lead-1');
    const queued = batcher.flush('lead-1');
    await batcher.enqueue('lead-1', record({ reportId: 'r-2', childSessionId: 'c2' }));
    scheduled.length = 0;
    releaseFirst?.();
    await first;
    const timerLeftByFirst = scheduled[0];
    expect(timerLeftByFirst).toBeDefined();
    await Promise.resolve();
    await Promise.resolve();
    timerLeftByFirst?.fn();
    releaseSecond?.();
    await queued;
    expect(flushCalls).toEqual([['r-1'], ['r-2']]);
    expect(batches['lead-1']).toBeUndefined();

    persistShouldFail = true;
    let releaseThird: (() => void) | undefined;
    const batcher2 = createLeadReportBatcher({
      getBatches: () => batches,
      setBatches: (next) => { batches = next; },
      hasOtherActive: () => false,
      later: (_delayMs, fn) => { scheduled.push({ cancelled: false, fn }); },
      now: () => 1_000,
      onPersist: async () => {
        if (persistShouldFail) throw new Error('disk full');
      },
      onNotify: () => {},
      onFlush: async (_parentId, records) => {
        if (records.some((item) => item.reportId === 'r-3')) {
          await new Promise<void>((resolve) => { releaseThird = resolve; });
        }
      },
    });
    persistShouldFail = false;
    await batcher2.enqueue('lead-1', record({ reportId: 'r-3', childSessionId: 'c3' }));
    const runThree = batcher2.flush('lead-1');
    await batcher2.enqueue('lead-1', record({ reportId: 'r-4', childSessionId: 'c4' }));
    scheduled.length = 0;
    persistShouldFail = true;
    releaseThird?.();
    await expect(runThree).rejects.toThrow('disk full');
    expect(batches['lead-1']?.map((item) => item.reportId)).toEqual(['r-4']);
    expect(scheduled.length).toBe(1);
  });
});
