import { z } from "zod"

import type {
  WireAssistantMessage as PiAssistantMessage,
  SessionState,
  SessionSummary,
  ToolCall,
  TranscriptMessage,
  WireImage,
  WireJson,
  WireModel,
  WireToolResultMessage,
  WireUserMessage,
} from "@pialo/contracts"

import type {
  AssistantMessage,
  CompactionMessage,
  FilePart,
  JsonValue,
  Message,
  Model,
  ModelRef,
  Part,
  Session,
  SessionCompletion,
  ShellMessage,
  StructuredError,
  SyntheticMessage,
  TextPart,
  Config,
  Metadata,
  ToolInput,
  ToolPart,
} from "./model"
import { userRecord, wireImageUrl } from "./user-projection"

export interface ProjectedRecord {
  info: Message
  parts: Part[]
}

const ZERO_TOKENS = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  total: 0,
  reasoning: 0,
  cache: { read: 0, write: 0 },
}

const isWireImage = (block: unknown): block is WireImage => {
  if (!block || typeof block !== "object" || !("type" in block) || block.type !== "image") return false
  if ("ref" in block) return typeof block.ref === "string"
  return "data" in block && typeof block.data === "string" && "mimeType" in block && typeof block.mimeType === "string"
}

const toolImageAttachments = (
  callID: string,
  owner: { sessionID: string; messageID: string },
  content: readonly unknown[],
): FilePart[] => content.flatMap((block, index) => (
  isWireImage(block)
    ? [{
        id: `${callID}:file:${index}`,
        sessionID: owner.sessionID,
        messageID: owner.messageID,
        type: "file" as const,
        mime: block.mimeType,
        url: wireImageUrl(block),
      }]
    : []
))

const toolResultContent = (result: unknown): readonly unknown[] => {
  if (Array.isArray(result)) return result
  if (!result || typeof result !== "object" || !("content" in result)) return []
  return Array.isArray(result.content) ? result.content : []
}

const textOf = (content: unknown): string => {
  if (typeof content === "string") return content
  if (content && typeof content === "object" && "content" in content) return textOf(content.content)
  if (!Array.isArray(content)) return ""
  return content
    .flatMap((block) => {
      if (!block || typeof block !== "object") return []
      const type = "type" in block ? block.type : undefined
      return type === "text" && "text" in block && typeof block.text === "string" ? [block.text] : []
    })
    .join("")
}

const messageIdOf = (
  message: { role: string; timestamp?: number },
  sessionId: string,
): string => `pi:${sessionId}:${message.timestamp ?? 0}:${message.role}`

const finishOf = (stopReason: PiAssistantMessage["stopReason"]): AssistantMessage["finish"] => {
  switch (stopReason) {
    case "stop":
      return "stop"
    case "length":
      return "length"
    case "error":
      return "error"
    case "toolUse":
      return "tool-calls"
    default:
      return "unknown"
  }
}

const structuredError = (message: PiAssistantMessage): StructuredError | undefined => {
  if (!message.errorMessage) return undefined
  return { type: message.stopReason === "error" ? "error" : message.stopReason, message: message.errorMessage }
}

const tokensOf = (message: PiAssistantMessage): AssistantMessage["tokens"] => ({
  input: message.usage.input,
  output: message.usage.output,
  cacheRead: message.usage.cacheRead,
  cacheWrite: message.usage.cacheWrite,
  total: message.usage.input + message.usage.output + message.usage.cacheRead + message.usage.cacheWrite,
  ...(message.usage.reasoning === undefined ? {} : { reasoning: message.usage.reasoning }),
  cache: { read: message.usage.cacheRead, write: message.usage.cacheWrite },
})

const toolCallPart = (
  call: ToolCall,
  owner: { sessionID: string; messageID: string; created: number },
  entryID?: string,
): ToolPart => {
  const part: ToolPart = {
    id: call.id,
    sessionID: owner.sessionID,
    messageID: owner.messageID,
    type: "tool",
    callID: call.id,
    tool: call.name,
    executed: false,
    state: {
      status: "pending",
      input: call.arguments as unknown as ToolInput,
      raw: JSON.stringify(call.arguments),
    },
  }
  if (entryID !== undefined) part.entryID = entryID
  return part
}

