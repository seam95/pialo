import type { PromptFileMention } from "@pialo/contracts"

export type JsonValue =
  | null
  | undefined
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue }

export interface ModelRef {
  providerID: string
  id: string
  variant?: string
}

export interface TokenUsageInfo {
  input: number
  output: number
  cacheRead?: number
  cacheWrite?: number
  total?: number
  reasoning?: number
  cache?: { read?: number; write?: number }
}

export type SessionStatus =
  | { type: "idle" }
  | { type: "busy" }
  | {
      type: "retry"
      attempt: number
      message: string
      next: number
      action?: {
        reason: string
        provider: string
        title: string
        message: string
        label: string
        link?: string
      }
    }

export interface ModelVariant {
  id: string
  name?: string
  description?: string
  reasoning?: boolean
  settings?: Record<string, JsonValue>
  headers?: Record<string, string>
  body?: Record<string, JsonValue>
  cost?: ModelCost
}

export interface ModelCost {
  input: number
  output: number
  cache: { read: number; write: number }
  tier?: { type: "context"; size: number }
}

export interface ModelCompatibility {
  reasoningField?: string
  requireReasoning?: boolean
  [key: string]: JsonValue
}

export interface ModelCapabilities {
  input: string[]
  output: string[]
  tools: boolean
  [key: string]: JsonValue
}

export interface Model {
  id: string
  modelID: string
  providerID: string
  name: string
  canonical?: string
  family?: string
  type?: string
  package?: string
  contextWindow?: number
  inputCapabilities?: { image?: boolean }
  outputCapabilities?: { image?: boolean }
  capabilitiesKnown?: boolean
  capabilities: ModelCapabilities
  compatibility?: ModelCompatibility
  variants: ModelVariant[]
  savedVariants?: ModelVariant[]
  limit: { context: number; input?: number; output: number }
  maxOutputTokens?: number
  metadata?: Record<string, JsonValue>
  metadataSource?: string
  enabled: boolean
  status: "alpha" | "beta" | "deprecated" | "active"
  cost: ModelCost[]
  time: { released: number }
  [key: string]: unknown
}

export type CommandSource = "builtin" | "extension" | "prompt" | "skill"

export interface Command {
  name: string
  description?: string
  template?: string
  model?: string | null
  source?: CommandSource
  isBuiltIn?: boolean
  [key: string]: unknown
}



export interface Provider {
  id: string
  name: string
  models?: Model[]
  canonical?: string
  activation?: "auto" | "disabled" | "enabled"
  package?: string
  settings?: { apiKey?: string; baseURL?: string; [key: string]: JsonValue | undefined }
  integrationID?: string
  noteKey?: string
  recommended?: boolean
  env?: string[]
  configured?: boolean
  [key: string]: unknown
}

export type FormWhen = { key: string; op: "eq" | "neq"; value: string | number | boolean }
export type FormValue = string | number | boolean | string[]
interface FormFieldBase {
  key: string
  title?: string
  description?: string
  required?: boolean
  when?: FormWhen[]
}

export interface FormStringField extends FormFieldBase {
  type: "string"
  placeholder?: string
  default?: string
  custom?: boolean
  options?: Array<{ value: string; label: string; description?: string }>
}

export interface FormNumberField extends FormFieldBase {
  type: "number" | "integer"
  placeholder?: string
  default?: number | "-Infinity" | "Infinity" | "NaN"
  minimum?: number | "-Infinity" | "Infinity" | "NaN"
  maximum?: number | "-Infinity" | "Infinity" | "NaN"
}

export interface FormBooleanField extends FormFieldBase {
  type: "boolean"
  default?: boolean
}

export interface FormMultiselectField extends FormFieldBase {
  type: "multiselect"
  options: Array<{ value: string; label: string; description?: string }>
  default?: string[]
  custom?: boolean
}

export interface FormExternalField extends FormFieldBase {
  type: "external"
  url?: string
}

export type FormField =
  | FormStringField
  | FormNumberField
  | FormBooleanField
  | FormMultiselectField
  | FormExternalField
export interface FormRequest {
  id: string
  sessionID: string
  title: string
  fields: FormField[]
  metadata?: Metadata
}

export type PermissionEffect = "allow" | "deny" | "ask"
export interface PermissionRule {
  action: string
  resource: string
  effect: PermissionEffect
}
export type PermissionRuleset = PermissionRule[]

export interface PermissionRequest {
  id: string
  sessionID: string
  permission?: string
  patterns?: string[]
  metadata?: Metadata
  always?: string[]
  resources: string[]
  action: string
  message?: string
  save?: string[]
}

