import { createHash } from 'node:crypto';
import { closeSync, readSync } from 'node:fs';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import type { PlanModeStatus, PlanReviewSnapshot, SessionPlanState } from '@pialo/contracts';
import { z } from 'zod';

import { checkPlanWritePath, openVerifiedPlanFileRead } from './path-guard.js';

export const PLAN_MODE_ENTRY_TYPE = 'pialo:plan-mode';
export const PLAN_REVIEW_ENTRY_TYPE = 'pialo:plan-review';
export const PLAN_SUPPRESSED_ENTRY_TYPE = 'pialo:plan-mode-suppressed';
export const PLAN_FORK_RESET_ENTRY_TYPE = 'pialo:plan-mode-fork-reset';

export const PLAN_FILE_MAX_BYTES = 256 * 1024;
export const PLAN_INLINE_MAX_BYTES = 64 * 1024;
export const PLAN_REVIEW_MAX_FINDINGS = 40;
export const PLAN_REVIEW_RAW_FALLBACK_MAX_BYTES = 16 * 1024;

export const planModeEntrySchema = z.object({
  status: z.enum(['off', 'planning', 'approved']),
  branchEntryId: z.string().min(1).nullable(),
  planPath: z.string().min(1).nullable(),
  planRevision: z.number().int().nonnegative(),
  updatedAt: z.number(),
  approvalId: z.string().min(1).nullable().optional(),
  approvedAt: z.number().nullable().optional(),
  approvedPlanPath: z.string().min(1).nullable().optional(),
  approvedPlanHash: z.string().min(1).nullable().optional(),
  approvedPlanContent: z.string().nullable().optional(),
  approvedSnapshotPath: z.string().min(1).nullable().optional(),
  targetSessionId: z.string().min(1).nullable().optional(),
  targetDirectory: z.string().min(1).nullable().optional(),
});

export type PersistedPlanModeEntry = z.infer<typeof planModeEntrySchema>;

const planReviewFindingSchema = z.object({
  id: z.string().min(1),
  severity: z.enum(['high', 'medium', 'low']),
  title: z.string().min(1),
  detail: z.string().min(1),
  section: z.string().optional(),
});

export const planReviewEntrySchema = z.object({
  reviewId: z.string().min(1),
  branchEntryId: z.string().min(1),
  status: z.enum(['idle', 'running', 'completed', 'failed', 'stopped']),
  childSessionId: z.string().optional(),
  executionId: z.string().optional(),
  model: z.string().optional(),
  thinking: z.string().optional(),
  startedAt: z.number(),
  finishedAt: z.number().optional(),
  planPath: z.string().min(1),
  planHash: z.string().min(1),
  summary: z.string().optional(),
  findings: z.array(planReviewFindingSchema),
  rawFallback: z.string().optional(),
  error: z.string().optional(),
}).transform((data): PlanReviewSnapshot => {
  const snapshot: PlanReviewSnapshot = {
    reviewId: data.reviewId,
    branchEntryId: data.branchEntryId,
    status: data.status,
    startedAt: data.startedAt,
    planPath: data.planPath,
    planHash: data.planHash,
    findings: data.findings.map((finding) => {
      const normalized: PlanReviewSnapshot['findings'][number] = {
        id: finding.id,
        severity: finding.severity,
        title: finding.title,
        detail: finding.detail,
      };
      if (finding.section !== undefined) normalized.section = finding.section;
      return normalized;
    }),
  };
  if (data.childSessionId !== undefined) snapshot.childSessionId = data.childSessionId;
  if (data.executionId !== undefined) snapshot.executionId = data.executionId;
  if (data.model !== undefined) snapshot.model = data.model;
  if (data.thinking !== undefined) snapshot.thinking = data.thinking;
  if (data.finishedAt !== undefined) snapshot.finishedAt = data.finishedAt;
  if (data.summary !== undefined) snapshot.summary = data.summary;
  if (data.rawFallback !== undefined) snapshot.rawFallback = data.rawFallback;
  if (data.error !== undefined) snapshot.error = data.error;
  return snapshot;
});

