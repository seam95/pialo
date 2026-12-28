import { describe, expect, test } from "bun:test";

import {
  assistantToolCallsAreExecutable,
  base64EncodedLength,
  canMarkCompletionUnread,
  isRefImage,
  isRetriedAttempt,
  isSessionWorking,
  isWsErrorCode,
  isWsMethodName,
  normalizeSessionTitle,
  PROTOCOL_VERSION,
  resolveForkTitle,
  sameModel,
  SESSION_TITLE_MAX_LENGTH,
  SKILL_IMPORT_SLUG_MAX_LENGTH,
  skillImportSlug,
  WS_CHANNELS,
  WS_MAX_FRAME_BYTES,
  WS_METHODS,
} from "./index.js";
import type {
  SessionState,
  SubagentActivityPhase,
  SubagentLiveActivity,
  SubagentProgress,
  SubagentProgressStep,
  WireImage,
  WireSubagentSummary,
} from "./index.js";

const idle = (overrides: Partial<SessionState> = {}): SessionState => ({
  execution: "idle",
  runId: "run-1",
  needsInput: null,
  completion: { completionId: "completion-1", outcome: "succeeded" },
  completionUnread: false,
  queuedCount: 0,
  backgroundWork: false,
  ...overrides,
});

describe("session state predicates", () => {
  test("a running turn or background work keeps the session working", () => {
    expect(isSessionWorking(idle({ execution: "running" }))).toBe(true);
    expect(isSessionWorking(idle({ backgroundWork: true }))).toBe(true);
    expect(isSessionWorking(idle())).toBe(false);
  });

  test("completion becomes unread only after a finished, unanswered, non-cancelled run", () => {
    expect(canMarkCompletionUnread(idle())).toBe(true);
    expect(canMarkCompletionUnread(idle({ completionUnread: true }))).toBe(false);
    expect(canMarkCompletionUnread(idle({ execution: "running" }))).toBe(false);
    expect(
      canMarkCompletionUnread(
        idle({ needsInput: { interactionId: "tool:1", kind: "tool-response", toolCallId: "1" } }),
      ),
    ).toBe(false);
    expect(
      canMarkCompletionUnread(
        idle({ completion: { completionId: "completion-1", outcome: "cancelled" } }),
      ),
    ).toBe(false);
    expect(canMarkCompletionUnread(idle({ completion: null }))).toBe(false);
  });
});

describe("model and image helpers", () => {
  test("model identity ignores catalog fields", () => {
    expect(sameModel({ provider: "anthropic", id: "a" }, { provider: "anthropic", id: "a" })).toBe(true);
    expect(sameModel({ provider: "anthropic", id: "a" }, { provider: "anthropic", id: "b" })).toBe(false);
    expect(sameModel(null, { provider: "anthropic", id: "a" })).toBe(false);
  });

  test("a wire image with a ref is a ref image", () => {
    const ref: WireImage = { type: "image", mimeType: "image/png", ref: "/api/pi/images/s/h" };
    const inline: WireImage = { type: "image", mimeType: "image/png", data: "AAAA" };
    expect(isRefImage(ref)).toBe(true);
    expect(isRefImage(inline)).toBe(false);
  });

  test("base64 length follows the encoded size", () => {
    expect(base64EncodedLength(0)).toBe(0);
    expect(base64EncodedLength(1)).toBe(4);
    expect(base64EncodedLength(3)).toBe(4);
    expect(base64EncodedLength(4)).toBe(8);
  });
});

