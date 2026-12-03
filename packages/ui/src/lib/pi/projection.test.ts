import { describe, expect, test } from "bun:test"

import type { RefImage, SessionState, SessionSummary, TranscriptMessage, WireModel, WireUserMessage } from "@pialo/contracts"
import { renderedPage } from "./rendered-page"
import {
  projectInboxMessage,
  projectPiMessage,
  projectPiTranscript,
  projectSessionCompletion,
  projectSessionSummary,
  projectToolExecutionEnd,
  projectToolExecutionUpdate,
  projectWireModel,
} from "./projection"
import { executeToolCalls } from "./tools"
import { summarizeLiveActivity } from "@/components/chat/lib/turns/liveActivitySummary"

const assistant = {
  entryId: "entry-assistant",
  role: "assistant",
  timestamp: 20,
  provider: "provider",
  model: "model",
  stopReason: "stop",
  usage: { input: 3, output: 4, cacheRead: 1, cacheWrite: 2 },
  content: [
    { type: "thinking", thinking: "consider" },
    { type: "text", text: "answer" },
    { type: "toolCall", id: "call-1", name: "read", arguments: { path: "a.ts" } },
  ],
} as unknown as TranscriptMessage

const user = {
  entryId: "entry-user",
  role: "user",
  timestamp: 10,
  content: [{ type: "text", text: "question" }],
} as unknown as TranscriptMessage

