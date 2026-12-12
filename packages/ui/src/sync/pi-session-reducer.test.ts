import { expect, test } from "bun:test"

import type { AssistantMessage, PiEvent } from "@pialo/contracts"

import { initialPiReducerState, reducePiSessionEvent } from "./pi-session-reducer"

const asPiEvent = (event: PiEvent): PiEvent => event

test("a host model change updates the session selection without touching a streamed reply", () => {
  const { events } = reducePiSessionEvent("session-1", {
    type: "session_model_changed",
    model: { id: "beta", provider: "fixture", name: "Beta", contextWindow: 1000, reasoning: true, thinkingLevels: ["high"] },
    thinkingLevel: "high",
  }, { ...initialPiReducerState(), assistantMessageId: "running-alpha" })
  expect(events).toEqual([{
    type: "session.patched",
    properties: { sessionID: "session-1", patch: { model: { id: "beta", providerID: "fixture", variant: "high" } } },
  }])
})

test("turn_end keeps tool result image attachments on the assistant message", () => {
  const ref = "/api/pi/images/session-1/" + "c".repeat(64)
  const assistant = {
    role: "assistant",
    timestamp: 20,
    provider: "provider",
    model: "model",
    stopReason: "stop",
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    content: [{ type: "toolCall", id: "call-1", name: "screenshot", arguments: {} }],
  }
  const event = {
    type: "turn_end",
    message: assistant,
    toolResults: [{
      role: "toolResult",
      toolCallId: "call-1",
      toolName: "screenshot",
      content: [
        { type: "text", text: "captured" },
        { type: "image", mimeType: "image/png", ref },
      ],
      isError: false,
      timestamp: 25,
    }],
  } as unknown as PiEvent

  const result = reducePiSessionEvent("session-1", event, initialPiReducerState())
  const replaced = result.events.find((candidate) => candidate.type === "message.parts.replaced")

  expect(replaced?.properties.parts[0]).toMatchObject({
    type: "tool",
    tool: "screenshot",
    state: {
      status: "completed",
      attachments: [{ type: "file", mime: "image/png", url: ref }],
    },
  })
})

test("completion frames preserve the response end measured by Pi", () => {
  const assistant: AssistantMessage = {
    role: "assistant",
    timestamp: 20,
    api: "openai-responses",
    provider: "provider",
    model: "model",
    stopReason: "stop",
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    content: [{ type: "text", text: "done" }],
  }
  const final = { ...assistant, durationMs: 900 }
  const frames = [
    { type: "message_end", message: final },
    { type: "turn_end", message: final, toolResults: [] },
  ] satisfies PiEvent[]
  for (const frame of frames) {
    const ended = reducePiSessionEvent("session-1", frame, initialPiReducerState())
    const endedInfo = ended.events.find((event) => event.type === "message.updated")?.properties.info
    expect(endedInfo?.time).toEqual({ created: 20, completed: 920 })
  }

  const started = reducePiSessionEvent(
    "session-1",
    { type: "message_start", message: assistant },
    initialPiReducerState(),
  )
  const startedInfo = started.events.find((event) => event.type === "message.updated")?.properties.info
  if (startedInfo?.role !== "assistant") throw new Error("expected an assistant message")
  expect(startedInfo.time.completed).toBeUndefined()
})

