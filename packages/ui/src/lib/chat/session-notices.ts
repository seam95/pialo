
import { z } from "zod"

import { readContextPart } from "@/lib/messages/contextParts"

import { readShellCancellation, readShellCompletion } from "@/lib/chat/background-shell"
import { readDispatchedSessionResult } from "@/lib/chat/dispatched-session"
import type { Message, Metadata, Part, ToolPart } from "@/lib/pi/model"
import { isSubagentCancellationNote, readSubagentRun } from "@/lib/chat/subagent-run"

export type SessionNotice =
  | { kind: "plugin"; label: string; text: string }
  | { kind: "restart"; text: string }
  | { kind: "command-failed"; command: string; text: string }
  | { kind: "moved"; folder: string | null; text: string }
  | {
      kind: "subagent-completion"
      status: "completed" | "failed" | "stopped"
      name: string | null
      count: number
      text: string
    }
  | { kind: "side-sessions-event"; waiting: boolean; text: string }
  | {
      kind: "background-command-completion"
      status: "exited" | "failed" | "stopped"
      commandId: string | null
      text: string
    }

const HIDDEN_DESCRIPTIONS = new Set(["ACP embedded context"])

const restartSchema = z.object({ notice: z.literal("restart") })
const instructionsLoadedSchema = z.object({ instruction: z.object({ paths: z.array(z.string()) }) })
const failedCommandSchema = z.object({ source: z.literal("shell"), state: z.literal("error") })

const subagentStatusSchema = z.enum(["completed", "failed", "stopped"])
const subagentEntryDetailsSchema = z.object({
  status: subagentStatusSchema.optional().catch(undefined),
  name: z.string().optional().catch(undefined),
})
const subagentDetailsSchema = z.object({
  status: subagentStatusSchema.optional().catch(undefined),
  name: z.string().optional().catch(undefined),
  completions: z.array(subagentEntryDetailsSchema).optional().catch(undefined),
})
type SubagentDetails = z.infer<typeof subagentDetailsSchema>

const backgroundCommandStatusSchema = z.enum(["exited", "failed", "stopped"])
const backgroundCommandDetailsSchema = z.object({
  commandId: z.string().optional().catch(undefined),
  status: backgroundCommandStatusSchema.optional().catch(undefined),
})
type BackgroundCommandDetails = z.infer<typeof backgroundCommandDetailsSchema>

const hostEventMetadataSchema = z.object({
  pialoHostEvent: z.discriminatedUnion("customType", [
    z.object({
      customType: z.literal("subagent-completion"),
      details: subagentDetailsSchema.optional().catch(undefined),
    }),
    z.object({
      customType: z.literal("side-sessions-event"),
    }),
    z.object({
      customType: z.literal("background-command-completion"),
      details: backgroundCommandDetailsSchema.optional().catch(undefined),
    }),
  ]),
})

const instructionsUpdatedSchema = z.object({ notice: z.literal("instructions"), instructionSources: z.array(z.string()) })
const ENVIRONMENT_SOURCE = "core/environment"
const WORKING_DIRECTORY_LINE = /^\s*Working directory: (.+)$/m
const TASK_NOTIFICATION_MULTILINE = /(?:^|\n)<task-notification>\n([\s\S]*?)\n<\/task-notification>(?=\n|$)/g
const TASK_NOTIFICATION_INLINE = /<task-notification>([\s\S]*?)<\/task-notification>/g
const SUMMARY_TAG = /<summary>([\s\S]*?)<\/summary>/
const STATUS_TAG = /<status>([\s\S]*?)<\/status>/
const RESULT_MULTILINE = /(?:^|\n)<result>\n([\s\S]*?)\n<\/result>(?=\n|$)/
const RESULT_INLINE = /<result>([\s\S]*?)<\/result>/
const SUBAGENT_SUMMARY_NAME = /^Subagent "([^"]+)"/
const SIDE_SESSIONS_ENVELOPE = /^\s*<side-sessions-event>([\s\S]*?)<\/side-sessions-event>\s*$/
const BACKGROUND_COMMAND_ID = /^Background command (\S+)\b/

const decodeXmlText = (value: string): string => (
  value
    .replace(/&quot;/g, "\"")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim()
)

const extractTaskNotificationBlocks = (normalized: string): string[] => {
  const pattern = normalized.includes("\n</task-notification>")
    ? TASK_NOTIFICATION_MULTILINE
    : TASK_NOTIFICATION_INLINE
  return [...normalized.matchAll(pattern)].map((match) => match[1] ?? "")
}

const extractResultBlock = (block: string): string | null => {
  const pattern = block.includes("\n</result>") ? RESULT_MULTILINE : RESULT_INLINE
  const match = block.match(pattern)
  return match ? (match[1] ?? "") : null
}

