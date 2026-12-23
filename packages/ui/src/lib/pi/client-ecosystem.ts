import type {
  ExtUiResponse,
  McpMutationResult,
  McpScope,
  McpScopeConfigResult,
  McpServerLogResult,
  McpSignInResult,
  McpImportRunResult,
  McpScanResult,
  McpStatusSnapshot,
  McpTestServerResult,
  PackagesCatalogResult,
  PackagesUpdateCheckResult,
  PiResourceTrust,
  ProjectTrustSummary,
  PromptDocument,
  PromptRemoveInput,
  PromptSaveInput,
  PromptSettingsSnapshot,
  SkillDocument,
  SkillImportRunResult,
  SkillScanResult,
  SkillRemoveInput,
  SkillSaveInput,
  SkillSetEnabledInput,
  SkillSettingsSnapshot,
  SkillUpdateFromSourceInput,
  SkillUpdateFromSourceResult,
  SkillUpdatesCheckResult,
  GithubSkillScanResult,
  WireJson,
  WireSessionTreeNode,
  WireSkillEntry,
  WireSlashCommand,
  WsParams,
  WsResult,
} from "@pialo/contracts"
import { WS_METHODS } from "@pialo/contracts"

import { runtimeFs } from "@/lib/runtime-fs"
import { systemPiClock } from "@/lib/timing/pi-timers"
import { getRuntimeApiBaseUrl } from "@/lib/runtime-switch"
import { isPiImageRef } from "./image-url"
import type { Model, PermissionRequest, FormRequest, Provider } from "./model"
import { projectPiTranscript, projectWireModel } from "./projection"
import type { PiWsClient } from "./ws-client"

export interface PiClientCompatHost {
  connect: () => PiWsClient
  subscribeStatus: (listener: (status: string) => void) => () => void
}

export interface PiClientCompat {
  listPendingPermissions: (...args: unknown[]) => Promise<PermissionRequest[]>
  listPendingForms: (...args: unknown[]) => Promise<FormRequest[]>
  replyToPermission: (...args: unknown[]) => Promise<boolean>
  replyToForm: (...args: unknown[]) => Promise<boolean>
  cancelForm: (...args: unknown[]) => Promise<boolean>
  stageRevert: (...args: unknown[]) => Promise<void>
  commitRevert: (...args: unknown[]) => Promise<void>
  clearRevert: (...args: unknown[]) => Promise<void>
  applySendSelection: (...args: unknown[]) => Promise<void>
  releaseLocation: (...args: unknown[]) => Promise<void>
  listProjects: () => Promise<[]>
  getVcs: () => Promise<undefined>
  getFilesystemHome: () => Promise<string | null>
  getFilesystemHomeInfo: () => Promise<never>
  clearProviderCatalogRequests: () => void
  listCommands: () => Promise<[]>
  getConfig: () => Promise<Record<string, never>>
  checkHealth: () => Promise<boolean>
  getLocation: (directory?: string | null) => Promise<{ directory: string; project: { id: string; directory: string; worktree?: string; canonical?: string } }>
  getDirectory: () => string | undefined
  setDirectory: (directory: string | null | undefined) => void
  getBaseUrl: () => string
  getCurrentProject: () => null
  isPiImageUrl: (value: string) => boolean
  errorCodeOf: (error: unknown) => string | undefined
  captureSessionCleanup: () => Promise<(sessionId: string) => Promise<void>>
  learnMessagePageShellsSupport: () => void
  setSessionPermissions: (...args: unknown[]) => Promise<void>
  getIntegrationPolicies: (...args: unknown[]) => Promise<[]>
  fetchPermission: (...args: unknown[]) => Promise<{ state: "ok" | "resolved" | "unknown" }>
  addSessionNote: (...args: unknown[]) => Promise<void>
  backgroundSessionWork: (...args: unknown[]) => Promise<void>
  generateSessionText: (...args: unknown[]) => Promise<string>
  getSessionTurnDiff: (...args: unknown[]) => Promise<Array<{ file: string; patch: string; status: string; additions: number; deletions: number }>>
  initializeGit: (...args: unknown[]) => Promise<never>
  listRunningImageJobs: (...args: unknown[]) => Promise<null>
  resumeWithSyntheticInput: (...args: unknown[]) => Promise<void>
  setResponseStyleInstruction: (...args: unknown[]) => void
  watchFile: (...args: unknown[]) => Promise<void>
  writeHeapSnapshot: (...args: unknown[]) => void
  writeHostTempFiles: () => Promise<Array<{ filename: string; path: string } | { filename: string; error: Error }>>
}