test("nested codemode calls stay on the parent row through live events and turn_end", () => {
  let result = reducePiSessionEvent(
    "session-1",
    asPiEvent({
      type: "tool_execution_start",
      toolCallId: "call-codemode",
      toolName: "codemode",
      args: { code: "return 1" },
    }),
    { ...initialPiReducerState(), assistantMessageId: "message-1" },
  )
  expect(result.events.flatMap((candidate) => (
    candidate.type === "message.part.updated" ? [candidate.properties.part] : []
  ))[0]).toMatchObject({
    id: "call-codemode",
    tool: "codemode",
    state: { status: "running" },
  })

  result = reducePiSessionEvent(
    "session-1",
    asPiEvent({
      type: "tool_execution_start",
      toolCallId: "call-codemode/1",
      toolName: "read",
      args: { path: "a.ts" },
      parentToolCallId: "call-codemode",
    }),
    result.state,
  )
  let updated = result.events.flatMap((candidate) => (
    candidate.type === "message.part.updated" ? [candidate.properties.part] : []
  ))
  expect(updated.map((part) => part.id)).toEqual(["call-codemode"])
  expect(updated[0]).toMatchObject({
    state: {
      status: "running",
      metadata: { toolCalls: [{ tool: "read", status: "running", input: { path: "a.ts" } }] },
    },
  })

  result = reducePiSessionEvent(
    "session-1",
    asPiEvent({
      type: "tool_execution_end",
      toolCallId: "call-codemode/1",
      toolName: "read",
      result: { content: [{ type: "text", text: "ok" }] },
      isError: false,
      durationMs: 4,
      parentToolCallId: "call-codemode",
    }),
    result.state,
  )
  updated = result.events.flatMap((candidate) => (
    candidate.type === "message.part.updated" ? [candidate.properties.part] : []
  ))
  expect(updated[0]).toMatchObject({
    state: {
      metadata: {
        toolCalls: [{ tool: "read", status: "completed", input: { path: "a.ts" }, durationMs: 4 }],
      },
    },
  })

  result = reducePiSessionEvent(
    "session-1",
    asPiEvent({
      type: "tool_execution_end",
      toolCallId: "call-codemode",
      toolName: "codemode",
      result: { content: [{ type: "text", text: "done" }] },
      isError: false,
      durationMs: 10,
    }),
    result.state,
  )
  updated = result.events.flatMap((candidate) => (
    candidate.type === "message.part.updated" ? [candidate.properties.part] : []
  ))
  expect(updated[0]).toMatchObject({
    id: "call-codemode",
    state: {
      status: "completed",
      output: "done",
      metadata: {
        toolCalls: [{ tool: "read", status: "completed", input: { path: "a.ts" }, durationMs: 4 }],
      },
    },
  })

  result = reducePiSessionEvent(
    "session-1",
    asPiEvent({
      type: "turn_end",
      message: {
        role: "assistant",
        api: "anthropic-messages",
        timestamp: 20,
        provider: "provider",
        model: "model",
        stopReason: "stop",
        usage: {
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        content: [{
          type: "toolCall",
          id: "call-codemode",
          name: "codemode",
          arguments: { code: "return 1" },
        }],
      },
      toolResults: [{
        role: "toolResult",
        toolCallId: "call-codemode",
        toolName: "codemode",
        content: [{ type: "text", text: "done" }],
        isError: false,
        timestamp: 25,
        nestedCalls: {
          complete: true,
          calls: [{
            id: "call-codemode/1",
            name: "read",
            arguments: { path: "a.ts" },
            status: "ok",
            durationMs: 4,
          }],
        },
      }],
    }),
    result.state,
  )
  const replaced = result.events.find((candidate) => candidate.type === "message.parts.replaced")
  expect(replaced?.properties.parts[0]).toMatchObject({
    tool: "codemode",
    state: {
      status: "completed",
      output: "done",
      metadata: {
        toolCalls: [{ tool: "read", status: "completed", input: { path: "a.ts" }, durationMs: 4 }],
      },
    },
  })
})

test("Agent tool updates and completion keep input, start time, and childSessionId metadata", () => {
  let result = reducePiSessionEvent(
    "session-1",
    asPiEvent({
      type: "message_start",
      message: {
        role: "assistant",
        api: "anthropic-messages",
        timestamp: 10,
        provider: "provider",
        model: "model",
        stopReason: "toolUse",
        usage: {
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        content: [{
          type: "toolCall",
          id: "call-agent",
          name: "Agent",
          arguments: { role: "reviewer", description: "Review diff" },
        }],
      },
    }),
    initialPiReducerState(),
  )

  result = reducePiSessionEvent(
    "session-1",
    asPiEvent({
      type: "tool_execution_start",
      toolCallId: "call-agent",
      toolName: "Agent",
      args: { role: "reviewer", description: "Review diff" },
    }),
    result.state,
  )
  const startedPart = result.events.find((candidate) => candidate.type === "message.part.updated")
  const startedAt = startedPart?.type === "message.part.updated" && startedPart.properties.part.type === "tool" && startedPart.properties.part.state.status === "running"
    ? startedPart.properties.part.state.time.start
    : undefined
  expect(startedAt).toBeDefined()

  result = reducePiSessionEvent(
    "session-1",
    asPiEvent({
      type: "tool_execution_update",
      toolCallId: "call-agent",
      toolName: "Agent",
      args: {},
      partialResult: {
        content: [{ type: "text", text: "" }],
        details: { childSessionId: "child-99", status: "running" },
      },
    }),
    result.state,
  )
  const updatePart = result.events.find((candidate) => candidate.type === "message.part.updated")
  expect(updatePart?.type === "message.part.updated" ? updatePart.properties.part : undefined).toMatchObject({
    tool: "Agent",
    state: {
      status: "running",
      input: { role: "reviewer", description: "Review diff" },
      metadata: { childSessionId: "child-99", status: "running" },
      time: { start: startedAt },
    },
  })

  result = reducePiSessionEvent(
    "session-1",
    asPiEvent({
      type: "tool_execution_end",
      toolCallId: "call-agent",
      toolName: "Agent",
      result: {
        content: [{ type: "text", text: "Looks good" }],
        details: { childSessionId: "child-99", status: "completed" },
      },
      isError: false,
      durationMs: 12,
    }),
    result.state,
  )
  const endPart = result.events.find((candidate) => candidate.type === "message.part.updated")
  expect(endPart?.type === "message.part.updated" ? endPart.properties.part : undefined).toMatchObject({
    tool: "Agent",
    state: {
      status: "completed",
      input: { role: "reviewer", description: "Review diff" },
      output: "Looks good",
      metadata: { childSessionId: "child-99", status: "completed" },
    },
  })
})

const makeAssistantMessage = ({
  api = "anthropic-messages",
  timestamp = 1000,
  stopReason,
  content,
  durationMs,
}: {
  api?: AssistantMessage["api"]
  timestamp?: number
  stopReason: AssistantMessage["stopReason"]
  content: AssistantMessage["content"]
  durationMs?: number
}): AssistantMessage => {
  const message: AssistantMessage = {
    role: "assistant",
    timestamp,
    api,
    provider: "provider",
    model: "model",
    stopReason,
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    content,
  }
  if (durationMs !== undefined) message.durationMs = durationMs
  return message
}

test("thinking part seals on thinking_end and stays sealed while tools run in the same step", () => {
  let result = reducePiSessionEvent(
    "session-1",
    asPiEvent({ type: "message_start", message: makeAssistantMessage({ stopReason: "pending", content: [] }) }),
    initialPiReducerState(),
    5000,
  )

  const partialThinking = makeAssistantMessage({
    stopReason: "pending",
    content: [{ type: "thinking", thinking: "plan" }],
  })
  result = reducePiSessionEvent(
    "session-1",
    asPiEvent({
      type: "message_update",
      assistantMessageEvent: { type: "thinking_start", contentIndex: 0, partial: partialThinking },
      message: partialThinking,
    }),
    result.state,
    5200,
  )
  let parts = result.events.find((event) => event.type === "message.parts.replaced")?.properties.parts
  const firstPart = parts?.[0]
  if (firstPart?.type !== "reasoning") throw new Error("expected a reasoning part")
  expect(firstPart.time).toEqual({ start: 1200 })
  expect(firstPart.time.end).toBeUndefined()

  result = reducePiSessionEvent(
    "session-1",
    asPiEvent({
      type: "message_update",
      assistantMessageEvent: { type: "thinking_end", contentIndex: 0, content: "plan", partial: partialThinking },
      message: partialThinking,
    }),
    result.state,
    6000,
  )
  parts = result.events.find((event) => event.type === "message.parts.replaced")?.properties.parts
  expect(parts?.[0]).toMatchObject({ type: "reasoning", time: { start: 1200, end: 2000 } })

  const stepWithTool = makeAssistantMessage({
    stopReason: "toolUse",
    content: [
      { type: "thinking", thinking: "plan" },
      { type: "toolCall", id: "call-1", name: "bash", arguments: { command: "ls" } },
    ],
    durationMs: 1500,
  })
  result = reducePiSessionEvent(
    "session-1",
    asPiEvent({ type: "message_end", message: stepWithTool }),
    result.state,
    6505,
  )
  parts = result.events.find((event) => event.type === "message.parts.replaced")?.properties.parts
  expect(parts?.[0]).toMatchObject({ type: "reasoning", time: { start: 1200, end: 2000 } })

  result = reducePiSessionEvent(
    "session-1",
    asPiEvent({
      type: "turn_end",
      message: stepWithTool,
      toolResults: [{
        role: "toolResult",
        toolCallId: "call-1",
        toolName: "bash",
        content: [{ type: "text", text: "ok" }],
        isError: false,
        timestamp: 2800,
      }],
    }),
    result.state,
    7800,
  )
  parts = result.events.find((event) => event.type === "message.parts.replaced")?.properties.parts
  expect(parts?.[0]).toMatchObject({ type: "reasoning", time: { start: 1200, end: 2000 } })
})

test("subsequent tool call seals prior reasoning even if thinking_end was coalesced away, and text clamps to responseEnd", () => {
  let result = reducePiSessionEvent(
    "session-1",
    asPiEvent({ type: "message_start", message: makeAssistantMessage({ api: "openai-responses", stopReason: "pending", content: [] }) }),
    initialPiReducerState(),
    5000,
  )

  const partial = makeAssistantMessage({
    api: "openai-responses",
    stopReason: "pending",
    content: [
      { type: "thinking", thinking: "step 1" },
      { type: "toolCall", id: "call-1", name: "bash", arguments: {} },
    ],
  })
  result = reducePiSessionEvent(
    "session-1",
    asPiEvent({
      type: "message_update",
      assistantMessageEvent: { type: "toolcall_delta", contentIndex: 1, delta: "{", partial },
      message: partial,
    }),
    result.state,
    5400,
  )
  let parts = result.events.find((event) => event.type === "message.parts.replaced")?.properties.parts
  expect(parts?.[0]).toMatchObject({ type: "reasoning", time: { start: 1000, end: 1400 } })

  // Next assistant turn clamps live text timing inside Pi's reported response window.
  result = reducePiSessionEvent("session-1", asPiEvent({ type: "agent_settled", terminal: { stopReason: "stop" } }), result.state, 6000)
  const answerMsg = (stopReason: AssistantMessage["stopReason"], text: string, durationMs?: number) => makeAssistantMessage({
    api: "openai-responses",
    timestamp: 7000,
    stopReason,
    content: [{ type: "text", text }],
    durationMs,
  })
  result = reducePiSessionEvent("session-1", asPiEvent({ type: "message_start", message: answerMsg("pending", "") }), result.state, 10000)
  const partialText = answerMsg("pending", "hello")
  result = reducePiSessionEvent(
    "session-1",
    asPiEvent({
      type: "message_update",
      assistantMessageEvent: { type: "text_start", contentIndex: 0, partial: partialText },
      message: partialText,
    }),
    result.state,
    10200,
  )
  result = reducePiSessionEvent(
    "session-1",
    asPiEvent({
      type: "message_update",
      assistantMessageEvent: { type: "text_end", contentIndex: 0, content: "hello", partial: partialText },
      message: partialText,
    }),
    result.state,
    11010,
  )
  result = reducePiSessionEvent(
    "session-1",
    asPiEvent({ type: "message_end", message: answerMsg("stop", "hello", 1000) }),
    result.state,
    11015,
  )
  parts = result.events.find((event) => event.type === "message.parts.replaced")?.properties.parts
  expect(parts?.[0]).toMatchObject({ type: "text", time: { start: 7200, end: 8000 } })

  // A new assistant message without an intervening agent_settled resets
  // per-block timings and clamps even when streaming started past responseEnd.
  const zeroStep = (stopReason: AssistantMessage["stopReason"], text: string, durationMs?: number) => makeAssistantMessage({
    api: "openai-responses",
    timestamp: 9000,
    stopReason,
    content: [{ type: "text", text }],
    durationMs,
  })
  result = reducePiSessionEvent("session-1", asPiEvent({ type: "message_start", message: zeroStep("pending", "") }), result.state, 12000)
  result = reducePiSessionEvent(
    "session-1",
    asPiEvent({
      type: "message_update",
      assistantMessageEvent: { type: "text_start", contentIndex: 0, partial: zeroStep("pending", "fast") },
      message: zeroStep("pending", "fast"),
    }),
    result.state,
    12500,
  )
  result = reducePiSessionEvent(
    "session-1",
    asPiEvent({ type: "message_end", message: zeroStep("stop", "fast", 0) }),
    result.state,
    12600,
  )
  parts = result.events.find((event) => event.type === "message.parts.replaced")?.properties.parts
  expect(parts?.[0]).toMatchObject({ type: "text", time: { start: 9000, end: 9000 } })
})

test("compaction_end completes the running notice with the host summary", () => {
  const start = reducePiSessionEvent("session-1", asPiEvent({ type: "compaction_start", reason: "threshold" }), initialPiReducerState())
  const end = reducePiSessionEvent("session-1", asPiEvent({
    type: "compaction_end",
    reason: "threshold",
    result: { tokensBefore: 900, estimatedTokensAfter: 300, summary: "Decided to keep the retry loop." },
    aborted: false,
    willRetry: false,
  }), start.state)
  const running = start.events.find((event) => event.type === "message.updated")
  const completed = end.events.find((event) => event.type === "message.updated")
  if (running?.type !== "message.updated" || completed?.type !== "message.updated") throw new Error("expected message.updated")
  expect(running.properties.info).toMatchObject({ role: "compaction", status: "running", summary: "" })
  expect(completed.properties.info).toMatchObject({
    id: running.properties.info.id,
    role: "compaction",
    status: "completed",
    summary: "Decided to keep the retry loop.",
  })
})

test("compaction_end uses the host entryId when present so live and history ids match", () => {
  const start = reducePiSessionEvent("session-1", asPiEvent({ type: "compaction_start", reason: "threshold" }), initialPiReducerState())
  const end = reducePiSessionEvent("session-1", asPiEvent({
    type: "compaction_end",
    reason: "threshold",
    result: { tokensBefore: 900, estimatedTokensAfter: 300, summary: "Decided to keep the retry loop." },
    aborted: false,
    willRetry: false,
    entryId: "3abdf589",
  }), start.state)
  const completed = end.events.find((event) => event.type === "message.updated")
  if (completed?.type !== "message.updated") throw new Error("expected message.updated")
  expect(completed.properties.info).toMatchObject({
    id: "3abdf589",
    entryID: "3abdf589",
    role: "compaction",
    status: "completed",
    summary: "Decided to keep the retry loop.",
  })
})

test("a compaction that ends without a result leaves the summary empty", () => {
  const start = reducePiSessionEvent("session-1", asPiEvent({ type: "compaction_start", reason: "overflow" }), initialPiReducerState())
  const end = reducePiSessionEvent("session-1", asPiEvent({
    type: "compaction_end",
    reason: "overflow",
    result: undefined,
    aborted: true,
    willRetry: false,
  }), start.state)
  const completed = end.events.find((event) => event.type === "message.updated")
  if (completed?.type !== "message.updated") throw new Error("expected message.updated")
  expect(completed.properties.info).toMatchObject({ role: "compaction", status: "failed", summary: "" })
})

test("preserves wire firstTokenMs and records live firstToken fallback for tool-only steps", () => {
  const withServerTiming = { ...makeAssistantMessage({ timestamp: 1000, stopReason: "stop", content: [{ type: "text", text: "ok" }], durationMs: 800 }), firstTokenMs: 250 }
  const serverResult = reducePiSessionEvent("session-1", asPiEvent({ type: "message_end", message: withServerTiming }), initialPiReducerState(), 5000)
  const serverInfo = serverResult.events.find((event) => event.type === "message.updated")?.properties.info
  expect(serverInfo?.time).toEqual({ created: 1000, completed: 1800, firstToken: 1250 })

  let live = reducePiSessionEvent(
    "session-1",
    asPiEvent({ type: "message_start", message: makeAssistantMessage({ timestamp: 2000, stopReason: "pending", content: [] }) }),
    initialPiReducerState(),
    10_000,
  )
  const toolPartial = makeAssistantMessage({
    timestamp: 2000,
    stopReason: "pending",
    content: [{ type: "toolCall", id: "c1", name: "bash", arguments: {} }],
  })
  live = reducePiSessionEvent(
    "session-1",
    asPiEvent({
      type: "message_update",
      assistantMessageEvent: { type: "toolcall_start", contentIndex: 0, partial: toolPartial },
      message: toolPartial,
    }),
    live.state,
    10_320,
  )
  live = reducePiSessionEvent(
    "session-1",
    asPiEvent({
      type: "message_end",
      message: makeAssistantMessage({
        timestamp: 2000,
        stopReason: "toolUse",
        content: [{ type: "toolCall", id: "c1", name: "bash", arguments: {} }],
        durationMs: 600,
      }),
    }),
    live.state,
    10_650,
  )
  const liveInfo = live.events.find((event) => event.type === "message.updated")?.properties.info
  expect(liveInfo?.time).toEqual({ created: 2000, responseCompleted: 2600, firstToken: 2320 })
})

test("turn_end backfills the assistant message entry id", () => {
  const assistant = {
    role: "assistant",
    timestamp: 40,
    provider: "provider",
    model: "model",
    stopReason: "stop",
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    content: [{ type: "text", text: "done" }],
  }
  // SAFETY: the reducer's turn_end branch reads only type, message, toolResults
  // and entryId, all supplied by this fixture.
  const withEntry = reducePiSessionEvent("session-1", {
    type: "turn_end",
    message: assistant,
    toolResults: [],
    entryId: "entry-answer",
  } as PiEvent, initialPiReducerState())
  const updated = withEntry.events.find((event) => event.type === "message.updated")
  expect(updated?.properties.info.entryID).toBe("entry-answer")

  // SAFETY: the same fixture without an entryId exercises the absent field.
  const withoutEntry = reducePiSessionEvent("session-1", {
    type: "turn_end",
    message: assistant,
    toolResults: [],
  } as PiEvent, initialPiReducerState())
  const plain = withoutEntry.events.find((event) => event.type === "message.updated")
  expect(plain?.properties.info.entryID).toBeUndefined()
})
