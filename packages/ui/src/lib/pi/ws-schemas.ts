import { z } from "zod"

import type {
  AgentDefinition,
  AgentDefinitionsSnapshot,
  CacheWarmingSetting,
  CatalogChangedPush,
  DeleteBatchResult,
  DeletePreview,
  CustomEndpointProbeResult,
  ExtUiRequest,
  HostDefaultModelSetting,
  HostEnvironmentStatus,
  HostPiSettings,
  HostEnvironmentUpdateResult,
  McpMutationResult,
  McpScopeConfigResult,
  McpServerLogResult,
  McpSignInResult,
  McpStatusSnapshot,
  ProjectTrustSummary,
  SessionResourcesSnapshot,
  BackgroundCommandOutputPage,
  BackgroundCommandOutputResult,
  WireBackgroundCommand,
  ModelContextSettings,
  ProviderLoginState,
  ProviderStatusReport,
  ServerWelcome,
  SessionEventPayload,
  SessionStateRecord,
  SessionStats,
  SessionSummary,
  SessionWaitsSnapshot,
  WireJson,
  WireSessionTreeNode,
  WireSlashCommand,
  WsMethodName,
  WsPush,
  WsResponse,
  WsResult,
} from "@pialo/contracts"
import { WS_CHANNELS, WS_METHODS } from "@pialo/contracts"
import { catalogRefreshSchema, githubSkillScanSchema, mcpImportRunSchema, mcpScanSchema, mcpTestServerSchema, packagesUpdateCheckResultSchema, promptDocumentSchema, promptSettingsSnapshotSchema, skillDocumentSchema, skillImportRunSchema, skillScanSchema, skillSettingsSnapshotSchema, skillSettingsWithRefreshSchema, skillUpdateFromSourceSchema, skillUpdatesCheckSchema, wirePackagesSchema, wireSkillSchema } from "./ws-schemas-import"
import { sessionTodosChangedPushSchema, sessionTodosSnapshotSchema } from "./ws-schemas-session-todos"
import { planApproveResultSchema, sessionPlanStateSchema } from "./ws-schemas-plan"
import { visualizationStateRecordSchema } from "./ws-schemas-visualize"
import { sessionContextBreakdownSchema } from "./ws-schemas-session-context-breakdown"
import { sessionContextRequestSnapshotSchema } from "./ws-schemas-session-context-request"
import { subagentExecutionRefSchema, subagentExecutionResultSchema, subagentSummarySchema } from "./ws-schemas-subagents"

export const thinkingLevel = z.enum(["off", "minimal", "low", "medium", "high", "xhigh", "max"])
export const modelRefSchema = z.object({
  provider: z.string().min(1),
  id: z.string().min(1),
})

export const agentSettlementSchema = z.object({
  stopReason: z.string(),
  errorMessage: z.string().optional(),
})

export const sessionCompletionSchema = z.union([
  z.object({
    completionId: z.string(),
    outcome: z.enum(["succeeded", "interrupted", "cancelled"]),
  }),
  z.object({
    completionId: z.string(),
    outcome: z.literal("failed"),
    failure: z.enum(["error", "length"]),
  }),
])

export const extUiDialogAnchorSchema = z.object({
  toolCallId: z.string().min(1).optional(),
  toolInput: z.record(z.string(), z.unknown()).optional(),
})

const extUiSelectSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  kind: z.literal("select"),
  title: z.string(),
  message: z.string().optional(),
  options: z.array(z.string()),
  anchor: extUiDialogAnchorSchema.optional(),
  purpose: z.enum(["approval", "prompt"]).optional(),
})
const extUiConfirmSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  kind: z.literal("confirm"),
  title: z.string(),
  message: z.string(),
  anchor: extUiDialogAnchorSchema.optional(),
  purpose: z.enum(["approval", "prompt"]).optional(),
})
const extUiInputSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  kind: z.literal("input"),
  title: z.string(),
  placeholder: z.string().optional(),
  anchor: extUiDialogAnchorSchema.optional(),
  purpose: z.enum(["approval", "prompt"]).optional(),
})
const extUiEditorSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  kind: z.literal("editor"),
  title: z.string(),
  prefill: z.string().optional(),
  anchor: extUiDialogAnchorSchema.optional(),
  purpose: z.enum(["approval", "prompt"]).optional(),
})

export const extUiRequestSchema = z.union([
  extUiSelectSchema,
  extUiConfirmSchema,
  extUiInputSchema,
  extUiEditorSchema,
  z.object({
    id: z.string(),
    sessionId: z.string(),
    kind: z.literal("notify"),
    message: z.string(),
    level: z.enum(["info", "warning", "error"]),
  }),
  z.object({
    id: z.string(),
    sessionId: z.string(),
    kind: z.literal("setStatus"),
    key: z.string(),
    text: z.string().nullable(),
  }),
  z.object({
    id: z.string(),
    sessionId: z.string(),
    kind: z.literal("setWidget"),
    key: z.string(),
    content: z.array(z.string()).nullable(),
    placement: z.enum(["aboveEditor", "belowEditor"]).optional(),
  }),
  z.object({
    id: z.string(),
    sessionId: z.string(),
    kind: z.literal("setTitle"),
    title: z.string(),
  }),
  z.object({
    id: z.string(),
    sessionId: z.string(),
    kind: z.enum(["setEditorText", "pasteToEditor"]),
    text: z.string(),
  }),
  z.object({
    id: z.string(),
    sessionId: z.string(),
    kind: z.literal("notice"),
    notice: z.object({ code: z.string(), message: z.string() }),
  }),
  z.object({
    id: z.string(),
    sessionId: z.string(),
    kind: z.literal("dismiss"),
  }),
])