export function createPiClientCompat(host: PiClientCompatHost): PiClientCompat {
  return {
    listPendingPermissions: async () => [],
    listPendingForms: async () => [],
    replyToPermission: async () => true,
    replyToForm: async () => true,
    cancelForm: async () => true,
    stageRevert: async () => {
      throw new Error("Message revert is not available with the Pi host.")
    },
    commitRevert: async () => {},
    clearRevert: async () => {},
    applySendSelection: async () => {},
    releaseLocation: async () => {},
    listProjects: async () => [],
    getVcs: async () => undefined,
    getFilesystemHome: async () => null,
    getFilesystemHomeInfo: async () => {
      throw new Error("Filesystem home details are not available without a directory.")
    },
    clearProviderCatalogRequests: () => {},
    listCommands: async () => [],
    getConfig: async () => ({}),
    checkHealth: async () => {
      const client = host.connect()
      if (client.getStatus() === "open") return true
      if (client.getStatus() !== "connecting") return false
      return new Promise<boolean>((resolve) => {
        let settled = false
        let timer: unknown = null
        const finish = (healthy: boolean) => {
          if (settled) return
          settled = true
          unsubscribe()
          if (timer !== null) systemPiClock.clearTimeout(timer)
          resolve(healthy)
        }
        const unsubscribe = host.subscribeStatus((status) => {
          if (status === "open") finish(true)
          else if (status === "closed") finish(false)
        })
        timer = systemPiClock.setTimeout(() => finish(false), 4_000)
      })
    },
    getLocation: async (directory?: string | null) => {
      const target = directory ?? runtimeFs.getDirectory() ?? ""
      return { directory: target, project: { id: target, directory: target, worktree: target } }
    },
    getDirectory: () => runtimeFs.getDirectory(),
    setDirectory: (directory) => runtimeFs.setDirectory(directory),
    getBaseUrl: () => getRuntimeApiBaseUrl(),
    getCurrentProject: () => null,
    isPiImageUrl: (value) => isPiImageRef(value),
    errorCodeOf: (error) => (error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : undefined),
    captureSessionCleanup: async () => async () => {},
    learnMessagePageShellsSupport: () => {},
    setSessionPermissions: async () => {},
    getIntegrationPolicies: async () => [],
    fetchPermission: async () => ({ state: "unknown" }),
    addSessionNote: async () => {},
    backgroundSessionWork: async () => {},
    generateSessionText: async () => {
      throw new Error("Text generation is not available with the Pi host.")
    },
    getSessionTurnDiff: async () => [],
    initializeGit: async () => {
      throw new Error("Git initialization stays on the Pialo server.")
    },
    listRunningImageJobs: async () => null,
    resumeWithSyntheticInput: async () => {},
    setResponseStyleInstruction: () => {},
    watchFile: async () => {},
    writeHeapSnapshot: () => {},
    writeHostTempFiles: async () => [],
  }
}

export async function extUiReply(client: PiWsClient, response: ExtUiResponse): Promise<void> {
  await client.request(WS_METHODS.sessionExtUiReply, response)
}

function directoryParams(directory: string | null | undefined): { directory?: string } {
  return directory === undefined || directory === null ? {} : { directory }
}

function normalizeMutation<Value extends { directory?: string | null }>(input: Value): Omit<Value, "directory"> & { directory?: string } {
  const { directory, ...rest } = input
  return directory === undefined || directory === null ? rest : { ...rest, directory }
}

export async function mcpStatus(client: PiWsClient, directory?: string | null): Promise<McpStatusSnapshot> {
  return client.request(WS_METHODS.mcpStatus, directoryParams(directory))
}

export async function mcpGetConfig(client: PiWsClient, scope: McpScope, directory?: string | null): Promise<McpScopeConfigResult> {
  return client.request(WS_METHODS.mcpGetConfig, { scope, ...directoryParams(directory) })
}

export async function mcpAddServer(
  client: PiWsClient,
  input: { scope: McpScope; directory?: string | null; name: string; config: WireJson; expectedFingerprint?: string },
): Promise<McpMutationResult> {
  return client.request(WS_METHODS.mcpAddServer, normalizeMutation(input))
}