export type McpStatus =
  | { status: "connected" }
  | { status: "pending" }
  | { status: "disabled" }
  | { status: "failed"; error: string }
  | { status: "needs_auth"; error: string }

export interface McpServer {
  name: string
  status: McpStatus
  title?: string
  enabled?: boolean
  [key: string]: unknown
}

export type McpServerStatus = McpServer

export interface Config {
  model?: string | { providerID: string; model?: string; id?: string; variant?: string }
  provider?: Record<string, JsonValue>
  permission?: Record<string, JsonValue>
  websearch?: JsonValue
  [key: string]: JsonValue
}

export interface SessionStructuredError {
  type: string
  message: string
  text?: string
  response?: { body: string; headers?: Record<string, string> }
  [key: string]: JsonValue | { body: string; headers?: Record<string, string> } | undefined
}

export interface SessionRevert {
  messageID: string
  partID?: string
  snapshot?: string
  diff?: string
  files?: Array<{
    file: string
    patch: string
    additions: number
    deletions: number
    status: string
  }>
}

export interface SessionForkBoundary {
  type?: string
  messageID?: string
  entryID?: string
  [key: string]: JsonValue
}

export interface Vcs {
  branch?: string
  defaultBranch?: string
}

export interface Project {
  id: string
  worktree: string
  vcs?: string
  name?: string
  icon?: { url?: string; override?: string; color?: string }
  commands?: { start?: string }
  time: { created: number; updated: number }
  sandboxes: string[]
}

export type ModelSelection = Omit<ModelRef, "variant"> & { variant?: string | null }

export function toModelRef({ providerID, id, variant }: ModelSelection): ModelRef {
  return variant ? { providerID, id, variant } : { providerID, id }
}

export function isSameModelRef(current: ModelRef, next: ModelRef): boolean {
  return current.providerID === next.providerID
    && current.id === next.id
    && (current.variant ?? "default") === (next.variant ?? "default")
}

export function findCatalogModel<T extends { id: string; modelID: string }>(
  models: readonly T[] | undefined,
  id: string,
): T | undefined {
  if (!models || !id) return undefined
  return models.find((model) => model.id === id) ?? models.find((model) => model.modelID === id)
}

export type Metadata = Record<string, JsonValue>

export function compact<T extends object>(value: T): T {
  // SAFETY: only keys with an undefined value are dropped; every remaining
  // key keeps its declared type, so the result still satisfies T.
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T
}


export type SessionOutcome = "succeeded" | "failed" | "interrupted"

export type SessionCompletion = {
  completionId: string
  outcome: SessionOutcome
  unread: boolean
}

export type Session = {
  id: string
  parentID?: string
  kind?: "subsession"
  wakeParentWhenDone?: boolean
  pendingTask?: string
  briefOwed?: boolean
  projectID: string
  directory: string
  subpath?: string
  title: string
  agent?: string
  model?: ModelRef
  cost: number
  tokens: TokenUsageInfo
  outcome?: SessionOutcome
  completion?: SessionCompletion
  time: {
    created: number
    updated: number
    idle?: number
    archived?: number
  }
  metadata?: Metadata
  metadataUnavailable?: boolean
  permissions?: PermissionRuleset
  revert?: SessionRevert
  fork?: {
    sessionID: string
    boundary: SessionForkBoundary
  }
}


export type StructuredError = SessionStructuredError

type MessageBase = {
  id: string
  sessionID: string
  entryID?: string
  metadata?: Metadata
}

export type UserMessage = MessageBase & {
  role: "user"
  time: { created: number }
  skills?: Array<{ id: string; name: string }>
}

export type AssistantFinish = "stop" | "length" | "tool-calls" | "content-filter" | "error" | "unknown"

export type AssistantMessage = MessageBase & {
  role: "assistant"
  time: {
    created: number
    firstToken?: number
    streamed?: number
    responseCompleted?: number
    completed?: number
  }
  agent: string
  providerID: string
  modelID: string
  variant?: string
  finish?: AssistantFinish
  error?: StructuredError
  closedLocally?: true
  cost?: number
  tokens?: TokenUsageInfo
  snapshot?: { start?: string; end?: string; files?: string[] }
  retry?: { attempt: number; at: number; error: StructuredError }
}

export type SyntheticMessage = MessageBase & {
  role: "synthetic"
  time: { created: number }
  text: string
  description?: string
  pending?: true
}

type SystemMessage = MessageBase & {
  role: "system"
  time: { created: number }
  text: string
  description?: string
}

type SkillMessage = MessageBase & {
  role: "skill"
  time: { created: number }
  skill: string
  name: string
  text: string
}

