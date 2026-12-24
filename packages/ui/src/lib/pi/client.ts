import type {
  ExtUiResponse,
  HostDefaultModelSetting,
  HostDefaultModelUpdate,
  HostPiSettings,
  HostPiSettingsUpdate,
  ModelRef as WireModelRef,
  PromptDocument,
  PromptRemoveInput,
  PromptSaveInput,
  PromptSettingsSnapshot,
  QueueLane,
  RemovedQueuedMessage,
  SessionQueueContent,
  SessionSummary,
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
  ThinkingLevel,
  WireJson,
  WireModel,
  WsPush,
} from "@pialo/contracts"
import { WS_METHODS, type VisualizationStateRecord, type WsParams } from "@pialo/contracts"

import { runtimeFs } from "@/lib/runtime-fs"
import type { DirectoryAvailability, PiHealthProbe, PiSessionStatusSnapshot } from "./client-types"
import { getRuntimeKey } from "@/lib/runtime-switch"
import type {
  PlanApproveResult,
  SessionContextBreakdown,
  SessionContextBreakdownScope,
  SessionContextRequestScope,
  SessionContextRequestSnapshot,
  SessionPlanApproveParams,
  SessionPlanReviewParams,
  SessionPlanReviewStopParams,
  SessionPlanState,
  SessionStats,
  SessionTodoScope,
  SessionTodosChangedPush,
  SessionTodosSnapshot,
} from "@pialo/contracts"
import type {
  Command,
  FormRequest,
  PermissionRequest,
  McpServerStatus,
  Message,
  Metadata,
  Model,
  ModelRef,
  ModelSelection,
  Part,
  Project,
  Provider,
  Session,
  SessionStatus,
  Vcs,
} from "./model"
import { projectSessionSummary } from "./projection"
import { SessionSummaryCache } from "./session-summary-cache"
import { createSessionTodosClient } from "./client-session-todos"
import { createPlanClient } from "./client-plan"
import { createVisualizationClient, type VisualizationStateWriteInput } from "./client-visualize"
import { PiWsClient, type PiConnectionStatus } from "./ws-client"

export type { PiConnectionStatus } from "./ws-client"

import {
  acknowledgeAliasSkills,
  backgroundCommandOutput,
  createPiClientCompat,
  createProviderCatalogLoader,
  extUiReply,
  ForkCancelledError,
  forkPiSession,
  type ForkPiSessionInput,
  listSubagents,
  getSessionMessagePage,
  getSessionTree,
  installPackage,
  listPackages,
  listSessionCommands,
  listManagedSkills,
  listPrompts,
  runSkillImport,
  scanSkills,
  scanGithubSkills,
  checkSkillUpdates,
  updateSkillFromSource,
  listSkills,
  readPrompt,
  readSkill,
  removePrompt,
  removeSkill,
  savePrompt,
  saveSkill,
  setSkillEnabled,
  navigateSessionTree,
  projectTrustSummary,
  deferTrustReview,
  removePackage,
  setAliasSkillTrust,
  setPackageEnabled,
  setResourceEnabled,
  checkPackageUpdates,
  setPiResourceTrust,
  sessionResources,
  stopBackgroundCommand,
  stopSubagent,
  subagentTranscript,
  readSubagentTarget,
  updatePackage,
  mcpAddServer,
  mcpGetConfig,
  mcpGetServerLog,
  mcpReload,
  mcpTestServer,
  runMcpImport,
  scanMcp,
  mcpRemoveServer,
  mcpRevokeToolGrants,
  mcpSetServerEnabled,
  mcpSignIn,
  mcpSignOut,
  mcpStatus,
  mcpUpdateServer,
  respondToTool,
  type PiClientCompat,
} from "./client-ecosystem"
import { applyPiModel, sendPiCommand, sendPiMessage, type PiSendCommandParams, type PiSendMessageParams } from "./client-send"
import { dismissSubsessionProposal, listSubsessionProposals, piSettingsGet, piSettingsSet, startSubsessionProposal } from "./host-api"

export type MessagePage = {
  items: Array<{ info: Message; parts: Part[] }>
  cursor: { previous?: string; next?: string }
}

export type SessionPage = {
  sessions: Session[]
  cursor: { previous?: string; next?: string }
}

export type SessionListOptions = {
  directory?: string | null
  global?: boolean
  limit?: number
  order?: "asc" | "desc"
  search?: string
  cursor?: string
  parentID?: string | null
}

export type ProviderCatalog = {
  providers: Provider[]
  models: Model[]
  default?: ModelRef
}

const SESSION_REFRESH_LIMIT = 500

const modelRefOf = (selection: ModelSelection | undefined): WireModelRef | undefined =>
  selection ? { provider: selection.providerID, id: selection.id } : undefined

