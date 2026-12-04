import { z } from "zod"

import type { JsonValue, Metadata, ToolInput, ToolState } from "./model"
import { normalizeToolName, type ToolName } from "./tool-name"
import { renderedPage } from "./rendered-page"
export { piSubagentMetadata, subagentSessionId, type PiSubagentMetadata } from "./subagent-metadata"

export { normalizeToolName, type ToolName }
export { renderedPage } from "./rendered-page"

export const PIALO_TOOLS = {
  codemode: "codemode",
  edit: "edit",
  execute: "execute",
  glob: "glob",
  grep: "grep",
  patch: "patch",
  question: "question",
  read: "read",
  shell: "shell",
  skill: "skill",
  subagent: "subagent",
  startSession: "start_session",
  handOffToSession: "hand_off_to_session",
  dismissTask: "dismiss_task",
  sessionList: "session_list",
  sessionRead: "session_read",
  sessionSend: "session_send",
  todowrite: "todowrite",
  webfetch: "webfetch",
  websearch: "websearch",
  write: "write",
  sessionRename: "session_rename",
  sessionMove: "session_move",
  models: "models",
} as const

type PialoToolName = (typeof PIALO_TOOLS)[keyof typeof PIALO_TOOLS]


const is = (name: PialoToolName) => (toolName: ToolName): boolean => normalizeToolName(toolName) === name

const PI_BASH_TOOL = "bash"
const SHELL_TOOLS = new Set<string>([PIALO_TOOLS.shell, PI_BASH_TOOL])
export const isShellTool = (toolName: ToolName): boolean => SHELL_TOOLS.has(normalizeToolName(toolName))
const EXECUTE_TOOLS = new Set<string>([PIALO_TOOLS.execute, PIALO_TOOLS.codemode])
export const isExecuteTool = (toolName: ToolName): boolean => EXECUTE_TOOLS.has(normalizeToolName(toolName))
const PI_SUBAGENT_TOOL = "agent"
const SUBAGENT_TOOLS = new Set<string>([
  PIALO_TOOLS.subagent,
  PI_SUBAGENT_TOOL,
  'subagent_send',
  PIALO_TOOLS.startSession,
  PIALO_TOOLS.handOffToSession,
])
export const isSubagentTool = (toolName: ToolName): boolean => SUBAGENT_TOOLS.has(normalizeToolName(toolName))
export const isQuestionTool = is(PIALO_TOOLS.question)
export const isSkillTool = is(PIALO_TOOLS.skill)
export const isEditTool = is(PIALO_TOOLS.edit)
export const isWriteTool = is(PIALO_TOOLS.write)
export const isPatchTool = is(PIALO_TOOLS.patch)
export const isTodoWriteTool = is(PIALO_TOOLS.todowrite)

const NAVIGATION_TOOLS = new Set<string>([PIALO_TOOLS.read, PIALO_TOOLS.skill])
export const isNavigationTool = (toolName: ToolName): boolean => NAVIGATION_TOOLS.has(normalizeToolName(toolName))

const FILE_CHANGE_TOOLS = new Set<string>([PIALO_TOOLS.edit, PIALO_TOOLS.write, PIALO_TOOLS.patch])
const EXPLORATION_TOOLS = new Set<string>([
  PIALO_TOOLS.read,
  PIALO_TOOLS.grep,
  PIALO_TOOLS.glob,
  PIALO_TOOLS.skill,
])
const WEB_TOOLS = new Set<string>([PIALO_TOOLS.webfetch, PIALO_TOOLS.websearch])

export const isFileChangeTool = (toolName: ToolName): boolean => FILE_CHANGE_TOOLS.has(normalizeToolName(toolName))

export const carriesFileDiffs = (toolName: ToolName): boolean => {
  const name = normalizeToolName(toolName)
  return name === PIALO_TOOLS.edit || name === PIALO_TOOLS.patch || name === PIALO_TOOLS.write
}

export const isExplorationTool = (toolName: ToolName): boolean => EXPLORATION_TOOLS.has(normalizeToolName(toolName))
export const isWebTool = (toolName: ToolName): boolean => WEB_TOOLS.has(normalizeToolName(toolName))
export const isWebSearchTool = (toolName: ToolName): boolean => normalizeToolName(toolName) === PIALO_TOOLS.websearch