const extractSubagentReport = (resultBlock: string): string | null => {
  const start = resultBlock.indexOf("\n\n")
  if (start < 0) return null
  const afterIntro = resultBlock.slice(start + 2)
  const metaIndex = afterIntro.search(/\nchildSessionId: /)
  const body = metaIndex >= 0 ? afterIntro.slice(0, metaIndex) : afterIntro
  const unindented = body
    .split("\n")
    .map((line) => (line.startsWith("  ") ? line.slice(2) : line))
    .join("\n")
    .trim()
  if (!unindented || unindented === "(no report text)") return null
  return unindented
}

const formatSubagentNotice = (
  rawText: string,
  details: SubagentDetails | undefined,
): Extract<SessionNotice, { kind: "subagent-completion" }> => {
  const detailData = details ?? {}
  const normalized = rawText.replace(/\r\n?/g, "\n")
  const blocks = extractTaskNotificationBlocks(normalized)
  const sections: string[] = []
  const parsedStatuses: Array<"completed" | "failed" | "stopped"> = []
  let firstSummaryName: string | null = null

  for (const block of blocks) {
    const summaryMatch = block.match(SUMMARY_TAG)
    const rawSummary = summaryMatch ? (summaryMatch[1] ?? "").trim() : ""
    if (!firstSummaryName && rawSummary) {
      const nameMatch = rawSummary.match(SUBAGENT_SUMMARY_NAME)
      const decodedName = nameMatch?.[1] ? decodeXmlText(nameMatch[1]) : ""
      if (decodedName) firstSummaryName = decodedName
    }
    const summary = rawSummary ? decodeXmlText(rawSummary) : ""
    const statusMatch = block.match(STATUS_TAG)
    const parsedStatus = statusMatch ? subagentStatusSchema.safeParse(statusMatch[1]?.trim()) : null
    if (parsedStatus?.success) parsedStatuses.push(parsedStatus.data)

    const resultBlock = extractResultBlock(block)
    const report = resultBlock !== null ? extractSubagentReport(resultBlock) : null
    const lines = [summary, report].filter((item): item is string => Boolean(item))
    if (lines.length > 0) sections.push(lines.join("\n\n"))
  }

  const batch = detailData.completions
  const count = Math.max(1, batch?.length ?? 0, blocks.length)
  const statuses = batch?.length
    ? batch
        .map((item) => item.status)
        .filter((item): item is "completed" | "failed" | "stopped" => item !== undefined)
    : detailData.status
      ? [detailData.status]
      : parsedStatuses

  let status: "completed" | "failed" | "stopped" = "completed"
  if (statuses.includes("failed")) status = "failed"
  else if (statuses.length > 0 && statuses.every((item) => item === "stopped")) status = "stopped"
  else if (statuses[0]) status = statuses[0]

  const detailName = count === 1
    ? (detailData.name?.trim() || batch?.[0]?.name?.trim() || null)
    : null
  const name = count === 1 ? (detailName ?? firstSummaryName) : null
  const text = sections.length > 0 ? sections.join("\n\n---\n\n") : rawText.trim()

  return { kind: "subagent-completion", status, name, count, text }
}

const formatSideSessionsNotice = (
  rawText: string,
): Extract<SessionNotice, { kind: "side-sessions-event" }> => {
  const match = rawText.match(SIDE_SESSIONS_ENVELOPE)
  const inner = match ? (match[1] ?? "").trim() : ""
  const text = inner || rawText.trim()
  return {
    kind: "side-sessions-event",
    waiting: text.includes("\"needs the user\""),
    text,
  }
}

const formatBackgroundCommandNotice = (
  rawText: string,
  details: BackgroundCommandDetails | undefined,
): Extract<SessionNotice, { kind: "background-command-completion" }> => {
  const detailData = details ?? {}
  const trimmed = rawText.trim()
  const commandId = detailData.commandId?.trim() || trimmed.match(BACKGROUND_COMMAND_ID)?.[1] || null
  const status = detailData.status
    ?? (/\bfailed\b/i.test(trimmed) ? "failed" : /\bstopped\b/i.test(trimmed) ? "stopped" : "exited")
  return {
    kind: "background-command-completion",
    status,
    commandId,
    text: trimmed,
  }
}

const readMove = (message: Extract<Message, { role: "system" }>): SessionNotice | undefined => {
  const parsed = instructionsUpdatedSchema.safeParse(message.metadata ?? {})
  if (!parsed.success || !parsed.data.instructionSources.includes(ENVIRONMENT_SOURCE)) return undefined
  const folder = message.text.match(WORKING_DIRECTORY_LINE)?.[1]?.trim() || null
  return { kind: "moved", folder, text: message.text }
}