export class PiClient {
  private client: PiWsClient | null = null
  private epoch = { runtimeKey: getRuntimeKey(), generation: 0 }
  private readonly sessionCache = new SessionSummaryCache()
  private readonly catalogLoader = createProviderCatalogLoader(this)
  private pushListeners = new Set<(push: WsPush) => void>()
  private statusListeners = new Set<(status: PiConnectionStatus) => void>()
  private readonly compat = createPiClientCompat(this)
  private readonly sessionTodos = createSessionTodosClient(this)
  private readonly plan = createPlanClient(this)
  private readonly visualizations = createVisualizationClient(this)

  connect(): PiWsClient {
    if (this.client) return this.client
    const client = new PiWsClient({
      onPush: (push) => {
        this.sessionCache.ingest(push)
        for (const listener of this.pushListeners) listener(push)
      },
      onStatus: (status) => {
        for (const listener of this.statusListeners) listener(status)
      },
      onHostChanged: () => {
        this.sessionCache.clear()
        this.catalogLoader.clear()
        this.epoch = { runtimeKey: getRuntimeKey(), generation: this.epoch.generation + 1 }
      },
    })
    this.client = client
    return client
  }

  getSessionTodos(scope: SessionTodoScope): Promise<SessionTodosSnapshot> { return this.sessionTodos.getSessionTodos(scope) }

  subscribeSessionTodosChanged(listener: (payload: SessionTodosChangedPush) => void): () => void { return this.sessionTodos.subscribeSessionTodosChanged(listener) }

  subscribeSessionDeleted(listener: (sessionId: string) => void): () => void { return this.sessionTodos.subscribeSessionDeleted(listener) }

  planGet(input: WsParams<typeof WS_METHODS.sessionPlanGet>): Promise<SessionPlanState> { return this.plan.planGet(input) }

  planSetMode(input: WsParams<typeof WS_METHODS.sessionPlanSetMode>): Promise<SessionPlanState> { return this.plan.planSetMode(input) }

  planReview(input: SessionPlanReviewParams): Promise<SessionPlanState> { return this.plan.planReview(input) }

  planReviewStop(input: SessionPlanReviewStopParams): Promise<SessionPlanState> { return this.plan.planReviewStop(input) }

  planApprove(input: SessionPlanApproveParams): Promise<PlanApproveResult> { return this.plan.planApprove(input) }

  subscribePlanChanged(listener: (state: SessionPlanState) => void): () => void { return this.plan.subscribePlanChanged(listener) }

  listVisualizationStates(sessionId: string): Promise<VisualizationStateRecord[]> { return this.visualizations.listVisualizationStates(sessionId) }

  setVisualizationState(input: VisualizationStateWriteInput): Promise<VisualizationStateRecord> { return this.visualizations.setVisualizationState(input) }

  subscribeVisualizeStateChanged(listener: (record: VisualizationStateRecord) => void): () => void { return this.visualizations.subscribeVisualizeStateChanged(listener) }

  subscribePushes(listener: (push: WsPush) => void): () => void {
    this.pushListeners.add(listener)
    return () => this.pushListeners.delete(listener)
  }

  subscribeStatus(listener: (status: PiConnectionStatus) => void): () => void {
    this.statusListeners.add(listener)
    return () => this.statusListeners.delete(listener)
  }

  connection(): PiWsClient {
    return this.connect()
  }

  getSdkClient(): { runtimeKey: string; generation: number } {
    return this.epoch
  }

  getDirectory(): string | undefined { return this.compat.getDirectory() }

  setDirectory(directory: string | null | undefined): void { this.compat.setDirectory(directory) }

  async reconnectToRuntimeBaseUrl(): Promise<boolean> {
    this.client?.close()
    this.client = null
    this.connect().connect()
    this.epoch = { runtimeKey: getRuntimeKey(), generation: this.epoch.generation + 1 }
    return true
  }

  checkHealth(): Promise<boolean> { return this.compat.checkHealth() }

  async probeHealth(options?: { waitMs?: number }): Promise<PiHealthProbe> {
    const healthy = await this.checkHealth()
    if (healthy) return "healthy"
    void options
    return "unreachable"
  }

  async getDirectoryAvailability(directory: string): Promise<DirectoryAvailability> {
    return runtimeFs.getDirectoryAvailability(directory)
  }

  async getDirectoryRealPaths(paths: string[]): Promise<Map<string, string>> {
    return runtimeFs.getDirectoryRealPaths(paths)
  }

  async getConfig(_directory?: string | null): Promise<Record<string, never>> {
    return {}
  }