export async function mcpUpdateServer(
  client: PiWsClient,
  input: { scope: McpScope; directory?: string | null; name: string; config: WireJson; expectedFingerprint?: string },
): Promise<McpMutationResult> {
  return client.request(WS_METHODS.mcpUpdateServer, normalizeMutation(input))
}

export async function mcpRemoveServer(
  client: PiWsClient,
  input: { scope: McpScope; directory?: string | null; name: string; expectedFingerprint?: string },
): Promise<McpMutationResult> {
  return client.request(WS_METHODS.mcpRemoveServer, normalizeMutation(input))
}

export type McpServerScope = "global" | "project"

export async function mcpSetServerEnabled(
  client: PiWsClient,
  directory: string | null | undefined,
  name: string,
  enabled: boolean,
  scope?: McpServerScope,
  temporary?: boolean,
): Promise<McpStatusSnapshot> {
  const target = scope === undefined
    ? directoryParams(directory)
    : scope === 'project'
      ? { scope, ...directoryParams(directory) }
      : { scope }
  const params: WsParams<typeof WS_METHODS.mcpSetServerEnabled> = {
    ...target,
    name,
    enabled,
  }
  if (temporary !== undefined) params.temporary = temporary
  return client.request(WS_METHODS.mcpSetServerEnabled, params)
}

export async function mcpRevokeToolGrants(
  client: PiWsClient,
  directory: string,
  name: string,
): Promise<McpStatusSnapshot> {
  return client.request(WS_METHODS.mcpRevokeToolGrants, { directory, name })
}

export async function mcpReload(client: PiWsClient, directory?: string | null): Promise<McpStatusSnapshot> {
  return client.request(WS_METHODS.mcpReload, directoryParams(directory))
}

export async function mcpSignIn(
  client: PiWsClient,
  directory: string | null | undefined,
  name: string,
): Promise<McpSignInResult> {
  return client.request(WS_METHODS.mcpSignIn, { ...directoryParams(directory), name })
}

export async function mcpSignOut(
  client: PiWsClient,
  directory: string | null | undefined,
  name: string,
): Promise<void> {
  await client.request(WS_METHODS.mcpSignOut, { ...directoryParams(directory), name })
}

export async function scanMcp(client: PiWsClient, directory?: string | null): Promise<McpScanResult> {
  return client.request(WS_METHODS.importScanMcp, directoryParams(directory))
}

export async function runMcpImport(
  client: PiWsClient,
  input: { scanId: string; candidateIds: string[]; scope: "user" | "project"; directory?: string | null },
): Promise<McpImportRunResult> {
  return client.request(WS_METHODS.importRunMcp, normalizeMutation(input))
}

export async function mcpTestServer(
  client: PiWsClient,
  input: {
    scope: McpScope
    directory?: string | null
    name: string
    expectedFingerprint: string
  },
): Promise<McpTestServerResult> {
  return client.request(WS_METHODS.mcpTestServer, normalizeMutation(input))
}

export async function mcpGetServerLog(client: PiWsClient, name: string): Promise<McpServerLogResult> {
  return client.request(WS_METHODS.mcpGetServerLog, { name })
}

export async function respondToTool(
  client: PiWsClient,
  params: { sessionId: string; toolCallId: string; response: Record<string, WireJson> },
): Promise<boolean> {
  const result = await client.request(WS_METHODS.sessionRespondToTool, params)
  return result.handled
}



export async function projectTrustSummary(client: PiWsClient, directory: string): Promise<ProjectTrustSummary> {
  return client.request(WS_METHODS.projectTrustSummary, { directory })
}

export async function setPiResourceTrust(client: PiWsClient, directory: string, trust: PiResourceTrust): Promise<ProjectTrustSummary> {
  return client.request(WS_METHODS.projectSetPiResourceTrust, { directory, trust })
}

export async function setAliasSkillTrust(client: PiWsClient, directory: string, trusted: boolean): Promise<ProjectTrustSummary> {
  return client.request(WS_METHODS.projectSetAliasSkillTrust, { directory, trusted })
}

export async function acknowledgeAliasSkills(client: PiWsClient, directory: string, names: string[]): Promise<ProjectTrustSummary> {
  return client.request(WS_METHODS.projectAcknowledgeAliasSkills, { directory, names })
}

export async function deferTrustReview(client: PiWsClient, directory: string): Promise<ProjectTrustSummary> {
  return client.request(WS_METHODS.projectDeferTrustReview, { directory })
}