export const optionalText = z.string().trim().min(1).optional().catch(undefined)
const optionalCount = z.number().int().nonnegative().optional().catch(undefined)

const booleanish = z
  .union([z.boolean(), z.enum(["true", "false"]).transform((value) => value === "true")])
  .optional()
  .catch(undefined)

const inputSchema = z
  .object({
    path: optionalText,
    filePath: optionalText,
    file_path: optionalText,
    command: optionalText,
    description: optionalText,
    agent: optionalText,
    role: optionalText,
    name: optionalText,
    target: optionalText,
    childSessionId: optionalText,
    id: optionalText,
    server: optionalText,
    uri: optionalText,
    prompt: optionalText,
    title: optionalText,
    directory: optionalText,
    search: optionalText,
    provider: optionalText,
    patchText: optionalText,
    pattern: optionalText,
    query: optionalText,
    url: optionalText,
    code: optionalText,
    questions: z.array(z.unknown()).optional().catch(undefined),
    action: optionalText,
    kind: optionalText,
    body: optionalText,
    parameters: z
      .object({
        title: optionalText,
        name: optionalText,
        prompt: optionalText,
        path: optionalText,
        url: optionalText,
        query: optionalText,
        text: optionalText,
        selector: optionalText,
        taskId: optionalText,
        providerId: optionalText,
        body: optionalText,
        identifier: optionalText,
        link: z.object({ identifier: optionalText, title: optionalText }).optional().catch(undefined),
      })
      .optional()
      .catch(undefined),
  })
  .catch({})

const fileDiffSchema = z.object({
  file: optionalText,
  patch: optionalText,
  additions: optionalCount,
  deletions: optionalCount,
  status: z.enum(["added", "deleted", "modified"]).optional().catch(undefined),
})

const executeToolCallSchema = z.object({
  tool: optionalText,
  status: optionalText,
  input: z.json().optional().catch(undefined),
  durationMs: optionalCount,
  error: optionalText,
})

type ExecuteToolCallInput = z.infer<typeof executeToolCallSchema>["input"]

const metadataSchema = z
  .object({
    files: z.array(fileDiffSchema.nullable().catch(null)).optional().catch(undefined),
    sessionID: optionalText,
    sessionId: optionalText,
    childSessionId: optionalText,
    background: z.boolean().optional().catch(undefined),
    shellID: optionalText,
    status: optionalText,
    name: optionalText,
    live: z.boolean().optional().catch(undefined),
    toolCalls: z.array(executeToolCallSchema.nullable().catch(null)).optional().catch(undefined),
    truncated: z.boolean().optional().catch(undefined),
    outputPath: optionalText,
  })
  .catch({})

type ParsedInput = z.infer<typeof inputSchema>

const readInput = (input: ToolInput | undefined): ParsedInput => inputSchema.parse(input ?? {})

const renderPageShareObjectSchema = z.object({
  recipients: z.array(z.string()).catch([]),
  summary: optionalText,
  expectAnswer: booleanish,
})

const renderPageShareSchema = z.union([
  renderPageShareObjectSchema,
  z.string().transform((text, context) => {
    try {
      return JSON.parse(text)
    } catch {
      context.addIssue({ code: "custom", message: "share is not JSON" })
      return z.NEVER
    }
  }).pipe(renderPageShareObjectSchema),
])

const renderPageFields = z.object({
  html: z.string().optional().catch(undefined),
  ui: z.string().optional().catch(undefined),
  title: optionalText,
  awaitAnswer: booleanish,
  answerLater: booleanish,
  share: renderPageShareSchema.optional().catch(undefined),
})

export type RenderedPageShare = { recipients: string[]; summary?: string; expectAnswer?: boolean }

export const renderPageInputSchema = renderPageFields
  .extend({ parameters: renderPageFields.optional().catch(undefined) })
  .catch({})

const jsonObject = z.record(z.string(), z.json())

const spilledCallSchema = z
  .object({ action: z.string() })
  .transform(({ action }): z.infer<typeof renderPageFields> => {
    let revived: unknown
    try {
      revived = JSON.parse(action)
    } catch {
      return {}
    }
    const spilled = jsonObject.safeParse(revived)
    if (!spilled.success) return {}
    const { parameters, ...siblings } = spilled.data
    const nested = jsonObject.safeParse(parameters)
    return renderPageFields.parse({ ...siblings, ...nested.data })
  })
  .catch({})