  async getDefaultModelSetting(): Promise<HostDefaultModelSetting> {
    return this.connect().request(WS_METHODS.hostDefaultModelGet, {})
  }

  async setDefaultModelSetting(update: HostDefaultModelUpdate): Promise<HostDefaultModelSetting> {
    return this.connect().request(WS_METHODS.hostDefaultModelSet, update)
  }

  getPiSettings(): Promise<HostPiSettings> { return piSettingsGet(this) }
  setPiSettings(update: HostPiSettingsUpdate): Promise<HostPiSettings> { return piSettingsSet(this, update) }

  clearConfigCache(): void {
    this.catalogLoader.clear()
  }



  async getProvidersForConfig(directoryOrForce: string | null | boolean = false, options?: { fresh?: boolean }): Promise<ProviderCatalog> {
    return this.catalogLoader.get(directoryOrForce === true || options?.fresh === true)
  }

  async listSessionsPage(options: SessionListOptions = {}): Promise<SessionPage> {
    const client = this.connect()
    const directory = options.global ? undefined : options.directory ?? runtimeFs.getDirectory()
    const result = await client.request(
      WS_METHODS.sessionList,
      directory === undefined ? {} : { directory },
    )
    const sessions = result.sessions.map((summary) => {
      this.sessionCache.remember(summary)
      return projectSessionSummary(summary)
    })
    // The Pi host returns the whole directory listing in one response, sorted by
    // recency; the cursor stays empty and the caller's loop ends after this page.
    const limit = options.limit ?? sessions.length
    return { sessions: sessions.slice(0, limit), cursor: {} }
  }

  async listSessions(directory?: string | null): Promise<Session[]> { return (await this.listSessionsPage({ directory })).sessions }

  async getSession(id: string, directory?: string | null, ..._args: unknown[]): Promise<Session> {
    const known = this.sessionCache.projected(id)
    if (known && (directory === undefined || directory === null || known.directory === directory)) {
      return known
    }
    const target = directory ?? runtimeFs.getDirectory()
    if (target) {
      const result = await this.connect().request(WS_METHODS.sessionList, { directory: target })
      const summary = result.sessions.find((entry) => entry.sessionId === id)
      if (summary) {
        this.sessionCache.remember(summary)
        return projectSessionSummary(summary)
      }
    }
    const global = await this.connect().request(WS_METHODS.sessionList, {})
    const summary = global.sessions.find((entry) => entry.sessionId === id)
    if (!summary) throw new Error(`Unknown session: ${id}`)
    this.sessionCache.remember(summary)
    return projectSessionSummary(summary)
  }

  getSessionUnscoped(id: string): Promise<Session> { return this.getSession(id) }

  async createSession(
    params?: { id?: string; title?: string; model?: ModelSelection; metadata?: Metadata; planMode?: boolean },
    directory?: string | null,
  ): Promise<Session> {
    const target = directory ?? runtimeFs.getDirectory()
    if (!target) throw new Error("A directory is required to create a chat")
    const request: Parameters<PiClient["createSessionRequest"]>[0] = { directory: target }
    if (params?.id) request.id = params.id
    const model = modelRefOf(params?.model)
    if (model) request.model = model
    if (params?.planMode === true) request.planMode = true
    const result = await this.createSessionRequest(request)
    this.sessionCache.remember(result)
    if (params?.title) {
      await this.renameSession(result.sessionId, params.title, target).catch(() => undefined)
    }
    return projectSessionSummary(result)
  }

  private async createSessionRequest(input: { id?: string; directory: string; model?: WireModelRef; planMode?: boolean }): Promise<SessionSummary> {
    const result = await this.connect().request(WS_METHODS.sessionCreate, input)
    return result.session
  }

  async deleteSession(id: string, directory?: string | null): Promise<boolean> {
    const target = directory ?? this.sessionCache.directoryOf(id)
    if (!target) return false
    await this.connect().request(WS_METHODS.sessionDelete, { directory: target, sessionId: id })
    this.sessionCache.remove(id)
    return true
  }

  async renameSession(id: string, title: string, directory?: string | null): Promise<void> {
    const target = directory ?? this.sessionCache.directoryOf(id)
    if (!target) throw new Error(`Unknown session: ${id}`)
    await this.connect().request(WS_METHODS.sessionRename, { directory: target, sessionId: id, title })
  }

  async updateSessionMetadata(id: string, patch: Metadata, directory?: string | null): Promise<Metadata> {
    const target = directory ?? this.sessionCache.directoryOf(id)
    const params: WsParams<typeof WS_METHODS.sessionUpdateMetadata> = { sessionId: id, patch }
    if (target) params.directory = target
    const result = await this.connect().request(WS_METHODS.sessionUpdateMetadata, params)
    this.sessionCache.patchMetadata(id, result.metadata)
    return result.metadata
  }

