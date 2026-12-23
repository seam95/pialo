import type {
  AgentSettlement,
  WireAssistantMessage as PiAssistantMessage,
  AssistantMessageEvent,
  PiEvent,
  SessionQueueState,
} from "@pialo/contracts"

import type { SyncEvent } from "@/lib/pi/events"
import type { CompactionMessage, Metadata, Part, ToolInput, ToolPart } from "@/lib/pi/model"
import {
  projectAssistantEvent,
  projectPiMessage,
  projectToolExecutionEnd,
  projectToolExecutionStart,
  projectToolExecutionUpdate,
} from "@/lib/pi/projection"

interface ToolExecutionProgress {
  tool: string
  input: ToolInput
  startedAt: number
}

interface NestedCallProgress {
  id: string
  tool: string
  status: "running" | "completed" | "error"
  input?: ToolInput
  durationMs?: number
}

interface AssistantPartTiming {
  start: number
  end?: number
}

export interface PiReducerState {
  assistantMessageId: string | undefined
  assistantStreamStartedAt: number | undefined
  assistantFirstTokenAt: number | undefined
  assistantPartTimings: Record<number, AssistantPartTiming>
  compactionMessageId: string | undefined
  lastTerminal: AgentSettlement | null
  activeTools: Record<string, ToolExecutionProgress>
  nestedCalls: Record<string, NestedCallProgress[]>
}

export const initialPiReducerState = (): PiReducerState => ({
  assistantMessageId: undefined,
  assistantStreamStartedAt: undefined,
  assistantFirstTokenAt: undefined,
  assistantPartTimings: {},
  compactionMessageId: undefined,
  lastTerminal: null,
  activeTools: {},
  nestedCalls: {},
})

const nestedCallMetadata = (calls: readonly NestedCallProgress[]): Metadata => ({
  toolCalls: calls.map((call) => {
    const entry: Omit<NestedCallProgress, "id"> = {
      tool: call.tool,
      status: call.status,
    }
    if (call.input !== undefined) entry.input = call.input
    if (call.durationMs !== undefined) entry.durationMs = call.durationMs
    return entry
  }),
})

const upsertNestedCall = (
  calls: readonly NestedCallProgress[],
  id: string,
  next: Omit<NestedCallProgress, "id">,
): NestedCallProgress[] => {
  const exists = calls.some((call) => call.id === id)
  return exists
    ? calls.map((call) => (call.id === id ? { id, ...next } : call))
    : [...calls, { id, ...next }]
}

const parentToolPart = (
  sessionId: string,
  messageId: string,
  parentId: string,
  parent: ToolExecutionProgress,
  calls: readonly NestedCallProgress[],
): ToolPart => ({
  id: parentId,
  sessionID: sessionId,
  messageID: messageId,
  type: "tool",
  callID: parentId,
  tool: parent.tool,
  executed: true,
  state: {
    status: "running",
    input: parent.input,
    metadata: nestedCallMetadata(calls),
    time: { start: parent.startedAt },
  },
})



export interface PiReducerResult {
  events: SyncEvent[]
  state: PiReducerState
}

const sessionStatus = (sessionId: string, status: "idle" | "busy"): SyncEvent => ({
  type: "session.status",
  properties: { sessionID: sessionId, status: status === "busy" ? { type: "busy" } : { type: "idle" } },
})

const compactionMessage = (
  id: string,
  sessionId: string,
  summary: string,
  status: "running" | "completed" | "failed",
  reason: "manual" | "threshold" | "overflow",
  entryId?: string,
): CompactionMessage => {
  const message: CompactionMessage = {
    id,
    sessionID: sessionId,
    role: "compaction",
    time: { created: Date.now() },
    status,
    reason: reason === "manual" ? "manual" : "auto",
    summary,
  }
  if (entryId !== undefined) message.entryID = entryId
  return message
}