export const spilledCallFields = (input: JsonValue | undefined): z.infer<typeof renderPageFields> => (
  spilledCallSchema.parse(input ?? {})
)

const pageAnswerSchema = z.union([
  z.object({ answered: z.literal(true), summary: z.string(), data: z.json().catch(null) }),
  z.object({ answered: z.literal(false), reason: z.string().optional().catch(undefined) }),
])

export const pialoResultSchema = z
  .object({
    pialo: z.object({
      ok: z.boolean().optional().catch(undefined),
      answer: pageAnswerSchema.optional().catch(undefined),
    }).optional().catch(undefined),
  })
  .catch({})

export type ToolFileDiff = z.infer<typeof fileDiffSchema> & { file: string }

export function toolInputPath(input: ToolInput | undefined): string | undefined {
  const parsed = readInput(input)
  return parsed.path ?? parsed.filePath ?? parsed.file_path
}

export function toolFileDiffs(metadata: Metadata | undefined): ToolFileDiff[] {
  const files = metadataSchema.parse(metadata ?? {}).files ?? []
  return files.filter((entry): entry is ToolFileDiff => entry !== null && entry.file !== undefined)
}

export type ExecuteToolCall = {
  tool: string
  action?: string
  status?: string
  input?: string
  durationMs?: number
  error?: string
}

const MAX_EXECUTE_CALL_INPUT_LENGTH = 160

export function executeHasBackgroundableWork(metadata: Metadata | undefined): boolean {
  const parsed = metadataSchema.parse(metadata ?? {})
  if (parsed.shellID || (parsed.status === "running" && (parsed.sessionID || parsed.sessionId))) return true
  return (parsed.toolCalls ?? []).some((call) => (
    call?.status === "running" && (isShellTool(call.tool) || isSubagentTool(call.tool))
  ))
}

export function executeToolCalls(metadata: Metadata | undefined): ExecuteToolCall[] {
  const calls = metadataSchema.parse(metadata ?? {}).toolCalls ?? []
  const parsed: ExecuteToolCall[] = []
  for (const call of calls) {
    if (!call?.tool) continue
    const entry: ExecuteToolCall = { tool: call.tool }
    const action = pialoToolCall(call.tool, call.input)?.action
    if (action) entry.action = action
    if (call.status) entry.status = call.status
    if (call.durationMs !== undefined) entry.durationMs = call.durationMs
    if (call.error) entry.error = call.error
    const json = stringifyOrUndefined(call.input)
    if (json && json !== "{}" && json !== "null") {
      entry.input =
        json.length > MAX_EXECUTE_CALL_INPUT_LENGTH
          ? `${json.slice(0, MAX_EXECUTE_CALL_INPUT_LENGTH)}\u2026`
          : json
    }
    parsed.push(entry)
  }
  return parsed
}

const executeRawCallSchema = z
  .object({
    toolCalls: z
      .array(z.object({ tool: optionalText, status: optionalText, input: z.json().optional().catch(undefined) }).nullable().catch(null))
      .optional()
      .catch(undefined),
    error: z.boolean().optional().catch(undefined),
  })
  .catch({})

export function lastExecuteToolCall(metadata: Metadata | undefined): { tool: string; input?: JsonValue } | undefined {
  const calls = executeRawCallSchema.parse(metadata ?? {}).toolCalls ?? []
  for (let index = calls.length - 1; index >= 0; index -= 1) {
    const call = calls[index]
    if (call?.tool) return { tool: call.tool, input: call.input }
  }
  return undefined
}

type SoleCall = { tool: string; input: { [key: string]: JsonValue }; status: string | undefined }

function soleRawCall(metadata: Metadata | undefined): { tool: string; input?: JsonValue; status?: string } | undefined {
  const calls = executeRawCallSchema.parse(metadata ?? {}).toolCalls ?? []
  if (calls.length !== 1 || !calls[0]?.tool) return undefined
  return { ...calls[0], tool: calls[0].tool }
}