export const sessionInputStateSchema = z.union([
  z.object({
    interactionId: z.string(),
    kind: z.literal("tool-response"),
    toolCallId: z.string(),
  }),
  z.object({
    interactionId: z.string(),
    kind: z.literal("dialog"),
    request: z.union([extUiSelectSchema, extUiConfirmSchema, extUiInputSchema, extUiEditorSchema]),
  }),
])

export const sessionStateSchema = z.object({
  execution: z.enum(["idle", "running"]),
  runId: z.string().nullable(),
  needsInput: sessionInputStateSchema.nullable(),
  completion: sessionCompletionSchema.nullable(),
  completionUnread: z.boolean(),
  queuedCount: z.number(),
  backgroundWork: z.boolean(),
})

export const sessionQueueStateSchema = z.object({
  steering: z.array(z.string()),
  submittedSteering: z.array(z.string()).optional(),
  followUp: z.array(z.string()),
  hasImages: z.literal(true).optional(),
  queueRevision: z.number(),
})

export const wireModelSchema = z.object({
  id: z.string(),
  name: z.string(),
  provider: z.string(),
  contextWindow: z.number(),
  reasoning: z.boolean(),
  thinkingLevels: z.array(thinkingLevel),
  cost: z.object({ input: z.number(), output: z.number() }).optional(),
  input: z.array(z.string()).optional(),
  auth: z
    .object({ kind: z.string(), detail: z.string().optional() })
    .optional(),
})

const sessionTargetSchema = z.object({ sessionId: z.string(), directory: z.string() })

const deletePreviewSchema = z.object({
  version: z.string(),
  sessions: z.array(sessionTargetSchema.extend({ title: z.string(), archived: z.boolean() })),
  subsessionCount: z.number(),
}) satisfies z.ZodType<DeletePreview>

const deleteBatchResultSchema = z.object({
  batchId: z.string(),
  deletedIds: z.array(z.string()),
  pendingIds: z.array(z.string()),
}) satisfies z.ZodType<DeleteBatchResult>

export const sessionLineageSchema = z.object({
  kind: z.literal("subsession"),
  parentSessionId: z.string(),
  sourceSubagentId: z.string().optional(),
  wakeParentWhenDone: z.boolean().optional(),
  worktreeBranch: z.string().optional(),
  name: z.string().optional(),
  sharedCheckout: z.boolean().optional(),
  startedBy: z.enum(["user_asked", "offer", "own_initiative", "hand_off", "promoted"]).optional(),
  ownership: z.enum(["managed", "collaborative"]).optional(),
  depth: z.number().optional(),
})

const sessionSummarySchema = z.object({
  sessionId: z.string(),
  directory: z.string(),
  projectId: z.string().optional(),
  title: z.string(),
  firstPrompt: z.string().optional(),
  model: wireModelSchema.nullable(),
  thinkingLevel,
  isStreaming: z.boolean(),
  messageCount: z.number(),
  updatedAt: z.number(),
  live: z.boolean(),
  lastSettlement: agentSettlementSchema.nullable().optional(),
  queue: sessionQueueStateSchema.optional(),
  state: sessionStateSchema.optional(),
  archivedAt: z.number().optional(),
  lineage: sessionLineageSchema.optional(),
  pendingTask: z.string().optional(),
  briefOwed: z.boolean().optional(),
  metadata: z.record(z.string(), z.json()).optional(),
  metadataUnavailable: z.boolean().optional(),
})

const subsessionProposalSchema = z.object({
  proposalId: z.string().regex(/^task_[a-f0-9]{8,}$/),
  parentSessionId: z.string(),
  title: z.string(),
  prompt: z.string(),
  background: z.string().optional(),
  context: z.enum(["fresh", "fork"]).optional(),
  status: z.enum(["pending", "started", "dismissed", "expired"]),
  createdAt: z.number(),
  expiresAt: z.number(),
  startedSessionId: z.string().optional(),
  startedAt: z.number().optional(),
  dismissedAt: z.number().optional(),
})

const subsessionProposalsSchema = z.object({
  parentSessionId: z.string(),
  proposals: z.array(subsessionProposalSchema),
})

const subsessionContextUsageSchema = z.object({
  tokens: z.number().int().nonnegative(),
  contextWindow: z.number().int().positive(),
  percent: z.number().finite().min(0).max(100),
  compactAtTokens: z.number().int().positive().optional(),
  stale: z.boolean().optional(),
})

const subsessionQueuedNoteSchema = z.object({
  noteId: z.string(),
  parentSessionId: z.string(),
  childSessionId: z.string(),
  title: z.string(),
  ending: z.enum(["finished", "failed", "stopped", "lost"]),
  turnOrigin: z.enum(["user", "agent"]),
  excerpt: z.string(),
  totalChars: z.number().int().nonnegative(),
  createdAt: z.number(),
  name: z.string().optional(),
  worktreeBranch: z.string().optional(),
  waitsOnUser: z.boolean().optional(),
  userInterjected: z.boolean().optional(),
  contextUsage: subsessionContextUsageSchema.optional(),
})

export const subsessionQueuedNotesSnapshotSchema = z.object({
  parentSessionId: z.string(),
  notes: z.array(subsessionQueuedNoteSchema),
  wakePausedReason: z.enum(["wake_cap", "stopped", "error"]).nullable(),
})