const suppressedEntrySchema = z.object({
  suppressed: z.array(z.string()),
});

export interface DerivedPlanBranchState {
  status: PlanModeStatus;
  branchEntryId: string | null;
  leafId: string | null;
  planPath: string | null;
  planRevision: number;
  updatedAt: number | null;
  approvalId: string | null;
  approvedAt: number | null;
  approvedPlanPath: string | null;
  approvedPlanHash: string | null;
  approvedPlanContent: string | null;
  approvedSnapshotPath: string | null;
  targetSessionId: string | null;
  targetDirectory: string | null;
  review: PlanReviewSnapshot | null;
  suppressedTools: string[];
}

export const derivePlanBranchState = (branch: readonly SessionEntry[]): DerivedPlanBranchState => {
  const leafEntry = branch.length > 0 ? branch[branch.length - 1] : undefined;
  const leafId = leafEntry ? leafEntry.id : null;
  let modeEntry: PersistedPlanModeEntry | null = null;
  let modeEntryId: string | null = null;
  const reviewCandidates: PlanReviewSnapshot[] = [];
  let suppressedTools: string[] | null = null;

  for (let index = branch.length - 1; index >= 0; index -= 1) {
    const entry = branch[index];
    if (!entry || entry.type !== 'custom') continue;
    if (entry.customType === PLAN_FORK_RESET_ENTRY_TYPE) break;
    if (modeEntry === null && entry.customType === PLAN_MODE_ENTRY_TYPE) {
      const parsed = planModeEntrySchema.safeParse(entry.data);
      if (parsed.success) {
        modeEntry = parsed.data;
        modeEntryId = entry.id;
      }
    }
    if (entry.customType === PLAN_REVIEW_ENTRY_TYPE) {
      const parsed = planReviewEntrySchema.safeParse(entry.data);
      if (parsed.success) reviewCandidates.push(parsed.data);
    }
    if (suppressedTools === null && entry.customType === PLAN_SUPPRESSED_ENTRY_TYPE) {
      const parsed = suppressedEntrySchema.safeParse(entry.data);
      if (parsed.success) suppressedTools = parsed.data.suppressed;
    }
  }

  const effectiveBranchEntryId = modeEntry === null
    ? null
    : modeEntry.branchEntryId ?? modeEntryId;

  let review: PlanReviewSnapshot | null = null;
  if (effectiveBranchEntryId !== null) {
    const matching = reviewCandidates.find((candidate) => candidate.branchEntryId === effectiveBranchEntryId);
    if (matching) review = matching;
  }

  if (modeEntry === null) {
    return {
      status: 'off',
      branchEntryId: null,
      leafId,
      planPath: null,
      planRevision: 0,
      updatedAt: null,
      approvalId: null,
      approvedAt: null,
      approvedPlanPath: null,
      approvedPlanHash: null,
      approvedPlanContent: null,
      approvedSnapshotPath: null,
      targetSessionId: null,
      targetDirectory: null,
      review: null,
      suppressedTools: suppressedTools ?? [],
    };
  }

  return {
    status: modeEntry.status,
    branchEntryId: effectiveBranchEntryId,
    leafId,
    planPath: modeEntry.planPath,
    planRevision: modeEntry.planRevision,
    updatedAt: modeEntry.updatedAt,
    approvalId: modeEntry.approvalId ?? null,
    approvedAt: modeEntry.approvedAt ?? null,
    approvedPlanPath: modeEntry.approvedPlanPath ?? null,
    approvedPlanHash: modeEntry.approvedPlanHash ?? null,
    approvedPlanContent: modeEntry.approvedPlanContent ?? null,
    approvedSnapshotPath: modeEntry.approvedSnapshotPath ?? null,
    targetSessionId: modeEntry.targetSessionId ?? null,
    targetDirectory: modeEntry.targetDirectory ?? null,
    review,
    suppressedTools: suppressedTools ?? [],
  };
};

