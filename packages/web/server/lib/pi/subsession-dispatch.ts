import { randomUUID } from 'node:crypto';
import path from 'node:path';

import type { SessionSummary, SubsessionContextUsage, SubsessionQueuedNote, SubsessionQueuedNotesSnapshot, WireJson } from '@pialo/contracts';

import { PiHostError } from './errors.js';
import type { AgentSettlement } from '@pialo/contracts';
import type { SessionWakeBudget } from './session-wake-budget.js';
import { sanitizeNoteExcerpt, type SubsessionTurnEnding } from './subsession-notes-format.js';
import { cleanReportText, deliveryStateOf, formatSubsessionReport, needsUserReport, REPORT_CHAR_LIMIT, type DispatchDeliveryState } from './subsession-report.js';
import { createLeadReportBatcher, filterEntriesForDeletedSession, formatBatchedLeadReports, hasBatchedReports, isRoutineLeadSettlement, listAllBatchedNotes, toBatchedLeadReportRecord } from './lead-report-batch.js';
import {
  DISPATCH_SAFE_ID,
  commitDispatchDocument,
  emptyDispatchDocument,
  loadDispatchDocument,
  persistDispatchDocument,
  type DispatchDocument,
  type QueuedSummaryRecord,
  type SubsessionDispatchEntry,
} from './subsession-dispatch-store.js';

export type { DispatchDeliveryState, SubsessionDispatchEntry, QueuedSummaryRecord };
export { REPORT_CHAR_LIMIT };

export const DISPATCH_MAX_ENTRIES = 200;
export const QUEUED_SUMMARIES_MAX_PER_PARENT = 32;
export const BACKGROUND_HOLD_LIMIT_MS = 30 * 60_000;
export const BACKGROUND_GONE_GRACE_MS = 30_000;
export const HELD_RECHECK_MS = 60_000;
export const WATCHDOG_OBSERVE_MS = 60_000;
export const NEEDS_USER_DEBOUNCE_MS = 10_000;
export const SEND_RETRY_BASE_MS = 2_000;
export const SEND_RETRY_MAX_MS = 60_000;

export type DispatchOwnership = 'managed' | 'collaborative';
export type DispatchDeliveryKind = 'turn' | 'needs_user' | 'watchdog' | 'background_still_running' | 'background_ended' | 'detached' | 'deleted';

export interface DispatchDelivery {
  deliveryId: string;
  kind: DispatchDeliveryKind;
  payload: string;
  state: DispatchDeliveryState;
  childTitle?: string | undefined;
  userInterjected?: boolean | undefined;
  createdAt: number;
  attempts: number;
  leafId?: string | undefined;
}

export interface DispatchHeld {
  since: number;
  bodies: string[];
  interjections: string[];
  lastLeafId: string;
  ending?: SubsessionTurnEnding | undefined;
  waitsOnUser?: boolean | undefined;
  childTitle?: string | undefined;
  backgroundGoneSince?: number | undefined;
}

export interface ChildSettledInput {
  childSessionId: string;
  parentSessionId: string;
  parentDirectory: string;
  childDirectory: string;
  ownership: DispatchOwnership;
  wakeWhenDone: boolean;
  turnOrigin: 'user' | 'agent';
  ending: SubsessionTurnEnding;
  title: string;
  name?: string | undefined;
  worktreeBranch?: string | undefined;
  waitsOnUser: boolean;
  userInterjections?: string[] | undefined;
  contextUsage?: SubsessionContextUsage | undefined;
  body: string;
  leafId: string;
}

export interface WatchdogNotice {
  kind: 'stalled' | 'long_running';
  body: string;
}

export interface SubsessionDispatchSendOptions {
  customType: string;
  details: WireJson;
  deliverAs?: 'followUp' | 'steer' | undefined;
  wakeIfIdle?: boolean | undefined;
}

export interface SubsessionDispatchDependencies {
  dataDir: string;
  budget: SessionWakeBudget;
  getSessionEntry: (sessionId: string) => {
    session: { isStreaming: boolean; isIdle: boolean; pendingMessageCount: number };
    disposed: boolean;
    awaitingSettlement?: boolean | undefined;
    heldInputs?: unknown;
    manualCompactionInProgress?: boolean | undefined;
    piCompactionInProgress?: boolean | undefined;
    treeNavigationInProgress?: boolean | undefined;
    delegationTransition?: unknown;
    webUi: { pending: () => { id: string } | null };
    toolResponses: { hasPending: () => boolean; pendingToolCallId?: () => string | null | undefined };
  } | undefined;
  isDeletionFrozen: (sessionId: string) => boolean;
  isSessionRemoved: (sessionId: string) => boolean;
  isSessionArchived?: ((sessionId: string) => Promise<boolean>) | undefined;
  findSession: (sessionId: string) => Promise<SessionSummary | null>;
  ensureAttached: (sessionId: string, directory: string) => Promise<void>;
  sendHostMessage: (sessionId: string, content: string, options: SubsessionDispatchSendOptions) => Promise<void>;
  parentBranchHasDelivery: (parentSessionId: string, deliveryId: string) => Promise<boolean>;
  ownWorkProbe: (childSessionId: string) => Promise<{ running: string[]; waitsOnAnswer: boolean } | null>;
  onQueuedNotesChanged: (parentSessionId: string) => void;
  onWakeDelivered?: ((parentSessionId: string) => void) | undefined;
  isLeadSession?: ((sessionId: string) => boolean) | undefined;
  isLeadImmediateWake?: (() => Promise<boolean> | boolean) | undefined;
  leadBatchWindowMs?: number | undefined;
  leadIdleSettleMs?: number | undefined;
  now?: (() => number) | undefined;
  schedule?: ((delayMs: number, fn: () => void) => void) | undefined;
}