function soleCallAs(tool: string, { input, status }: { input?: JsonValue; status?: string }): SoleCall {
  return { tool, input: input && typeof input === "object" && !Array.isArray(input) ? input : {}, status }
}

export function soleNamedCall(metadata: Metadata | undefined): SoleCall | undefined {
  const call = soleRawCall(metadata)
  if (!call) return undefined
  const tool = pialoToolCall(call.tool, call.input)?.tool
  return tool ? soleCallAs(tool, call) : undefined
}

export function directToolName(called: string): string {
  return called.replaceAll(".", "_")
}

const CODE_MODE_HELPERS = new Set(["search", "fetch"])

const BUILT_IN_TOOLS = new Set<string>(Object.values(PIALO_TOOLS))

export function soleDirectCall(metadata: Metadata | undefined): SoleCall | undefined {
  const call = soleRawCall(metadata)
  if (!call || call.status !== "completed" || CODE_MODE_HELPERS.has(call.tool)) return undefined
  if (executeRawCallSchema.parse(metadata ?? {}).error) return undefined
  const tool = directToolName(call.tool)
  return BUILT_IN_TOOLS.has(normalizeToolName(tool)) ? undefined : soleCallAs(tool, call)
}

export function executeNamespace(metadata: Metadata | undefined): string | undefined {
  const spaces = new Set(executeToolCalls(metadata).map(({ tool }) => {
    if (PIALO_TOOL_NAMES.has(normalizeToolName(tool))) return normalizeToolName(tool)
    const dot = tool.indexOf(".")
    return dot > 0 ? tool.slice(0, dot).toLowerCase() : ""
  }))
  const [space] = spaces
  return spaces.size === 1 && space ? space : undefined
}

function stringifyOrUndefined(value: ExecuteToolCallInput): string | undefined {
  if (value === undefined || value === null) return undefined
  try {
    return JSON.stringify(value)
  } catch {
    return undefined
  }
}

export function executeOutputTruncation(metadata: Metadata | undefined): { outputPath?: string } | null {
  const parsed = metadataSchema.parse(metadata ?? {})
  if (!parsed.truncated) return null
  return parsed.outputPath ? { outputPath: parsed.outputPath } : {}
}

export function executeScript(input: ToolInput | undefined): string | undefined {
  return readInput(input).code
}

const todoItemSchema = z.object({
  content: z.string().trim().min(1),
  status: z.enum(["pending", "in_progress", "completed", "cancelled"]).catch("pending"),
  activeForm: optionalText,
})

const todoWriteInputSchema = z
  .object({ todos: z.array(todoItemSchema.nullable().catch(null)).optional().catch(undefined) })
  .catch({})

export type TodoItem = z.infer<typeof todoItemSchema>

export function todoWriteItems(input: ToolInput | undefined): TodoItem[] | null {
  const todos = todoWriteInputSchema.parse(input ?? {}).todos
  if (!todos) return null
  return todos.filter((item): item is TodoItem => item !== null)
}

export function subagentAgent(input: ToolInput | undefined): string | undefined {
  const parsed = readInput(input)
  return parsed.agent ?? parsed.role
}

export function subagentName(input: ToolInput | undefined): string | undefined {
  const parsed = readInput(input)
  return parsed.name
}

export function subagentDescription(input: ToolInput | undefined): string | undefined {
  const parsed = readInput(input)
  return parsed.description ?? parsed.title
}




export type ToolDescription =
  | { kind: "path"; value: string }
  | { kind: "text"; value: string }
  | { kind: "questions"; count: number }
  | { kind: "files"; count: number; files: string[] }
  | { kind: "subagentResult"; target?: string; status?: string }
  | { kind: "tools"; calls: Array<{ name: string; count: number; completed: boolean; actions: Array<{ action: string; count: number }> }>; overflow: number }

const MAX_COMMAND_LENGTH = 100
const MAX_DESCRIBED_TOOL_CALLS = 4
const MAX_TEXT_LENGTH = 120

const PIALO_RENDER_TOOL = "pialo_render"

const PIALO_TOOL_NAMES = new Set(["pialo_schedule", PIALO_RENDER_TOOL])

export const isPialoTool = (toolName: ToolName): boolean => PIALO_TOOL_NAMES.has(normalizeToolName(toolName))