export async function listSkills(client: PiWsClient, directory?: string | null): Promise<WireSkillEntry[]> {
  return (await client.request(WS_METHODS.skillsList, directoryParams(directory))).skills
}

export async function listManagedSkills(client: PiWsClient, directory?: string | null): Promise<SkillSettingsSnapshot> {
  return client.request(WS_METHODS.skillsListManaged, directoryParams(directory))
}

export async function setSkillEnabled(client: PiWsClient, input: SkillSetEnabledInput): Promise<SkillSettingsSnapshot> {
  return client.request(WS_METHODS.skillsSetEnabled, normalizeMutation(input))
}

export async function readSkill(client: PiWsClient, input: { id: string; directory?: string | null }): Promise<SkillDocument> {
  return client.request(WS_METHODS.skillsRead, normalizeMutation(input))
}

export async function saveSkill(
  client: PiWsClient,
  input: SkillSaveInput,
): Promise<{ document: SkillDocument; snapshot: SkillSettingsSnapshot; refresh: import("@pialo/contracts").CatalogRefreshResult }> {
  return client.request(WS_METHODS.skillsSave, input)
}

export async function removeSkill(
  client: PiWsClient,
  input: SkillRemoveInput,
): Promise<{ removed: true; snapshot: SkillSettingsSnapshot; refresh: import("@pialo/contracts").CatalogRefreshResult }> {
  return client.request(WS_METHODS.skillsRemove, normalizeMutation(input))
}

export async function listPrompts(client: PiWsClient, directory?: string | null): Promise<PromptSettingsSnapshot> {
  return client.request(WS_METHODS.promptsList, directoryParams(directory))
}

export async function readPrompt(
  client: PiWsClient,
  input: { id: string; directory?: string | null },
): Promise<PromptDocument> {
  return client.request(WS_METHODS.promptsRead, normalizeMutation(input))
}

export async function savePrompt(
  client: PiWsClient,
  input: PromptSaveInput,
): Promise<{ document: PromptDocument; snapshot: PromptSettingsSnapshot; refresh: import("@pialo/contracts").CatalogRefreshResult }> {
  return client.request(WS_METHODS.promptsSave, input)
}

export async function removePrompt(
  client: PiWsClient,
  input: PromptRemoveInput,
): Promise<{ removed: true; snapshot: PromptSettingsSnapshot; refresh: import("@pialo/contracts").CatalogRefreshResult }> {
  return client.request(WS_METHODS.promptsRemove, normalizeMutation(input))
}

export async function scanSkills(client: PiWsClient, directory?: string | null): Promise<SkillScanResult> {
  return client.request(WS_METHODS.importScanSkills, directoryParams(directory))
}

export async function runSkillImport(
  client: PiWsClient,
  input: { scanId: string; candidateIds: string[]; scope: "user" | "project"; directory?: string | null },
): Promise<SkillImportRunResult> {
  return client.request(WS_METHODS.importRunSkills, normalizeMutation(input))
}

export async function scanGithubSkills(
  client: PiWsClient,
  input: { source: string; directory?: string | null },
): Promise<GithubSkillScanResult> {
  return client.request(WS_METHODS.importScanGithubSkills, normalizeMutation(input))
}

export async function checkSkillUpdates(
  client: PiWsClient,
  directory?: string | null,
): Promise<SkillUpdatesCheckResult> {
  return client.request(WS_METHODS.importCheckSkillUpdates, directoryParams(directory))
}

export async function updateSkillFromSource(
  client: PiWsClient,
  input: SkillUpdateFromSourceInput,
): Promise<SkillUpdateFromSourceResult> {
  return client.request(WS_METHODS.importUpdateSkillFromSource, normalizeMutation(input))
}

export async function listPackages(client: PiWsClient, directory?: string | null): Promise<PackagesCatalogResult> {
  return client.request(WS_METHODS.packagesList, directoryParams(directory))
}

export async function setPackageEnabled(
  client: PiWsClient,
  source: string,
  enabled: boolean,
  directory?: string | null,
): Promise<PackagesCatalogResult> {
  return client.request(WS_METHODS.packagesSetEnabled, { source, enabled, ...directoryParams(directory) })
}

export async function setResourceEnabled(
  client: PiWsClient,
  input: { id: string; scope: "user" | "project"; directory?: string | null; enabled: boolean },
): Promise<PackagesCatalogResult> {
  return client.request(WS_METHODS.packagesSetResourceEnabled, normalizeMutation(input))
}