  async updateSessionMetadataIfCurrent(id: string, patch: Metadata, expectedMetadata: Metadata, directory?: string | null): Promise<{ metadata: Metadata; conflict: boolean }> {
    const target = directory ?? this.sessionCache.directoryOf(id)
    const params: WsParams<typeof WS_METHODS.sessionUpdateMetadata> = { sessionId: id, patch, expectedMetadata }
    if (target) params.directory = target
    const result = await this.connect().request(WS_METHODS.sessionUpdateMetadata, params)
    this.sessionCache.patchMetadata(id, result.metadata)
    return { metadata: result.metadata, conflict: result.conflict === true }
  }

  getSessionMessages(
    id: string,
    options?: { limit?: number; cursor?: string; order?: "asc" | "desc"; partShells?: boolean },
    directory?: string | null,
  ): Promise<MessagePage> {
    return getSessionMessagePage(this.connect(), { getSessionDirectory: (sessionId: string) => this.sessionCache.directoryOf(sessionId), rememberSummary: (summary: SessionSummary) => this.sessionCache.remember(summary) }, id, options, directory)
  }

  async getSessionMessage(id: string, messageID: string, directory?: string | null): Promise<{ info: Message; parts: Part[] }> {
    const page = await this.getSessionMessages(id, { limit: SESSION_REFRESH_LIMIT }, directory)
    const found = page.items.find((item) => item.info.id === messageID)
    if (!found) throw new Error(`Unknown message: ${messageID}`)
    return found
  }

  async getToolContentMessage(id: string, messageID: string, directory: string): Promise<{ info: Message; parts: Part[] }> {
    return this.getSessionMessage(id, messageID, directory)
  }

  async getActiveSessionStatuses(directory?: string | null): Promise<Record<string, SessionStatus> | null> {
    try {
      const result = await this.connect().request(
        WS_METHODS.sessionStateList,
        directory === undefined || directory === null ? {} : { directory },
      )
      const statuses: Record<string, SessionStatus> = {}
      for (const record of result.records) {
        const current = record.state.completion
        statuses[record.sessionId] = current?.outcome === "failed"
          ? { type: "retry", attempt: 1, message: current.outcome, next: record.lastActivityAt }
          : record.state.execution === "running"
            ? { type: "busy" }
            : { type: "idle" }
      }
      return statuses
    } catch {
      return null
    }
  }

  async getHostSessionStatusSnapshot(): Promise<PiSessionStatusSnapshot | null> {
    try {
      const result = await this.connect().request(WS_METHODS.sessionStateList, {})
      const sessions: PiSessionStatusSnapshot["sessions"] = {}
      for (const record of result.records) {
        const entry: PiSessionStatusSnapshot["sessions"][string] = {
          status: record.state.execution === "running" ? "busy" : "idle",
          lastUpdateAt: record.lastActivityAt,
        }
        if (result.serverTime !== undefined && record.turnStartedAt !== undefined) {
          entry.turnStartedAt = record.turnStartedAt
        }
        sessions[record.sessionId] = entry
      }
      return { serverTime: result.serverTime ?? Date.now(), sessions }
    } catch {
      return null
    }
  }

  async sendMessage(params: PiSendMessageParams): Promise<string> {
    return sendPiMessage(this.connect(), this.epoch.generation, () => this.epoch.generation, params)
  }

  async sendCommand(params: PiSendCommandParams): Promise<string> {
    return sendPiCommand(this.connect(), this.epoch.generation, () => this.epoch.generation, params)
  }

  async shellSession(..._args: unknown[]): Promise<never> {
    throw new Error("Shell mode is not available with the Pi host.")
  }

  async abortSession(id: string, directory?: string | null): Promise<SessionQueueContent | undefined> {
    const result = await this.connect().request(WS_METHODS.sessionAbort, {
      sessionId: id,
      restoreQueue: true,
    })
    void directory
    return result.restoredQueue
  }

  async removeQueued(
    id: string,
    kind: QueueLane,
    index: number,
    expected: { queueRevision?: number; expectedText?: string; submitted?: boolean } = {},
  ): Promise<RemovedQueuedMessage> {
    const params: WsParams<typeof WS_METHODS.sessionRemoveQueued> = { sessionId: id, kind, index }
    if (expected.queueRevision !== undefined) params.queueRevision = expected.queueRevision
    if (expected.expectedText !== undefined) params.expectedText = expected.expectedText
    if (expected.submitted !== undefined) params.submitted = expected.submitted
    return (await this.connect().request(WS_METHODS.sessionRemoveQueued, params)).removed
  }