const assistantRecord = (
  message: PiAssistantMessage,
  sessionId: string,
  entryId?: string,
): ProjectedRecord => {
  const id = messageIdOf(message, sessionId)
  const time: AssistantMessage["time"] = { created: message.timestamp }
  const duration = message.durationMs
  let responseEnd: number | undefined
  if (typeof duration === "number" && duration >= 0 && Number.isFinite(message.timestamp + duration)) {
    responseEnd = message.timestamp + duration
    if (message.stopReason === "toolUse") time.responseCompleted = responseEnd
    else time.completed = responseEnd
  }
  if (message.firstTokenMs !== undefined && Number.isFinite(message.firstTokenMs) && message.firstTokenMs >= 0) {
    const firstTokenAt = message.timestamp + message.firstTokenMs
    if (Number.isFinite(firstTokenAt) && (responseEnd === undefined || firstTokenAt <= responseEnd)) {
      time.firstToken = firstTokenAt
    }
  }
  const messageResponseEnded = responseEnd !== undefined
    || (message.stopReason !== undefined && message.stopReason !== "pending")
  const staticPartEnd = responseEnd ?? message.timestamp
  const parts: Part[] = []
  let textOrdinal = 0
  let reasoningOrdinal = 0
  for (const [blockIndex, block] of message.content.entries()) {
    const partTime = messageResponseEnded || blockIndex < message.content.length - 1
      ? { start: message.timestamp, end: staticPartEnd }
      : { start: message.timestamp }
    if (block.type === "text") {
      const part: TextPart = {
        id: `${id}:text:${textOrdinal}`,
        sessionID: sessionId,
        messageID: id,
        type: "text",
        text: block.text,
        time: partTime,
      }
      textOrdinal += 1
      parts.push(part)
      continue
    }
    if (block.type === "thinking") {
      parts.push({
        id: `${id}:reasoning:${reasoningOrdinal}`,
        sessionID: sessionId,
        messageID: id,
        type: "reasoning",
        text: block.thinking,
        time: partTime,
      })
      reasoningOrdinal += 1
      continue
    }
    parts.push(toolCallPart(block, { sessionID: sessionId, messageID: id, created: message.timestamp }, entryId))
  }
  const info: AssistantMessage = {
    id,
    sessionID: sessionId,
    role: "assistant",
    time,
    agent: "pi",
    providerID: message.provider,
    modelID: message.model,
    finish: finishOf(message.stopReason),
    cost: 0,
    tokens: tokensOf(message),
  }
  if (entryId !== undefined) info.entryID = entryId
  const error = structuredError(message)
  if (error) info.error = error
  if (message.thinkingLevel) info.variant = message.thinkingLevel
  return { info, parts }
}

const compactionRecord = (
  message: Extract<TranscriptMessage, { role: "compactionSummary" | "branchSummary" }>,
  sessionId: string,
): ProjectedRecord => {
  const id = message.entryId
  const info: CompactionMessage = {
    id,
    entryID: id,
    sessionID: sessionId,
    role: "compaction",
    time: { created: message.timestamp },
    status: "completed",
    reason: "manual",
    summary: message.summary,
    cost: 0,
    tokens: ZERO_TOKENS,
  }
  return { info, parts: [] }
}

const shellRecord = (
  message: Extract<TranscriptMessage, { role: "bashExecution" }>,
  sessionId: string,
): ProjectedRecord => {
  const id = message.entryId
  const info: ShellMessage = {
    id,
    sessionID: sessionId,
    role: "shell",
    time: { created: message.timestamp },
    shellID: id,
    command: message.command,
    status: message.cancelled ? "killed" : "exited",
    exit: message.exitCode,
    output: { output: message.output, cursor: 0, size: message.output.length, truncated: message.truncated },
  }
  return { info, parts: [] }
}