export interface EntryBusy {
  streaming: boolean;
  occupied: boolean;
  blocked: boolean;
}

export interface SubsessionDispatchRuntime {
  registerChild: (input: {
    parentSessionId: string;
    parentDirectory: string;
    childSessionId: string;
    childDirectory: string;
    ownership: DispatchOwnership;
    wakeWhenDone: boolean;
  }) => void;
  onChildSettled: (input: ChildSettledInput) => Promise<void>;
  onChildDisposed: (childSessionId: string) => Promise<void>;
  onChildNeedsInputChanged: (childSessionId: string) => void;
  onParentSettled: (parentSessionId: string, settlement: AgentSettlement | null) => void;
  onParentUserMessage: (parentSessionId: string) => void;
  enqueueWatchdogNotice: (childSessionId: string, notice: WatchdogNotice) => Promise<void>;
  releaseAndRemoveChild: (childSessionId: string) => Promise<void>;
  listQueuedNotes: (parentSessionId: string) => Promise<SubsessionQueuedNotesSnapshot>;
  pendingQueuedSummaries: (parentSessionId: string) => SubsessionQueuedNote[];
  hasPendingDeliveryForParent: (parentSessionId: string) => boolean;
  trackedChildren: () => string[];
  ownershipOf: (childSessionId: string) => DispatchOwnership | undefined;
  consumeQueuedSummaries: (parentSessionId: string, noteIds: readonly string[]) => Promise<void>;
  resumeWake: (sessionId: string) => Promise<void>;
  onSessionDeleted: (sessionId: string) => Promise<void>;
  flushWrites: () => Promise<void>;
  start: () => void;
  stop: () => void;
}

const queuedEndingOf = (state: DispatchDeliveryState): SubsessionTurnEnding => (
  state === 'failed' ? 'failed' : state === 'stopped' ? 'stopped' : state === 'lost' ? 'lost' : 'finished'
);