const closePriorOpenBlocks = (
  timings: Record<number, AssistantPartTiming>,
  content: PiAssistantMessage["content"],
  beforeIndex: number,
  endAt: number,
  fallbackStart: number,
): void => {
  const limit = Math.min(beforeIndex, content.length)
  for (let index = 0; index < limit; index += 1) {
    const block = content[index]
    if (!block || (block.type !== "thinking" && block.type !== "text")) continue
    const existing = timings[index]
    if (existing?.end !== undefined) continue
    const start = existing?.start ?? fallbackStart
    timings[index] = { start, end: Math.max(start, endAt) }
  }
}

const assistantResponseEnd = (message: PiAssistantMessage): number | undefined => {
  const duration = message.durationMs
  if (duration === undefined || duration < 0) return undefined
  const responseEnd = message.timestamp + duration
  return Number.isFinite(responseEnd) ? responseEnd : undefined
}

const finalizeAssistantTimings = (
  timings: Record<number, AssistantPartTiming>,
  message: PiAssistantMessage,
  streamNow: number,
): void => {
  const responseEnd = assistantResponseEnd(message)
  for (const [index, block] of message.content.entries()) {
    if (block.type !== "thinking" && block.type !== "text") continue
    const existing = timings[index]
    let start = existing?.start ?? message.timestamp
    let end = existing?.end ?? responseEnd ?? Math.max(start, streamNow)
    if (responseEnd !== undefined) {
      start = Math.min(Math.max(start, message.timestamp), responseEnd)
      end = Math.min(Math.max(end, start), responseEnd)
    } else {
      end = Math.max(start, end)
    }
    timings[index] = { start, end }
  }
}

const updateStreamingAssistantTimings = (
  timings: Record<number, AssistantPartTiming>,
  message: PiAssistantMessage,
  assistantEvent: AssistantMessageEvent | undefined,
  streamNow: number,
): void => {
  const content = message.content
  if (assistantEvent) {
    switch (assistantEvent.type) {
      case "thinking_start":
      case "text_start":
      case "thinking_delta":
      case "text_delta": {
        closePriorOpenBlocks(timings, content, assistantEvent.contentIndex, streamNow, message.timestamp)
        if (!timings[assistantEvent.contentIndex]) {
          timings[assistantEvent.contentIndex] = { start: streamNow }
        }
        break
      }
      case "thinking_end":
      case "text_end": {
        closePriorOpenBlocks(timings, content, assistantEvent.contentIndex, streamNow, message.timestamp)
        const existing = timings[assistantEvent.contentIndex]
        const start = existing?.start ?? streamNow
        timings[assistantEvent.contentIndex] = { start, end: Math.max(start, streamNow) }
        break
      }
      case "toolcall_start":
      case "toolcall_delta":
      case "toolcall_end": {
        closePriorOpenBlocks(timings, content, assistantEvent.contentIndex, streamNow, message.timestamp)
        break
      }
      case "done":
      case "error": {
        closePriorOpenBlocks(timings, content, content.length, streamNow, message.timestamp)
        break
      }
      default:
        break
    }
  }

  if (content.length > 1) {
    closePriorOpenBlocks(timings, content, content.length - 1, streamNow, message.timestamp)
  }
  const lastIndex = content.length - 1
  const lastBlock = lastIndex >= 0 ? content[lastIndex] : undefined
  if (lastBlock && (lastBlock.type === "thinking" || lastBlock.type === "text") && !timings[lastIndex]) {
    timings[lastIndex] = { start: streamNow }
  }
}

const applyAssistantPartTimings = (
  parts: Part[],
  timings: Readonly<Record<number, AssistantPartTiming>>,
): Part[] => parts.map((part, index) => {
  if (part.type !== "text" && part.type !== "reasoning") return part
  const timing = timings[index]
  if (!timing) return part
  return {
    ...part,
    time: timing.end === undefined ? { start: timing.start } : { start: timing.start, end: timing.end },
  }
})

const FIRST_OUTPUT_ASSISTANT_EVENTS = new Set<AssistantMessageEvent["type"]>([
  "thinking_start",
  "thinking_delta",
  "text_start",
  "text_delta",
  "toolcall_start",
  "toolcall_delta",
])