const jsonRecordSchema: z.ZodType<Record<string, JsonValue>> = z.lazy(() =>
  z
    .record(z.string(), jsonValueSchema.optional())
    .transform((record) =>
      Object.fromEntries(
        Object.entries(record).flatMap(([key, value]) => (value === undefined ? [] : [[key, value]])),
      ),
    ),
)

const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    jsonRecordSchema,
  ]),
)

const customContentSchema = z
  .union([
    z.string(),
    z.array(z.object({ type: z.string(), text: z.string().optional() }).catch({ type: "other" })),
  ])
  .catch("")

const customWireMessageSchema = z.object({
  role: z.literal("custom"),
  customType: z.string(),
  content: customContentSchema,
  display: z.boolean().optional(),
  details: jsonRecordSchema.optional().catch(undefined),
  timestamp: z.number().optional(),
  entryId: z.string().optional(),
})

type CustomWireMessage = z.infer<typeof customWireMessageSchema>

const HOST_EVENT_CUSTOM_TYPES = new Set([
  "subagent-completion",
  "side-sessions-event",
  "background-command-completion",
  "subsession-report",
  "pialo-wait",
])

const hostEventKeySchema = z
  .object({
    executionId: z.string().min(1).optional().catch(undefined),
    commandId: z.string().min(1).optional().catch(undefined),
    status: z.string().min(1).optional().catch(undefined),
    eventId: z.string().min(1).optional().catch(undefined),
    completions: z
      .array(
        z.object({
          executionId: z.string().min(1).optional().catch(undefined),
          childSessionId: z.string().min(1).optional().catch(undefined),
        }),
      )
      .optional()
      .catch(undefined),
  })
  .catch({})

const customMessageId = (
  message: CustomWireMessage,
  sessionId: string,
  hostEvent: boolean,
): string | null => {
  if (hostEvent) {
    const parsed = hostEventKeySchema.parse(message.details)
    if (message.customType === "subagent-completion") {
      if (parsed.executionId) {
        return `pi:${sessionId}:custom:subagent-completion:${parsed.executionId}`
      }
      const batchIds = parsed.completions
        ?.map((item) => item.executionId ?? item.childSessionId)
        .filter((item): item is string => Boolean(item))
      if (batchIds && batchIds.length > 0) {
        return `pi:${sessionId}:custom:subagent-completion:${batchIds.join(",")}`
      }
    } else if (message.customType === "background-command-completion" && parsed.commandId) {
      return `pi:${sessionId}:custom:background-command-completion:${parsed.commandId}:${parsed.status ?? "settled"}`
    } else if (message.customType === "side-sessions-event" && parsed.eventId) {
      return `pi:${sessionId}:custom:side-sessions-event:${parsed.eventId}`
    }
  }
  return message.entryId && message.entryId.length > 0 ? message.entryId : null
}

const customRecord = (
  message: CustomWireMessage,
  sessionId: string,
): ProjectedRecord | null => {
  const hostEvent = HOST_EVENT_CUSTOM_TYPES.has(message.customType)
  if (message.display === false && !hostEvent) return null
  const id = customMessageId(message, sessionId, hostEvent)
  if (!id) return null
  const info: SyntheticMessage = {
    id,
    sessionID: sessionId,
    role: "synthetic",
    time: { created: message.timestamp ?? 0 },
    text: textOf(message.content),
    description: message.customType,
  }
  if (message.entryId !== undefined) info.entryID = message.entryId
  if (hostEvent) {
    info.metadata = {
      pialoHostEvent: message.details !== undefined
        ? { customType: message.customType, details: message.details }
        : { customType: message.customType },
    }
  }
  return { info, parts: [] }
}

interface NestedCallMetadataEntry extends Record<string, JsonValue> {
  tool: string
  status: string
  input?: Record<string, WireJson>
  durationMs?: number
  error?: string
}