const subsessionOfferInputSchema = z
  .object({ initiation: z.literal("offer"), prompt: z.string().optional() })
  .passthrough()

const subsessionProposalDetailsSchema = z
  .object({
    proposalId: z.string().regex(/^task_[a-f0-9]{8,}$/),
    offer: z.undefined().optional(),
    childSessionId: z.undefined().optional(),
  })
  .passthrough()

export const isSubsessionOfferWaiting = (toolName: ToolName, state: ToolState): boolean => {
  if (normalizeToolName(toolName) !== PIALO_TOOLS.startSession || state.status !== "running") return false
  const parsed = subsessionOfferInputSchema.safeParse(state.input ?? {})
  return parsed.success && parsed.data.prompt === undefined
}

export const subsessionProposalId = (toolName: ToolName, state: ToolState): string | undefined => {
  if (normalizeToolName(toolName) !== PIALO_TOOLS.startSession || state.status !== "completed") return undefined
  const details = state.metadata && "details" in state.metadata ? state.metadata.details : undefined
  const parsed = subsessionProposalDetailsSchema.safeParse(details)
  return parsed.success ? parsed.data.proposalId : undefined
}

export const isShownInPlace = (toolName: ToolName, state: ToolState): boolean => (
  renderedPage(toolName, state) !== null
  || isSubsessionOfferWaiting(toolName, state)
  || subsessionProposalId(toolName, state) !== undefined
)

const pialoCallSchema = z
  .object({
    action: optionalText,
    awaitAnswer: booleanish,
    parameters: z.object({ awaitAnswer: booleanish }).optional().catch(undefined),
  })
  .catch({})

export type PialoToolCall = { tool: string; action?: string; awaitsAnswer: boolean }


export function mcpToolServer(toolName: ToolName, servers: readonly string[]): string | undefined {
  const trimmed = toolName?.trim() ?? ""
  let match: string | undefined
  for (const server of servers) {
    const prefix = `${server.replace(/[^a-zA-Z0-9_-]/g, "_")}_`
    if (trimmed.length > prefix.length && trimmed.startsWith(prefix) && server.length > (match?.length ?? 0)) match = server
  }
  return match
}

export function pialoToolCall(toolName: ToolName, input: JsonValue | undefined): PialoToolCall | null {
  const tool = normalizeToolName(toolName)
  if (!PIALO_TOOL_NAMES.has(tool)) return null
  const parsed = pialoCallSchema.parse(input ?? {})
  const spilledWait = tool === PIALO_RENDER_TOOL ? spilledCallFields(input).awaitAnswer : undefined
  const waits = parsed.parameters?.awaitAnswer ?? parsed.awaitAnswer ?? spilledWait
  const awaitsAnswer = waits === true
  return { tool, action: qualifiedPialoAction(tool, parsed.action), awaitsAnswer }
}

const qualifiedPialoAction = (tool: string, action: string | undefined): string | undefined => {
  const prefix = ACTION_PREFIX_BY_TOOL.get(tool)
  return action && prefix && !action.includes(".") ? `${prefix}.${action}` : action
}

function pialoDetail(parsed: ParsedInput): string | undefined {
  const parameters = parsed.parameters
  const link = parameters?.link
  const linked = link ? [link.identifier, link.title].filter(Boolean).join(" ") : undefined
  const detail = linked
    || parameters?.identifier
    || parameters?.title
    || parameters?.name
    || parameters?.path
    || parameters?.url
    || parameters?.query
    || parameters?.text
    || parameters?.selector
    || parameters?.prompt?.split("\n")[0]
    || parameters?.taskId
    || parameters?.providerId
    || parameters?.body?.split("\n")[0]
    || parsed.body?.split("\n")[0]
    || parsed.id
    || parsed.title
  return detail || undefined
}

function describePialoTool(parsed: ParsedInput, input: ToolInput | undefined, tool: string): ToolDescription | null {
  const detail = pialoDetail(parsed)
  const label = [qualifiedPialoAction(tool, parsed.action), parsed.kind, detail].filter(Boolean).join(" · ")
  return label ? { kind: "text", value: label.slice(0, MAX_COMMAND_LENGTH) } : null
}