  async clearSessionQueue(id: string, requireTextOnly = false): Promise<SessionQueueContent> {
    const params: { sessionId: string; requireTextOnly?: boolean } = { sessionId: id }
    if (requireTextOnly) params.requireTextOnly = true
    return (await this.connect().request(WS_METHODS.sessionClearQueue, params)).cleared
  }

  async compactSession(id: string, _directory?: string | null, instructions?: string): Promise<void> {
    const params: { sessionId: string; instructions?: string } = { sessionId: id }
    if (instructions !== undefined) params.instructions = instructions
    await this.connect().request(WS_METHODS.sessionCompact, params)
  }

  async switchSessionModel(id: string, model: ModelSelection, _directory?: string | null): Promise<WireModel> {
    return applyPiModel(this.connect(), id, model)
  }

  async setSessionThinkingLevel(id: string, level: ThinkingLevel): Promise<void> {
    await this.connect().request(WS_METHODS.sessionSetThinkingLevel, { sessionId: id, level })
  }

  async acknowledgeCompletion(sessionId: string, completionId: string): Promise<void> {
    await this.connect().request(WS_METHODS.sessionAcknowledgeCompletion, {
      sessionId,
      completionId,
    })
  }

  async getStats(sessionId: string, directory?: string | null): Promise<SessionStats> {
    const params: WsParams<"session.getStats"> = { sessionId }
    if (directory) params.directory = directory
    return (await this.connect().request(WS_METHODS.sessionGetStats, params)).stats
  }

  async getSessionContextBreakdown(scope: SessionContextBreakdownScope): Promise<SessionContextBreakdown> {
    return this.connect().request(WS_METHODS.sessionContextBreakdown, scope)
  }

  async getSessionContextRequest(scope: SessionContextRequestScope): Promise<SessionContextRequestSnapshot> {
    return this.connect().request(WS_METHODS.sessionContextRequest, scope)
  }

  listProjects(): Promise<Project[]> { return this.compat.listProjects() }

  async listCommands(..._args: unknown[]): Promise<Command[]> { return [] }

  clearProviderCatalogRequests(): void {}

  async getFilesystemHome(): Promise<string | null> { return runtimeFs.getFilesystemHome() }

  async getFilesystemHomeInfo(): Promise<Awaited<ReturnType<typeof runtimeFs.getFilesystemHomeInfo>>> {
    return runtimeFs.getFilesystemHomeInfo()
  }

  getLocation(directory?: string | null): Promise<{ directory: string; project: { id: string; directory: string; worktree?: string; canonical?: string } }> { return this.compat.getLocation(directory) }

  getVcs(..._args: unknown[]): Promise<Vcs | undefined> { return this.compat.getVcs() }

  async extUiReply(response: ExtUiResponse): Promise<void> {
    await extUiReply(this.connect(), response)
  }

  async respondToTool(
    sessionId: string,
    toolCallId: string,
    response: Record<string, WireJson>,
  ): Promise<boolean> {
    return respondToTool(this.connect(), { sessionId, toolCallId, response })
  }

  listSubsessionProposals(parentSessionId: string): Promise<import("@pialo/contracts").SubsessionProposal[]> {
    return listSubsessionProposals(this, parentSessionId)
  }

  startSubsessionProposal(parentSessionId: string, proposalId: string): Promise<import("@pialo/contracts").SessionSummary> {
    return startSubsessionProposal(this, parentSessionId, proposalId)
  }

  async dismissSubsessionProposal(parentSessionId: string, proposalId: string): Promise<void> {
    await dismissSubsessionProposal(this, parentSessionId, proposalId)
  }

  listPendingPermissions(...args: unknown[]): Promise<PermissionRequest[]> { return this.compat.listPendingPermissions(...args) }
  listPendingForms(...args: unknown[]): Promise<FormRequest[]> { return this.compat.listPendingForms(...args) }
  replyToPermission(...args: unknown[]): Promise<boolean> { return this.compat.replyToPermission(...args) }
  replyToForm(...args: unknown[]): Promise<boolean> { return this.compat.replyToForm(...args) }
  cancelForm(...args: unknown[]): Promise<boolean> { return this.compat.cancelForm(...args) }
  stageRevert(...args: unknown[]): Promise<void> { return this.compat.stageRevert(...args) }
  commitRevert(...args: unknown[]): Promise<void> { return this.compat.commitRevert(...args) }
  clearRevert(...args: unknown[]): Promise<void> { return this.compat.clearRevert(...args) }
  async forkSession(sessionId: string, input: { entryId?: string; before?: string; directory?: string | null; title?: string } = {}): Promise<Session> {
    const entryId = input.entryId ?? input.before
    if (entryId === undefined) throw new Error("Forking needs a session entry.")
    const forkInput: ForkPiSessionInput = { entryId }
    if (input.directory !== undefined) forkInput.directory = input.directory
    if (input.title !== undefined) forkInput.title = input.title
    const result = await forkPiSession(this.connect(), sessionId, forkInput)
    if (result.cancelled) throw new ForkCancelledError()
    this.sessionCache.remember(result.session)
    return projectSessionSummary(result.session)
  }