const reduceAssistantMessageEvent = (
  sessionId: string,
  state: PiReducerState,
  event: Extract<PiEvent, { type: "message_start" | "message_update" | "message_end" | "turn_end" }>,
  message: PiAssistantMessage,
  now: number,
) => {
  const toolResults = event.type === "turn_end" ? event.toolResults : []
  const entryId = event.type === "turn_end" ? event.entryId : undefined
  const record = projectAssistantEvent(sessionId, message, toolResults, entryId)
  const isNewMessage = record.info.id !== state.assistantMessageId
  const streamStartedAt = isNewMessage ? now : (state.assistantStreamStartedAt ?? now)
  const timings: Record<number, AssistantPartTiming> = isNewMessage ? {} : { ...state.assistantPartTimings }
  const streamNow = message.timestamp + Math.max(0, now - streamStartedAt)
  let firstTokenAt = isNewMessage ? undefined : state.assistantFirstTokenAt
  const responseEnd = assistantResponseEnd(message)

  if (event.type === "message_end" || event.type === "turn_end"
    || (event.type === "message_start" && (responseEnd !== undefined || message.stopReason !== "pending"))) {
    finalizeAssistantTimings(timings, message, streamNow)
    if (firstTokenAt !== undefined && responseEnd !== undefined) {
      firstTokenAt = Math.min(Math.max(firstTokenAt, message.timestamp), responseEnd)
    }
  } else if (event.type === "message_update") {
    updateStreamingAssistantTimings(timings, message, event.assistantMessageEvent, streamNow)
    if (firstTokenAt === undefined && FIRST_OUTPUT_ASSISTANT_EVENTS.has(event.assistantMessageEvent.type)) {
      firstTokenAt = responseEnd !== undefined ? Math.min(streamNow, responseEnd) : streamNow
    }
  }

  if (record.info.role === "assistant" && record.info.time.firstToken === undefined && firstTokenAt !== undefined) {
    record.info.time.firstToken = firstTokenAt
  }

  state.assistantMessageId = record.info.id
  state.assistantStreamStartedAt = streamStartedAt
  state.assistantFirstTokenAt = firstTokenAt
  state.assistantPartTimings = timings
  return {
    info: record.info,
    parts: applyAssistantPartTimings(record.parts, timings),
  }
}