const nestedCallMetadata = (result: WireToolResultMessage): Metadata | undefined => {
  const calls = result.nestedCalls?.calls ?? []
  if (calls.length === 0) return undefined
  const toolCalls = calls.map((call) => {
    const entry: NestedCallMetadataEntry = {
      tool: call.name,
      status: call.status === "ok" ? "completed" : "error",
    }
    if (call.arguments !== undefined) entry.input = call.arguments
    if (call.durationMs !== undefined) entry.durationMs = call.durationMs
    if (call.error !== undefined) entry.error = call.error
    else if (call.status === "unfinished") entry.error = "Interrupted"
    return entry
  })
  return { toolCalls }
}

const toolDetailsSchema = z
  .object({
    details: z
      .object({
        childSessionId: z.string().trim().min(1).optional().catch(undefined),
        commandId: z.string().trim().min(1).optional().catch(undefined),
        status: z.string().trim().min(1).optional().catch(undefined),
        background: z.boolean().optional().catch(undefined),
        patch: z.string().regex(/\S/).optional().catch(undefined),
        files: z.array(z.json()).optional().catch(undefined),
        filediff: z.record(z.string(), z.json()).optional().catch(undefined),
        pialo: z.record(z.string(), z.json()).optional().catch(undefined),
      })
      .optional()
      .catch(undefined),
  })
  .catch({})

type ParsedToolDetails = z.infer<typeof toolDetailsSchema>["details"]

const mergeDetailsMetadata = (
  base: Metadata | undefined,
  details: ParsedToolDetails,
): Metadata | undefined => {
  if (!details) return base
  const merged: Metadata = base ? { ...base } : {}
  let changed = false
  if (details.childSessionId !== undefined) {
    merged.childSessionId = details.childSessionId
    changed = true
  }
  if (details.commandId !== undefined) {
    merged.commandId = details.commandId
    changed = true
  }
  if (details.status !== undefined) {
    merged.status = details.status
    changed = true
  }
  if (details.background !== undefined) {
    merged.background = details.background
    changed = true
  }
  if (details.patch !== undefined) {
    merged.patch = details.patch
    changed = true
  }
  if (details.files !== undefined) {
    merged.files = details.files
    changed = true
  }
  if (details.filediff !== undefined) {
    merged.filediff = details.filediff
    changed = true
  }
  if (details.pialo !== undefined) {
    merged.pialo = details.pialo
    changed = true
  }
  return changed ? merged : base
}

const toolResultMetadata = (result: WireToolResultMessage): Metadata | undefined => {
  const base = mergeDetailsMetadata(nestedCallMetadata(result), toolDetailsSchema.parse(result ?? {}).details)
  if (result.details === undefined) return base
  // SAFETY: tool result details cross the WebSocket as JSON, which the wire type carries unchanged.
  const details = result.details as JsonValue
  return base ? { ...base, details } : { details }
}

const measuredDurationMs = (durationMs: number | undefined): number | null => (
  durationMs !== undefined && Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : null
)

const toolResultPart = (
  wireResult: unknown,
  owner: { sessionID: string; messageID: string },
): ToolPart | null => {
  const result = wireResult as unknown as WireToolResultMessage
  if (typeof result.toolCallId !== "string" || result.toolCallId.length === 0) return null
  const output = textOf(result.content)
  const attachments = toolImageAttachments(result.toolCallId, owner, result.content)
  const metadata = toolResultMetadata(result)
  const time = { start: result.timestamp - (result.durationMs ?? 0), end: result.timestamp }
  const reportedDurationMs = measuredDurationMs(result.durationMs)
  if (result.isError) {
    return {
      id: result.toolCallId,
      sessionID: owner.sessionID,
      messageID: owner.messageID,
      type: "tool",
      callID: result.toolCallId,
      tool: result.toolName,
      executed: true,
      reportedDurationMs,
      state: {
        status: "error",
        input: {},
        error: output || result.toolName,
        errorType: "tool",
        attachments,
        metadata,
        time,
      },
    }
  }
  return {
    id: result.toolCallId,
    sessionID: owner.sessionID,
    messageID: owner.messageID,
    type: "tool",
    callID: result.toolCallId,
    tool: result.toolName,
    executed: true,
    reportedDurationMs,
    state: {
      status: "completed",
      input: {},
      output,
      attachments,
      metadata,
      time,
    },
  }
}