export type ShellMessage = MessageBase & {
  role: "shell"
  time: { created: number; completed?: number }
  shellID: string
  command: string
  status: "running" | "exited" | "timeout" | "killed"
  exit?: number
  signal?: string
  output?: { output: string; cursor: number; size: number; truncated: boolean }
}

export type CompactionMessage = MessageBase & {
  role: "compaction"
  time: { created: number }
  status: "running" | "completed" | "failed"
  reason: "auto" | "manual"
  summary: string
  model?: ModelRef
  error?: StructuredError
  cost?: number
  tokens?: TokenUsageInfo
}

type AgentSwitchedMessage = MessageBase & {
  role: "agent-switched"
  time: { created: number }
  agent: string
  previous?: string
}

type ModelSwitchedMessage = MessageBase & {
  role: "model-switched"
  time: { created: number }
  model: ModelRef
  previous?: ModelRef
}

type LocationSwitchedMessage = MessageBase & {
  role: "location-switched"
  time: { created: number }
  directory: string
  previous?: string
}

type IdleMessage = MessageBase & {
  role: "idle"
  time: { created: number }
  outcome: SessionOutcome
  error?: StructuredError
}

export type Message =
  | UserMessage
  | AssistantMessage
  | SyntheticMessage
  | SystemMessage
  | SkillMessage
  | ShellMessage
  | CompactionMessage
  | AgentSwitchedMessage
  | ModelSwitchedMessage
  | LocationSwitchedMessage
  | IdleMessage

type MessageRole = Message["role"]


type PartBase = {
  id: string
  sessionID: string
  messageID: string
}

export type TextPart = PartBase & {
  type: "text"
  text: string
  fileMentions?: readonly PromptFileMention[]
  time?: { start: number; end?: number }
  metadata?: Metadata
}

export type ReasoningPart = PartBase & {
  type: "reasoning"
  text: string
  time: { start: number; end?: number }
}

export type FilePart = PartBase & {
  type: "file"
  mime: string
  filename?: string
  url: string
}

type AgentPart = PartBase & {
  type: "agent"
  name: string
}

export type ToolInput = Record<string, JsonValue>

type ToolStatePending = {
  status: "pending"
  input: ToolInput
  raw: string
}

type ToolStateRunning = {
  status: "running"
  input: ToolInput
  output?: string
  metadata?: Metadata
  attachments?: FilePart[]
  time: { start: number }
}

export type ToolStateCompleted = {
  status: "completed"
  input: ToolInput
  output: string
  metadata?: Metadata
  time: { start: number; end: number }
  attachments?: FilePart[]
}

type ToolStateError = {
  status: "error"
  input: ToolInput
  error: string
  errorType?: string
  errorSource?: "local"
  output?: string
  attachments?: FilePart[]
  metadata?: Metadata
  time: { start: number; end: number }
}

export type ToolState = ToolStatePending | ToolStateRunning | ToolStateCompleted | ToolStateError

export type ToolPart = PartBase & {
  type: "tool"
  entryID?: string
  callID: string
  tool: string
  state: ToolState
  executed?: boolean
  reportedDurationMs?: number | null
}

export type Part = TextPart | ReasoningPart | FilePart | AgentPart | ToolPart

export type PartType = Part["type"]


export type PermissionReply = "once" | "always" | "reject"


export const partIds = {
  text: (messageID: string, ordinal: number) => `${messageID}:text:${ordinal}`,
  reasoning: (messageID: string, ordinal: number) => `${messageID}:reasoning:${ordinal}`,
  tool: (callID: string) => callID,
  userText: (messageID: string) => `${messageID}:text:0`,
  userFile: (messageID: string, index: number) => `${messageID}:file:${index}`,
  userAgent: (messageID: string, index: number) => `${messageID}:agent:${index}`,
} as const

export const isFinalToolStatus = (status: string): boolean => status === "completed" || status === "error"

export const hasParts = (message: Message): message is UserMessage | AssistantMessage =>
  message.role === "user" || message.role === "assistant"

export const isConversationRole = (role: MessageRole): role is "user" | "assistant" =>
  role === "user" || role === "assistant"

export const getLastConversationMessage = (
  messages: readonly Message[] | undefined,
): UserMessage | AssistantMessage | undefined => {
  if (!messages) return undefined
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message && hasParts(message)) return message
  }
  return undefined
}

export const getLastConversationRecord = <T extends { info: Message }>(
  records: readonly T[] | undefined,
): T | undefined => {
  if (!records) return undefined
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const record = records[index]
    if (record?.info && hasParts(record.info)) return record
  }
  return undefined
}

export const isIncompleteAssistantTurn = (message: Message | undefined): boolean =>
  message?.role === "assistant" && message.time.completed === undefined