export async function checkPackageUpdates(
  client: PiWsClient,
  input: { directory?: string | null; force?: boolean },
): Promise<PackagesUpdateCheckResult> {
  return client.request(WS_METHODS.packagesCheckUpdates, normalizeMutation(input))
}

export async function installPackage(client: PiWsClient, scope: "user" | "project", directory: string | null | undefined, source: string): Promise<PackagesCatalogResult> {
  return client.request(WS_METHODS.packagesInstall, { scope, ...directoryParams(directory), source })
}

export async function removePackage(client: PiWsClient, scope: "user" | "project", directory: string | null | undefined, source: string): Promise<PackagesCatalogResult> {
  return client.request(WS_METHODS.packagesRemove, { scope, ...directoryParams(directory), source })
}

export async function updatePackage(client: PiWsClient, scope: "user" | "project", directory: string | null | undefined, source: string): Promise<PackagesCatalogResult> {
  return client.request(WS_METHODS.packagesUpdate, { scope, ...directoryParams(directory), source })
}

export async function getSessionTree(client: PiWsClient, sessionId: string, directory?: string | null): Promise<{ tree: WireSessionTreeNode[]; leafId: string | null; safeForkEntryId?: string | null }> {
  return client.request(WS_METHODS.sessionGetTree, { sessionId, ...directoryParams(directory) })
}

export async function navigateSessionTree(
  client: PiWsClient,
  input: { sessionId: string; targetId: string; summarize?: boolean; customInstructions?: string; expectedLeafId?: string | null },
): Promise<{ cancelled: boolean; editorText?: string }> {
  return client.request(WS_METHODS.sessionNavigateTree, input)
}

export class ForkCancelledError extends Error {
  constructor() {
    super("An extension cancelled the fork")
    this.name = "ForkCancelledError"
  }
}

export interface ForkPiSessionInput {
  entryId: string
  directory?: string | null
  title?: string
}

export async function forkPiSession(
  client: PiWsClient,
  sessionId: string,
  input: ForkPiSessionInput,
): Promise<WsResult<typeof WS_METHODS.sessionFork>> {
  const params: WsParams<typeof WS_METHODS.sessionFork> = { sessionId, entryId: input.entryId }
  if (input.directory != null) params.directory = input.directory
  if (input.title !== undefined) params.title = input.title
  return client.request(WS_METHODS.sessionFork, params)
}

export async function listSessionCommands(client: PiWsClient, directory: string, sessionId?: string): Promise<WireSlashCommand[]> {
  return (await client.request(WS_METHODS.sessionGetCommands, { directory, ...(sessionId === undefined ? {} : { sessionId }) })).commands
}


export interface ProviderCatalog {
  providers: Provider[]
  models: Model[]
  default?: import("./model").ModelRef
}

export interface ProviderCatalogLoader {
  get: (force: unknown) => Promise<ProviderCatalog>
  clear: () => void
}

export function createProviderCatalogLoader(host: PiClientCompatHost): ProviderCatalogLoader {
  let catalog: ProviderCatalog = { providers: [], models: [] }
  let loadedAt = 0
  return {
    get: async (force) => {
      if (force !== true && catalog.models.length > 0 && Date.now() - loadedAt < 30_000) return catalog
      const client = host.connect()
      const [models, providers, endpoints] = await Promise.all([
        client.request(WS_METHODS.modelList, {}),
        client.request(WS_METHODS.providerStatus, {}),
        client.request(WS_METHODS.customEndpointsList, {}).catch(() => ({ endpoints: [] })),
      ])
      const projectedModels = models.models.map(projectWireModel)
      const customIds = new Set(endpoints.endpoints.map((endpoint) => endpoint.id))
      const providerModels = new Map<string, Model[]>()
      for (const model of projectedModels) {
        const list = providerModels.get(model.providerID)
        if (list) list.push(model)
        else providerModels.set(model.providerID, [model])
      }
      const projectedProviders: Provider[] = providers.providers.map((provider) => ({
        id: provider.id,
        name: provider.name,
        package: provider.id,
        models: providerModels.get(provider.id) ?? [],
        configured: provider.configured,
        noteKey: customIds.has(provider.id) ? "custom" : undefined,
      }))
      catalog = { providers: projectedProviders, models: projectedModels }
      loadedAt = Date.now()
      return catalog
    },
    clear: () => {
      catalog = { providers: [], models: [] }
      loadedAt = 0
    },
  }
}