export const sessionWaitItemSchema = z.object({
  waitId: z.string(),
  sessionId: z.string(),
  source: z.enum(["timer", "script"]),
  label: z.string(),
  status: z.enum(["waiting", "waking", "paused"]),
  startedAt: z.number(),
  nextCheckAt: z.number(),
  expiresAt: z.number().optional(),
})

export const sessionWaitsSnapshotSchema: z.ZodType<SessionWaitsSnapshot> = z.object({
  revision: z.number().int().nonnegative(),
  sessionId: z.string(),
  waits: z.array(sessionWaitItemSchema),
  wakePausedReason: z.enum(["wake_cap", "stopped", "error"]).nullable(),
})

export const sessionStatsSchema: z.ZodType<SessionStats> = z.object({
  sessionId: z.string(),
  totalMessages: z.number().int().nonnegative(),
  tokens: z.object({
    input: z.number().int().nonnegative(),
    output: z.number().int().nonnegative(),
    cacheRead: z.number().int().nonnegative(),
    cacheWrite: z.number().int().nonnegative(),
    reasoning: z.number().int().nonnegative().optional(),
    total: z.number().int().nonnegative(),
  }),
  cost: z.number().finite(),
  contextUsage: z
    .object({
      tokens: z.number().int().nonnegative().nullable(),
      contextWindow: z.number().int().nonnegative(),
      percent: z.number().finite().min(0).nullable(),
    })
    .optional(),
})

export const sessionStateRecordSchema = z.object({
  sessionId: z.string(),
  directory: z.string(),
  projectId: z.string().optional(),
  state: sessionStateSchema,
  lastActivityAt: z.number(),
  turnStartedAt: z.number().optional(),
})

export const serverWelcomeSchema = z.object({
  safeReplay: z.literal(true).optional(),
  protocolVersion: z.number(),
  hostInstanceId: z.string().min(1),
  hostPlatform: z.enum(["darwin", "win32", "linux"]),
  appVersion: z.string().optional(),
})

export const providerLoginStateSchema = z.object({
  loginId: z.string(),
  provider: z.string(),
  method: z.enum(["oauth", "api_key"]),
  status: z.enum(["pending", "completed", "failed", "cancelled"]),
  prompt: z.unknown().optional(),
  message: z.string().optional(),
  error: z.string().optional(),
  authUrl: z.string().optional(),
  deviceCode: z.string().optional(),
})

export const providerStatusReportSchema = z.object({
  providers: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      authKind: z.string(),
      configured: z.boolean(),
      oauth: z.boolean(),
      apiKey: z.boolean(),
      loginSupported: z.boolean(),
      methods: z.array(z.enum(["oauth", "api_key"])),
      detail: z.string().optional(),
      defaultModel: modelRefSchema.optional(),
    }),
  ),
})

const piEventSchema = z.union([
  z.object({ type: z.literal('session_model_changed'), model: wireModelSchema, thinkingLevel }),
  z.object({ type: z.string() }).passthrough().refine((event) => event.type !== 'session_model_changed'),
])

const sessionEventPayloadSchema = z.object({
  sessionId: z.string(),
  event: piEventSchema,
})

const sessionDeletedSchema = z.object({
  sessionId: z.string(),
  directory: z.string(),
})

export const wsResponseSchema = z.object({
  id: z.string(),
  ok: z.boolean(),
  result: z.unknown().optional(),
  error: z.string().optional(),
  errorCode: z.string().optional(),
})

const mcpServerViewSchema = z.object({
  name: z.string(),
  scope: z.enum(["user", "project"]),
  source: z.string(),
  transport: z.enum(["stdio", "http", "override"]),
  state: z.enum(["connected", "connecting", "idle", "disabled", "failed", "needs-auth"]),
  enabled: z.boolean(),
  globalEnabled: z.boolean().optional(),
  temporary: z.boolean().optional(),
  fingerprint: z.string(),
  target: z.string(),
  targetLabel: z.string().optional(),
  exposure: z.string().optional(),
  detail: z.string().optional(),
  tools: z.array(z.string()).optional(),
  effectiveFingerprint: z.string().optional(),
  grantedTools: z.array(z.string()).optional(),
  hasValueCommands: z.boolean().optional(),
})

const mcpStatusSchema = z.object({
  directory: z.string().nullable(),
  servers: z.array(mcpServerViewSchema),
  projectTrusted: z.boolean(),
  logPath: z.string().optional(),
  configErrors: z.array(z.object({
    scope: z.enum(["user", "project"]),
    path: z.string(),
    message: z.string(),
  })).optional(),
}) satisfies z.ZodType<McpStatusSnapshot>

const mcpMutationSchema = z.object({ status: mcpStatusSchema }) satisfies z.ZodType<McpMutationResult>

const mcpScopeConfigSchema = z.object({
  scope: z.enum(["user", "project"]),
  path: z.string(),
  directory: z.string().nullable(),
  exists: z.boolean(),
  raw: z.custom<WireJson>((value) => typeof value === "object" && value !== null),
}) satisfies z.ZodType<McpScopeConfigResult>

const mcpSignInSchema = z.object({
  started: z.boolean(),
  loginId: z.string().optional(),
}) satisfies z.ZodType<McpSignInResult>



const mcpServerLogSchema = z.object({ lines: z.array(z.string()) }) satisfies z.ZodType<McpServerLogResult>

