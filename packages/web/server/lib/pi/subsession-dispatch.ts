import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import type { SessionSummary, SubsessionContextUsage, SubsessionQueuedNote, SubsessionQueuedNotesSnapshot, WireJson } from '@pialo/contracts';
import { z } from 'zod';

import { writeFileAtomicSync } from '../shared/atomic-write.js';
import { withFileLock } from '../shared/file-lock.js';
import { PiHostError } from './errors.js';
import type { AgentSettlement } from '@pialo/contracts';
import type { PersistedWakeState, SessionWakeBudget } from './session-wake-budget.js';
import { sanitizeNoteExcerpt, type SubsessionTurnEnding } from './subsession-notes-format.js';
import { cleanReportText, deliveryStateOf, formatSubsessionReport, needsUserReport, REPORT_CHAR_LIMIT, type DispatchDeliveryState } from './subsession-report.js';
export type { DispatchDeliveryState };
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
}

export interface SubsessionDispatchEntry {
  id: string;
  parentSessionId: string;
  parentDirectory: string;
  childSessionId: string;
  childDirectory: string;
  ownership: DispatchOwnership;
  follow: boolean;
  wakeWhenDone: boolean;
  lastDeliveredLeafId?: string | undefined;
  notifiedInteractionIds?: string[] | undefined;
  pendingDelivery?: DispatchDelivery | undefined;
  held?: DispatchHeld | undefined;
  watchingBackground?: boolean | undefined;
  createdAt: number;
  updatedAt: number;
}

interface QueuedSummaryRecord {
  noteId: string;
  childSessionId: string;
  title: string;
  ending: SubsessionTurnEnding;
  turnOrigin: 'user' | 'agent';
  excerpt: string;
  totalChars: number;
  createdAt: number;
  name?: string | undefined;
  worktreeBranch?: string | undefined;
  waitsOnUser?: boolean | undefined;
  contextUsage?: SubsessionContextUsage | undefined;
}

interface DispatchDocument {
  version: 1;
  wakeStates: Record<string, PersistedWakeState>;
  entries: SubsessionDispatchEntry[];
  queuedSummaries: Record<string, QueuedSummaryRecord[]>;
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
  findSession: (sessionId: string) => Promise<SessionSummary | null>;
  ensureAttached: (sessionId: string, directory: string) => Promise<void>;
  sendHostMessage: (sessionId: string, content: string, options: SubsessionDispatchSendOptions) => Promise<void>;
  parentBranchHasDelivery: (parentSessionId: string, deliveryId: string) => Promise<boolean>;
  ownWorkProbe: (childSessionId: string) => Promise<{ running: string[]; waitsOnAnswer: boolean } | null>;
  onQueuedNotesChanged: (parentSessionId: string) => void;
  onWakeDelivered?: ((parentSessionId: string) => void) | undefined;
  isLeadSession?: ((sessionId: string) => boolean) | undefined;
  now?: (() => number) | undefined;
  schedule?: ((delayMs: number, fn: () => void) => void) | undefined;
}

export interface EntryBusy {
  streaming: boolean;
  occupied: boolean;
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
  trackedChildren: () => string[];
  ownershipOf: (childSessionId: string) => DispatchOwnership | undefined;
  consumeQueuedSummaries: (parentSessionId: string, noteIds: readonly string[]) => Promise<void>;
  resumeWake: (sessionId: string) => Promise<void>;
  onSessionDeleted: (sessionId: string) => Promise<void>;
  flushWrites: () => Promise<void>;
  start: () => void;
  stop: () => void;
}

const SAFE_ID = /^[A-Za-z0-9._-]{1,128}$/;

