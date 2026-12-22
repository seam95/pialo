import type { ModelRef, ThinkingLevel } from "./piProtocol.js";

export const DEFAULT_PLAN_MODE_DIRECTORY = "docs/plans";
export const PLAN_MODE_DIRECTORY_MAX_LENGTH = 200;

export type PlanDirectoryValidationResult =
  | { ok: true; value: string }
  | { ok: false; error: string };

const WINDOWS_DRIVE_PATTERN = /^[A-Za-z]:/;

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function normalizePlanModeDirectory(raw: string): PlanDirectoryValidationResult {
  if (hasControlCharacter(raw)) {
    return { ok: false, error: "Plan directory cannot contain control characters." };
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: true, value: DEFAULT_PLAN_MODE_DIRECTORY };
  }
  const slashNormalized = trimmed.replaceAll("\\", "/");
  if (slashNormalized.startsWith("/") || WINDOWS_DRIVE_PATTERN.test(slashNormalized)) {
    return { ok: false, error: "Plan directory must be a project-relative path." };
  }
  const withoutTrailing = slashNormalized.replace(/\/+$/, "");
  if (withoutTrailing.length === 0) {
    return { ok: false, error: "Plan directory must be a project-relative path." };
  }
  const segments = withoutTrailing.split("/").filter((segment) => segment.length > 0);
  if (segments.length === 0) {
    return { ok: true, value: DEFAULT_PLAN_MODE_DIRECTORY };
  }
  for (const segment of segments) {
    if (segment === "." || segment === "..") {
      return { ok: false, error: "Plan directory cannot contain '.' or '..' segments." };
    }
    if (segment.toLowerCase() === ".git") {
      return { ok: false, error: "Plan directory cannot point inside .git." };
    }
  }
  const normalized = segments.join("/");
  if (normalized.length > PLAN_MODE_DIRECTORY_MAX_LENGTH) {
    return {
      ok: false,
      error: `Plan directory cannot exceed ${PLAN_MODE_DIRECTORY_MAX_LENGTH} characters.`,
    };
  }
  return { ok: true, value: normalized };
}

export type PlanModeStatus = "off" | "planning" | "approved";

export interface PlanVersion {
  branchEntryId: string;
  planPath: string;
  planHash: string;
}

export type PlanReviewStatus = "idle" | "running" | "completed" | "failed" | "stopped";

export type PlanReviewSeverity = "high" | "medium" | "low";

export interface PlanReviewFinding {
  id: string;
  severity: PlanReviewSeverity;
  title: string;
  detail: string;
  section?: string;
}

export interface PlanReviewSnapshot {
  reviewId: string;
  branchEntryId: string;
  status: PlanReviewStatus;
  childSessionId?: string;
  executionId?: string;
  model?: string;
  thinking?: string;
  startedAt: number;
  finishedAt?: number;
  planPath: string;
  planHash: string;
  summary?: string;
  findings: PlanReviewFinding[];
  rawFallback?: string;
  error?: string;
}

export interface SessionPlanState {
  sessionId: string;
  directory: string;
  enabled: boolean;
  status: PlanModeStatus;
  branchEntryId: string | null;
  leafId: string | null;
  planDirectory: string;
  planPath: string | null;
  planRevision: number;
  planHash: string | null;
  planError: string | null;
  updatedAt: number | null;
  approvalId: string | null;
  approvedAt: number | null;
  approvedPlanPath: string | null;
  approvedPlanHash: string | null;
  targetSessionId: string | null;
  targetDirectory: string | null;
  review: PlanReviewSnapshot | null;
  reviewStale: boolean;
  revision: number;
}

export type PlanApproveMode = "current" | "fresh" | "worktree";

export type PlanDirtyPolicy = "plan_only" | "carry_all";

export interface PlanApproveSuccessResult {
  ok: true;
  state: SessionPlanState;
  targetSessionId: string;
  targetDirectory: string;
}

export interface PlanApproveDirtyDecisionResult {
  ok: false;
  requiresDirtyDecision: true;
  dirtyFiles: string[];
  totalDirtyFiles: number;
}

export type PlanApproveResult = PlanApproveSuccessResult | PlanApproveDirtyDecisionResult;

export interface SessionPlanReviewParams {
  sessionId: string;
  directory?: string;
  expected: PlanVersion;
  expectedLeafId: string;
  model?: ModelRef;
  thinking?: ThinkingLevel;
}

export interface SessionPlanReviewStopParams {
  sessionId: string;
  directory?: string;
  reviewId: string;
}

export interface SessionPlanApproveParams {
  sessionId: string;
  directory?: string;
  expected: PlanVersion;
  expectedLeafId: string;
  mode: PlanApproveMode;
  branchName?: string;
  dirtyPolicy?: PlanDirtyPolicy;
}