const attachToolResults = (
  records: ProjectedRecord[],
  results: readonly WireToolResultMessage[],
  waitingToolCallId?: string,
): void => {
  if (results.length === 0 && !waitingToolCallId) return
  const byCall = new Map<string, WireToolResultMessage>()
  for (const result of results) {
    if (typeof result.toolCallId === "string") byCall.set(result.toolCallId, result)
  }
  for (const record of records) {
    if (record.info.role !== "assistant") continue
    const { id, sessionID, time } = record.info
    record.parts = record.parts.map((part) => {
      if (part.type !== "tool") return part
      const result = byCall.get(part.callID)
      if (!result) {
        if (part.callID !== waitingToolCallId || part.state.status !== "pending") return part
        return {
          ...part,
          executed: true,
          state: { status: "running", input: part.state.input, time: { start: time.responseCompleted ?? time.created } },
        }
      }
      const projected = toolResultPart(result, { sessionID, messageID: id })
      if (!projected) return part
      if (part.entryID === undefined) {
        return { ...projected, state: { ...projected.state, input: part.state.input } }
      }
      return { ...projected, entryID: part.entryID, state: { ...projected.state, input: part.state.input } }
    })
  }
}

export function projectPiMessage(message: unknown, sessionId: string): ProjectedRecord | null {
  if (!message || typeof message !== "object" || !("role" in message)) return null
  const role = message.role
  const entryId = "entryId" in message && typeof message.entryId === "string" ? message.entryId : undefined
  if (role === "assistant") {
    return assistantRecord(message as PiAssistantMessage, sessionId, entryId)
  }
  if (role === "user") {
    // SAFETY: live and history messages share the Pi wire shape, narrowed here by role.
    const user = message as WireUserMessage
    return userRecord(user, sessionId, messageIdOf(user, sessionId), entryId)
  }
  if (role === "compactionSummary" || role === "branchSummary") {
    if (typeof entryId !== "string") return null
    return compactionRecord(
      { ...(message as object), entryId } as Extract<TranscriptMessage, { role: "compactionSummary" | "branchSummary" }>,
      sessionId,
    )
  }
  if (role === "bashExecution") {
    if (typeof entryId !== "string") return null
    return shellRecord(
      { ...(message as object), entryId } as Extract<TranscriptMessage, { role: "bashExecution" }>,
      sessionId,
    )
  }
  if (role === "custom") {
    const parsed = customWireMessageSchema.safeParse(message)
    if (!parsed.success) return null
    return customRecord(parsed.data, sessionId)
  }
  return null
}

export function projectPiTranscript(
  messages: readonly TranscriptMessage[],
  sessionId: string,
  waitingToolCallId?: string,
): ProjectedRecord[] {
  const records: ProjectedRecord[] = []
  const results: WireToolResultMessage[] = []
  for (const message of messages) {
    if (message.role === "toolResult") {
      results.push(message as unknown as WireToolResultMessage)
      continue
    }
    const record = projectPiMessage(message, sessionId)
    if (record) records.push(record)
  }
  attachToolResults(records, results, waitingToolCallId)
  return records
}

export function projectSessionCompletion(state: SessionState | undefined): SessionCompletion | undefined {
  const completion = state?.completion
  if (!state || !completion || completion.outcome === "cancelled") return undefined
  return {
    completionId: completion.completionId,
    outcome: completion.outcome === "succeeded" ? "succeeded" : completion.outcome === "failed" ? "failed" : "interrupted",
    unread: state.completionUnread,
  }
}