const entrySchema = z.object({
  id: z.string().min(1).max(128),
  parentSessionId: z.string().regex(SAFE_ID),
  parentDirectory: z.string().min(1).max(4096),
  childSessionId: z.string().regex(SAFE_ID),
  childDirectory: z.string().min(1).max(4096),
  ownership: z.enum(['managed', 'collaborative']),
  follow: z.boolean(),
  wakeWhenDone: z.boolean(),
  lastDeliveredLeafId: z.string().max(256).optional(),
  notifiedInteractionIds: z.array(z.string().min(1).max(256)).max(64).optional(),
  pendingDelivery: z.object({
    deliveryId: z.string().min(1).max(128),
    kind: z.enum(['turn', 'needs_user', 'watchdog', 'background_still_running', 'background_ended', 'detached', 'deleted']),
    payload: z.string(),
    state: z.enum(['completed', 'failed', 'stopped', 'lost', 'working', 'needs_user']),
    userInterjected: z.boolean().optional(),
    createdAt: z.number(),
    attempts: z.number().int().nonnegative(),
    leafId: z.string().max(256).optional(),
  }).optional(),
  held: z.object({
    since: z.number(),
    bodies: z.array(z.string()).max(64),
    interjections: z.array(z.string().max(512)).max(64).default([]),
    lastLeafId: z.string().max(256),
  }).optional(),
  watchingBackground: z.boolean().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const queuedSummarySchema = z.object({
  noteId: z.string().min(1).max(128),
  childSessionId: z.string().regex(SAFE_ID),
  title: z.string().min(1).max(200),
  ending: z.enum(['finished', 'failed', 'stopped', 'lost']),
  turnOrigin: z.enum(['user', 'agent']),
  excerpt: z.string().max(1_000),
  totalChars: z.number().int().nonnegative(),
  createdAt: z.number(),
  name: z.string().max(64).optional(),
  worktreeBranch: z.string().max(512).optional(),
  waitsOnUser: z.boolean().optional(),
  contextUsage: z.object({
    tokens: z.number(),
    contextWindow: z.number(),
    percent: z.number(),
    compactAtTokens: z.number().optional(),
    stale: z.boolean().optional(),
  }).transform((raw): SubsessionContextUsage => {
    const usage: SubsessionContextUsage = { tokens: raw.tokens, contextWindow: raw.contextWindow, percent: raw.percent };
    if (raw.compactAtTokens !== undefined) usage.compactAtTokens = raw.compactAtTokens;
    if (raw.stale !== undefined) usage.stale = raw.stale;
    return usage;
  }).optional(),
});

const documentSchema = z.object({
  version: z.literal(1),
  wakeStates: z.record(z.string(), z.object({
    consecutiveAutoWakes: z.number(),
    pausedReason: z.enum(['wake_cap', 'stopped', 'error']).nullable(),
    updatedAt: z.number(),
  })),
  entries: z.array(entrySchema),
  queuedSummaries: z.record(z.string(), z.array(queuedSummarySchema)),
});

const emptyDocument = (): DispatchDocument => ({ version: 1, wakeStates: {}, entries: [], queuedSummaries: {} });

export function createSubsessionDispatchRuntime(dependencies: SubsessionDispatchDependencies): SubsessionDispatchRuntime {
  const now = dependencies.now ?? (() => Date.now());
  const schedule = dependencies.schedule ?? ((delayMs: number, fn: () => void) => {
    const timer = setTimeout(fn, delayMs);
    timer.unref?.();
  });
  const file = path.join(dependencies.dataDir, 'subsession-dispatch.json');
  const isLead = dependencies.isLeadSession ?? (() => false);

  let document: DispatchDocument = emptyDocument();
  let loadFailed = false;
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

  const load = (): void => {
    let raw: string;
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch (error) {
      // SAFETY: fs read errors carry a Node errno code that distinguishes a missing file from an unreadable one.
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return;
      loadFailed = true;
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      const backup = `${file}.corrupt-${Date.now()}`;
      try {
        fs.renameSync(file, backup);
      } catch {
        loadFailed = true;
        return;
      }
      document = emptyDocument();
      return;
    }
    const validated = documentSchema.safeParse(parsed);
    if (!validated.success) {
      const backup = `${file}.corrupt-${Date.now()}`;
      try {
        fs.renameSync(file, backup);
        document = emptyDocument();
      } catch {
        loadFailed = true;
      }
      return;
    }
    document = validated.data;
  };

  const persist = (): void => {
    if (loadFailed) {
      throw new PiHostError('INTERNAL_ERROR', 'The subsession dispatch store is unreadable; refusing to overwrite it.');
    }
    document.wakeStates = Object.fromEntries(dependencies.budget.snapshot().map((entry) => [entry.sessionId, entry.state]));
    fs.mkdirSync(dependencies.dataDir, { recursive: true, mode: 0o700 });
    writeFileAtomicSync(file, JSON.stringify(document), { mode: 0o600 });
  };

  const mutate = (fn: () => boolean): Promise<void> => {
    const next = writeChain.then(async () => {
      if (!fn()) return;
      await withFileLock(`${file}.lock`, () => {
        persist();
      }, { waitMs: 10_000 });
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
    if (!entry || entry.disposed) return { streaming: false, occupied: false };
    const streaming = entry.session.isStreaming === true;
    const occupied = streaming
      || entry.session.pendingMessageCount > 0
      || entry.heldInputs !== undefined
      || entry.manualCompactionInProgress === true
      || entry.piCompactionInProgress === true
      || entry.treeNavigationInProgress === true
      || entry.delegationTransition !== undefined
      || entry.toolResponses.hasPending()
      || entry.webUi.pending() !== null;
    return { streaming, occupied };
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

  const markDelivered = (entry: SubsessionDispatchEntry, leafId?: string): void => {
    delete entry.pendingDelivery;
    if (leafId !== undefined) entry.lastDeliveredLeafId = leafId;
    entry.updatedAt = now();
  };

  const deliverEntry = async (entryId: string): Promise<void> => {
    const entry = entryById(entryId);
    const delivery = entry?.pendingDelivery;
    if (!entry || !delivery) return;
    const parentSessionId = entry.parentSessionId;
    if (dependencies.isSessionRemoved(parentSessionId)) {
      document.entries = document.entries.filter((candidate) => candidate.id !== entry.id);
      await mutate(() => true);
      return;
    }
    if (dependencies.isDeletionFrozen(parentSessionId)) {
      scheduleRetry(entry);
      return;
    }
    let parentEntry = dependencies.getSessionEntry(parentSessionId);
    if (!parentEntry) {
      const summary = await dependencies.findSession(parentSessionId).catch(() => null);
      if (!summary) {
        document.entries = document.entries.filter((candidate) => candidate.id !== entry.id);
        await mutate(() => true);
        return;
      }
      if (summary.archivedAt !== undefined) return;
      await dependencies.ensureAttached(parentSessionId, entry.parentDirectory).catch(() => undefined);
      parentEntry = dependencies.getSessionEntry(parentSessionId);
      if (!parentEntry) {
        scheduleRetry(entry);
        return;
      }
    }
    const busy = busyOf(parentSessionId);
    if (!parentEntry.session.isStreaming && busy.occupied) {
      scheduleRetry(entry);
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
  };

  const enqueueDelivery = async (entry: SubsessionDispatchEntry, delivery: DispatchDelivery): Promise<void> => {
    entry.pendingDelivery = delivery;
    entry.updatedAt = now();
    await mutate(() => true);
    await deliverEntry(entry.id);
  };

  const flushHeld = async (entry: SubsessionDispatchEntry, options: { runningWork?: string[] | undefined; backgroundEnded?: boolean | undefined } = {}): Promise<void> => {
    const held = entry.held;
    if (!held) return;
    delete entry.held;
    const payload = formatSubsessionReport({
      childSessionId: entry.childSessionId,
      title: entry.childSessionId,
      ending: 'finished',
      turnOrigin: 'agent',
      bodies: held.bodies,
      interjections: held.interjections,
      runningWork: options.runningWork,
      backgroundEnded: options.backgroundEnded,
    });
    await enqueueDelivery(entry, {
      deliveryId: randomUUID(),
      kind: options.backgroundEnded === true ? 'background_ended' : 'turn',
      payload,
      state: 'completed',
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
      await flushHeld(entry, { backgroundEnded: false });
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
        await flushHeld(entry);
        return;
      }
      scheduleHeldRecheck(entry);
      return;
    }
    if (probeFailed) {
      scheduleHeldRecheck(entry);
      return;
    }
    if (probe !== null && now() - held.since >= BACKGROUND_HOLD_LIMIT_MS) {
      await flushHeld(entry, { runningWork: probe.running });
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
    if (childEntry && !childEntry.disposed && childEntry.session.isStreaming) return;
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

  return {
    registerChild: (input) => {
      if (!SAFE_ID.test(input.parentSessionId) || !SAFE_ID.test(input.childSessionId)) {
        throw new PiHostError('INVALID_PARAMS', 'Invalid subsession id');
      }
      upsertEntry(input);
      void mutate(() => true);
    },

    onChildSettled: async (input) => {
      if (stopped) return;
      if (dependencies.isSessionRemoved(input.parentSessionId)) return;
      const entry = upsertEntry(input);
      if (input.ownership === 'managed') {
        let probe: { running: string[]; waitsOnAnswer: boolean } | null = null;
        let probeFailed = false;
        try {
          probe = await dependencies.ownWorkProbe(input.childSessionId);
        } catch {
          probeFailed = true;
        }
        const hasWork = probeFailed || (probe !== null && probe.running.length > 0);
        if (hasWork) {
          const held = entry.held ?? { since: now(), bodies: [], interjections: [], lastLeafId: input.leafId };
          if (held.bodies.length === 0) held.since = now();
          held.bodies.push(input.body);
          held.interjections.push(...(input.userInterjections ?? []));
          held.lastLeafId = input.leafId;
          entry.held = held;
          entry.watchingBackground = false;
          await mutate(() => true);
          scheduleHeldRecheck(entry);
          return;
        }
        if (entry.held) {
          entry.held.bodies.push(input.body);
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
      await enqueueDelivery(entry, {
        deliveryId: randomUUID(),
        kind: 'turn',
        payload,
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
      if (!entry || interactionId === undefined) {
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
        live.notifiedInteractionIds = [...(live.notifiedInteractionIds ?? []), interactionId];
        void mutate(() => true).then(() => enqueueDelivery(live, {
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
      notify(parentSessionId);
    },

    onParentUserMessage: (parentSessionId) => {
      dependencies.budget.noteUserMessage(parentSessionId);
    },

    enqueueWatchdogNotice: async (childSessionId, notice) => {
      const entry = entryOf(childSessionId);
      if (!entry) return;
      const payload = [
        `<subsession-watchdog kind="${notice.kind}" session="${childSessionId}">`,
        `  ${cleanReportText(notice.body).split('\n').map((line) => `  ${line}`).join('\n')}`,
        '</subsession-watchdog>',
      ].join('\n');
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
      await mutate(() => true);
    },

    listQueuedNotes: async (parentSessionId) => {
      const notes: SubsessionQueuedNote[] = [];
      for (const entry of document.entries) {
        if (entry.parentSessionId !== parentSessionId || !entry.pendingDelivery) continue;
        const delivery = entry.pendingDelivery;
        if (delivery.kind === 'deleted') continue;
        const { excerpt, totalChars } = sanitizeNoteExcerpt(delivery.payload);
        const note: SubsessionQueuedNote = {
          noteId: delivery.deliveryId,
          parentSessionId,
          childSessionId: entry.childSessionId,
          title: entry.childSessionId,
          ending: delivery.state === 'lost' ? 'lost' : delivery.state === 'stopped' ? 'stopped' : 'finished',
          turnOrigin: 'agent',
          excerpt,
          totalChars,
          createdAt: delivery.createdAt,
        };
        if (delivery.userInterjected === true) note.waitsOnUser = true;
        notes.push(note);
      }
      for (const record of document.queuedSummaries[parentSessionId] ?? []) {
        notes.push(toQueuedNote(record, parentSessionId));
      }
      return {
        parentSessionId,
        notes,
        wakePausedReason: dependencies.budget.pauseReasonOf(parentSessionId),
      };
    },

    pendingQueuedSummaries: (parentSessionId) => (
      (document.queuedSummaries[parentSessionId] ?? []).map((record) => toQueuedNote(record, parentSessionId))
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
      const pending = document.entries.filter((entry) => entry.parentSessionId === sessionId && entry.pendingDelivery);
      for (const entry of pending) {
        void deliverEntry(entry.id);
      }
      notify(sessionId);
    },

    onSessionDeleted: async (sessionId) => {
      let changed = false;
      document.entries = document.entries.filter((entry) => {
        if (entry.parentSessionId !== sessionId && entry.childSessionId !== sessionId) return true;
        changed = true;
        return false;
      });
      if (document.queuedSummaries[sessionId] !== undefined) {
        delete document.queuedSummaries[sessionId];
        changed = true;
      }
      if (document.wakeStates[sessionId] !== undefined) {
        delete document.wakeStates[sessionId];
        changed = true;
      }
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
    },

    stop: () => {
      stopped = true;
      for (const timer of timers) timer.cancel();
      timers.clear();
      for (const timer of needsUserTimers.values()) timer.cancel();
      needsUserTimers.clear();
    },
  };
}