describe("transcript helpers", () => {
  test("only failed and truncated responses stop tool calls from running", () => {
    expect(assistantToolCallsAreExecutable(undefined)).toBe(true);
    expect(assistantToolCallsAreExecutable("stop")).toBe(true);
    expect(assistantToolCallsAreExecutable("toolUse")).toBe(true);
    expect(assistantToolCallsAreExecutable("error")).toBe(false);
    expect(assistantToolCallsAreExecutable("aborted")).toBe(false);
    expect(assistantToolCallsAreExecutable("length")).toBe(false);
  });

  test("a retried attempt is a failed assistant message followed by another", () => {
    const messages = [
      { role: "user" },
      { role: "assistant", stopReason: "error" },
      { role: "assistant", stopReason: "stop" },
    ];
    expect(isRetriedAttempt(messages, 1)).toBe(true);
    expect(isRetriedAttempt(messages, 2)).toBe(false);
    expect(isRetriedAttempt(messages, 0)).toBe(false);
    expect(isRetriedAttempt(messages, 9)).toBe(false);
  });

  test("titles are single-line and bounded", () => {
    expect(normalizeSessionTitle("  Fix the\n\nparser  ")).toBe("Fix the parser");
    expect(normalizeSessionTitle("   ")).toBeNull();
    expect(normalizeSessionTitle("x".repeat(SESSION_TITLE_MAX_LENGTH))).toHaveLength(
      SESSION_TITLE_MAX_LENGTH,
    );
    expect(normalizeSessionTitle("x".repeat(SESSION_TITLE_MAX_LENGTH + 1))).toBeNull();
  });
});

describe("fork titles", () => {
  test("an explicit title wins after trimming", () => {
    expect(resolveForkTitle("  New direction  ", "Source title")).toBe("New direction");
  });

  test("a blank explicit title falls back to the source title", () => {
    expect(resolveForkTitle("   ", "Source title")).toBe("Source title (fork)");
  });

  test("the source title gets one fork suffix", () => {
    expect(resolveForkTitle(undefined, "  Source title  ")).toBe("Source title (fork)");
    expect(resolveForkTitle(undefined, "Source title (fork)")).toBe("Source title (fork)");
  });

  test("a missing source title stays missing", () => {
    expect(resolveForkTitle(undefined, undefined)).toBeUndefined();
    expect(resolveForkTitle(undefined, "   ")).toBeUndefined();
  });
});

describe("skill import slugs", () => {
  test("names that differ in case or punctuation share one folder", () => {
    expect(skillImportSlug("PDF Tools")).toBe("pdf-tools");
    expect(skillImportSlug("pdf-tools")).toBe("pdf-tools");
    expect(skillImportSlug("  PDF_Tools  ")).toBe("pdf_tools");
  });

  test("a name without usable characters has no folder", () => {
    expect(skillImportSlug("!!!")).toBe("");
  });

  test("long names cut at the folder limit", () => {
    expect(skillImportSlug("a".repeat(SKILL_IMPORT_SLUG_MAX_LENGTH + 10))).toHaveLength(SKILL_IMPORT_SLUG_MAX_LENGTH);
  });
});