const backgroundCommandLogIssueSchema = z.enum([
  "memory_limit",
  "command_limit",
  "session_limit",
  "write_failed",
  "expired",
  "pipe_timeout",
])

const backgroundCommandOutputPageSchema = z.object({
  startLine: z.number().int().min(0),
  endLine: z.number().int().min(0),
  totalLines: z.number().int().min(0),
  totalBytes: z.number().int().min(0),
  hasMoreBefore: z.boolean(),
  hasMoreAfter: z.boolean(),
  truncated: z.boolean(),
  unchanged: z.boolean(),
  issue: backgroundCommandLogIssueSchema.optional(),
  retainedEndLine: z.number().int().min(0).optional(),
}) satisfies z.ZodType<BackgroundCommandOutputPage>

const backgroundCommandSchema = z.object({
  id: z.string(),
  command: z.string(),
  status: z.enum(["running", "exited", "stopped", "failed"]),
  startedAt: z.number(),
  endedAt: z.number().optional(),
  exitCode: z.number().optional(),
  truncated: z.boolean(),
  directory: z.string().optional(),
}) satisfies z.ZodType<WireBackgroundCommand>

const sessionResourcesSchema = z.object({
  sessionId: z.string(),
  subagents: z.array(subagentSummarySchema),
  backgroundCommands: z.array(backgroundCommandSchema),
}) satisfies z.ZodType<SessionResourcesSnapshot>

const agentDefinitionSchema = z.object({
  source: z.string(),
  scope: z.enum(["builtin", "user", "project"]),
  file: z.string().nullable(),
  path: z.string().nullable().optional(),
  name: z.string(),
  description: z.string(),
  prompt: z.string(),
  model: z.string().optional(),
  thinking: thinkingLevel.optional(),
  tools: z.array(z.string()).optional(),
  maxTurns: z.number().optional(),
  readOnly: z.boolean().optional(),
  version: z.string().nullable(),
  effective: z.boolean(),
}) satisfies z.ZodType<AgentDefinition>

const agentDefinitionsSnapshotSchema = z.object({
  directory: z.string().nullable(),
  projectTrusted: z.boolean(),
  definitions: z.array(agentDefinitionSchema),
  diagnostics: z.array(z.object({
    source: z.string(),
    file: z.string(),
    name: z.string(),
    reason: z.string(),
  })),
}) satisfies z.ZodType<AgentDefinitionsSnapshot>

const hostDefaultModelSettingSchema = z.object({
  configured: z.boolean(),
  model: modelRefSchema.nullable(),
  thinkingLevel: thinkingLevel.nullable(),
}) satisfies z.ZodType<HostDefaultModelSetting>

const hostPiSettingsSchema = z.object({
  transport: z.enum(["auto", "sse", "websocket", "websocket-cached"]),
  steeringMode: z.enum(["one-at-a-time", "all"]),
  followUpMode: z.enum(["one-at-a-time", "all"]),
  compaction: z.object({
    enabled: z.boolean(),
    reserveTokens: z.number().int().min(0),
    keepRecentTokens: z.number().int().min(0),
  }),
  retry: z.object({
    enabled: z.boolean(),
    maxRetries: z.number().int().min(0),
  }),
  modelThinkingLevels: z.record(z.string(), thinkingLevel),
  shellPath: z.string().nullable(),
  npmCommand: z.array(z.string()).nullable(),
  codemodeEnabled: z.boolean(),
}) satisfies z.ZodType<HostPiSettings>

const catalogChangedSchema = z.object({
  scope: z.enum(["global", "project"]),
  directory: z.string().nullable(),
}) satisfies z.ZodType<CatalogChangedPush>





const basePush = { channel: z.enum(Object.values(WS_CHANNELS) as [string, ...string[]]) }