export function reducePiSessionEvent(
  sessionId: string,
  event: PiEvent,
  previous: PiReducerState,
  now = Date.now(),
): PiReducerResult {
  const state: PiReducerState = { ...previous }
  const events: SyncEvent[] = []
  switch (event.type) {
    case "agent_start": {
      events.push(sessionStatus(sessionId, "busy"))
      return { events, state }
    }
    case "agent_end": {
      return { events, state }
    }
    case "agent_settled": {
      state.lastTerminal = event.terminal
      events.push(sessionStatus(sessionId, "idle"))
      const outcome = event.terminal === null
        ? undefined
        : event.terminal.stopReason === "stop"
          ? "succeeded"
          : event.terminal.stopReason === "error" || event.terminal.stopReason === "length"
            ? "failed"
            : "interrupted"
      events.push({
        type: "session.idle",
        properties: outcome === undefined ? { sessionID: sessionId } : { sessionID: sessionId, outcome },
      })
      state.assistantMessageId = undefined
      state.assistantStreamStartedAt = undefined
      state.assistantFirstTokenAt = undefined
      state.assistantPartTimings = {}
      state.activeTools = {}
      state.nestedCalls = {}
      return { events, state }
    }
    case "message_start":
    case "message_update":
    case "message_end": {
      const message = event.message
      if (message.role === "assistant") {
        const record = reduceAssistantMessageEvent(sessionId, state, event, message, now)
        events.push({ type: "message.updated", properties: { info: record.info } })
        events.push({
          type: "message.parts.replaced",
          properties: { sessionID: sessionId, messageID: record.info.id, parts: record.parts },
        })
        return { events, state }
      }
      const record = projectPiMessage(message, sessionId)
      if (record) {
        events.push({ type: "message.updated", properties: { info: record.info } })
        if (record.parts.length > 0) {
          events.push({
            type: "message.parts.replaced",
            properties: { sessionID: sessionId, messageID: record.info.id, parts: record.parts },
          })
        }
      }
      return { events, state }
    }
    case "turn_end": {
      if (event.message.role === "assistant") {
        const record = reduceAssistantMessageEvent(sessionId, state, event, event.message, now)
        events.push({ type: "message.updated", properties: { info: record.info } })
        events.push({
          type: "message.parts.replaced",
          properties: { sessionID: sessionId, messageID: record.info.id, parts: record.parts },
        })
      }
      state.activeTools = {}
      state.nestedCalls = {}
      return { events, state }
    }
    case "tool_execution_start": {
      if (!state.assistantMessageId) return { events, state }
      if (event.parentToolCallId !== undefined) {
        const parent = state.activeTools[event.parentToolCallId]
        if (!parent) return { events, state }
        const calls = upsertNestedCall(
          state.nestedCalls[event.parentToolCallId] ?? [],
          event.toolCallId,
          { tool: event.toolName, status: "running", input: event.args },
        )
        state.nestedCalls = { ...state.nestedCalls, [event.parentToolCallId]: calls }
        events.push({
          type: "message.part.updated",
          properties: {
            sessionID: sessionId,
            part: parentToolPart(
              sessionId,
              state.assistantMessageId,
              event.parentToolCallId,
              parent,
              calls,
            ),
          },
        })
        return { events, state }
      }
      const startedAt = Date.now()
      state.activeTools = {
        ...state.activeTools,
        [event.toolCallId]: { tool: event.toolName, input: event.args, startedAt },
      }
      const part = projectToolExecutionStart(sessionId, state.assistantMessageId, event)
      events.push({
        type: "message.part.updated",
        properties: { sessionID: sessionId, part },
      })
      return { events, state }
    }
    case "tool_execution_update": {
      if (!state.assistantMessageId) return { events, state }
      if (event.parentToolCallId !== undefined) {
        const parent = state.activeTools[event.parentToolCallId]
        const existing = state.nestedCalls[event.parentToolCallId]
          ?.find((call) => call.id === event.toolCallId)
        if (!parent || !existing) return { events, state }
        const next: Omit<NestedCallProgress, "id"> = { tool: existing.tool, status: "running" }
        if (existing.input !== undefined) next.input = existing.input
        const calls = upsertNestedCall(
          state.nestedCalls[event.parentToolCallId] ?? [],
          event.toolCallId,
          next,
        )
        state.nestedCalls = { ...state.nestedCalls, [event.parentToolCallId]: calls }
        events.push({
          type: "message.part.updated",
          properties: {
            sessionID: sessionId,
            part: parentToolPart(
              sessionId,
              state.assistantMessageId,
              event.parentToolCallId,
              parent,
              calls,
            ),
          },
        })
        return { events, state }
      }
      const active = state.activeTools[event.toolCallId]
      const projected = projectToolExecutionUpdate(sessionId, state.assistantMessageId, event, event.partialResult)
      const part: ToolPart = active && projected.state.status === "running"
        ? {
            ...projected,
            state: {
              ...projected.state,
              input: Object.keys(projected.state.input).length > 0 ? projected.state.input : active.input,
              time: { ...projected.state.time, start: active.startedAt },
            },
          }
        : projected
      events.push({
        type: "message.part.updated",
        properties: { sessionID: sessionId, part },
      })
      return { events, state }
    }
    case "tool_execution_end": {
      if (!state.assistantMessageId) return { events, state }
      if (event.parentToolCallId !== undefined) {
        const parent = state.activeTools[event.parentToolCallId]
        if (!parent) return { events, state }
        const existing = state.nestedCalls[event.parentToolCallId]
          ?.find((call) => call.id === event.toolCallId)
        const next: Omit<NestedCallProgress, "id"> = {
          tool: event.toolName,
          status: event.isError ? "error" : "completed",
        }
        if (existing?.input !== undefined) next.input = existing.input
        if (event.durationMs !== undefined) next.durationMs = event.durationMs
        const calls = upsertNestedCall(
          state.nestedCalls[event.parentToolCallId] ?? [],
          event.toolCallId,
          next,
        )
        state.nestedCalls = { ...state.nestedCalls, [event.parentToolCallId]: calls }
        events.push({
          type: "message.part.updated",
          properties: {
            sessionID: sessionId,
            part: parentToolPart(
              sessionId,
              state.assistantMessageId,
              event.parentToolCallId,
              parent,
              calls,
            ),
          },
        })
        return { events, state }
      }
      const calls = state.nestedCalls[event.toolCallId] ?? []
      const active = state.activeTools[event.toolCallId]
      const projected = projectToolExecutionEnd(sessionId, state.assistantMessageId, event)
      const withInput: ToolPart = active
        ? { ...projected, state: { ...projected.state, input: active.input } }
        : projected
      const part = calls.length === 0
        ? withInput
        : {
            ...withInput,
            state: {
              ...withInput.state,
              metadata: {
                ...(withInput.state.status !== "pending" ? withInput.state.metadata : undefined),
                ...nestedCallMetadata(calls),
              },
            },
          }
      state.activeTools = { ...state.activeTools }
      delete state.activeTools[event.toolCallId]
      state.nestedCalls = { ...state.nestedCalls }
      delete state.nestedCalls[event.toolCallId]
      events.push({
        type: "message.part.updated",
        properties: { sessionID: sessionId, part },
      })
      return { events, state }
    }
    case "queue_update": {
      const queue: SessionQueueState = {
        steering: event.steering,
        followUp: event.followUp,
        queueRevision: event.queueRevision,
      }
      if (event.submittedSteering?.length) queue.submittedSteering = event.submittedSteering
      if (event.hasImages) queue.hasImages = true
      events.push({ type: "pi.queue", properties: { sessionID: sessionId, queue } })
      return { events, state }
    }
    case "session_model_changed": {
      events.push({
        type: "session.patched",
        properties: { sessionID: sessionId, patch: { model: {
          providerID: event.model.provider, id: event.model.id, variant: event.thinkingLevel,
        } } },
      })
      return { events, state }
    }
    case "session_info_changed": {
      events.push({
        type: "session.patched",
        properties: { sessionID: sessionId, patch: { title: event.name ?? "Untitled" } },
      })
      return { events, state }
    }
    case "compaction_start": {
      const id = `pi:${sessionId}:compaction:${Date.now()}`
      state.compactionMessageId = id
      events.push({
        type: "message.updated",
        properties: { info: compactionMessage(id, sessionId, "", "running", event.reason) },
      })
      return { events, state }
    }
    case "compaction_end": {
      const persistedId = !event.aborted && event.result !== undefined && typeof event.entryId === "string" && event.entryId.length > 0
        ? event.entryId
        : undefined
      const id = persistedId ?? state.compactionMessageId ?? `pi:${sessionId}:compaction:${Date.now()}`
      state.compactionMessageId = undefined
      const info = compactionMessage(
        id,
        sessionId,
        event.result?.summary ?? "",
        event.aborted ? "failed" : "completed",
        event.reason,
        persistedId,
      )
      events.push({ type: "message.updated", properties: { info } })
      return { events, state }
    }
    case "auto_retry_start": {
      events.push({
        type: "session.status",
        properties: {
          sessionID: sessionId,
          status: {
            type: "retry",
            attempt: event.attempt,
            message: event.errorMessage,
            next: Date.now() + event.delayMs,
          },
        },
      })
      return { events, state }
    }
    case "auto_retry_end": {
      events.push(sessionStatus(sessionId, event.success ? "busy" : "idle"))
      if (!event.success && event.finalError) {
        events.push({
          type: "session.error",
          properties: { sessionID: sessionId, error: { type: "error", message: event.finalError } },
        })
      }
      return { events, state }
    }
    case "summarization_retry_scheduled": {
      events.push({
        type: "session.status",
        properties: {
          sessionID: sessionId,
          status: {
            type: "retry",
            attempt: event.attempt,
            message: event.errorMessage,
            next: Date.now() + event.delayMs,
          },
        },
      })
      return { events, state }
    }
    case "summarization_retry_attempt_start":
    case "summarization_retry_finished":
    case "entry_appended":
    case "thinking_level_changed":
    case "bash_execution_update":
      return { events, state }
    default:
      return { events, state }
  }
}
