import { describe, expect, test } from "bun:test";

import {
  DEFAULT_PLAN_MODE_DIRECTORY,
  PLAN_MODE_DIRECTORY_MAX_LENGTH,
  WS_CHANNELS,
  WS_METHODS,
  normalizePlanModeDirectory,
  type PlanApproveResult,
  type SessionPlanState,
  type WsParams,
  type WsPushData,
} from "./index.js";

const makeState = (status: SessionPlanState["status"]): SessionPlanState => ({
  sessionId: "ses-1",
  directory: "/repo",
  enabled: status === "planning",
  status,
  branchEntryId: status === "off" ? null : "entry-1",
  leafId: "leaf-1",
  planDirectory: DEFAULT_PLAN_MODE_DIRECTORY,
  planPath: status === "off" ? null : "docs/plans/feature.md",
  planRevision: status === "off" ? 0 : 1,
  planHash: status === "off" ? null : "abc123",
  planError: null,
  updatedAt: status === "off" ? null : 1000,
  approvalId: status === "approved" ? "app-1" : null,
  approvedAt: status === "approved" ? 2000 : null,
  approvedPlanPath: status === "approved" ? "docs/plans/feature.md" : null,
  approvedPlanHash: status === "approved" ? "abc123" : null,
  targetSessionId: status === "approved" ? "ses-2" : null,
  targetDirectory: status === "approved" ? "/repo-wt" : null,
  review: null,
  reviewStale: false,
  revision: 1,
});

describe("normalizePlanModeDirectory", () => {
  test("falls back to docs/plans for empty or whitespace input", () => {
    expect(normalizePlanModeDirectory("")).toEqual({ ok: true, value: "docs/plans" });
    expect(normalizePlanModeDirectory("   ")).toEqual({ ok: true, value: "docs/plans" });
  });

  test("normalizes backslashes, repeated slashes, and trailing slashes", () => {
    expect(normalizePlanModeDirectory("docs\\plans\\")).toEqual({ ok: true, value: "docs/plans" });
    expect(normalizePlanModeDirectory("  docs//pialo/plan///  ")).toEqual({ ok: true, value: "docs/pialo/plan" });
    expect(normalizePlanModeDirectory(".pialo/plans")).toEqual({ ok: true, value: ".pialo/plans" });
  });

  test("rejects absolute, drive, and UNC paths", () => {
    expect(normalizePlanModeDirectory("/tmp/plans").ok).toBe(false);
    expect(normalizePlanModeDirectory("C:/plans").ok).toBe(false);
    expect(normalizePlanModeDirectory("c:\\plans").ok).toBe(false);
    expect(normalizePlanModeDirectory("C:plans").ok).toBe(false);
    expect(normalizePlanModeDirectory("//host/share").ok).toBe(false);
    expect(normalizePlanModeDirectory("\\\\host\\share").ok).toBe(false);
  });

  test("rejects traversal, dot, and .git segments", () => {
    expect(normalizePlanModeDirectory(".").ok).toBe(false);
    expect(normalizePlanModeDirectory("..").ok).toBe(false);
    expect(normalizePlanModeDirectory("docs/../plans").ok).toBe(false);
    expect(normalizePlanModeDirectory("docs/./plans").ok).toBe(false);
    expect(normalizePlanModeDirectory(".git").ok).toBe(false);
    expect(normalizePlanModeDirectory("docs/.GIT/plans").ok).toBe(false);
  });

  test("rejects control characters and overlong paths", () => {
    expect(normalizePlanModeDirectory("docs/\u0000plans").ok).toBe(false);
    expect(normalizePlanModeDirectory("docs/\nplans").ok).toBe(false);
    expect(normalizePlanModeDirectory("docs/\tplans").ok).toBe(false);
    expect(normalizePlanModeDirectory("docs/\rplans").ok).toBe(false);
    expect(normalizePlanModeDirectory("a".repeat(PLAN_MODE_DIRECTORY_MAX_LENGTH)).ok).toBe(true);
    expect(normalizePlanModeDirectory("a".repeat(PLAN_MODE_DIRECTORY_MAX_LENGTH + 1)).ok).toBe(false);
  });
});

describe("plan mode protocol contracts", () => {
  test("registers all five RPC methods and the push channel", () => {
    expect(WS_METHODS.sessionPlanGet).toBe("session.planGet");
    expect(WS_METHODS.sessionPlanSetMode).toBe("session.planSetMode");
    expect(WS_METHODS.sessionPlanReview).toBe("session.planReview");
    expect(WS_METHODS.sessionPlanReviewStop).toBe("session.planReviewStop");
    expect(WS_METHODS.sessionPlanApprove).toBe("session.planApprove");
    expect(WS_CHANNELS.sessionPlanChanged).toBe("session.planChanged");
  });

  test("types session.create, review, stop, approve, and state push payloads", () => {
    const createParams: WsParams<"session.create"> = { directory: "/repo", planMode: true };
    const reviewParams: WsParams<"session.planReview"> = {
      sessionId: "ses-1",
      expected: { branchEntryId: "entry-1", planPath: "docs/plans/a.md", planHash: "h1" },
      expectedLeafId: "leaf-1",
      model: { provider: "openai", id: "gpt-5" },
      thinking: "high",
    };
    const stopParams: WsParams<"session.planReviewStop"> = { sessionId: "ses-1", reviewId: "rev-1" };
    const approveParams: WsParams<"session.planApprove"> = {
      sessionId: "ses-1",
      expected: { branchEntryId: "entry-1", planPath: "docs/plans/a.md", planHash: "h1" },
      expectedLeafId: "leaf-1",
      mode: "worktree",
      branchName: "plan/feature",
      dirtyPolicy: "plan_only",
    };
    const offState = makeState("off");
    const planningState = makeState("planning");
    const approvedState = makeState("approved");
    const push: WsPushData = planningState;
    const dirtyResult: PlanApproveResult = {
      ok: false,
      requiresDirtyDecision: true,
      dirtyFiles: ["src/a.ts"],
      totalDirtyFiles: 1,
    };
    expect(createParams.planMode).toBe(true);
    expect(reviewParams.expected.planHash).toBe("h1");
    expect(stopParams.reviewId).toBe("rev-1");
    expect(approveParams.mode).toBe("worktree");
    expect(offState.enabled).toBe(false);
    expect(planningState.enabled).toBe(true);
    expect(approvedState.status).toBe("approved");
    expect(approvedState.enabled).toBe(false);
    expect(push).toBe(planningState);
    expect(dirtyResult.ok).toBe(false);
  });
});