describe("wire protocol constants", () => {
  test("protocol starts at version one with a 16 MiB frame cap", () => {
    expect(PROTOCOL_VERSION).toBe(1);
    expect(WS_MAX_FRAME_BYTES).toBe(16 * 1024 * 1024);
  });

  test("every declared method name is known and dispatchable", () => {
    const names = Object.values(WS_METHODS);
    expect(names.every((name) => isWsMethodName(name))).toBe(true);
    expect(isWsMethodName("session.dispose")).toBe(true);
    expect(isWsMethodName("model.setServerFallback")).toBe(true);
    expect(isWsMethodName("host.defaultModelGet")).toBe(true);
    expect(isWsMethodName("host.defaultModelSet")).toBe(true);
    expect(isWsMethodName("host.piSettingsGet")).toBe(true);
    expect(isWsMethodName("host.piSettingsSet")).toBe(true);
    expect(isWsMethodName("session.todosGet")).toBe(true);
    expect(isWsMethodName("session.contextBreakdown")).toBe(true);
    expect(WS_METHODS.sessionMove).toBe("session.move");
    expect(isWsMethodName("session.move")).toBe(true);
    expect(isWsMethodName("visualize.listStates")).toBe(true);
    expect(isWsMethodName("visualize.setState")).toBe(true);
    expect(isWsMethodName("session.contextRequest")).toBe(true);
    expect(isWsMethodName("render.laterList")).toBe(false);
    expect(isWsMethodName("render.laterAnswer")).toBe(false);
    expect(isWsMethodName("mcp.approveServer")).toBe(false);
    expect(isWsMethodName("session.todosAdd")).toBe(false);
    expect(isWsMethodName("session.todosRemove")).toBe(false);
    expect(isWsMethodName("session.removed")).toBe(false);
    expect(isWsMethodName("session.todosUpdate")).toBe(false);
    expect(isWsMethodName("prompts.list")).toBe(false);
    expect(isWsMethodName("prompts.read")).toBe(false);
    expect(isWsMethodName("prompts.save")).toBe(false);
    expect(isWsMethodName("prompts.remove")).toBe(false);
  });

  test("push channels cover the stage three surfaces", () => {
    expect(WS_CHANNELS.hostPiSettingsChanged).toBe("host.piSettingsChanged");
    expect(WS_CHANNELS.sessionTodosChanged).toBe("session.todosChanged");
    expect(WS_CHANNELS.subsessionQueuedNotesChanged).toBe("subsession.queuedNotesChanged");
    expect(WS_CHANNELS.visualizeStateChanged).toBe("visualize.stateChanged");
    expect(Object.values(WS_CHANNELS)).toEqual([
      "server.welcome",
      "pi.event",
      "session.state",
      "session.created",
      "session.deleted",
      "session.metadataChanged",
      "provider.changed",
      "provider.login",
      "pi.extensionUi",
      "mcp.status",
      "session.resourcesChanged",
      "session.todosChanged",
      "session.planChanged",
      "host.defaultsChanged",
      "host.piSettingsChanged",
      "catalog.changed",
      "subsession.proposalsChanged",
      "subsession.queuedNotesChanged",
      "session.waitsChanged",
      "session.lineageChanged",
      "session.directoryChanged",
      "visualize.stateChanged",
    ]);
  });

  test("pi settings write failures have a dedicated error code", () => {
    expect(isWsErrorCode("PI_SETTINGS_WRITE_FAILED")).toBe(true);
    expect(isWsErrorCode("PI_SETTINGS_READ_FAILED")).toBe(false);
  });

  test("an unknown context request entry has a dedicated error code", () => {
    expect(isWsErrorCode("ENTRY_NOT_FOUND")).toBe(true);
  });

  test("session todos have no dedicated error codes", () => {
    expect(isWsErrorCode("TODO_NOT_FOUND")).toBe(false);
    expect(isWsErrorCode("TODO_DONE_IMMUTABLE")).toBe(false);
    expect(isWsErrorCode("TODO_INVALID")).toBe(false);
  });
});

describe("subagent progress live activity", () => {
  const summary: WireSubagentSummary = {
    childSessionId: "child-1",
    role: "explore",
    description: "Search the codebase",
    status: "running",
    startedAt: 1,
  };

  test("progress without live activity stays a valid SubagentProgress", () => {
    const progress: SubagentProgress = {
      summary,
      elapsedMs: 10,
      toolUses: 0,
      activeTools: [],
      recentSteps: [],
    };
    expect(progress.activity).toBeUndefined();
    expect(progress.steps).toBeUndefined();
  });

  test("progress carries live activity and timestamped steps", () => {
    const activity: SubagentLiveActivity = {
      phase: "writing",
      turnCount: 2,
      lastActivityAt: 100,
      idleMs: 5,
      thinkingChars: 12,
      textChars: 340,
      textPreview: "Reading the handler",
      lastSteerDeliveredAt: 90,
    };
    const steps: SubagentProgressStep[] = [{ at: 100, text: "assistant: Reading the handler" }];
    const progress: SubagentProgress = {
      summary: { ...summary, status: "completed" },
      elapsedMs: 20,
      toolUses: 1,
      activeTools: [],
      recentSteps: ["done"],
      activity,
      steps,
    };
    expect(progress.activity?.phase).toBe("writing");
    expect(progress.activity?.textPreview).toBe("Reading the handler");
    expect(progress.steps?.[0]?.text).toBe("assistant: Reading the handler");
  });

  test("activity phases cover every stream stage", () => {
    const phases: SubagentActivityPhase[] = [
      "queued",
      "waiting_for_model",
      "thinking",
      "writing",
      "calling_tool",
      "executing_tool",
      "retrying",
      "compacting",
    ];
    expect(phases).toHaveLength(8);
  });
});
