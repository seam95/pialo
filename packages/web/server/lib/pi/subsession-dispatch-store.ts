import fs from 'node:fs';

import type { PersistedWakeState } from './session-wake-budget.js';
import type { SubsessionContextUsage } from '@pialo/contracts';
import type { SubsessionTurnEnding } from './subsession-notes-format.js';
import type { DispatchDelivery, DispatchDeliveryKind, DispatchDeliveryState, DispatchHeld, DispatchOwnership } from './subsession-dispatch.js';
import type { BatchedLeadReportRecord } from './lead-report-batch.js';
import { z } from 'zod';

import { writeFileAtomicSync } from '../shared/atomic-write.js';
import { withFileLock } from '../shared/file-lock.js';

export const DISPATCH_SAFE_ID = /^[A-Za-z0-9._-]{1,128}$/;

export interface QueuedSummaryRecord {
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
  queuedDelivery?: DispatchDelivery | undefined;
  held?: DispatchHeld | undefined;
  watchingBackground?: boolean | undefined;
  createdAt: number;
  updatedAt: number;
}

export interface DispatchDocument {
  version: 1;
  wakeStates: Record<string, PersistedWakeState>;
  entries: SubsessionDispatchEntry[];
  queuedSummaries: Record<string, QueuedSummaryRecord[]>;
  batchedLeadReports?: Record<string, BatchedLeadReportRecord[]> | undefined;
}

const deliverySchema = z.object({
  deliveryId: z.string().min(1).max(128),
  kind: z.enum(['turn', 'needs_user', 'watchdog', 'background_still_running', 'background_ended', 'detached', 'deleted'] satisfies readonly DispatchDeliveryKind[]),
  payload: z.string(),
  state: z.enum(['completed', 'failed', 'stopped', 'lost', 'working', 'needs_user'] satisfies readonly DispatchDeliveryState[]),
  childTitle: z.string().max(200).optional(),
  userInterjected: z.boolean().optional(),
  createdAt: z.number(),
  attempts: z.number().int().nonnegative(),
  leafId: z.string().max(256).optional(),
});

const entrySchema = z.object({
  id: z.string().min(1).max(128),
  parentSessionId: z.string().regex(DISPATCH_SAFE_ID),
  parentDirectory: z.string().min(1).max(4096),
  childSessionId: z.string().regex(DISPATCH_SAFE_ID),
  childDirectory: z.string().min(1).max(4096),
  ownership: z.enum(['managed', 'collaborative']),
  follow: z.boolean(),
  wakeWhenDone: z.boolean(),
  lastDeliveredLeafId: z.string().max(256).optional(),
  notifiedInteractionIds: z.array(z.string().min(1).max(256)).max(64).optional(),
  pendingDelivery: deliverySchema.optional(),
  queuedDelivery: deliverySchema.optional(),
  held: z.object({
    since: z.number(),
    bodies: z.array(z.string()).max(64),
    interjections: z.array(z.string().max(512)).max(64).default([]),
    lastLeafId: z.string().max(256),
    ending: z.enum(['finished', 'failed', 'stopped', 'lost']).optional(),
    waitsOnUser: z.boolean().optional(),
    childTitle: z.string().max(200).optional(),
    backgroundGoneSince: z.number().optional(),
  }).optional(),
  watchingBackground: z.boolean().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const queuedSummarySchema = z.object({
  noteId: z.string().min(1).max(128),
  childSessionId: z.string().regex(DISPATCH_SAFE_ID),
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

const batchedLeadReportSchema = z.object({
  reportId: z.string().min(1).max(128),
  childSessionId: z.string().regex(DISPATCH_SAFE_ID),
  childTitle: z.string().min(1).max(200),
  payload: z.string(),
  leafId: z.string().max(256),
  createdAt: z.number(),
  name: z.string().max(64).optional(),
  worktreeBranch: z.string().max(512).optional(),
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
  batchedLeadReports: z.record(z.string(), z.array(batchedLeadReportSchema)).optional(),
});

export const emptyDispatchDocument = (): DispatchDocument => ({ version: 1, wakeStates: {}, entries: [], queuedSummaries: {} });

export interface DispatchDocumentLoad {
  document: DispatchDocument;
  loadFailed: boolean;
}

export function loadDispatchDocument(file: string): DispatchDocumentLoad {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    // SAFETY: fs read errors carry a Node errno code that distinguishes a missing file from an unreadable one.
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return { document: emptyDispatchDocument(), loadFailed: false };
    return { document: emptyDispatchDocument(), loadFailed: true };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    try {
      fs.renameSync(file, `${file}.corrupt-${Date.now()}`);
    } catch {
      return { document: emptyDispatchDocument(), loadFailed: true };
    }
    return { document: emptyDispatchDocument(), loadFailed: false };
  }
  const validated = documentSchema.safeParse(parsed);
  if (!validated.success) {
    try {
      fs.renameSync(file, `${file}.corrupt-${Date.now()}`);
      return { document: emptyDispatchDocument(), loadFailed: false };
    } catch {
      return { document: emptyDispatchDocument(), loadFailed: true };
    }
  }
  return { document: validated.data, loadFailed: false };
}

export function persistDispatchDocument(dataDir: string, file: string, document: DispatchDocument): void {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  writeFileAtomicSync(file, JSON.stringify(document), { mode: 0o600 });
}

export async function commitDispatchDocument(file: string, operation: () => void): Promise<void> {
  await withFileLock(`${file}.lock`, operation, { waitMs: 10_000 });
}