export function projectSessionSummary(summary: SessionSummary): Session {
  const model: ModelRef | undefined = summary.model
    ? { providerID: summary.model.provider, id: summary.model.id, variant: summary.thinkingLevel }
    : undefined
  const session: Session = {
    id: summary.sessionId,
    projectID: summary.projectId ?? "",
    directory: summary.directory,
    title: summary.title,
    cost: 0,
    tokens: ZERO_TOKENS,
    time: {
      created: summary.firstPrompt === undefined ? summary.updatedAt : summary.updatedAt,
      updated: summary.updatedAt,
      idle: summary.isStreaming ? undefined : summary.updatedAt,
    },
  }
  if (model) session.model = model
  if (summary.lineage) {
    session.parentID = summary.lineage.parentSessionId
    session.kind = "subsession"
    if (summary.lineage.wakeParentWhenDone !== undefined) {
      session.wakeParentWhenDone = summary.lineage.wakeParentWhenDone
    }
  }
  if (summary.pendingTask !== undefined) session.pendingTask = summary.pendingTask
  if (summary.briefOwed === true) session.briefOwed = true
  if (summary.metadata !== undefined) session.metadata = summary.metadata
  if (summary.metadataUnavailable) session.metadataUnavailable = true
  const completion = projectSessionCompletion(summary.state)
  if (summary.archivedAt !== undefined) session.time.archived = summary.archivedAt
  if (completion) session.completion = completion
  const settlement = summary.lastSettlement
  if (settlement) {
    session.outcome = settlement.stopReason === "stop"
      ? "succeeded"
      : settlement.stopReason === "error" || settlement.stopReason === "length"
        ? "failed"
        : "interrupted"
  }
  return session
}

export function projectWireModel(model: WireModel): Model {
  const input = model.input ?? ["text"]
  return {
    id: model.id,
    modelID: model.id,
    providerID: model.provider,
    canonical: model.provider,
    name: model.name,
    contextWindow: model.contextWindow,
    capabilities: {
      input,
      output: ["text"],
      tools: true,
    },
    compatibility: { requireReasoning: model.reasoning },
    variants: model.thinkingLevels.map((level) => ({ id: level })),
    time: { released: 0 },
    limit: { context: model.contextWindow, output: Math.min(model.contextWindow, 32_000) },
    enabled: true,
    status: "active",
    cost: [{
      input: model.cost?.input ?? 0,
      output: model.cost?.output ?? 0,
      cache: { read: 0, write: 0 },
    }],
  }
}

export function projectToolExecutionStart(
  sessionId: string,
  messageId: string,
  call: { toolCallId: string; toolName: string; args: unknown },
): ToolPart {
  const args = call.args && typeof call.args === "object" ? call.args as Record<string, never> : {}
  return {
    id: call.toolCallId,
    sessionID: sessionId,
    messageID: messageId,
    type: "tool",
    callID: call.toolCallId,
    tool: call.toolName,
    executed: true,
    state: { status: "running", input: args, time: { start: Date.now() } },
  }
}

export function projectToolExecutionUpdate(
  sessionId: string,
  messageId: string,
  call: { toolCallId: string; toolName: string; args: unknown },
  result: unknown,
): ToolPart {
  const record = projectToolExecutionStart(sessionId, messageId, call)
  const start = Date.now()
  const attachments = toolImageAttachments(call.toolCallId, { sessionID: sessionId, messageID: messageId }, toolResultContent(result))
  const metadata = mergeDetailsMetadata(undefined, toolDetailsSchema.parse(result ?? {}).details)
  const nextState: ToolPart["state"] = {
    status: "running",
    input: record.state.input,
    output: textOf(result),
    time: { start },
  }
  if (attachments.length > 0) nextState.attachments = attachments
  if (metadata) nextState.metadata = metadata
  record.state = nextState
  return record
}

