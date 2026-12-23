import type { SubsessionQueuedNote } from '@pialo/contracts';

import { sanitizeNoteExcerpt, type SubsessionTurnEnding } from './subsession-notes-format.js';

export const LEAD_REPORT_BATCH_WINDOW_MS = 20 * 60_000;
export const LEAD_REPORT_IDLE_SETTLE_MS = 2_000;
export const LEAD_REPORT_BATCH_MAX_ITEMS = 32;

export interface BatchedLeadReportRecord {
  reportId: string;
  childSessionId: string;
  childTitle: string;
  payload: string;
  leafId: string;
  createdAt: number;
  name?: string | undefined;
  worktreeBranch?: string | undefined;
}

export function isRoutineLeadSettlement(input: {
  parentIsLead: boolean;
  ownership: 'managed' | 'collaborative';
  ending: SubsessionTurnEnding;
  waitsOnUser: boolean;
  userInterjections?: readonly string[] | undefined;
}): boolean {
  return input.parentIsLead
    && input.ownership === 'managed'
    && input.ending === 'finished'
    && !input.waitsOnUser
    && (input.userInterjections?.length ?? 0) === 0;
}

export function formatBatchedLeadReports(records: readonly BatchedLeadReportRecord[]): string {
  if (records.length === 0) return '';
  if (records.length === 1) return records[0]?.payload ?? '';
  const ordered = [...records].sort((left, right) => left.createdAt - right.createdAt);
  return [
    `<subsession-report-batch count="${ordered.length}">`,
    'These routine managed subsession reports were batched together.',
    '',
    ordered.map((record) => record.payload).join('\n\n'),
    '</subsession-report-batch>',
  ].join('\n');
}

export function batchedRecordToQueuedNote(
  parentSessionId: string,
  record: BatchedLeadReportRecord,
): SubsessionQueuedNote {
  const { excerpt, totalChars } = sanitizeNoteExcerpt(record.payload);
  const note: SubsessionQueuedNote = {
    noteId: record.reportId,
    parentSessionId,
    childSessionId: record.childSessionId,
    title: record.childTitle,
    ending: 'finished',
    turnOrigin: 'agent',
    excerpt,
    totalChars,
    createdAt: record.createdAt,
  };
  if (record.name !== undefined) note.name = record.name;
  if (record.worktreeBranch !== undefined) note.worktreeBranch = record.worktreeBranch;
  return note;
}

export function nextBatchFlushDelayMs(
  records: readonly BatchedLeadReportRecord[],
  hasOtherActiveManagedChildren: boolean,
  now: number,
  windowMs: number = LEAD_REPORT_BATCH_WINDOW_MS,
  idleSettleMs: number = LEAD_REPORT_IDLE_SETTLE_MS,
): number {
  if (records.length === 0) return 0;
  let earliest = records[0]?.createdAt ?? now;
  let latest = earliest;
  for (const record of records) {
    if (record.createdAt < earliest) earliest = record.createdAt;
    if (record.createdAt > latest) latest = record.createdAt;
  }
  const deadline = hasOtherActiveManagedChildren ? earliest + windowMs : latest + idleSettleMs;
  return Math.max(0, deadline - now);
}

export function toBatchedLeadReportRecord(input: {
  reportId: string;
  childSessionId: string;
  childTitle: string;
  payload: string;
  leafId: string;
  createdAt: number;
  name?: string | undefined;
  worktreeBranch?: string | undefined;
}): BatchedLeadReportRecord {
  const record: BatchedLeadReportRecord = {
    reportId: input.reportId,
    childSessionId: input.childSessionId,
    childTitle: input.childTitle,
    payload: input.payload,
    leafId: input.leafId,
    createdAt: input.createdAt,
  };
  if (input.name !== undefined) record.name = input.name;
  if (input.worktreeBranch !== undefined) record.worktreeBranch = input.worktreeBranch;
  return record;
}

export function appendBatchedLeadReport(
  existing: readonly BatchedLeadReportRecord[] | undefined,
  record: BatchedLeadReportRecord,
  maxItems: number = LEAD_REPORT_BATCH_MAX_ITEMS,
): BatchedLeadReportRecord[] {
  const filtered = (existing ?? []).filter((item) => !(
    record.leafId !== ''
    && item.childSessionId === record.childSessionId
    && item.leafId === record.leafId
  ));
  filtered.push(record);
  return filtered.slice(-maxItems);
}

export function hasBatchedReports(
  batches: Readonly<Record<string, readonly BatchedLeadReportRecord[] | undefined>> | undefined,
  parentSessionId: string,
): boolean {
  return (batches?.[parentSessionId]?.length ?? 0) > 0;
}

export function removeChildFromBatchedReports(
  batches: Record<string, BatchedLeadReportRecord[]> | undefined,
  childSessionId: string,
): string[] {
  if (!batches) return [];
  const changed: string[] = [];
  for (const [parentId, records] of Object.entries(batches)) {
    const remaining = records.filter((record) => record.childSessionId !== childSessionId);
    if (remaining.length === records.length) continue;
    if (remaining.length === 0) delete batches[parentId];
    else batches[parentId] = remaining;
    changed.push(parentId);
  }
  return changed;
}

export function filterEntriesForDeletedSession<T extends { parentSessionId: string; childSessionId: string }>(
  entries: readonly T[],
  sessionId: string,
) {
  const affectedParents = new Set<string>();
  const remaining = entries.filter((entry) => {
    if (entry.parentSessionId !== sessionId && entry.childSessionId !== sessionId) return true;
    if (entry.childSessionId === sessionId && entry.parentSessionId !== sessionId) affectedParents.add(entry.parentSessionId);
    return false;
  });
  return { remaining, changed: remaining.length !== entries.length, affectedParents };
}