export function createSubsessionDispatchRuntime(dependencies: SubsessionDispatchDependencies): SubsessionDispatchRuntime {
  const now = dependencies.now ?? (() => Date.now());
  const schedule = dependencies.schedule ?? ((delayMs: number, fn: () => void) => {
    const timer = setTimeout(fn, delayMs);
    timer.unref?.();
  });
  const file = path.join(dependencies.dataDir, 'subsession-dispatch.json');
  const isLead = dependencies.isLeadSession ?? (() => false);

  let document: DispatchDocument = emptyDispatchDocument();
  let writeChain: Promise<unknown> = Promise.resolve();
  let stopped = false;
  const timers = new Set<{ cancel: () => void }>();

  const later = (delayMs: number, fn: () => void): void => {
    if (stopped) return;
    let cancelled = false;
    const handle = {
      cancel: () => {
        cancelled = true;
      },
    };
    const wrapped = () => {
      timers.delete(handle);
      if (stopped || cancelled) return;
      fn();
    };
    schedule(delayMs, wrapped);
    timers.add(handle);
  };

  let loadFailed = false;
  const load = (): void => {
    const result = loadDispatchDocument(file);
    document = result.document;
    loadFailed = result.loadFailed;
  };

  const persist = (): void => {
    if (loadFailed) {
      throw new PiHostError('INTERNAL_ERROR', 'The subsession dispatch store is unreadable; refusing to overwrite it.');
    }
    document.wakeStates = Object.fromEntries(dependencies.budget.snapshot().map((entry) => [entry.sessionId, entry.state]));
    persistDispatchDocument(dependencies.dataDir, file, document);
  };

  const mutate = (fn: () => boolean): Promise<void> => {
    const next = writeChain.then(async () => {
      if (!fn()) return;
      await commitDispatchDocument(file, () => {
        persist();
      });
    });
    writeChain = next.catch(() => undefined);
    return next;
  };

  load();
  dependencies.budget.hydrate(Object.entries(document.wakeStates).map(([sessionId, state]) => ({ sessionId, state })));

  const entryOf = (childSessionId: string): SubsessionDispatchEntry | undefined => (
    document.entries.find((entry) => entry.childSessionId === childSessionId)
  );

  const entryById = (id: string): SubsessionDispatchEntry | undefined => (
    document.entries.find((entry) => entry.id === id)
  );

  const notify = (parentSessionId: string): void => {
    if (stopped) return;
    try {
      dependencies.onQueuedNotesChanged(parentSessionId);
    } catch {
      return;
    }
  };

  const evictForCapacity = (): void => {
    while (document.entries.length >= DISPATCH_MAX_ENTRIES) {
      const candidates = document.entries
        .filter((entry) => entry.ownership === 'collaborative' && entry.pendingDelivery === undefined && entry.held === undefined)
        .sort((left, right) => left.updatedAt - right.updatedAt);
      const victim = candidates[0];
      if (!victim) {
        throw new PiHostError('INTERNAL_ERROR', 'The subsession dispatch store is full with active tracked subsessions.');
      }
      document.entries = document.entries.filter((entry) => entry.id !== victim.id);
    }
  };

  const upsertEntry = (input: {
    parentSessionId: string;
    parentDirectory: string;
    childSessionId: string;
    childDirectory: string;
    ownership: DispatchOwnership;
    wakeWhenDone: boolean;
  }): SubsessionDispatchEntry => {
    const existing = entryOf(input.childSessionId);
    if (existing) {
      existing.parentDirectory = input.parentDirectory;
      existing.childDirectory = input.childDirectory;
      if (input.ownership === 'managed') existing.ownership = 'managed';
      existing.wakeWhenDone = input.wakeWhenDone;
      existing.updatedAt = now();
      return existing;
    }
    evictForCapacity();
    const created: SubsessionDispatchEntry = {
      id: randomUUID(),
      parentSessionId: input.parentSessionId,
      parentDirectory: input.parentDirectory,
      childSessionId: input.childSessionId,
      childDirectory: input.childDirectory,
      ownership: input.ownership,
      follow: true,
      wakeWhenDone: input.wakeWhenDone,
      createdAt: now(),
      updatedAt: now(),
    };
    document.entries.push(created);
    return created;
  };

  const busyOf = (sessionId: string): EntryBusy => {
    const entry = dependencies.getSessionEntry(sessionId);
    if (!entry || entry.disposed) return { streaming: false, occupied: false, blocked: false };
    const streaming = entry.session.isStreaming === true;
    const blocked = entry.session.pendingMessageCount > 0
      || entry.heldInputs !== undefined
      || entry.manualCompactionInProgress === true
      || entry.piCompactionInProgress === true
      || entry.treeNavigationInProgress === true
      || entry.delegationTransition !== undefined
      || entry.toolResponses.hasPending()
      || entry.webUi.pending() !== null;
    return { streaming, occupied: streaming || blocked, blocked };
  };

  const retryDelayMs = (attempts: number): number => (
    Math.min(SEND_RETRY_MAX_MS, SEND_RETRY_BASE_MS * 2 ** Math.max(0, attempts - 1))
  );

  const scheduleRetry = (entry: SubsessionDispatchEntry): void => {
    const delay = retryDelayMs((entry.pendingDelivery?.attempts ?? 0) + 1);
    later(delay, () => {
      void deliverEntry(entry.id);
    });
  };

  const bumpAndScheduleRetry = (entry: SubsessionDispatchEntry): void => {
    if (entry.pendingDelivery) {
      entry.pendingDelivery = { ...entry.pendingDelivery, attempts: entry.pendingDelivery.attempts + 1 };
      entry.updatedAt = now();
      void mutate(() => true);
    }
    scheduleRetry(entry);
  };

  const markDelivered = (entry: SubsessionDispatchEntry, leafId?: string): void => {
    delete entry.pendingDelivery;
    if (leafId !== undefined) entry.lastDeliveredLeafId = leafId;
    entry.updatedAt = now();
  };

  const deliveringEntryIds = new Set<string>();

  const deliverEntry = async (entryId: string): Promise<void> => {
    if (deliveringEntryIds.has(entryId)) return;
    const entry = entryById(entryId);
    const delivery = entry?.pendingDelivery;
    if (!entry || !delivery) return;
    deliveringEntryIds.add(entryId);
    try {
      await deliverEntryInner(entry, delivery);
    } finally {
      deliveringEntryIds.delete(entryId);
    }
  };

  const deliverEntryInner = async (entry: SubsessionDispatchEntry, delivery: DispatchDelivery): Promise<void> => {
    const parentSessionId = entry.parentSessionId;
    if (dependencies.isSessionRemoved(parentSessionId)) {
      document.entries = document.entries.filter((candidate) => candidate.id !== entry.id);
      await mutate(() => true);
      return;
    }
    if (await dependencies.isSessionArchived?.(parentSessionId) === true) return;
    if (dependencies.isDeletionFrozen(parentSessionId)) {
      bumpAndScheduleRetry(entry);
      return;
    }
    let parentEntry = dependencies.getSessionEntry(parentSessionId);
    if (!parentEntry) {
      let summary: SessionSummary | null;
      try {
        summary = await dependencies.findSession(parentSessionId);
      } catch {
        bumpAndScheduleRetry(entry);
        return;
      }
      if (!summary) {
        document.entries = document.entries.filter((candidate) => candidate.id !== entry.id);
        await mutate(() => true);
        return;
      }
      if (summary.archivedAt !== undefined) return;
      await dependencies.ensureAttached(parentSessionId, entry.parentDirectory).catch(() => undefined);
      parentEntry = dependencies.getSessionEntry(parentSessionId);
      if (!parentEntry) {
        bumpAndScheduleRetry(entry);
        return;
      }
    }
    const busy = busyOf(parentSessionId);
    if (busy.blocked) {
      bumpAndScheduleRetry(entry);
      return;
    }
    const duplicate = await dependencies.parentBranchHasDelivery(parentSessionId, delivery.deliveryId).catch(() => false);
    if (duplicate) {
      markDelivered(entry, delivery.leafId);
      await mutate(() => true);
      return;
    }
    let wakeIfIdle = false;
    let deliverAs: 'followUp' | 'steer' | undefined;
    if (parentEntry.session.isStreaming) {
      deliverAs = 'steer';
    } else {
      const allowed = dependencies.budget.canAutoWake(parentSessionId, isLead(parentSessionId));
      if (!allowed.ok) {
        notify(parentSessionId);
        return;
      }
      wakeIfIdle = true;
    }
    try {
      await dependencies.sendHostMessage(parentSessionId, delivery.payload, {
        customType: 'subsession-report',
        details: { deliveryId: delivery.deliveryId, childSessionId: entry.childSessionId, state: delivery.state, kind: delivery.kind },
        deliverAs,
        wakeIfIdle,
      });
    } catch {
      entry.pendingDelivery = { ...delivery, attempts: delivery.attempts + 1 };
      await mutate(() => true);
      scheduleRetry(entry);
      return;
    }
    if (wakeIfIdle) {
      dependencies.budget.consumeAutoWake(parentSessionId, isLead(parentSessionId));
      dependencies.onWakeDelivered?.(parentSessionId);
    }
    markDelivered(entry, delivery.leafId);
    await mutate(() => true);
    notify(parentSessionId);
    const queued = entry.queuedDelivery;
    if (queued) {
      delete entry.queuedDelivery;
      entry.pendingDelivery = queued;
      entry.updatedAt = now();
      await mutate(() => true);
      void deliverEntry(entry.id);
    }
  };

  const enqueueDelivery = async (entry: SubsessionDispatchEntry, delivery: DispatchDelivery): Promise<void> => {
    if (entry.pendingDelivery) {
      entry.queuedDelivery = delivery;
      entry.updatedAt = now();
      await mutate(() => true);
      return;
    }
    entry.pendingDelivery = delivery;
    entry.updatedAt = now();
    await mutate(() => true);
    await deliverEntry(entry.id);
  };

  const flushHeld = async (entry: SubsessionDispatchEntry, options: { runningWork?: string[] | undefined; backgroundEnded?: boolean | undefined; stillRunning?: boolean | undefined } = {}): Promise<void> => {
    const held = entry.held;
    if (!held) return;
    delete entry.held;
    leadBatcher.reschedule(entry.parentSessionId);
    const ending = held.ending ?? 'finished';
    const payload = formatSubsessionReport({
      childSessionId: entry.childSessionId,
      title: held.childTitle ?? entry.childSessionId,
      ending,
      turnOrigin: 'agent',
      bodies: held.bodies,
      interjections: held.interjections,
      runningWork: options.runningWork,
      backgroundEnded: options.backgroundEnded,
    });
    const kind: DispatchDeliveryKind = options.backgroundEnded === true
      ? 'background_ended'
      : options.stillRunning === true ? 'background_still_running' : 'turn';
    await enqueueDelivery(entry, {
      deliveryId: randomUUID(),
      kind,
      payload,
      childTitle: held.childTitle,
      userInterjected: held.interjections.length > 0,
      state: deliveryStateOf(ending),
      createdAt: now(),
      attempts: 0,
      leafId: held.lastLeafId,
    });
  };

  const childNeedsUser = (childSessionId: string): string | undefined => {
    const entry = dependencies.getSessionEntry(childSessionId);
    if (!entry || entry.disposed) return undefined;
    const dialog = entry.webUi.pending();
    if (dialog !== null) return `dialog:${dialog.id}`;
    const toolCallId = entry.toolResponses.pendingToolCallId?.();
    return toolCallId === undefined || toolCallId === null ? undefined : `tool:${toolCallId}`;
  };

  const scheduleHeldRecheck = (entry: SubsessionDispatchEntry): void => {
    later(HELD_RECHECK_MS, () => {
      void recheckHeld(entry.id);
    });
  };

  const recheckHeld = async (entryId: string): Promise<void> => {
    const entry = entryById(entryId);
    if (!entry?.held) return;
    if (dependencies.isSessionRemoved(entry.childSessionId)) {
      await flushHeld(entry);
      return;
    }
    let probe: { running: string[]; waitsOnAnswer: boolean } | null = null;
    let probeFailed = false;
    try {
      probe = await dependencies.ownWorkProbe(entry.childSessionId);
    } catch {
      probeFailed = true;
    }
    const held = entryById(entryId)?.held;
    if (!held) return;
    const childEntry = dependencies.getSessionEntry(entry.childSessionId);
    const childWaiting = childNeedsUser(entry.childSessionId) !== undefined;
    const childGone = !childEntry || childEntry.disposed;
    if (childWaiting || childGone) {
      await flushHeld(entry);
      return;
    }
    if (!probeFailed && probe !== null && probe.running.length === 0) {
      if (!childEntry.session.isStreaming) {
        const goneSince = held.backgroundGoneSince ?? now();
        if (now() - goneSince < BACKGROUND_GONE_GRACE_MS) {
          entry.held = { ...held, backgroundGoneSince: goneSince };
          await mutate(() => true);
          later(BACKGROUND_GONE_GRACE_MS, () => {
            void recheckHeld(entryId);
          });
          return;
        }
        await flushHeld(entry, { backgroundEnded: true });
        return;
      }
      entry.held = { ...held, backgroundGoneSince: undefined };
      scheduleHeldRecheck(entry);
      return;
    }
    entry.held = { ...held, backgroundGoneSince: undefined };
    if (probeFailed) {
      scheduleHeldRecheck(entry);
      return;
    }
    if (probe !== null && now() - held.since >= BACKGROUND_HOLD_LIMIT_MS) {
      await flushHeld(entry, { runningWork: probe.running, stillRunning: true });
      entry.watchingBackground = true;
      await mutate(() => true);
      scheduleWatch(entry.id);
      return;
    }
    scheduleHeldRecheck(entry);
  };

  const scheduleWatch = (entryId: string): void => {
    later(WATCHDOG_OBSERVE_MS, () => {
      void watchBackground(entryId, undefined);
    });
  };

  const watchBackground = async (entryId: string, goneSince: number | undefined): Promise<void> => {
    const entry = entryById(entryId);
    if (!entry?.watchingBackground) return;
    let probe: { running: string[]; waitsOnAnswer: boolean } | null = null;
    try {
      probe = await dependencies.ownWorkProbe(entry.childSessionId);
    } catch {
      probe = { running: ['unknown'], waitsOnAnswer: false };
    }
    if (probe !== null && probe.running.length > 0) {
      scheduleWatch(entryId);
      return;
    }
    const since = goneSince ?? now();
    if (now() - since < BACKGROUND_GONE_GRACE_MS) {
      later(BACKGROUND_GONE_GRACE_MS, () => {
        void watchBackground(entryId, since);
      });
      return;
    }
    const childEntry = dependencies.getSessionEntry(entry.childSessionId);
    if (childEntry && !childEntry.disposed && childEntry.session.isStreaming) {
      entry.watchingBackground = false;
      await mutate(() => true);
      return;
    }
    entry.watchingBackground = false;
    await mutate(() => true);
    const payload = formatSubsessionReport({
      childSessionId: entry.childSessionId,
      title: entry.childSessionId,
      ending: 'finished',
      turnOrigin: 'agent',
      bodies: [],
      backgroundEnded: true,
    });
    await enqueueDelivery(entry, {
      deliveryId: randomUUID(),
      kind: 'background_ended',
      payload,
      state: 'completed',
      createdAt: now(),
      attempts: 0,
      leafId: entry.lastDeliveredLeafId ?? '',
    });
  };

  const appendQueuedSummary = async (input: ChildSettledInput): Promise<void> => {
    const { excerpt, totalChars } = sanitizeNoteExcerpt(input.body);
    const record: QueuedSummaryRecord = {
      noteId: randomUUID(),
      childSessionId: input.childSessionId,
      title: input.title.slice(0, 200) || 'Session',
      ending: input.ending,
      turnOrigin: input.turnOrigin,
      excerpt,
      totalChars,
      createdAt: now(),
    };
    if (input.name !== undefined) record.name = input.name;
    if (input.worktreeBranch !== undefined) record.worktreeBranch = input.worktreeBranch;
    if (input.waitsOnUser) record.waitsOnUser = true;
    if (input.contextUsage !== undefined) record.contextUsage = input.contextUsage;
    const queue = document.queuedSummaries[input.parentSessionId] ?? [];
    queue.push(record);
    document.queuedSummaries[input.parentSessionId] = queue.slice(-QUEUED_SUMMARIES_MAX_PER_PARENT);
    await mutate(() => true);
    notify(input.parentSessionId);
  };

  const toQueuedNote = (record: QueuedSummaryRecord, parentSessionId: string): SubsessionQueuedNote => {
    const note: SubsessionQueuedNote = {
      noteId: record.noteId,
      parentSessionId,
      childSessionId: record.childSessionId,
      title: record.title,
      ending: record.ending,
      turnOrigin: record.turnOrigin,
      excerpt: record.excerpt,
      totalChars: record.totalChars,
      createdAt: record.createdAt,
    };
    if (record.name !== undefined) note.name = record.name;
    if (record.worktreeBranch !== undefined) note.worktreeBranch = record.worktreeBranch;
    if (record.waitsOnUser !== undefined) note.waitsOnUser = record.waitsOnUser;
    if (record.contextUsage !== undefined) note.contextUsage = record.contextUsage;
    return note;
  };

  const needsUserTimers = new Map<string, { interactionId: string; cancel: () => void }>();
  const leadBatcher = createLeadReportBatcher({
    getBatches: () => document.batchedLeadReports,
    setBatches: (next) => { document.batchedLeadReports = next; },
    hasOtherActive: (parentSessionId, excludeChildId) => document.entries.some((entry) => {
      if (entry.parentSessionId !== parentSessionId || entry.ownership !== 'managed' || entry.childSessionId === excludeChildId) return false;
      const live = dependencies.getSessionEntry(entry.childSessionId);
      return entry.held !== undefined || (live !== undefined && !live.disposed && live.session.isStreaming === true);
    }),
    later, now, windowMs: dependencies.leadBatchWindowMs, idleSettleMs: dependencies.leadIdleSettleMs,
    onPersist: () => mutate(() => true), onNotify: notify,
    onFlush: async (parentSessionId, records) => {
      const last = records[records.length - 1];
      const target = last ? (entryOf(last.childSessionId) ?? document.entries.find((item) => item.parentSessionId === parentSessionId)) : undefined;
      if (!target || !last) { await mutate(() => true); notify(parentSessionId); return; }
      await enqueueDelivery(target, { deliveryId: randomUUID(), kind: 'turn', payload: formatBatchedLeadReports(records), childTitle: records.length === 1 ? last.childTitle : `${records.length} batched reports`, state: 'completed', createdAt: now(), attempts: 0, leafId: last.leafId });
      notify(parentSessionId);
    },
  });

  return {
    registerChild: (input) => {
      if (!DISPATCH_SAFE_ID.test(input.parentSessionId) || !DISPATCH_SAFE_ID.test(input.childSessionId)) {
        throw new PiHostError('INVALID_PARAMS', 'Invalid subsession id');
      }
      upsertEntry(input);
      void mutate(() => true);
    },

    onChildSettled: async (input) => {
      if (stopped) return;
      if (dependencies.isSessionRemoved(input.parentSessionId)) return;
      const entry = upsertEntry(input);
      const childTitle = input.title.slice(0, 200) || entry.childSessionId;
      if (input.ownership === 'managed') {
        let probe: { running: string[]; waitsOnAnswer: boolean } | null = null;
        let probeFailed = false;
        try {
          probe = await dependencies.ownWorkProbe(input.childSessionId);
        } catch {
          probeFailed = true;
        }
        const hasWork = probeFailed || (probe !== null && probe.running.length > 0);
        const settledClean = input.ending === 'finished' && input.waitsOnUser !== true
          && childNeedsUser(input.childSessionId) === undefined;
        if (hasWork && settledClean) {
          const held = entry.held ?? { since: now(), bodies: [], interjections: [], lastLeafId: input.leafId };
          if (held.bodies.length === 0) held.since = now();
          held.bodies.push(input.body);
          held.bodies = held.bodies.slice(-64);
          held.interjections.push(...(input.userInterjections ?? []));
          held.interjections = held.interjections.slice(-64);
          held.lastLeafId = input.leafId;
          held.ending = input.ending;
          held.waitsOnUser = input.waitsOnUser;
          held.childTitle = childTitle;
          entry.held = held;
          entry.watchingBackground = false;
          await mutate(() => true);
          scheduleHeldRecheck(entry);
          return;
        }
        if (entry.held) {
          const held = entry.held;
          held.bodies.push(input.body);
          held.bodies = held.bodies.slice(-64);
          held.interjections.push(...(input.userInterjections ?? []));
          held.interjections = held.interjections.slice(-64);
          held.lastLeafId = input.leafId;
          held.ending = input.ending;
          held.waitsOnUser = input.waitsOnUser;
          held.childTitle = childTitle;
          await flushHeld(entry, { runningWork: probe?.running });
          return;
        }
      }
      const shouldWake = input.ownership === 'managed'
        || (input.wakeWhenDone && input.turnOrigin === 'agent' && input.ending !== 'stopped');
      if (!shouldWake) {
        await appendQueuedSummary(input);
        return;
      }
      const payload = formatSubsessionReport({
        childSessionId: input.childSessionId,
        title: input.title,
        ending: input.ending,
        turnOrigin: input.turnOrigin,
        bodies: [input.body],
        interjections: input.userInterjections,
      });
      if (isRoutineLeadSettlement({ parentIsLead: isLead(input.parentSessionId), ownership: input.ownership, ending: input.ending, waitsOnUser: input.waitsOnUser, userInterjections: input.userInterjections }) && await dependencies.isLeadImmediateWake?.() !== true) {
        await leadBatcher.enqueue(input.parentSessionId, toBatchedLeadReportRecord({ reportId: randomUUID(), childSessionId: input.childSessionId, childTitle, payload, leafId: input.leafId, createdAt: now(), name: input.name, worktreeBranch: input.worktreeBranch }));
        return;
      }
      await leadBatcher.flush(input.parentSessionId);
      await enqueueDelivery(entry, {
        deliveryId: randomUUID(),
        kind: 'turn',
        payload,
        childTitle,
        userInterjected: (input.userInterjections?.length ?? 0) > 0,
        state: deliveryStateOf(input.ending),
        createdAt: now(),
        attempts: 0,
        leafId: input.leafId,
      });
    },

    onChildDisposed: async (childSessionId) => {
      const entry = entryOf(childSessionId);
      if (!entry) return;
      if (entry.held) {
        await flushHeld(entry);
        return;
      }
      leadBatcher.reschedule(entry.parentSessionId);
      if (entry.pendingDelivery) return;
      const payload = formatSubsessionReport({
        childSessionId: entry.childSessionId,
        title: entry.childSessionId,
        ending: 'lost',
        turnOrigin: 'agent',
        bodies: [],
      });
      await enqueueDelivery(entry, {
        deliveryId: randomUUID(),
        kind: 'turn',
        payload,
        state: 'lost',
        createdAt: now(),
        attempts: 0,
        leafId: entry.lastDeliveredLeafId ?? '',
      });
    },

    onChildNeedsInputChanged: (childSessionId) => {
      const entry = entryOf(childSessionId);
      const existing = needsUserTimers.get(childSessionId);
      const interactionId = childNeedsUser(childSessionId);
      if (!entry || entry.ownership !== 'collaborative' || interactionId === undefined) {
        if (existing) {
          existing.cancel();
          needsUserTimers.delete(childSessionId);
        }
        return;
      }
      if (entry.notifiedInteractionIds?.includes(interactionId)) return;
      if (existing?.interactionId === interactionId) return;
      if (existing) existing.cancel();
      needsUserTimers.delete(childSessionId);
      const since = now();
      let cancelled = false;
      const timer = {
        interactionId,
        cancel: () => {
          cancelled = true;
        },
      };
      later(NEEDS_USER_DEBOUNCE_MS, () => {
        if (cancelled || stopped) return;
        needsUserTimers.delete(childSessionId);
        const current = childNeedsUser(childSessionId);
        const live = entryOf(childSessionId);
        if (!live || current !== interactionId) return;
        if (now() - since < NEEDS_USER_DEBOUNCE_MS) return;
        live.notifiedInteractionIds = [...(live.notifiedInteractionIds ?? []), interactionId].slice(-64);
        void mutate(() => true).then(() => leadBatcher.flush(live.parentSessionId)).then(() => enqueueDelivery(live, {
          deliveryId: randomUUID(),
          kind: 'needs_user',
          payload: needsUserReport(live.childSessionId, live.childSessionId, interactionId),
          state: 'needs_user',
          createdAt: now(),
          attempts: 0,
          leafId: live.lastDeliveredLeafId ?? '',
        }));
      });
      needsUserTimers.set(childSessionId, timer);
    },

    onParentSettled: (parentSessionId, settlement) => {
      dependencies.budget.noteTurnEnded(parentSessionId, settlement);
      void mutate(() => true);
      notify(parentSessionId);
    },

    onParentUserMessage: (parentSessionId) => {
      dependencies.budget.noteUserMessage(parentSessionId);
      void mutate(() => true);
      for (const entry of document.entries) {
        if (entry.parentSessionId === parentSessionId && entry.pendingDelivery) {
          void deliverEntry(entry.id);
        }
      }
      notify(parentSessionId);
    },

    enqueueWatchdogNotice: async (childSessionId, notice) => {
      const entry = entryOf(childSessionId);
      if (!entry) return;
      const payload = [
        `<subsession-watchdog kind="${notice.kind}" session="${childSessionId}">`,
        `  ${cleanReportText(notice.body).split('\n').map((line) => `  ${line}`).join('\n')}`,
        '</subsession-watchdog>',
      ].join('\n');
      await leadBatcher.flush(entry.parentSessionId);
      await enqueueDelivery(entry, {
        deliveryId: randomUUID(),
        kind: 'watchdog',
        payload,
        state: 'working',
        createdAt: now(),
        attempts: 0,
        leafId: entry.lastDeliveredLeafId ?? '',
      });
    },

    releaseAndRemoveChild: async (childSessionId) => {
      const entry = entryOf(childSessionId);
      if (!entry) return;
      if (entry.held) await flushHeld(entry);
      document.entries = document.entries.filter((candidate) => candidate.id !== entry.id);
      for (const [parentId, queue] of Object.entries(document.queuedSummaries)) {
        const remaining = queue.filter((record) => record.childSessionId !== childSessionId);
        if (remaining.length === queue.length) continue;
        if (remaining.length === 0) delete document.queuedSummaries[parentId];
        else document.queuedSummaries[parentId] = remaining;
        notify(parentId);
      }
      leadBatcher.removeChild(childSessionId, true, entry.parentSessionId);
      await mutate(() => true);
    },

    listQueuedNotes: async (parentSessionId) => {
      const notes: SubsessionQueuedNote[] = [];
      for (const entry of document.entries) {
        if (entry.parentSessionId !== parentSessionId) continue;
        const delivery = entry.pendingDelivery ?? entry.queuedDelivery;
        if (!delivery || delivery.kind === 'deleted') continue;
        const { excerpt, totalChars } = sanitizeNoteExcerpt(delivery.payload);
        const note: SubsessionQueuedNote = {
          noteId: delivery.deliveryId,
          parentSessionId,
          childSessionId: entry.childSessionId,
          title: delivery.childTitle ?? entry.childSessionId,
          ending: queuedEndingOf(delivery.state),
          turnOrigin: 'agent',
          excerpt,
          totalChars,
          createdAt: delivery.createdAt,
        };
        if (delivery.userInterjected === true) note.userInterjected = true;
        notes.push(note);
      }
      for (const record of document.queuedSummaries[parentSessionId] ?? []) {
        notes.push(toQueuedNote(record, parentSessionId));
      }
      notes.push(...listAllBatchedNotes(document.batchedLeadReports, parentSessionId));
      return {
        parentSessionId,
        notes,
        wakePausedReason: dependencies.budget.pauseReasonOf(parentSessionId),
      };
    },

    pendingQueuedSummaries: (parentSessionId) => (
      (document.queuedSummaries[parentSessionId] ?? []).map((record) => toQueuedNote(record, parentSessionId))
    ),

    hasPendingDeliveryForParent: (parentSessionId) => (
      loadFailed || leadBatcher.isFlushing(parentSessionId) || hasBatchedReports(document.batchedLeadReports, parentSessionId) || document.entries.some((entry) => (
        entry.parentSessionId === parentSessionId
        && (entry.pendingDelivery !== undefined || entry.queuedDelivery !== undefined)
      ))
    ),

    trackedChildren: () => document.entries.map((entry) => entry.childSessionId),

    ownershipOf: (childSessionId) => (
      document.entries.find((entry) => entry.childSessionId === childSessionId)?.ownership
    ),

    consumeQueuedSummaries: async (parentSessionId, noteIds) => {
      const ids = new Set(noteIds);
      if (ids.size === 0) return;
      const queue = document.queuedSummaries[parentSessionId];
      if (queue === undefined) return;
      const remaining = queue.filter((record) => !ids.has(record.noteId));
      if (remaining.length === queue.length) return;
      if (remaining.length === 0) delete document.queuedSummaries[parentSessionId];
      else document.queuedSummaries[parentSessionId] = remaining;
      await mutate(() => true);
      notify(parentSessionId);
    },

    resumeWake: async (sessionId) => {
      dependencies.budget.resumeWake(sessionId);
      await mutate(() => true);
      await leadBatcher.flush(sessionId);
      const pending = document.entries.filter((entry) => entry.parentSessionId === sessionId && entry.pendingDelivery);
      for (const entry of pending) {
        void deliverEntry(entry.id);
      }
      notify(sessionId);
    },

    onSessionDeleted: async (sessionId) => {
      const deleted = filterEntriesForDeletedSession(document.entries, sessionId);
      document.entries = deleted.remaining;
      let changed = deleted.changed;
      if (document.queuedSummaries[sessionId] !== undefined) { delete document.queuedSummaries[sessionId]; changed = true; }
      if (document.wakeStates[sessionId] !== undefined) { delete document.wakeStates[sessionId]; changed = true; }
      if (leadBatcher.removeParent(sessionId)) changed = true;
      if (leadBatcher.removeChild(sessionId, false)) changed = true;
      for (const parentId of deleted.affectedParents) leadBatcher.reschedule(parentId);
      dependencies.budget.forget(sessionId);
      if (!changed) return;
      await mutate(() => true);
    },

    flushWrites: async (): Promise<void> => {
      await writeChain;
    },

    start: () => {
      for (const entry of document.entries) {
        if (entry.pendingDelivery) {
          later(retryDelayMs(entry.pendingDelivery.attempts), () => {
            void deliverEntry(entry.id);
          });
        }
        if (entry.held) scheduleHeldRecheck(entry);
        if (entry.watchingBackground) scheduleWatch(entry.id);
      }
      leadBatcher.scheduleAll();
    },

    stop: () => {
      stopped = true;
      for (const timer of timers) timer.cancel();
      timers.clear();
      leadBatcher.stop();
      for (const timer of needsUserTimers.values()) timer.cancel();
      needsUserTimers.clear();
    },
  };
}