export type PlanFileReadResult =
  | { ok: true; hash: string; content: string; bytes: Buffer; resolvedPath: string }
  | { ok: false; exists: boolean; error: string };

export const readAndHashPlanFile = (
  sessionDirectory: string,
  planDirectory: string,
  relativePath: string,
): PlanFileReadResult => {
  const decision = checkPlanWritePath({
    sessionDirectory,
    planDirectory,
    planPath: relativePath,
    rawTargetPath: relativePath,
    toolName: 'write',
  });
  if (!decision.allowed) {
    return { ok: false, exists: false, error: decision.reason };
  }
  const opened = openVerifiedPlanFileRead(decision.resolvedPath);
  if (!opened.ok) {
    return { ok: false, exists: opened.reason !== 'Plan file does not exist.', error: opened.reason };
  }
  try {
    if (opened.size > PLAN_FILE_MAX_BYTES) {
      return { ok: false, exists: true, error: `Plan file exceeds the ${PLAN_FILE_MAX_BYTES / 1024} KiB limit.` };
    }
    const buffer = Buffer.allocUnsafe(opened.size);
    let offset = 0;
    while (offset < opened.size) {
      const read = readSync(opened.fd, buffer, offset, opened.size - offset, offset);
      if (read === 0) break;
      offset += read;
    }
    const bytes = offset === opened.size ? buffer : buffer.subarray(0, offset);
    if (bytes.length > PLAN_FILE_MAX_BYTES) {
      return { ok: false, exists: true, error: `Plan file exceeds the ${PLAN_FILE_MAX_BYTES / 1024} KiB limit.` };
    }
    const content = bytes.toString('utf8');
    if (content.trim().length === 0) {
      return { ok: false, exists: true, error: 'Plan file is empty.' };
    }
    const hash = createHash('sha256').update(bytes).digest('hex');
    return { ok: true, hash, content, bytes, resolvedPath: decision.resolvedPath };
  } catch {
    return { ok: false, exists: true, error: 'Unable to read plan file.' };
  } finally {
    closeSync(opened.fd);
  }
};

export interface BuildSessionPlanStateInput {
  sessionId: string;
  directory: string;
  planDirectory: string;
  branch: readonly SessionEntry[];
  activeReview: PlanReviewSnapshot | null;
  revision: number;
}

export const buildSessionPlanState = (input: BuildSessionPlanStateInput): SessionPlanState => {
  const derived = derivePlanBranchState(input.branch);
  const review = input.activeReview !== null
    && derived.branchEntryId !== null
    && input.activeReview.branchEntryId === derived.branchEntryId
    ? input.activeReview
    : derived.review;

  let planHash: string | null = null;
  let planError: string | null = null;
  if (derived.status === 'planning' && derived.planPath !== null) {
    const file = readAndHashPlanFile(input.directory, input.planDirectory, derived.planPath);
    if (file.ok) {
      planHash = file.hash;
    } else {
      planError = file.error;
    }
  }

  const reviewStale = review !== null
    && review.status !== 'idle'
    && review.status !== 'running'
    && (
      review.branchEntryId !== derived.branchEntryId
      || review.planPath !== derived.planPath
      || planHash === null
      || review.planHash !== planHash
    );

  return {
    sessionId: input.sessionId,
    directory: input.directory,
    enabled: derived.status === 'planning',
    status: derived.status,
    branchEntryId: derived.branchEntryId,
    leafId: derived.leafId,
    planDirectory: input.planDirectory,
    planPath: derived.planPath,
    planRevision: derived.planRevision,
    planHash,
    planError,
    updatedAt: derived.updatedAt,
    approvalId: derived.approvalId,
    approvedAt: derived.approvedAt,
    approvedPlanPath: derived.approvedPlanPath,
    approvedPlanHash: derived.approvedPlanHash,
    targetSessionId: derived.targetSessionId,
    targetDirectory: derived.targetDirectory,
    review,
    reviewStale,
    revision: input.revision,
  };
};