  async projectTrustSummary(directory: string) {
    return projectTrustSummary(this.connect(), directory)
  }

  async setPiResourceTrust(directory: string, trust: "granted" | "untrusted") {
    return setPiResourceTrust(this.connect(), directory, trust)
  }

  async setAliasSkillTrust(directory: string, trusted: boolean) {
    return setAliasSkillTrust(this.connect(), directory, trusted)
  }

  async acknowledgeAliasSkills(directory: string, names: string[]) {
    return acknowledgeAliasSkills(this.connect(), directory, names)
  }

  async deferTrustReview(directory: string) {
    return deferTrustReview(this.connect(), directory)
  }

  async listSkills(directory?: string | null) {
    return listSkills(this.connect(), directory)
  }

  async listManagedSkills(directory?: string | null): Promise<SkillSettingsSnapshot> {
    return listManagedSkills(this.connect(), directory)
  }

  async scanSkills(directory?: string | null): Promise<SkillScanResult> {
    return scanSkills(this.connect(), directory)
  }

  async runSkillImport(input: { scanId: string; candidateIds: string[]; scope: 'user' | 'project'; directory?: string | null }): Promise<SkillImportRunResult> {
    return runSkillImport(this.connect(), input)
  }

  async scanGithubSkills(input: { source: string; directory?: string | null }): Promise<GithubSkillScanResult> {
    return scanGithubSkills(this.connect(), input)
  }

  async checkSkillUpdates(directory?: string | null): Promise<SkillUpdatesCheckResult> {
    return checkSkillUpdates(this.connect(), directory)
  }

  async updateSkillFromSource(input: SkillUpdateFromSourceInput): Promise<SkillUpdateFromSourceResult> {
    return updateSkillFromSource(this.connect(), input)
  }

  async setSkillEnabled(input: SkillSetEnabledInput): Promise<SkillSettingsSnapshot> {
    return setSkillEnabled(this.connect(), input)
  }

  async readSkill(input: { id: string; directory?: string | null }): Promise<SkillDocument> {
    return readSkill(this.connect(), input)
  }

  async saveSkill(input: SkillSaveInput) {
    return saveSkill(this.connect(), input)
  }

  async removeSkill(input: SkillRemoveInput) {
    return removeSkill(this.connect(), input)
  }

  async listPrompts(directory?: string | null): Promise<PromptSettingsSnapshot> {
    return listPrompts(this.connect(), directory)
  }

  async readPrompt(input: { id: string; directory?: string | null }): Promise<PromptDocument> {
    return readPrompt(this.connect(), input)
  }

  async savePrompt(input: PromptSaveInput) {
    return savePrompt(this.connect(), input)
  }

  async removePrompt(input: PromptRemoveInput) {
    return removePrompt(this.connect(), input)
  }

  async listPackages(directory?: string | null) { return listPackages(this.connect(), directory) }

  async setPackageEnabled(source: string, enabled: boolean, directory?: string | null) { return setPackageEnabled(this.connect(), source, enabled, directory) }
  async setResourceEnabled(input: { id: string; scope: 'user' | 'project'; directory?: string | null; enabled: boolean }) { return setResourceEnabled(this.connect(), input) }
  async checkPackageUpdates(input: { directory?: string | null; force?: boolean }) { return checkPackageUpdates(this.connect(), input) }

  async installPackage(scope: "user" | "project", directory: string | null | undefined, source: string) { return installPackage(this.connect(), scope, directory, source) }
  async removePackage(scope: "user" | "project", directory: string | null | undefined, source: string) { return removePackage(this.connect(), scope, directory, source) }
  async updatePackage(scope: "user" | "project", directory: string | null | undefined, source: string) { return updatePackage(this.connect(), scope, directory, source) }

  async getSessionTree(sessionId: string, directory?: string | null) {
    return getSessionTree(this.connect(), sessionId, directory)
  }

  async navigateSessionTree(input: { sessionId: string; targetId: string; summarize?: boolean; customInstructions?: string; expectedLeafId?: string | null }) {
    return navigateSessionTree(this.connect(), input)
  }

  async listSessionCommands(directory: string, sessionId?: string) {
    return listSessionCommands(this.connect(), directory, sessionId)
  }

