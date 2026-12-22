import { z } from "zod"

import type {
  PlanApproveResult,
  PlanReviewFinding,
  PlanReviewSnapshot,
  SessionPlanState,
} from "@pialo/contracts"

const planReviewFindingSchema: z.ZodType<PlanReviewFinding> = z.object({
  id: z.string().min(1),
  severity: z.enum(["high", "medium", "low"]),
  title: z.string().min(1),
  detail: z.string().min(1),
  section: z.string().optional(),
})

const planReviewSnapshotSchema: z.ZodType<PlanReviewSnapshot> = z.object({
  reviewId: z.string().min(1),
  branchEntryId: z.string().min(1),
  status: z.enum(["idle", "running", "completed", "failed", "stopped"]),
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
})

export const sessionPlanStateSchema: z.ZodType<SessionPlanState> = z.object({
  sessionId: z.string().min(1),
  directory: z.string().min(1),
  enabled: z.boolean(),
  status: z.enum(["off", "planning", "approved"]),
  branchEntryId: z.string().nullable(),
  leafId: z.string().nullable(),
  planDirectory: z.string().min(1),
  planPath: z.string().nullable(),
  planRevision: z.number().int().nonnegative().safe(),
  planHash: z.string().nullable(),
  planError: z.string().nullable(),
  updatedAt: z.number().nullable(),
  approvalId: z.string().nullable(),
  approvedAt: z.number().nullable(),
  approvedPlanPath: z.string().nullable(),
  approvedPlanHash: z.string().nullable(),
  targetSessionId: z.string().nullable(),
  targetDirectory: z.string().nullable(),
  review: planReviewSnapshotSchema.nullable(),
  reviewStale: z.boolean(),
  revision: z.number().int().nonnegative().safe(),
})

export const planApproveResultSchema: z.ZodType<PlanApproveResult> = z.union([
  z.object({
    ok: z.literal(true),
    state: sessionPlanStateSchema,
    targetSessionId: z.string().min(1),
    targetDirectory: z.string().min(1),
  }),
  z.object({
    ok: z.literal(false),
    requiresDirtyDecision: z.literal(true),
    dirtyFiles: z.array(z.string()),
    totalDirtyFiles: z.number().int().nonnegative().safe(),
  }),
])