export const wsPushSchema = z.discriminatedUnion("channel", [
  z.object({ ...basePush, channel: z.literal(WS_CHANNELS.serverWelcome), data: serverWelcomeSchema }),
  z.object({ ...basePush, channel: z.literal(WS_CHANNELS.piEvent), data: sessionEventPayloadSchema }),
  z.object({ ...basePush, channel: z.literal(WS_CHANNELS.sessionState), data: sessionStateRecordSchema }),
  z.object({ ...basePush, channel: z.literal(WS_CHANNELS.sessionCreated), data: sessionSummarySchema }),
  z.object({ ...basePush, channel: z.literal(WS_CHANNELS.sessionDeleted), data: sessionDeletedSchema }),
  z.object({ ...basePush, channel: z.literal(WS_CHANNELS.sessionMetadataChanged), data: z.object({ sessionId: z.string(), directory: z.string(), metadata: z.record(z.string(), z.json()) }) }),
  z.object({ ...basePush, channel: z.literal(WS_CHANNELS.sessionLineageChanged), data: z.object({ sessionId: z.string(), directory: z.string(), lineage: sessionLineageSchema.nullable() }) }),
  z.object({ ...basePush, channel: z.literal(WS_CHANNELS.sessionDirectoryChanged), data: z.object({
    sessionId: z.string(),
    from: z.string(),
    to: z.string(),
    worktree: z.object({
      path: z.string(),
      branch: z.string(),
      name: z.string(),
      head: z.string(),
      projectDirectory: z.string(),
    }).optional(),
  }) }),
  z.object({ ...basePush, channel: z.literal(WS_CHANNELS.providerChanged), data: providerStatusReportSchema }),
  z.object({ ...basePush, channel: z.literal(WS_CHANNELS.providerLogin), data: providerLoginStateSchema }),
  z.object({ ...basePush, channel: z.literal(WS_CHANNELS.extensionUi), data: extUiRequestSchema }),
  z.object({ ...basePush, channel: z.literal(WS_CHANNELS.mcpStatus), data: z.object({ directory: z.string().nullable(), status: mcpStatusSchema }) }),
  z.object({ ...basePush, channel: z.literal(WS_CHANNELS.sessionResourcesChanged), data: z.object({ sessionId: z.string(), resources: sessionResourcesSchema }) }),
  z.object({ ...basePush, channel: z.literal(WS_CHANNELS.hostDefaultsChanged), data: hostDefaultModelSettingSchema.nullable() }),
  z.object({ ...basePush, channel: z.literal(WS_CHANNELS.hostPiSettingsChanged), data: hostPiSettingsSchema.nullable() }),
  z.object({ ...basePush, channel: z.literal(WS_CHANNELS.catalogChanged), data: catalogChangedSchema }),
  z.object({ ...basePush, channel: z.literal(WS_CHANNELS.sessionTodosChanged), data: sessionTodosChangedPushSchema }),
  z.object({ ...basePush, channel: z.literal(WS_CHANNELS.sessionPlanChanged), data: sessionPlanStateSchema }),
  z.object({ ...basePush, channel: z.literal(WS_CHANNELS.subsessionProposalsChanged), data: subsessionProposalsSchema }),
  z.object({ ...basePush, channel: z.literal(WS_CHANNELS.subsessionQueuedNotesChanged), data: subsessionQueuedNotesSnapshotSchema }),
  z.object({ ...basePush, channel: z.literal(WS_CHANNELS.visualizeStateChanged), data: visualizationStateRecordSchema }),
  z.object({ ...basePush, channel: z.literal(WS_CHANNELS.sessionWaitsChanged), data: sessionWaitsSnapshotSchema }),
])

export type ParsedServerFrame =
  | { kind: "response"; response: WsResponse }
  | { kind: "push"; push: WsPush }

export function parseServerFrame(raw: string): ParsedServerFrame | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  const response = wsResponseSchema.safeParse(parsed)
  if (response.success && !("channel" in (parsed as object))) {
    return { kind: "response", response: response.data as WsResponse }
  }
  const push = wsPushSchema.safeParse(parsed)
  if (!push.success) return null
  return { kind: "push", push: push.data as unknown as WsPush }
}

export function parseWelcome(value: unknown): ServerWelcome | null {
  const parsed = serverWelcomeSchema.safeParse(value)
  return parsed.success ? (parsed.data as ServerWelcome) : null
}

export function parseSessionSummary(value: unknown): SessionSummary | null {
  const parsed = sessionSummarySchema.safeParse(value)
  return parsed.success ? (parsed.data as SessionSummary) : null
}

export function parseSessionStateRecord(value: unknown): SessionStateRecord | null {
  const parsed = sessionStateRecordSchema.safeParse(value)
  return parsed.success ? (parsed.data as SessionStateRecord) : null
}

export function parseSessionEvent(value: unknown): SessionEventPayload | null {
  const parsed = sessionEventPayloadSchema.safeParse(value)
  return parsed.success ? (parsed.data as unknown as SessionEventPayload) : null
}

export function parseProviderLoginState(value: unknown): ProviderLoginState | null {
  const parsed = providerLoginStateSchema.safeParse(value)
  return parsed.success ? (parsed.data as ProviderLoginState) : null
}

export function parseExtUiRequest(value: unknown): ExtUiRequest | null {
  const parsed = extUiRequestSchema.safeParse(value)
  // SAFETY: the schema mirrors the ExtUiRequest contract variants and rejects every other shape.
  return parsed.success ? (parsed.data as ExtUiRequest) : null
}

export function parseProviderStatusReport(value: unknown): ProviderStatusReport | null {
  const parsed = providerStatusReportSchema.safeParse(value)
  return parsed.success ? (parsed.data as ProviderStatusReport) : null
}

const customEndpointModelSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  input: z.array(z.enum(["text", "image"])).optional(),
})

const customEndpointSchema = z.object({
  id: z.string(),
  name: z.string(),
  baseUrl: z.string(),
  api: z.enum(["openai-responses", "openai-completions", "anthropic-messages"]),
  hasApiKey: z.boolean(),
  models: z.array(customEndpointModelSchema),
})

const modelContextSettingsSchema = z.object({
  models: z.array(
    z.object({
      provider: z.string(),
      id: z.string(),
      contextWindow: z.number(),
      override: z.number().nullable(),
    }),
  ),
  fallbacks: z
    .array(
      z.object({
        provider: z.string(),
        id: z.string(),
        allowedFallbackModels: z.array(z.string()),
      }),
    )
    .default([]),
}) satisfies z.ZodType<ModelContextSettings>

const hostEnvironmentStatusSchema = z.object({
  stored: z.object({ agentDir: z.string().optional(), varNames: z.array(z.string()) }),
  restartRequired: z.boolean(),
  launchOverridden: z.array(z.string()),
  effectiveAgentDir: z.string(),
}) satisfies z.ZodType<HostEnvironmentStatus>

const hostEnvironmentUpdateResultSchema = z.union([
  z.object({ ok: z.literal(true), status: hostEnvironmentStatusSchema }),
  z.object({
    ok: z.literal(false),
    issues: z.array(
      z.object({
        field: z.enum(["agentDir", "var"]),
        code: z.enum(["notAbsolute", "notDirectory", "notFound", "invalidName", "reserved", "duplicate"]),
        index: z.number().optional(),
      }),
    ),
  }),
]) as z.ZodType<HostEnvironmentUpdateResult>