export async function sessionResources(client: PiWsClient, sessionId: string): Promise<import("@pialo/contracts").SessionResourcesSnapshot> {
  return client.request(WS_METHODS.sessionResources, { sessionId })
}

export async function listSubagents(client: PiWsClient, sessionId: string): Promise<import("@pialo/contracts").WireSubagentSummary[]> {
  return (await client.request(WS_METHODS.subagentList, { sessionId })).subagents
}

export async function subagentTranscript(
  client: PiWsClient,
  sessionId: string,
  childSessionId: string,
): Promise<{ summary: import("@pialo/contracts").WireSubagentSummary; messages: import("@pialo/contracts").TranscriptMessage[] }> {
  return client.request(WS_METHODS.subagentTranscript, { sessionId, childSessionId }) as Promise<{
    summary: import("@pialo/contracts").WireSubagentSummary;
    messages: import("@pialo/contracts").TranscriptMessage[];
  }>
}

export async function readSubagentTarget(
  client: PiWsClient,
  input: { ownerSessionId: string; ownerDirectory: string; childSessionId: string; entryId: string },
): Promise<import("@pialo/contracts").SubagentTargetWindow> {
  return client.request(WS_METHODS.subagentReadTarget, input)
}

export async function stopSubagent(
  client: PiWsClient,
  sessionId: string,
  childSessionId: string,
  executionId?: string,
): Promise<boolean> {
  const params: { sessionId: string; childSessionId: string; executionId?: string } = { sessionId, childSessionId };
  if (executionId !== undefined) params.executionId = executionId;
  return (await client.request(WS_METHODS.subagentStop, params)).stopped
}

export async function backgroundCommandOutput(
  client: PiWsClient,
  sessionId: string,
  commandId: string,
  options?: import("@pialo/contracts").BackgroundCommandOutputOptions,
): Promise<import("@pialo/contracts").BackgroundCommandOutputResult> {
  const params: { sessionId: string; commandId: string } & import("@pialo/contracts").BackgroundCommandOutputOptions = {
    sessionId,
    commandId,
  }
  if (options?.beforeLine !== undefined) params.beforeLine = options.beforeLine
  if (options?.fromLine !== undefined) params.fromLine = options.fromLine
  if (options?.limit !== undefined) params.limit = options.limit
  if (options?.maxBytes !== undefined) params.maxBytes = options.maxBytes
  if (options?.ifTotalBytesChanged !== undefined) params.ifTotalBytesChanged = options.ifTotalBytesChanged
  return client.request(WS_METHODS.backgroundCommandOutput, params)
}

export async function stopBackgroundCommand(client: PiWsClient, sessionId: string, commandId: string): Promise<boolean> {
  return (await client.request(WS_METHODS.backgroundCommandStop, { sessionId, commandId })).stopped
}


export interface SessionMessagePageHost {
  getSessionDirectory: (id: string) => string | undefined
  rememberSummary: (summary: import("@pialo/contracts").SessionSummary) => void
}

export async function getSessionMessagePage(
  client: PiWsClient,
  host: SessionMessagePageHost,
  id: string,
  options?: { limit?: number; cursor?: string },
  directory?: string | null,
): Promise<{ items: Array<{ info: import("./model").Message; parts: import("./model").Part[] }>; cursor: { previous?: string; next?: string } }> {
  const target = directory ?? host.getSessionDirectory(id)
  if (!target) throw new Error(`Unknown session: ${id}`)
  const params: { directory: string; sessionId: string; beforeEntryId?: string; limit?: number } = {
    directory: target,
    sessionId: id,
  }
  if (options?.cursor) params.beforeEntryId = options.cursor
  if (options?.limit !== undefined) params.limit = options.limit
  const result = await client.request(WS_METHODS.sessionGetMessages, params)
  host.rememberSummary(result.summary)
  const needsInput = result.summary.state?.needsInput
  const waitingToolCallId = needsInput?.kind === "tool-response" ? needsInput.toolCallId : undefined
  const records = projectPiTranscript(result.messages as Parameters<typeof projectPiTranscript>[0], id, waitingToolCallId)
  const cursor: { previous?: string; next?: string } = {}
  if (result.hasMore && result.oldestEntryId) cursor.next = result.oldestEntryId
  return { items: records.map((record) => ({ info: record.info, parts: record.parts })), cursor }
}