export function readSessionNotice(message: Message): SessionNotice | undefined {
  if (message.role === "system") return readMove(message)
  if (message.role !== "synthetic") return undefined
  const metadata = message.metadata ?? {}
  const hostEvent = hostEventMetadataSchema.safeParse(metadata)
  if (hostEvent.success) {
    const payload = hostEvent.data.pialoHostEvent
    switch (payload.customType) {
      case "subagent-completion":
        return formatSubagentNotice(message.text, payload.details)
      case "side-sessions-event":
        return formatSideSessionsNotice(message.text)
      case "background-command-completion":
        return formatBackgroundCommandNotice(message.text, payload.details)
    }
  }
  const description = message.description?.trim()
  if (!description) return undefined
  if (readContextPart({ type: "text", metadata: message.metadata })) return undefined
  if (readSubagentRun(message) || readDispatchedSessionResult(message)) return undefined
  if (readShellCompletion(message) || readShellCancellation(message) || isSubagentCancellationNote(message)) return undefined
  if (HIDDEN_DESCRIPTIONS.has(description) || instructionsLoadedSchema.safeParse(metadata).success) return undefined
  const text = message.text
  if (restartSchema.safeParse(metadata).success) return { kind: "restart", text }
  if (failedCommandSchema.safeParse(metadata).success) return { kind: "command-failed", command: description, text }
  return { kind: "plugin", label: description, text }
}


const SESSION_NOTICE_TOOL = "pialo-session-notice"

const NOTICE_METADATA_KEY = "pialoSessionNotice"

const noticeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("plugin"), label: z.string(), text: z.string() }),
  z.object({ kind: z.literal("restart"), text: z.string() }),
  z.object({ kind: z.literal("command-failed"), command: z.string(), text: z.string() }),
  z.object({ kind: z.literal("moved"), folder: z.string().nullable(), text: z.string() }),
  z.object({
    kind: z.literal("subagent-completion"),
    status: subagentStatusSchema,
    name: z.string().nullable(),
    count: z.number(),
    text: z.string(),
  }),
  z.object({ kind: z.literal("side-sessions-event"), waiting: z.boolean(), text: z.string() }),
  z.object({
    kind: z.literal("background-command-completion"),
    status: backgroundCommandStatusSchema,
    commandId: z.string().nullable(),
    text: z.string(),
  }),
])

const noticePartMetadataSchema = z.object({ [NOTICE_METADATA_KEY]: noticeSchema })

export type SessionNoticePlacement = "before" | "after"

const PLACEMENT_METADATA_KEY = "pialoSessionNoticePlacement"

const placementMetadataSchema = z.object({ [PLACEMENT_METADATA_KEY]: z.enum(["before", "after"]) })

export function sessionNoticePart(
  message: Message,
  notice: SessionNotice,
  ownerMessageID: string,
  placement: SessionNoticePlacement,
): ToolPart {
  const created = message.time.created
  return {
    id: `notice:${message.id}`,
    sessionID: message.sessionID,
    messageID: ownerMessageID,
    type: "tool",
    callID: message.id,
    tool: SESSION_NOTICE_TOOL,
    state: {
      status: "completed",
      input: {},
      output: notice.text,
      metadata: { [NOTICE_METADATA_KEY]: notice, [PLACEMENT_METADATA_KEY]: placement } satisfies Metadata,
      time: { start: created, end: created },
    },
  }
}

export type BackgroundCommandCompletionNotice = Extract<SessionNotice, { kind: "background-command-completion" }>

export function readSessionNoticePart(part: ToolPart): SessionNotice | undefined {
  if (part.tool !== SESSION_NOTICE_TOOL || part.state.status !== "completed") return undefined
  const parsed = noticePartMetadataSchema.safeParse(part.state.metadata ?? {})
  return parsed.success ? parsed.data[NOTICE_METADATA_KEY] : undefined
}

export function readBackgroundCommandNoticePart(part: Part): BackgroundCommandCompletionNotice | undefined {
  if (part.type !== "tool") return undefined
  const notice = readSessionNoticePart(part)
  return notice?.kind === "background-command-completion" ? notice : undefined
}

export const isBackgroundCommandNoticePart = (part: Part): boolean => (
  readBackgroundCommandNoticePart(part) !== undefined
)

export const isSessionNoticePart = (part: Part): boolean => part.type === "tool" && part.tool === SESSION_NOTICE_TOOL

export function sessionNoticePlacement(part: Part): SessionNoticePlacement | undefined {
  if (!isSessionNoticePart(part) || part.type !== "tool" || part.state.status !== "completed") return undefined
  const parsed = placementMetadataSchema.safeParse(part.state.metadata ?? {})
  return parsed.success ? parsed.data[PLACEMENT_METADATA_KEY] : undefined
}