const cacheWarmingSettingSchema = z.object({
  mode: z.enum(["off", "streaming", "idle"]),
  configured: z.boolean(),
}) satisfies z.ZodType<CacheWarmingSetting>

const probeResultSchema = z.object({
  ok: z.boolean(),
  models: z.array(z.string()),
  error: z.string().optional(),
}) satisfies z.ZodType<CustomEndpointProbeResult>

const projectTrustSummarySchema = z.object({
  directory: z.string(),
  piResourceTrust: z.enum(["granted", "untrusted"]),
  trusted: z.boolean(),
  acknowledgedSkills: z.array(z.string()),
  pendingPiResources: z.array(z.string()),
  pendingAliasSkills: z.array(z.string()),
  deferred: z.boolean(),
}) satisfies z.ZodType<ProjectTrustSummary>



const wireTreeSchema = z.object({
  tree: z.array(z.object({
    id: z.string(),
    parentId: z.string().nullable(),
    entryType: z.string(),
    role: z.string().optional(),
    preview: z.string().optional(),
    timestamp: z.number().optional(),
    label: z.string().optional(),
    isLeaf: z.boolean(),
  })) satisfies z.ZodType<WireSessionTreeNode[]>,
  leafId: z.string().nullable(),
  safeForkEntryId: z.string().nullable().optional(),
})

const wireCommandSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  source: z.enum(["extension", "prompt", "skill", "builtin"]),
  argumentHint: z.string().optional(),
}) satisfies z.ZodType<WireSlashCommand>

const sessionsResult = z.object({
  sessions: z.array(sessionSummarySchema),
  errors: z.array(z.object({ directory: z.string(), error: z.string() })).optional(),
})

const messagesResult = z.object({
  summary: sessionSummarySchema,
  messages: z.array(z.object({ entryId: z.string() }).passthrough()),
  hasMore: z.boolean(),
  oldestEntryId: z.string().nullable(),
})

const providerStatusResult = z.object({ providers: providerStatusReportSchema.shape.providers })