export function projectToolExecutionEnd(
  sessionId: string,
  messageId: string,
  event: { toolCallId: string; toolName: string; result: unknown; isError: boolean; durationMs?: number },
): ToolPart {
  const start = Date.now() - (event.durationMs ?? 0)
  const output = textOf(event.result)
  const attachments = toolImageAttachments(event.toolCallId, { sessionID: sessionId, messageID: messageId }, toolResultContent(event.result))
  const metadata = mergeDetailsMetadata(undefined, toolDetailsSchema.parse(event.result ?? {}).details)
  const reportedDurationMs = measuredDurationMs(event.durationMs)
  if (event.isError) {
    const errorState: ToolPart["state"] = {
      status: "error",
      input: {},
      error: output || event.toolName,
      errorType: "tool",
      attachments,
      time: { start, end: Date.now() },
    }
    if (metadata) errorState.metadata = metadata
    return {
      id: event.toolCallId,
      sessionID: sessionId,
      messageID: messageId,
      type: "tool",
      callID: event.toolCallId,
      tool: event.toolName,
      executed: true,
      reportedDurationMs,
      state: errorState,
    }
  }
  const completedState: ToolPart["state"] = {
    status: "completed",
    input: {},
    output,
    time: { start, end: Date.now() },
  }
  if (attachments.length > 0) completedState.attachments = attachments
  if (metadata) completedState.metadata = metadata
  return {
    id: event.toolCallId,
    sessionID: sessionId,
    messageID: messageId,
    type: "tool",
    callID: event.toolCallId,
    tool: event.toolName,
    executed: true,
    reportedDurationMs,
    state: completedState,
  }
}

export function projectAssistantEvent(
  sessionId: string,
  message: PiAssistantMessage,
  toolResults: readonly WireToolResultMessage[] = [],
  entryId?: string,
): ProjectedRecord {
  const record = assistantRecord(message, sessionId, entryId)
  attachToolResults([record], toolResults)
  return record
}

export interface IntegrationPolicy {
  resource: string
  effect: "allow" | "deny"
  path: string | null
}

export function findIntegrationPolicy(
  policies: readonly IntegrationPolicy[],
  resource: string,
): IntegrationPolicy | null {
  for (let index = policies.length - 1; index >= 0; index -= 1) {
    const policy = policies[index]
    if (!policy) continue
    const pattern = policy.resource.replace(/[*]/g, ".*")
    if (new RegExp(`^${pattern}$`).test(resource)) return policy
  }
  return null
}

export function configModelIdentifier(value: Config["model"]): string | undefined {
  if (typeof value === "string") return value.trim() || undefined
  if (!value || typeof value !== "object") return undefined
  const model = value.model ?? value.id
  if (!model) return undefined
  const variant = typeof value.variant === "string" && value.variant.trim().length > 0 ? `#${value.variant.trim()}` : ""
  return `${value.providerID}/${model}${variant}`
}

export function structuredErrorText(error: StructuredError): string {
  return error.message || error.type
}

export function withSessionMetadata(session: Session, metadata: Metadata): Session {
  const updated = { ...session, metadata }
  delete updated.metadataUnavailable
  return updated
}

export type InboxMessageItem =
  | { type: "user"; payload: unknown }
  | { type: "synthetic"; payload: unknown }
  | { type: "compaction" | "move" }

export function projectInboxMessage(
  item: InboxMessageItem,
  owner: { sessionID: string; messageID: string; created: number },
): { info: Message; parts: Part[] | null } | null {
  if (item.type !== "user" && item.type !== "synthetic") return null
  const payload = item.payload !== null && typeof item.payload === "object"
    ? item.payload as { text?: unknown; description?: unknown }
    : null
  const text = typeof payload?.text === "string" ? payload.text : ""
  if (item.type === "synthetic") {
    const description = typeof payload?.description === "string" ? payload.description : undefined
    const info: Message = {
      id: owner.messageID,
      sessionID: owner.sessionID,
      role: "synthetic",
      time: { created: owner.created },
      text,
      pending: true,
      ...(description ? { description } : {}),
    }
    return { info, parts: [] }
  }
  const info: Message = {
    id: owner.messageID,
    sessionID: owner.sessionID,
    role: "user",
    time: { created: owner.created },
  }
  const part: Part = {
    id: `${owner.messageID}:text:0`,
    sessionID: owner.sessionID,
    messageID: owner.messageID,
    type: "text",
    text,
  }
  return { info, parts: [part] }
}