const ACTION_PREFIX_BY_TOOL = new Map<string, string>(Object.entries({
  pialo_schedule: "schedule",
  pialo_render: "render",
}))

const text = (value: string | undefined): ToolDescription | null =>
  value ? { kind: "text", value: value.slice(0, MAX_TEXT_LENGTH) } : null

const asPath = (value: string | undefined): ToolDescription | null => (value ? { kind: "path", value } : null)

const PATCH_HEADER = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/

export function patchInputFiles(input: ToolInput | undefined): string[] {
  const patchText = readInput(input).patchText
  if (!patchText) return []
  const files: string[] = []
  for (const line of patchText.split("\n")) {
    const match = PATCH_HEADER.exec(line.trim())
    const file = match?.[1]?.trim()
    if (file && !files.includes(file)) files.push(file)
  }
  return files
}

const LISTING_NEUTRAL_TOOLS = new Set<string>([
  PIALO_TOOLS.edit,
  PIALO_TOOLS.read,
  PIALO_TOOLS.grep,
  PIALO_TOOLS.glob,
  PIALO_TOOLS.skill,
  PIALO_TOOLS.webfetch,
  PIALO_TOOLS.websearch,
  PIALO_TOOLS.question,
  PIALO_TOOLS.todowrite,
  PIALO_TOOLS.subagent,
  PI_SUBAGENT_TOOL,
  PIALO_TOOLS.startSession,
  PIALO_TOOLS.handOffToSession,
  PIALO_TOOLS.dismissTask,
  PIALO_TOOLS.sessionList,
  PIALO_TOOLS.sessionRead,
  PIALO_TOOLS.sessionSend,
  PIALO_TOOLS.sessionRename,
  PIALO_TOOLS.sessionMove,
  PIALO_TOOLS.models,
])

export function toolListingChanges(
  toolName: ToolName,
  input: ToolInput | undefined,
  metadata: Metadata | undefined,
): string[] | null {
  const name = normalizeToolName(toolName)
  if (name === PIALO_TOOLS.write) {
    const path = toolInputPath(input)
    return path ? [path] : []
  }
  if (name === PIALO_TOOLS.patch) {
    return [...new Set([...patchInputFiles(input), ...toolFileDiffs(metadata).map((file) => file.file)])]
  }
  return LISTING_NEUTRAL_TOOLS.has(name) ? [] : null
}

function describeExecute(calls: ExecuteToolCall[], code: string | undefined): ToolDescription | null {
  const counts = new Map<string, { name: string; count: number; completed: boolean; actions: Array<{ action: string; count: number }> }>()
  for (const call of calls) {
    const entry = counts.get(call.tool) ?? { name: call.tool, count: 0, completed: true, actions: [] }
    entry.count += 1
    entry.completed &&= call.status === "completed"
    if (call.action) {
      const seen = entry.actions.find(({ action }) => action === call.action)
      if (seen) seen.count += 1
      else entry.actions.push({ action: call.action, count: 1 })
    }
    counts.set(call.tool, entry)
  }
  if (counts.size === 0) {
    return code ? { kind: "text", value: code.split("\n")[0].slice(0, MAX_COMMAND_LENGTH) } : null
  }
  const named = [...counts.values()].slice(0, MAX_DESCRIBED_TOOL_CALLS)
  return { kind: "tools", calls: named, overflow: counts.size - named.length }
}

const LEADING_CD_RE = /^cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*&&\s*(.+)$/

export function stripLeadingCdCommand(command: string): string {
  const firstLine = command.split("\n")[0]?.trim() ?? ""
  const match = LEADING_CD_RE.exec(firstLine)
  const rest = match?.[1]?.trim()
  return rest && rest.length > 0 ? rest : firstLine
}

const positiveLineNumber = z.coerce.number().int().positive().optional().catch(undefined)

const readRangeSchema = z
  .object({
    offset: positiveLineNumber,
    limit: positiveLineNumber,
    startLine: positiveLineNumber,
    start_line: positiveLineNumber,
    endLine: positiveLineNumber,
    end_line: positiveLineNumber,
  })
  .catch({})