describe("Pi transcript projection", () => {
  test("history and live events project the same message id", () => {
    const live = { role: "user", timestamp: 10, content: [{ type: "text", text: "question" }] }
    const history = projectPiTranscript([user], "session-1")[0]
    const liveRecord = projectPiMessage(live, "session-1")

    expect(history.info.id).toBe(liveRecord?.info.id)
    expect(history.info.entryID).toBe("entry-user")
    expect(liveRecord?.info.entryID).toBeUndefined()
  })

  test("keeps the typed skill, file mention and image name in live and reopened messages", () => {
    const text = "/skill:review @scripts/activate.sh [image-1.png]"
    const fileMentions = [{ name: "scripts/activate.sh", path: "/project/scripts/activate.sh" }]
    const image: RefImage = { type: "image", mimeType: "image/png", ref: "/api/pi/images/session-1/" + "a".repeat(64) }
    const message = {
      role: "user",
      timestamp: 11,
      content: [{ type: "text", text: "Expanded skill instructions" }, image],
      inputDisplay: { text, fileMentions, imageNames: ["image-1.png"] },
    } satisfies WireUserMessage

    const live = projectPiMessage(message, "session-1")
    const [history] = projectPiTranscript([{ ...message, entryId: "entry-user" }], "session-1")

    expect(live?.parts).toEqual(history.parts)
    expect(history.parts).toMatchObject([
      { type: "text", text, fileMentions },
      { type: "file", filename: "image-1.png", url: image.ref },
    ])
  })

  test("restores a skill command in a transcript saved before prompt display data existed", () => {
    const text = '<skill name="review" location="/project/skills/review/SKILL.md">\nReferences are relative to /project/skills/review.\n\nReview instructions\n```xml\n</skill>\n\n```\nMore instructions\n</skill>\n\nCheck the interface.'
    const record = projectPiMessage({ role: "user", timestamp: 11, content: text }, "session-1")
    expect(record?.parts[0]).toMatchObject({ type: "text", text: "/skill:review Check the interface." })
    expect(record?.info).toMatchObject({ skills: [{ id: "review", name: "review" }] })
  })

  test("projects a persisted tool-use step as a tool-calls finish", () => {
    const toolUse = { ...assistant, stopReason: "toolUse" } as TranscriptMessage

    const record = projectPiTranscript([toolUse], "session-1")[0]

    expect(record.info).toMatchObject({ role: "assistant", finish: "tool-calls" })
    expect(record.info.time).toEqual({ created: 20 })

    if (toolUse.role !== "assistant") throw new Error("expected an assistant message")
    const timed = projectPiTranscript([{ ...toolUse, durationMs: 600, firstTokenMs: 140 }], "session-1")[0]
    expect(timed.info.time).toEqual({ created: 20, responseCompleted: 620, firstToken: 160 })

    const outOfWindow = projectPiTranscript([{ ...toolUse, durationMs: 600, firstTokenMs: 900 }], "session-1")[0]
    expect(outOfWindow.info.time).toEqual({ created: 20, responseCompleted: 620 })
  })

  test("projects a tool result image reference into a file attachment", () => {
    const ref = "/api/pi/images/session-1/" + "a".repeat(64)
    const toolResult = {
      entryId: "entry-tool",
      role: "toolResult",
      toolCallId: "call-1",
      toolName: "read",
      content: [
        { type: "text", text: "image attached" },
        { type: "image", mimeType: "image/png", ref },
      ],
      isError: false,
      timestamp: 25,
    } as unknown as TranscriptMessage

    const records = projectPiTranscript([user, assistant, toolResult], "session-1")

    expect(records[1]?.parts[2]).toMatchObject({
      tool: "read",
      state: {
        status: "completed",
        attachments: [{ type: "file", mime: "image/png", url: ref }],
      },
    })
  })

  test("ends failed tool timing at the recorded result timestamp", () => {
    const result = {
      entryId: "entry-tool-error", role: "toolResult", toolCallId: "call-1", toolName: "read",
      content: [{ type: "text", text: "failed" }], isError: true, timestamp: 3000, durationMs: 700,
    } satisfies TranscriptMessage
    const records = projectPiTranscript([assistant, result], "session-1")

    expect(records[0]?.parts[2]).toMatchObject({
      state: { status: "error", time: { start: 2300, end: 3000 } },
    })
  })

  test("keeps images from a live tool result on the completed part", () => {
    const ref = "/api/pi/images/session-1/" + "b".repeat(64)
    const part = projectToolExecutionEnd("session-1", "message-1", {
      toolCallId: "call-1",
      toolName: "screenshot",
      result: {
        content: [
          { type: "text", text: "captured" },
          { type: "image", mimeType: "image/webp", ref },
        ],
      },
      isError: false,
    })

    expect(part.state).toMatchObject({
      status: "completed",
      output: "captured",
      attachments: [{ type: "file", mime: "image/webp", url: ref }],
    })
  })

  test("keeps a streaming tool update running while it carries partial output", () => {
    const ref = "/api/pi/images/session-1/" + "e".repeat(64)
    const part = projectToolExecutionUpdate(
      "session-1",
      "message-1",
      { toolCallId: "call-1", toolName: "bash", args: {} },
      {
        content: [
          { type: "text", text: "partial output" },
          { type: "image", mimeType: "image/png", ref },
        ],
      },
    )

    expect(part.state).toMatchObject({
      status: "running",
      output: "partial output",
      attachments: [{ type: "file", mime: "image/png", url: ref }],
    })
  })

  test("projects nested codemode calls from a persisted tool result", () => {
    // SAFETY: the test feeds a hand-written Pi assistant message to the projector.
    const codemodeAssistant = {
      ...assistant,
      content: [{ type: "toolCall", id: "call-codemode", name: "codemode", arguments: { code: "return 1" } }],
    } as TranscriptMessage
    // SAFETY: the test feeds a hand-written persisted tool result to the projector.
    const toolResult = {
      entryId: "entry-tool",
      role: "toolResult",
      toolCallId: "call-codemode",
      toolName: "codemode",
      content: [{ type: "text", text: "done" }],
      isError: false,
      timestamp: 25,
      nestedCalls: {
        complete: true,
        calls: [
          { id: "call-codemode/1", name: "read", arguments: { path: "a.ts" }, status: "ok", durationMs: 5 },
          { id: "call-codemode/2", name: "grep", arguments: { pattern: "x" }, status: "error", error: "nope", durationMs: 2 },
        ],
      },
    } as TranscriptMessage

    const records = projectPiTranscript([user, codemodeAssistant, toolResult], "session-1")
    const part = records[1]?.parts[0]
    if (part?.type !== "tool" || part.state.status !== "completed") {
      throw new Error("expected a completed tool part")
    }

    expect(part).toMatchObject({
      tool: "codemode",
      state: {
        status: "completed",
        metadata: {
          toolCalls: [
            { tool: "read", status: "completed", input: { path: "a.ts" }, durationMs: 5 },
            { tool: "grep", status: "error", input: { pattern: "x" }, durationMs: 2, error: "nope" },
          ],
        },
      },
    })
    expect(executeToolCalls(part.state.metadata)).toEqual([
      { tool: "read", status: "completed", input: '{"path":"a.ts"}', durationMs: 5 },
      { tool: "grep", status: "error", input: '{"pattern":"x"}', durationMs: 2, error: "nope" },
    ])
  })

  test("projects entries with stable ids, parts and usage", () => {
    const records = projectPiTranscript([user, assistant], "session-1")
    expect(records.map((record) => record.info.id)).toEqual([
      "pi:session-1:10:user",
      "pi:session-1:20:assistant",
    ])
    expect(records.map((record) => record.info.entryID)).toEqual(["entry-user", "entry-assistant"])
    expect(records[0]?.parts[0]).toMatchObject({ type: "text", text: "question" })
    expect(records[1]?.info).toMatchObject({
      role: "assistant",
      providerID: "provider",
      modelID: "model",
      tokens: { input: 3, output: 4, cacheRead: 1, cacheWrite: 2 },
    })
    expect(records[1]?.parts.map((part) => part.type)).toEqual(["reasoning", "text", "tool"])
    expect(records[1]?.parts[2]).toMatchObject({ tool: "read", state: { status: "pending" } })
  })

  test("keeps branch and compaction summaries as transcript messages", () => {
    const branch = { entryId: "branch", role: "branchSummary", summary: "side work", fromId: null, timestamp: 30 } as unknown as TranscriptMessage
    const compaction = { entryId: "compact", role: "compactionSummary", summary: "short", tokensBefore: 100, timestamp: 40 } as unknown as TranscriptMessage

    const records = projectPiTranscript([branch, compaction], "session-1")

    expect(records.map((record) => record.info.role)).toEqual(["compaction", "compaction"])
    expect(records[0]?.info.id).toBe("branch")
  })

  test("projects an inbox item into the pending message the transcript shows", () => {
    const userItem = projectInboxMessage(
      { type: "user", payload: { text: "steered" } },
      { sessionID: "session-1", messageID: "inbox-1", created: 5 },
    )
    expect(userItem?.info).toMatchObject({ id: "inbox-1", role: "user", time: { created: 5 } })
    expect(userItem?.parts?.[0]).toMatchObject({ type: "text", text: "steered" })

    const synthetic = projectInboxMessage(
      { type: "synthetic", payload: { text: "plan mode", description: "system" } },
      { sessionID: "session-1", messageID: "inbox-2", created: 6 },
    )
    expect(synthetic?.info).toMatchObject({ role: "synthetic", text: "plan mode", pending: true })
  })

  test("a subsession summary projects its parent and kind", () => {
    const summary: SessionSummary = {
      sessionId: "child-1",
      directory: "/repo",
      title: "Child",
      model: null,
      thinkingLevel: "medium",
      isStreaming: false,
      messageCount: 0,
      updatedAt: 1,
      live: true,
      lineage: { kind: "subsession", parentSessionId: "parent-1", sourceSubagentId: "tool-1" },
      pendingTask: "Inspect the parser",
    }
    expect(projectSessionSummary(summary)).toMatchObject({
      id: "child-1",
      parentID: "parent-1",
      kind: "subsession",
      pendingTask: "Inspect the parser",
    })
  })

  test("projects a Pi session summary and a wire model", () => {
    const summary = {
      sessionId: "session-1",
      directory: "/repo",
      projectId: "project",
      title: "Title",
      updatedAt: 10,
      messageCount: 2,
      model: { provider: "provider", id: "model" },
    } as unknown as SessionSummary
    expect(projectSessionSummary(summary)).toMatchObject({
      id: "session-1",
      directory: "/repo",
      title: "Title",
      time: { updated: 10 },
    })
    expect(projectSessionSummary(summary).time.archived).toBeUndefined()
    expect(projectSessionSummary(summary).completion).toBeUndefined()

    const model = {
      provider: "provider",
      id: "model",
      name: "Model",
      input: ["text", "image"],
      contextWindow: 1000,
      maxOutputTokens: 100,
      thinkingLevels: ["low", "high"],
      cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
    } as unknown as WireModel
    expect(projectWireModel(model)).toMatchObject({
      id: "model",
      providerID: "provider",
      capabilities: { input: ["text", "image"] },
      contextWindow: 1000,
      limit: { context: 1000, output: 1000 },
      variants: [{ id: "low" }, { id: "high" }],
    })
  })

  test("a summary carries the archive stamp and the host's completion receipt", () => {
    const state = (completion: SessionState["completion"], completionUnread: boolean): SessionState => ({
      execution: "idle", runId: "run-1", needsInput: null, completion, completionUnread, queuedCount: 0, backgroundWork: false,
    })
    const summary: SessionSummary = {
      sessionId: "session-1", directory: "/repo", title: "Title", updatedAt: 10, messageCount: 2, archivedAt: 20,
      model: null, thinkingLevel: "medium", isStreaming: false, live: false,
      state: state({ completionId: "completion:run-1", outcome: "failed", failure: "error" }, true),
    }

    // 重启后列表带回的归档与回执，决定会话在归档页还是活跃列表、显示已读还是未读。
    const archived = projectSessionSummary(summary)
    expect(archived.time.archived).toBe(20)
    expect(archived.completion).toEqual({ completionId: "completion:run-1", outcome: "failed", unread: true })

    const acknowledged = projectSessionSummary({
      ...summary,
      archivedAt: undefined,
      state: state({ completionId: "completion:run-1", outcome: "succeeded" }, false),
    })
    expect(acknowledged.time.archived).toBeUndefined()
    expect(acknowledged.completion).toEqual({ completionId: "completion:run-1", outcome: "succeeded", unread: false })

    const cancelled = projectSessionSummary({ ...summary, state: state({ completionId: "cancelled:run-1", outcome: "cancelled" }, false) })
    expect(cancelled.completion).toBeUndefined()
    expect(projectSessionCompletion(undefined)).toBeUndefined()
  })

  test("projects background_command details.commandId into metadata", () => {
    const commandId = "bg-11111111-1111-4111-8111-111111111111"
    const ended = projectToolExecutionEnd("session-1", "msg-1", {
      toolCallId: "call-bg",
      toolName: "background_command",
      result: { content: [{ type: "text", text: "Started" }], details: { commandId } },
      isError: false,
      durationMs: 5,
    })
    expect(ended.state).toMatchObject({ status: "completed", metadata: { commandId } })
  })

  test("projects subagent details.childSessionId into metadata across updates, completion, and history", () => {
    const updated = projectToolExecutionUpdate(
      "session-1",
      "msg-1",
      { toolCallId: "call-agent", toolName: "Agent", args: { role: "reviewer", description: "Review diff" } },
      { content: [{ type: "text", text: "" }], details: { childSessionId: "child-1", status: "running" } },
    )
    expect(updated.state).toMatchObject({
      status: "running",
      metadata: { childSessionId: "child-1", status: "running" },
    })

    const ended = projectToolExecutionEnd("session-1", "msg-1", {
      toolCallId: "call-agent",
      toolName: "Agent",
      result: { content: [{ type: "text", text: "ok" }], details: { childSessionId: "child-1", background: true } },
      isError: false,
      durationMs: 25,
    })
    expect(ended.state).toMatchObject({
      status: "completed",
      metadata: { childSessionId: "child-1", background: true },
    })

    const transcript = projectPiTranscript([
      {
        entryId: "e-a",
        role: "assistant",
        api: "anthropic-messages",
        timestamp: 10,
        provider: "provider",
        model: "model",
        stopReason: "toolUse",
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        content: [{ type: "toolCall", id: "call-agent", name: "Agent", arguments: { role: "reviewer", description: "Review diff" } }],
      },
      {
        entryId: "e-r",
        role: "toolResult",
        toolCallId: "call-agent",
        toolName: "Agent",
        content: [{ type: "text", text: "done" }],
        details: { childSessionId: "child-1", status: "completed" },
        isError: false,
        timestamp: 20,
      },
    ], "session-1")
    expect(transcript[0]?.parts[0]).toMatchObject({
      tool: "Agent",
      state: {
        status: "completed",
        input: { role: "reviewer", description: "Review diff" },
        metadata: { childSessionId: "child-1", status: "completed" },
      },
    })
  })

  test("stamps time.end on completed reasoning and text parts while leaving a pending tail block open", () => {
    const baseAssistant: Extract<TranscriptMessage, { role: "assistant" }> = {
      entryId: "entry-assistant-timed",
      role: "assistant",
      api: "anthropic-messages",
      timestamp: 20,
      provider: "provider",
      model: "model",
      stopReason: "toolUse",
      durationMs: 600,
      usage: {
        input: 3,
        output: 4,
        cacheRead: 1,
        cacheWrite: 2,
        totalTokens: 10,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      content: [
        { type: "thinking", thinking: "consider" },
        { type: "text", text: "preface" },
        { type: "toolCall", id: "call-1", name: "read", arguments: { path: "a.ts" } },
      ],
    }

    const timed = projectPiTranscript([baseAssistant], "session-1")[0]
    expect(timed.parts[0]).toMatchObject({ type: "reasoning", time: { start: 20, end: 620 } })
    expect(timed.parts[1]).toMatchObject({ type: "text", time: { start: 20, end: 620 } })

    const untimed = projectPiTranscript([assistant], "session-1")[0]
    expect(untimed.parts[0]).toMatchObject({ type: "reasoning", time: { start: 20, end: 20 } })
    expect(untimed.parts[1]).toMatchObject({ type: "text", time: { start: 20, end: 20 } })

    const pendingWithNext = projectPiMessage({
      ...baseAssistant,
      durationMs: undefined,
      stopReason: "pending",
      content: [
        { type: "thinking", thinking: "done thinking" },
        { type: "text", text: "still writing" },
      ],
    }, "session-1")
    expect(pendingWithNext?.parts[0]).toMatchObject({ type: "reasoning", time: { start: 20, end: 20 } })
    expect(pendingWithNext?.parts[1]).toMatchObject({ type: "text", time: { start: 20 } })
    const textPart = pendingWithNext?.parts[1]
    if (textPart?.type !== "text") throw new Error("expected a text part")
    expect(textPart.time?.end).toBeUndefined()
  })

  test("projects file diff patches and structured files from live and persisted tool results without leaking TUI diff text", () => {
    const editPatch = "--- src/a.ts\n+++ src/a.ts\n@@ -1,2 +1,3 @@\n keep\n-old\n+new 1\n+new 2\n"
    const writePatch = "--- src/b.ts\n+++ src/b.ts\n@@ -0,0 +1,2 @@\n+first\n+second\n"

    const liveEdit = projectToolExecutionEnd("session-1", "msg-1", {
      toolCallId: "call-edit",
      toolName: "edit",
      result: {
        content: [{ type: "text", text: "Replaced 1 block" }],
        details: {
          diff: " 1 keep\n-2 old\n+2 new 1\n+3 new 2",
          patch: editPatch,
          firstChangedLine: 2,
        },
      },
      isError: false,
      durationMs: 12,
    })
    expect(liveEdit.state).toMatchObject({
      status: "completed",
      metadata: { patch: editPatch },
    })
    if (liveEdit.state.status !== "completed") throw new Error("expected completed edit")
    expect(liveEdit.state.metadata?.diff).toBeUndefined()

    const liveWriteEmpty = projectToolExecutionEnd("session-1", "msg-1", {
      toolCallId: "call-empty",
      toolName: "write",
      result: {
        content: [{ type: "text", text: "Wrote src/empty.ts" }],
        details: {
          files: [{ file: "src/empty.ts", additions: 0, deletions: 0, status: "added" }],
        },
      },
      isError: false,
    })
    expect(liveWriteEmpty.state).toMatchObject({
      status: "completed",
      metadata: {
        files: [{ file: "src/empty.ts", additions: 0, deletions: 0, status: "added" }],
      },
    })

    const records = projectPiTranscript([
      {
        entryId: "e-a",
        role: "assistant",
        api: "anthropic-messages",
        timestamp: 10,
        provider: "provider",
        model: "model",
        stopReason: "toolUse",
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        content: [
          { type: "toolCall", id: "call-edit", name: "edit", arguments: { path: "src/a.ts", edits: [] } },
          { type: "toolCall", id: "call-write", name: "write", arguments: { path: "src/b.ts", content: "first\nsecond\n" } },
        ],
      },
      {
        entryId: "e-r1",
        role: "toolResult",
        toolCallId: "call-edit",
        toolName: "edit",
        content: [{ type: "text", text: "Replaced 1 block" }],
        details: { diff: " 1 keep\n-2 old\n+2 new 1", patch: editPatch, firstChangedLine: 2 },
        isError: false,
        timestamp: 20,
      },
      {
        entryId: "e-r2",
        role: "toolResult",
        toolCallId: "call-write",
        toolName: "write",
        content: [{ type: "text", text: "Wrote src/b.ts" }],
        details: { patch: writePatch },
        isError: false,
        timestamp: 25,
      },
    ], "session-1")

    const summary = summarizeLiveActivity(records)
    expect(summary).toMatchObject({
      files: 2,
      additions: 4,
      deletions: 1,
      hasCompleteDiff: true,
      changedFiles: [
        { path: "src/a.ts", additions: 2, deletions: 1 },
        { path: "src/b.ts", additions: 2, deletions: 0 },
      ],
    })
  })
})

describe("render tool metadata", () => {
  const renderDetails = { pialo: { ok: true, answer: { answered: true, summary: "A", data: { pick: "A" } } } }
  const toolResult: TranscriptMessage = {
    entryId: "entry-result",
    role: "toolResult",
    toolCallId: "call-render",
    toolName: "pialo_render",
    timestamp: 30,
    content: [{ type: "text", text: "Shown to the user." }],
    details: renderDetails,
    isError: false,
  }

  const assistantWithRender: TranscriptMessage = {
    entryId: "entry-render-assistant",
    role: "assistant",
    timestamp: 20,
    provider: "provider",
    model: "model",
    api: "openai-responses",
    stopReason: "toolUse",
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    content: [{
      type: "toolCall",
      id: "call-render",
      name: "pialo_render",
      arguments: { html: "<p>Pick one</p>", awaitAnswer: true, title: "Pick" },
    }],
  }

  test("the live end event carries the answer so the page reads as answered", () => {
    const part = projectToolExecutionEnd("session-1", "message-1", {
      toolCallId: "call-render",
      toolName: "pialo_render",
      result: { content: [{ type: "text", text: "The user answered." }], details: renderDetails },
      isError: false,
    })

    if (part.state.status !== "completed") throw new Error("expected a completed tool part")
    expect(part.state.metadata?.pialo).toEqual(renderDetails.pialo)
    const withInput = {
      ...part.state,
      input: { html: "<p>Pick one</p>", awaitAnswer: true, title: "Pick" },
    }
    expect(renderedPage(part.tool, withInput)?.ask).toEqual({ kind: "answered", summary: "A", data: { pick: "A" } })
  })

  test("restores a waiting page from history while the host is still waiting for its call", () => {
    const [waiting] = projectPiTranscript([assistantWithRender], "session-1", "call-render")
    const [unconfirmed] = projectPiTranscript([assistantWithRender], "session-1", "another-call")
    const [answered] = projectPiTranscript([assistantWithRender, toolResult], "session-1", "call-render")
    const readPage = (record: typeof waiting) => {
      const part = record.parts.find((candidate) => candidate.type === "tool")
      return part ? renderedPage(part.tool, part.state) : null
    }

    expect(readPage(waiting)?.ask).toEqual({ kind: "waiting" })
    expect(readPage(unconfirmed)).toBeNull()
    expect(readPage(answered)?.ask).toEqual({ kind: "answered", summary: "A", data: { pick: "A" } })
  })

  test("the stored transcript gives the same part as the live event", () => {
    const live = projectToolExecutionEnd("session-1", "message-1", {
      toolCallId: "call-render",
      toolName: "pialo_render",
      result: { content: [{ type: "text", text: "The user answered." }], details: renderDetails },
      isError: false,
    })
    const transcript = projectPiTranscript([assistantWithRender, toolResult], "session-1")
    const replayed = transcript.flatMap((record) => record.parts).find((part) => part.type === "tool" && part.callID === "call-render")
    if (replayed?.type !== "tool" || replayed.state.status !== "completed") throw new Error("expected a completed tool part")

    expect(replayed.state.metadata?.pialo).toEqual(live.state.status === "completed" ? live.state.metadata?.pialo : undefined)
    const input = { html: "<p>Pick one</p>", awaitAnswer: true, title: "Pick" }
    expect(renderedPage(replayed.tool, { ...replayed.state, input })).toEqual(
      renderedPage(live.tool, { ...live.state, input }),
    )
  })

  test("omits internal display: false custom messages while projecting display: true and host wake custom messages", () => {
    const reminder = {
      entryId: "entry-todo",
      role: "custom",
      customType: "pialo-todo-reminder",
      content: "<system-reminder>Update todos.</system-reminder>",
      display: false,
      timestamp: 25,
    } as TranscriptMessage
    const bgLive = {
      role: "custom",
      customType: "background-command-completion",
      content: "Background command bg-13 finished with exit code 0.",
      display: false,
      details: { commandId: "bg-13", status: "exited" },
      timestamp: 30,
    }
    const bgDisk = {
      ...bgLive,
      entryId: "entry-bg",
      timestamp: 33,
    } as TranscriptMessage
    const subagentLive = {
      role: "custom",
      customType: "subagent-completion",
      content: "<task-notification><status>failed</status><summary>Subagent \"review\" failed</summary></task-notification>",
      display: false,
      details: { childSessionId: "child-1", executionId: "exec-1", status: "failed" },
      timestamp: 31,
    }
    const subagentDisk = {
      ...subagentLive,
      entryId: "entry-sub",
      timestamp: 34,
    } as TranscriptMessage
    const sideLive = {
      role: "custom",
      customType: "side-sessions-event",
      content: "<side-sessions-event>Done</side-sessions-event>",
      display: false,
      details: { eventId: "evt-1" },
      timestamp: 32,
    }
    const sideDisk = {
      ...sideLive,
      entryId: "entry-side",
      timestamp: 35,
    } as TranscriptMessage
    const visibleLive = {
      role: "custom",
      customType: "extension-status",
      content: "Visible extension notice",
      display: true,
      timestamp: 36,
    }
    const visible = {
      ...visibleLive,
      entryId: "entry-notice",
    } as TranscriptMessage

    expect(projectPiMessage(reminder, "session-1")).toBeNull()
    expect(projectPiMessage(visibleLive, "session-1")).toBeNull()
    expect(projectPiMessage(bgLive, "session-1")?.info.id).toBe(projectPiMessage(bgDisk, "session-1")?.info.id)
    expect(projectPiMessage(subagentLive, "session-1")?.info.id).toBe(projectPiMessage(subagentDisk, "session-1")?.info.id)
    expect(projectPiMessage(sideLive, "session-1")?.info.id).toBe(projectPiMessage(sideDisk, "session-1")?.info.id)

    const records = projectPiTranscript([user, reminder, bgDisk, subagentDisk, sideDisk, visible], "session-1")
    expect(records.map((record) => record.info.id)).toEqual([
      projectPiMessage(user, "session-1")?.info.id,
      "pi:session-1:custom:background-command-completion:bg-13:exited",
      "pi:session-1:custom:subagent-completion:exec-1",
      "pi:session-1:custom:side-sessions-event:evt-1",
      "entry-notice",
    ])
    expect(records[2]?.info).toMatchObject({
      role: "synthetic",
      entryID: "entry-sub",
      description: "subagent-completion",
      metadata: {
        pialoHostEvent: {
          customType: "subagent-completion",
          details: { childSessionId: "child-1", executionId: "exec-1", status: "failed" },
        },
      },
    })
    expect(records[4]?.info).toMatchObject({
      role: "synthetic",
      description: "extension-status",
      text: "Visible extension notice",
    })
  })

  test("keeps a live host wake event whose details carry an undefined field", () => {
    const live = {
      role: "custom",
      customType: "subagent-completion",
      content: "<task-notification><status>completed</status><summary>Subagent \"review\" finished</summary></task-notification>",
      display: false,
      details: { childSessionId: "child-1", executionId: "exec-1", status: "completed", name: undefined },
      timestamp: 40,
    }

    const record = projectPiMessage(live, "session-1")

    expect(record?.info.id).toBe("pi:session-1:custom:subagent-completion:exec-1")
    expect(record?.info).toMatchObject({
      role: "synthetic",
      metadata: {
        pialoHostEvent: {
          customType: "subagent-completion",
          details: { childSessionId: "child-1", executionId: "exec-1", status: "completed" },
        },
      },
    })
  })
})