export const METHOD_RESULT_SCHEMAS = {
  [WS_METHODS.sessionList]: sessionsResult,
  [WS_METHODS.sessionCreate]: z.object({ session: sessionSummarySchema }),
  [WS_METHODS.sessionGetMessages]: messagesResult,
  [WS_METHODS.sessionStateList]: z.object({ records: z.array(sessionStateRecordSchema), serverTime: z.number().optional() }),
  [WS_METHODS.sessionPrompt]: z.object({ accepted: z.literal(true) }),
  [WS_METHODS.sessionSteer]: z.object({
    accepted: z.literal(true),
    disposition: z.enum(["queued", "dropped"]),
  }),
  [WS_METHODS.sessionFollowUp]: z.object({ accepted: z.literal(true) }),
  [WS_METHODS.sessionClearQueue]: z.object({
    cleared: z.object({ steering: z.array(z.unknown()), followUp: z.array(z.unknown()) }),
  }),
  [WS_METHODS.sessionRemoveQueued]: z.object({
    removed: z.object({
      removed: z.unknown().nullable(),
      queue: sessionQueueStateSchema,
    }),
  }),
  [WS_METHODS.sessionAbort]: z.object({
    restoredQueue: z
      .object({ steering: z.array(z.unknown()), followUp: z.array(z.unknown()) })
      .optional(),
  }),
  [WS_METHODS.sessionRename]: z.object({ title: z.string() }),
  [WS_METHODS.sessionMove]: z.object({ sessionId: z.string(), from: z.string(), to: z.string() }),
  [WS_METHODS.sessionUpdateMetadata]: z.object({ metadata: z.record(z.string(), z.json()), conflict: z.boolean().optional() }),
  [WS_METHODS.sessionDelete]: z.object({ deleted: z.literal(true) }),
  [WS_METHODS.sessionPreviewDelete]: deletePreviewSchema,
  [WS_METHODS.sessionConfirmDelete]: deleteBatchResultSchema,
  [WS_METHODS.sessionDetachSubsessions]: z.object({ detachedIds: z.array(z.string()) }),
  [WS_METHODS.sessionRetryDeleteBatch]: deleteBatchResultSchema,
  [WS_METHODS.sessionCancelDeleteBatch]: deleteBatchResultSchema,
  [WS_METHODS.sessionDispose]: z.object({ disposed: z.literal(true) }),
  [WS_METHODS.sessionSetModel]: z.object({ model: wireModelSchema }),
  [WS_METHODS.sessionSetThinkingLevel]: z.object({ level: thinkingLevel }),
  [WS_METHODS.sessionCompact]: z.object({ compacted: z.literal(true) }),
  [WS_METHODS.sessionGetStats]: z.object({ stats: sessionStatsSchema }),
  [WS_METHODS.sessionContextBreakdown]: sessionContextBreakdownSchema,
  [WS_METHODS.sessionContextRequest]: sessionContextRequestSnapshotSchema,
  [WS_METHODS.sessionAcknowledgeCompletion]: z.object({ record: sessionStateRecordSchema }),
  [WS_METHODS.sessionReload]: z.object({ reloaded: z.literal(true) }),
  [WS_METHODS.sessionExtUiReply]: z.object({ ok: z.literal(true) }),
  [WS_METHODS.sessionRespondToTool]: z.object({ handled: z.boolean() }),
  [WS_METHODS.modelList]: z.object({ models: z.array(wireModelSchema) }),
  [WS_METHODS.modelRefresh]: z.object({ models: z.array(wireModelSchema), complete: z.boolean() }),
  [WS_METHODS.modelClampThinking]: z.object({ level: thinkingLevel }),
  [WS_METHODS.modelContextSettings]: modelContextSettingsSchema,
  [WS_METHODS.modelSetContextWindow]: modelContextSettingsSchema,
  [WS_METHODS.modelSetServerFallback]: z.object({ updated: z.literal(true) }),
  [WS_METHODS.providerStatus]: providerStatusResult,
  [WS_METHODS.providerLoginStart]: z.object({ login: providerLoginStateSchema }),
  [WS_METHODS.providerLoginReply]: z.object({ accepted: z.literal(true) }),
  [WS_METHODS.providerLoginCancel]: z.object({ cancelled: z.boolean() }),
  [WS_METHODS.providerLogout]: z.object({ loggedOut: z.literal(true) }),
  [WS_METHODS.customEndpointsList]: z.object({ endpoints: z.array(customEndpointSchema) }),
  [WS_METHODS.customEndpointsProbe]: z.object({ result: probeResultSchema }),
  [WS_METHODS.customEndpointsSave]: z.object({ endpoint: customEndpointSchema }),
  [WS_METHODS.customEndpointsRemove]: z.object({ removed: z.boolean() }),
  [WS_METHODS.hostEnvironmentStatus]: z.object({ status: hostEnvironmentStatusSchema }),
  [WS_METHODS.hostUpdateEnvironment]: z.object({ result: hostEnvironmentUpdateResultSchema }),
  [WS_METHODS.hostCacheWarmingGet]: cacheWarmingSettingSchema,
  [WS_METHODS.hostCacheWarmingSet]: cacheWarmingSettingSchema,
  [WS_METHODS.hostDefaultModelGet]: hostDefaultModelSettingSchema,
  [WS_METHODS.hostDefaultModelSet]: hostDefaultModelSettingSchema,
  [WS_METHODS.hostPiSettingsGet]: hostPiSettingsSchema,
  [WS_METHODS.hostPiSettingsSet]: hostPiSettingsSchema,
  [WS_METHODS.mcpStatus]: mcpStatusSchema,
  [WS_METHODS.mcpGetConfig]: mcpScopeConfigSchema,
  [WS_METHODS.mcpAddServer]: mcpMutationSchema,
  [WS_METHODS.mcpUpdateServer]: mcpMutationSchema,
  [WS_METHODS.mcpRemoveServer]: mcpMutationSchema,
  [WS_METHODS.mcpSetServerEnabled]: mcpStatusSchema,
  [WS_METHODS.mcpRevokeToolGrants]: mcpStatusSchema,
  [WS_METHODS.mcpReload]: mcpStatusSchema,
  [WS_METHODS.mcpSignIn]: mcpSignInSchema,
  [WS_METHODS.mcpSignOut]: z.object({ ok: z.literal(true) }),
  [WS_METHODS.mcpGetServerLog]: mcpServerLogSchema,
  [WS_METHODS.mcpTestServer]: mcpTestServerSchema,
  [WS_METHODS.projectTrustSummary]: projectTrustSummarySchema,
  [WS_METHODS.projectSetPiResourceTrust]: projectTrustSummarySchema,
  [WS_METHODS.projectSetAliasSkillTrust]: projectTrustSummarySchema,
  [WS_METHODS.projectAcknowledgeAliasSkills]: projectTrustSummarySchema,
  [WS_METHODS.projectDeferTrustReview]: projectTrustSummarySchema,
  [WS_METHODS.skillsList]: z.object({ skills: z.array(wireSkillSchema) }),
  [WS_METHODS.skillsListManaged]: skillSettingsSnapshotSchema,
  [WS_METHODS.skillsSetEnabled]: skillSettingsWithRefreshSchema,
  [WS_METHODS.skillsRead]: skillDocumentSchema,
  [WS_METHODS.skillsSave]: z.object({
    document: skillDocumentSchema,
    snapshot: skillSettingsSnapshotSchema,
    refresh: catalogRefreshSchema,
  }),
  [WS_METHODS.skillsRemove]: z.object({
    removed: z.literal(true),
    snapshot: skillSettingsSnapshotSchema,
    refresh: catalogRefreshSchema,
  }),
  [WS_METHODS.promptsList]: promptSettingsSnapshotSchema,
  [WS_METHODS.promptsRead]: promptDocumentSchema,
  [WS_METHODS.promptsSave]: z.object({
    document: promptDocumentSchema,
    snapshot: promptSettingsSnapshotSchema,
    refresh: catalogRefreshSchema,
  }),
  [WS_METHODS.promptsRemove]: z.object({
    removed: z.literal(true),
    snapshot: promptSettingsSnapshotSchema,
    refresh: catalogRefreshSchema,
  }),
  [WS_METHODS.agentsList]: agentDefinitionsSnapshotSchema,
  [WS_METHODS.agentsSave]: z.object({
    definition: agentDefinitionSchema,
    snapshot: agentDefinitionsSnapshotSchema,
  }),
  [WS_METHODS.agentsRemove]: z.object({
    removed: z.literal(true),
    snapshot: agentDefinitionsSnapshotSchema,
  }),
  [WS_METHODS.importScanSkills]: skillScanSchema,
  [WS_METHODS.importScanGithubSkills]: githubSkillScanSchema,
  [WS_METHODS.importCheckSkillUpdates]: skillUpdatesCheckSchema,
  [WS_METHODS.importUpdateSkillFromSource]: skillUpdateFromSourceSchema,
  [WS_METHODS.importScanMcp]: mcpScanSchema,
  [WS_METHODS.importRunMcp]: mcpImportRunSchema,
  [WS_METHODS.importRunSkills]: skillImportRunSchema,
  [WS_METHODS.packagesList]: wirePackagesSchema,
  [WS_METHODS.packagesSetEnabled]: wirePackagesSchema,
  [WS_METHODS.packagesSetResourceEnabled]: wirePackagesSchema,
  [WS_METHODS.packagesCheckUpdates]: packagesUpdateCheckResultSchema,
  [WS_METHODS.packagesInstall]: wirePackagesSchema,
  [WS_METHODS.packagesRemove]: wirePackagesSchema,
  [WS_METHODS.packagesUpdate]: wirePackagesSchema,
  [WS_METHODS.sessionGetTree]: wireTreeSchema,
  [WS_METHODS.sessionNavigateTree]: z.object({
    cancelled: z.boolean(),
    editorText: z.string().optional(),
  }),
  [WS_METHODS.sessionFork]: z.union([
    z.object({ session: sessionSummarySchema, cancelled: z.literal(false).optional() }),
    z.object({ session: z.null(), cancelled: z.literal(true) }),
  ]),
  [WS_METHODS.sessionGetCommands]: z.object({ commands: z.array(wireCommandSchema) }),
  [WS_METHODS.sessionResources]: sessionResourcesSchema,
  [WS_METHODS.subagentList]: z.object({ subagents: z.array(subagentSummarySchema) }),
  [WS_METHODS.subagentTranscript]: z.object({
    summary: subagentSummarySchema,
    messages: z.array(z.object({ entryId: z.string() }).passthrough()),
  }),
  [WS_METHODS.subagentReadTarget]: z.object({
    messages: z.array(z.object({ entryId: z.string() }).passthrough()),
    targetEntryId: z.string(),
    hasMoreBefore: z.boolean(),
    hasMoreAfter: z.boolean(),
    title: z.string().optional(),
    agentRole: z.string().optional(),
  }),
  [WS_METHODS.subagentStop]: z.object({ stopped: z.boolean() }),
  [WS_METHODS.subagentResult]: subagentExecutionResultSchema,
  [WS_METHODS.subagentResume]: z.object({ execution: subagentExecutionRefSchema }),
  [WS_METHODS.subagentPromote]: z.object({ session: sessionSummarySchema }),
  [WS_METHODS.backgroundCommandOutput]: z.object({
    command: backgroundCommandSchema,
    output: z.string(),
    page: backgroundCommandOutputPageSchema.optional(),
  }) satisfies z.ZodType<BackgroundCommandOutputResult>,
  [WS_METHODS.backgroundCommandStop]: z.object({ stopped: z.boolean() }),
  [WS_METHODS.sessionTodosGet]: sessionTodosSnapshotSchema,
  [WS_METHODS.sessionPlanGet]: sessionPlanStateSchema,
  [WS_METHODS.sessionPlanSetMode]: sessionPlanStateSchema,
  [WS_METHODS.sessionPlanReview]: sessionPlanStateSchema,
  [WS_METHODS.sessionPlanReviewStop]: sessionPlanStateSchema,
  [WS_METHODS.sessionPlanApprove]: planApproveResultSchema,
  [WS_METHODS.subsessionListProposals]: z.object({ proposals: z.array(subsessionProposalSchema) }),
  [WS_METHODS.subsessionStartProposal]: z.object({ session: sessionSummarySchema }),
  [WS_METHODS.subsessionDismissProposal]: z.object({ dismissed: z.literal(true) }),
  [WS_METHODS.subsessionListQueuedNotes]: subsessionQueuedNotesSnapshotSchema,
  [WS_METHODS.visualizeListStates]: z.object({ states: z.array(visualizationStateRecordSchema) }),
  [WS_METHODS.visualizeSetState]: z.object({ state: visualizationStateRecordSchema }),
  [WS_METHODS.subsessionTakeOver]: z.object({
    detached: z.literal(true),
    parentSessionId: z.string().nullable(),
  }),
  [WS_METHODS.leadSetEnabled]: z.object({ active: z.boolean() }),
  [WS_METHODS.leadReadBrief]: z.object({
    text: z.string(),
    chars: z.number(),
    strands: z.array(z.string()),
  }),
  [WS_METHODS.leadDismissSuggestion]: z.object({ dismissed: z.literal(true) }),
  [WS_METHODS.leadHandOverSession]: z.object({ handedOver: z.literal(true) }),
  [WS_METHODS.subsessionResumeWake]: z.object({
    resumed: z.literal(true),
    snapshot: subsessionQueuedNotesSnapshotSchema,
  }),
  [WS_METHODS.sessionListWaits]: sessionWaitsSnapshotSchema,
  [WS_METHODS.sessionStopWait]: sessionWaitsSnapshotSchema,
} satisfies Record<WsMethodName, z.ZodType>

export function parseMethodResult<Method extends WsMethodName>(
  method: Method,
  value: unknown,
): WsResult<Method> {
  return METHOD_RESULT_SCHEMAS[method].parse(value) as WsResult<Method>
}