export function listAllBatchedNotes(
  batches: Readonly<Record<string, readonly BatchedLeadReportRecord[] | undefined>> | undefined,
  parentSessionId: string,
): SubsessionQueuedNote[] {
  return (batches?.[parentSessionId] ?? []).map((record) => batchedRecordToQueuedNote(parentSessionId, record));
}

export function drainBatchedReports(
  batches: Record<string, BatchedLeadReportRecord[]> | undefined,
  parentSessionId: string,
): BatchedLeadReportRecord[] {
  const records = batches?.[parentSessionId];
  if (!records || records.length === 0 || !batches) return [];
  delete batches[parentSessionId];
  return records;
}

export function createLeadReportBatcher(options: {
  getBatches: () => Record<string, BatchedLeadReportRecord[]> | undefined;
  setBatches: (next: Record<string, BatchedLeadReportRecord[]>) => void;
  hasOtherActive: (parentSessionId: string, excludeChildId?: string) => boolean;
  later: (delayMs: number, fn: () => void) => void;
  now: () => number;
  windowMs?: number | undefined;
  idleSettleMs?: number | undefined;
  onFlush: (parentSessionId: string, records: BatchedLeadReportRecord[]) => Promise<void>;
  onPersist: () => Promise<void>;
  onNotify: (parentSessionId: string) => void;
}) {
  const timers = new Map<string, { cancel: () => void }>();
  const flushingParents = new Map<string, Promise<void>>();
  const cancel = (parentSessionId: string): void => {
    timers.get(parentSessionId)?.cancel();
    timers.delete(parentSessionId);
  };
  const schedule = (parentSessionId: string, excludeChildId?: string): void => {
    cancel(parentSessionId);
    const records = options.getBatches()?.[parentSessionId];
    if (!records || records.length === 0) return;
    const delay = nextBatchFlushDelayMs(
      records,
      options.hasOtherActive(parentSessionId, excludeChildId),
      options.now(),
      options.windowMs,
      options.idleSettleMs,
    );
    let cancelled = false;
    const handle = { cancel: () => { cancelled = true; } };
    timers.set(parentSessionId, handle);
    options.later(delay, () => {
      if (cancelled || timers.get(parentSessionId) !== handle) return;
      timers.delete(parentSessionId);
      void flush(parentSessionId).catch(() => undefined);
    });
  };
  const flush = async (parentSessionId: string): Promise<void> => {
    cancel(parentSessionId);
    while (flushingParents.has(parentSessionId)) {
      await flushingParents.get(parentSessionId)?.catch(() => undefined);
    }
    cancel(parentSessionId);
    const records = [...(options.getBatches()?.[parentSessionId] ?? [])];
    if (records.length === 0) return;
    const deliveredIds = new Set(records.map((record) => record.reportId));
    const run = (async () => {
      try {
        await options.onFlush(parentSessionId, records);
      } catch (error) {
        schedule(parentSessionId);
        throw error;
      }
      const current = options.getBatches() ?? {};
      const existing = current[parentSessionId];
      if (existing) {
        const remaining = existing.filter((record) => !deliveredIds.has(record.reportId));
        const next = { ...current };
        if (remaining.length === 0) delete next[parentSessionId];
        else next[parentSessionId] = remaining;
        options.setBatches(next);
        try {
          await options.onPersist();
        } finally {
          if (remaining.length > 0) schedule(parentSessionId);
          options.onNotify(parentSessionId);
        }
      }
    })();
    flushingParents.set(parentSessionId, run);
    try {
      await run;
    } finally {
      if (flushingParents.get(parentSessionId) === run) flushingParents.delete(parentSessionId);
    }
  };
  return {
    enqueue: async (parentSessionId: string, record: BatchedLeadReportRecord): Promise<void> => {
      const current = options.getBatches() ?? {};
      options.setBatches({ ...current, [parentSessionId]: appendBatchedLeadReport(current[parentSessionId], record) });
      await options.onPersist();
      if (!flushingParents.has(parentSessionId)) schedule(parentSessionId, record.childSessionId);
      options.onNotify(parentSessionId);
    },
    flush,
    isFlushing: (parentSessionId: string): boolean => flushingParents.has(parentSessionId),
    reschedule: (parentSessionId: string): void => {
      if (!flushingParents.has(parentSessionId)) schedule(parentSessionId);
    },
    scheduleAll: (): void => {
      for (const parentId of Object.keys(options.getBatches() ?? {})) schedule(parentId);
    },
    removeChild: (childSessionId: string, notify: boolean, fallbackParentId?: string): boolean => {
      const parents = removeChildFromBatchedReports(options.getBatches(), childSessionId);
      const affected = new Set(parents);
      if (fallbackParentId && hasBatchedReports(options.getBatches(), fallbackParentId)) {
        affected.add(fallbackParentId);
      }
      for (const parentId of affected) {
        if (!flushingParents.has(parentId)) schedule(parentId);
        if (notify) options.onNotify(parentId);
      }
      return parents.length > 0;
    },
    removeParent: (parentSessionId: string): boolean => {
      const batches = options.getBatches();
      if (batches?.[parentSessionId] === undefined) return false;
      cancel(parentSessionId);
      delete batches[parentSessionId];
      return true;
    },
    stop: (): void => {
      for (const timer of timers.values()) timer.cancel();
      timers.clear();
    },
  };
}