export function readToolLineRange(input: ToolInput | undefined): string | null {
  const parsed = readRangeSchema.parse(input ?? {})
  const start = parsed.startLine ?? parsed.start_line ?? parsed.offset
  const explicitEnd = parsed.endLine ?? parsed.end_line
  if (explicitEnd !== undefined && start !== undefined && explicitEnd >= start) {
    return `#L${start}-${explicitEnd}`
  }
  if (parsed.offset !== undefined && parsed.limit !== undefined) {
    return `#L${parsed.offset}-${parsed.offset + parsed.limit - 1}`
  }
  if (start !== undefined) {
    return `#L${start}+`
  }
  return null
}

export function toolDescription(
  toolName: ToolName,
  input: ToolInput | undefined,
  metadata: Metadata | undefined,
): ToolDescription | null {
  const name = normalizeToolName(toolName)
  const parsed = readInput(input)

  switch (name) {
    case PIALO_TOOLS.shell:
    case PI_BASH_TOOL: {
      if (parsed.description) {
        return { kind: "text", value: parsed.description.split("\n")[0].trim().slice(0, MAX_COMMAND_LENGTH) }
      }
      return parsed.command ? { kind: "text", value: stripLeadingCdCommand(parsed.command).slice(0, MAX_COMMAND_LENGTH) } : null
    }

    case PIALO_TOOLS.execute:
    case PIALO_TOOLS.codemode:
      return describeExecute(executeToolCalls(metadata), parsed.code)

    case PIALO_TOOLS.subagent:
    case PI_SUBAGENT_TOOL:
      return text(parsed.description) ?? text(parsed.agent) ?? text(parsed.role)

    case "subagent_result":
    case "get_subagent_result": {
      const meta = metadataSchema.parse(metadata ?? {})
      const target = meta.name ?? parsed.target ?? meta.childSessionId ?? parsed.childSessionId
      const status = meta.status ?? (meta.live ? "running" : undefined)
      return target || status ? { kind: "subagentResult", target, status } : null
    }

    case PIALO_TOOLS.startSession:
    case PIALO_TOOLS.handOffToSession:
      return text(parsed.title) ?? text(parsed.description)

    case PIALO_TOOLS.sessionRead:
    case PIALO_TOOLS.sessionSend:
      return text(parsed.target)

    case PIALO_TOOLS.patch: {
      const reported = toolFileDiffs(metadata).map((file) => file.file)
      const files = reported.length > 0 ? reported : patchInputFiles(input)
      if (files.length > 1) return { kind: "files", count: files.length, files }
      return asPath(files[0])
    }

    case PIALO_TOOLS.edit:
    case PIALO_TOOLS.write:
    case PIALO_TOOLS.read:
      return asPath(parsed.path ?? parsed.filePath ?? parsed.file_path ?? toolFileDiffs(metadata)[0]?.file)

    case PIALO_TOOLS.grep:
    case PIALO_TOOLS.glob:
      return text(parsed.pattern)

    case PIALO_TOOLS.webfetch:
      return text(parsed.url)

    case PIALO_TOOLS.websearch:
      return text(parsed.query)

    case PIALO_TOOLS.skill:
      return text(metadataSchema.parse(metadata ?? {}).name) ?? text(parsed.name) ?? text(parsed.id)

    case PIALO_TOOLS.sessionRename:
      return text(parsed.title)

    case PIALO_TOOLS.sessionMove:
      return asPath(parsed.directory)

    case PIALO_TOOLS.models:
      return text(parsed.query) ?? text(parsed.search) ?? text(parsed.provider)

    case PIALO_TOOLS.question: {
      const count = parsed.questions?.length ?? 0
      return count > 0 ? { kind: "questions", count } : null
    }

    case PIALO_TOOLS.todowrite: {
      const items = (todoWriteItems(input) ?? []).filter((item) => item.status !== "cancelled")
      if (items.length === 0) return null
      const done = items.filter((item) => item.status === "completed").length
      const active = items.find((item) => item.status === "in_progress")
      return text(active ? `${done}/${items.length} · ${active.activeForm ?? active.content}` : `${done}/${items.length}`)
    }

    default:
      if (PIALO_TOOL_NAMES.has(name)) return describePialoTool(parsed, input, name)
      return text(parsed.description) ?? asPath(parsed.path ?? parsed.filePath ?? parsed.file_path)
  }
}