  sessionResources(sessionId: string) { return sessionResources(this.connect(), sessionId) }
  listSubagents(sessionId: string) { return listSubagents(this.connect(), sessionId) }
  subagentTranscript(sessionId: string, childSessionId: string) { return subagentTranscript(this.connect(), sessionId, childSessionId) }
  readSubagentTarget(input: { ownerSessionId: string; ownerDirectory: string; childSessionId: string; entryId: string }) { return readSubagentTarget(this.connect(), input) }
  stopSubagent(sessionId: string, childSessionId: string, executionId?: string): Promise<boolean>
  stopSubagent(input: {
    sessionID: string
    childSessionID: string
    executionId?: string
    directory?: string | null
    description?: string
  }): Promise<boolean>
  stopSubagent(
    sessionIdOrInput: string | { sessionID: string; childSessionID: string; executionId?: string },
    childSessionId?: string,
    executionId?: string,
  ): Promise<boolean> {
    if (typeof sessionIdOrInput === 'string') {
      return stopSubagent(this.connect(), sessionIdOrInput, childSessionId ?? '', executionId)
    }
    return stopSubagent(this.connect(), sessionIdOrInput.sessionID, sessionIdOrInput.childSessionID, sessionIdOrInput.executionId).catch((error) => {
      console.error('[client] stop subagent failed', error)
      return false
    })
  }
  backgroundCommandOutput(sessionId: string, commandId: string, options?: import("@pialo/contracts").BackgroundCommandOutputOptions) { return backgroundCommandOutput(this.connect(), sessionId, commandId, options) }
  stopBackgroundCommand(sessionId: string, commandId: string) { return stopBackgroundCommand(this.connect(), sessionId, commandId) }
  async moveSession(sessionId: string, directory: string, sourceDirectory?: string | null): Promise<{ sessionId: string; from: string; to: string }> {
    const params: WsParams<typeof WS_METHODS.sessionMove> = { sessionId, directory }
    if (sourceDirectory) params.sourceDirectory = sourceDirectory
    return this.connect().request(WS_METHODS.sessionMove, params)
  }
  applySendSelection(...args: unknown[]): Promise<void> { return this.compat.applySendSelection(...args) }
  releaseLocation(...args: unknown[]): Promise<void> { return this.compat.releaseLocation(...args) }
  captureSessionCleanup(..._args: unknown[]): Promise<(sessionId: string) => Promise<void>> { return this.compat.captureSessionCleanup() }
  learnMessagePageShellsSupport(): void { this.compat.learnMessagePageShellsSupport() }
  setSessionPermissions(...args: unknown[]): Promise<void> { return this.compat.setSessionPermissions(...args) }
  async listLocalDirectory(...args: Parameters<typeof runtimeFs.listLocalDirectory>): ReturnType<typeof runtimeFs.listLocalDirectory> {
    return runtimeFs.listLocalDirectory(...args)
  }
  async searchFiles(...args: Parameters<typeof runtimeFs.searchFiles>): ReturnType<typeof runtimeFs.searchFiles> {
    return runtimeFs.searchFiles(...args)
  }
  async createDirectory(...args: Parameters<typeof runtimeFs.createDirectory>): ReturnType<typeof runtimeFs.createDirectory> {
    return runtimeFs.createDirectory(...args)
  }
  async cloneRepository(...args: Parameters<typeof runtimeFs.cloneRepository>): ReturnType<typeof runtimeFs.cloneRepository> {
    return runtimeFs.cloneRepository(...args)
  }
  getBaseUrl(): string { return this.compat.getBaseUrl() }

  getScopedSdkClient(_directory?: string | null): {
    runtimeKey: string
    generation: number
    credential: {
      activate: (input: unknown) => Promise<void>
      update: (input: unknown) => Promise<void>
      remove: (input: unknown) => Promise<void>
    }
  } {
    return {
      ...this.getSdkClient(),
      credential: {
        activate: async () => {},
        update: async () => {},
        remove: async () => {},
      },
    }
  }

  getCurrentProject(..._args: unknown[]): null { return this.compat.getCurrentProject() }

  getLocationAvailability(directory: string): Promise<DirectoryAvailability> {
    return this.getDirectoryAvailability(directory)
  }

  getIntegrationPolicies(...args: unknown[]): Promise<[]> { return this.compat.getIntegrationPolicies(...args) }

  async mcpStatus(directory?: string | null) {
    return mcpStatus(this.connect(), directory)
  }

  async mcpGetConfig(scope: "user" | "project", directory?: string | null) {
    return mcpGetConfig(this.connect(), scope, directory)
  }

  async mcpAddServer(input: Parameters<typeof mcpAddServer>[1]) {
    return mcpAddServer(this.connect(), input)
  }

  async mcpUpdateServer(input: Parameters<typeof mcpUpdateServer>[1]) {
    return mcpUpdateServer(this.connect(), input)
  }

  async mcpRemoveServer(input: Parameters<typeof mcpRemoveServer>[1]) {
    return mcpRemoveServer(this.connect(), input)
  }

  async mcpSetServerEnabled(
    directory: string | null | undefined,
    name: string,
    enabled: boolean,
    scope?: 'global' | 'project',
    temporary?: boolean,
  ) {
    return mcpSetServerEnabled(this.connect(), directory, name, enabled, scope, temporary)
  }

  async mcpRevokeToolGrants(directory: string, name: string) {
    return mcpRevokeToolGrants(this.connect(), directory, name)
  }

  async mcpReload(directory?: string | null) {
    return mcpReload(this.connect(), directory)
  }

  async mcpSignIn(directory: string | null | undefined, name: string) {
    return mcpSignIn(this.connect(), directory, name)
  }

  async mcpSignOut(directory: string | null | undefined, name: string) {
    return mcpSignOut(this.connect(), directory, name)
  }

  async mcpGetServerLog(name: string) {
    return mcpGetServerLog(this.connect(), name)
  }

  async mcpTestServer(input: { scope: 'user' | 'project'; directory?: string | null; name: string; expectedFingerprint: string }) { return mcpTestServer(this.connect(), input) }

  async scanMcp(directory?: string | null) {
    return scanMcp(this.connect(), directory)
  }

  async runMcpImport(input: { scanId: string; candidateIds: string[]; scope: 'user' | 'project'; directory?: string | null }) {
    return runMcpImport(this.connect(), input)
  }

  async listMcpServers(..._args: unknown[]): Promise<McpServerStatus[]> {
    return []
  }

  async connectMcpServer(..._args: unknown[]): Promise<void> {}
  async disconnectMcpServer(..._args: unknown[]): Promise<void> {}
  fetchPermission(...args: unknown[]): Promise<{ state: "ok" | "resolved" | "unknown" }> { return this.compat.fetchPermission(...args) }
  addSessionNote(...args: unknown[]): Promise<void> { return this.compat.addSessionNote(...args) }
  backgroundSessionWork(...args: unknown[]): Promise<void> { return this.compat.backgroundSessionWork(...args) }
  generateSessionText(...args: unknown[]): Promise<string> { return this.compat.generateSessionText(...args) }
  getSessionTurnDiff(...args: unknown[]): ReturnType<PiClientCompat["getSessionTurnDiff"]> { return this.compat.getSessionTurnDiff(...args) }
  initializeGit(...args: unknown[]): Promise<never> { return this.compat.initializeGit(...args) }
  listRunningImageJobs(...args: unknown[]): Promise<null> { return this.compat.listRunningImageJobs(...args) }
  async listRunningShells(directory?: string | null, ..._args: unknown[]): Promise<{
    directory: string
    shells: Array<{ id: string; sessionID: string; command: string; file: string; startedAt: number }>
  }> {
    return { directory: directory ?? "", shells: [] }
  }
  async readShellOutput(..._args: unknown[]): Promise<{ output: string; cursor: number; size: number; truncated: boolean; skipped?: boolean }> {
    return { output: "", cursor: 0, size: 0, truncated: false }
  }
  resumeWithSyntheticInput(...args: unknown[]): Promise<void> { return this.compat.resumeWithSyntheticInput(...args) }
  setResponseStyleInstruction(...args: unknown[]): void { this.compat.setResponseStyleInstruction(...args) }
  async stopBackgroundShells(..._args: unknown[]): Promise<void> {}
  watchFile(...args: unknown[]): Promise<void> { return this.compat.watchFile(...args) }
  writeHeapSnapshot(...args: unknown[]): void { this.compat.writeHeapSnapshot(...args) }
  writeHostTempFiles(
    _directory: string | null | undefined,
    _files: Array<{ filename: string; bytes: Uint8Array }>,
  ): ReturnType<PiClientCompat["writeHostTempFiles"]> {
    return this.compat.writeHostTempFiles()
  }

  isPiImageUrl(value: string): boolean { return this.compat.isPiImageUrl(value) }
  errorCodeOf(error: unknown): string | undefined { return this.compat.errorCodeOf(error) }
}


export const piClient = new PiClient()
export {
  isPiNotFound,
  normalizePiError,
  PiApiError,
} from "./client-types"
export type {
  DirectoryAvailability,
  PiHealthProbe,
  PendingInboxMessage,
  PiSessionStatusSnapshot,
  SkillMentions,
  SyntheticContextInput,
} from "./client-types"
export type { ProjectFileSearchHit } from "@/lib/runtime-fs"
