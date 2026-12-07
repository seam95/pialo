import { describe, expect, test, beforeEach, afterEach, mock } from "bun:test"
import type { PermissionRequest } from "@/types/permission"
import type { WorktreeMetadata } from "@/types/worktree"
import type { FormRequest } from "@/lib/pi/model"
import type { InputState } from "./input-store"

const transportErrors = await import("@/lib/relay/transport-error")

// Records the client calls the actions make. The actions talk to
// `piClient` only: the host's own SDK never reaches this layer.
const replyCalls: Array<{ method: string; params: Record<string, unknown> }> = []
const registeredSessionDirectories: Array<{ sessionID: string; directory: string }> = []
let formReplyError: unknown | null = null
const selectionApplyError: unknown | null = null
const selectionApplyGate: (() => Promise<void>) | null = null
const formReplyGate: (() => void) | null = () => {}
let formCancelError: unknown | null = null
let permissionReplyError: unknown | null = null
const sessionMessageRecords = new Map<string, Array<{ info: Message; parts: Part[] }>>()
// The single-message read; null answers not-found.
const sessionMessageRead: ((sessionID: string, messageID: string) => { info: Message; parts: Part[] } | Promise<{ info: Message; parts: Part[] }>) | null = () => { throw new Error("not configured") }
// Optional cursor pages for getSessionMessages: the request's cursor selects
// the page by index, so a paged lookup can be pinned without the flat records.
let cursorMessagePages: Array<{ items: Array<{ info: Message; parts: Part[] }>; cursor: { next?: string } }> | null = null
const sessionRecords = new Map<string, Session>()
// Records the server returns for a session no sync store holds, so a test can
// shape the cache-miss read without the lookup chain finding the record.
const fetchedSessionRecords = new Map<string, Session>()
const failingRevertSessionIds = new Set<string>()
// Stages that reach the server and then reject, as when the response is lost.
const lostStageResponseSessionIds = new Set<string>()
let sessionReadErrorOnce: Error | null = null
let stageRevertGate: Promise<void> | null = null
const stageRevertGates = new Map<string, Promise<void>>()
let messageReadGate: Promise<void> | null = null
let refreshGate: Promise<void> | null = null
let refreshStarted = false
let refreshTailHandler: (() => void) | null = null
let sessionReadGate: Promise<void> | null = null
let gatedSessionReadStarted = false
let commitRevertError: Error | null = null
let commitRevertCalls = 0
let commitRevertGate: Promise<void> | null = null
let sessionDeleteError: unknown | null = null
let sessionForkResult: Session | null = null
let sessionForkError: Error | null = null
let beforeSessionForkResolve: (() => void) | null = null
// `/fork` on an idle session reads the branch leaf from the host before it forks.
let sessionTreeLeafId: string | null = "entry-leaf"
const sessionTreeCalls: Array<{ sessionID: string; directory: string | undefined }> = []
const selectedSessions: Array<{ sessionId: string | null; directoryHint?: string | null }> = []
let beforeSessionDeleteResolve: ((sessionId: string) => void) | null = null
// Lets a test switch runtime while a session read is in flight.
const beforeSessionGetResolve: (() => void) | null = () => {}
const sessionMoveErrorsById = new Map<string, Error>()
let globalHasLoaded = true
const deletedChatDirectories: string[] = []
const globalUpsertedSessions: unknown[] = []
const globalUpsertedSessionBatches: Session[][] = []
const globalRemovedSessionIds: string[] = []
// Sessions this client is holding. `archiveSessions` reads them to decide which
// sessions can be archived by the server in one batch.
let globalActiveSessions: Session[] = []
const pialoRouteRequests: Array<{ path: string; body: Record<string, unknown> }> = []
// Lets a test switch runtime while the archive/unarchive request is in flight.
let beforeArchiveRouteResolve: ((path: string) => void) | null = null
type MockRouteResponse = { status: number; body: unknown }
let archiveBatchResponse: MockRouteResponse = {
  status: 404,
  body: { error: 'not found' },
}
let unarchiveBatchResponse: MockRouteResponse = {
  status: 404,
  body: { error: 'not found' },
}
const linksRouteResponse: MockRouteResponse = {
  status: 404,
  body: { error: 'not found' },
}
let metadataRouteResponse: MockRouteResponse | null = null
let metadataConflict: Metadata | null = null
const metadataUpdates: Array<{ sessionID: string; patch: Metadata; directory: string | null | undefined }> = []
let activeStatusSnapshot: Record<string, SessionStatus> | null = {}
let readActiveStatusSnapshot: (directory?: string | null) => Promise<Record<string, SessionStatus> | null> = async () => activeStatusSnapshot
const deletedCleanupIdentities: Array<{ runtimeKey: string; directory: string; sessionId: string }> = []
const movedSessionDirectories: Array<{ sessionID: string; directory: string }> = []
const queueMoves: Array<{ sessionId: string; directory: string }> = []
const tabMoves: Array<{ sessionId: string; directory: string }> = []
const folderMoves: Array<{ sessionId: string; directory: string; worktree: string | null }> = []
const worktreeMetadataCalls: Array<{ sessionID: string; metadata: WorktreeMetadata | null; cwd?: string }> = []
let availableWorktreesByProject = new Map<string, WorktreeMetadata[]>()
const globalArchivedSessions: Session[] = []
let runtimeKey = "default-runtime"
let runtimeGeneration = 0
const AMBIGUOUS_TRANSPORT_FAILURE = Symbol("ambiguous-transport-failure")

const notFound = (kind: string) => Object.assign(new Error(`${kind}NotFoundError`), { status: 404 })

const sdkClient = {}

mock.module("@/lib/pi/client", () => ({
  isPiNotFound: (error: unknown) => error instanceof Error && "status" in error && error.status === 404,
  ascendingId: (prefix: string) => `${prefix}_${(idCounter += 1).toString(16).padStart(12, "0")}`,
  piClient: {
    getDirectory: () => "/test/project",
    getSdkClient: () => sdkClient,
    captureSessionCleanup: async () => async () => undefined,
    getActiveSessionStatuses: mock((directory?: string | null) => readActiveStatusSnapshot(directory)),
    getSession: mock(async (sessionId: string, directory?: string | null): Promise<Session> => {
      replyCalls.push({ method: "session.get", params: { sessionID: sessionId, directory } })
      beforeSessionGetResolve?.()
      const readError = sessionReadErrorOnce
      if (readError) {
        sessionReadErrorOnce = null
        throw readError
      }
      const record = sessionRecords.get(sessionId) ?? fetchedSessionRecords.get(sessionId)
      const gate = sessionReadGate
      if (gate) {
        sessionReadGate = null
        gatedSessionReadStarted = true
        await gate
      }
      if (!record) throw notFound("Session")
      return record
    }),
    getSessionMessage: mock(async (sessionId: string, messageId: string, directory?: string | null) => {
      replyCalls.push({ method: "session.message", params: { sessionID: sessionId, messageID: messageId, directory } })
      if (!sessionMessageRead) throw notFound("Message")
      return sessionMessageRead!(sessionId, messageId)
    }),
    getSessionMessages: mock(async (
      sessionId: string,
      options?: { limit?: number; cursor?: string },
      directory?: string | null,
    ) => {
      replyCalls.push({ method: "session.messages", params: { sessionID: sessionId, directory, limit: options?.limit, cursor: options?.cursor } })
      await messageReadGate
      const page = cursorMessagePages ? cursorMessagePages[Number(options?.cursor ?? "0")] : undefined
      if (page) return page
      return { items: sessionMessageRecords.get(sessionId) ?? [], cursor: {} }
    }),
    createSession: mock(async (params: Record<string, unknown>, directory?: string | null): Promise<Session> => {
      replyCalls.push({ method: "session.create", params: { ...params, directory } })
      return sessionRecords.get("created") ?? ({ id: "created" } as Session)
    }),
    deleteSession: mock(async (sessionId: string, directory?: string | null) => {
      replyCalls.push({ method: "session.delete", params: { sessionID: sessionId, directory } })
      // Lets a test switch runtime while the delete is in flight, so the action
      // observes the change only after awaiting (or catching) the response.
      beforeSessionDeleteResolve?.(sessionId)
      if (sessionDeleteError) throw sessionDeleteError
      return true
    }),
    renameSession: mock(async (sessionId: string, title: string, directory?: string | null) => {
      replyCalls.push({ method: "session.rename", params: { sessionID: sessionId, title, directory } })
      const record = sessionRecords.get(sessionId)
      if (record) sessionRecords.set(sessionId, { ...record, title })
    }),
    moveSession: mock(async (sessionId: string, directory: string, sourceDirectory?: string) => {
      replyCalls.push({ method: "session.move", params: { sessionID: sessionId, directory, sourceDirectory } })
      const error = sessionMoveErrorsById.get(sessionId)
      if (error) throw error
    }),
    abortSession: mock(async (sessionId: string, directory?: string | null) => {
      replyCalls.push({ method: "session.abort", params: { sessionID: sessionId, directory } })
      return true
    }),
    stageRevert: mock(async (sessionId: string, messageId: string, options?: { directory?: string | null }) => {
      replyCalls.push({
        method: "session.revert.stage",
        params: { sessionID: sessionId, messageID: messageId, directory: options?.directory },
      })
      await stageRevertGate
      await stageRevertGates.get(sessionId)
      if (failingRevertSessionIds.has(sessionId)) throw new Error("session.revert.stage failed (500): rejected")
      // Mirror the server: staging records the marker on the session, which is
      // what the action re-reads through `getSession` afterwards.
      const record = sessionRecords.get(sessionId)
      sessionRecords.set(sessionId, { ...(record ?? sessionFixture(sessionId)), revert: { messageID: messageId } })
      if (lostStageResponseSessionIds.has(sessionId)) throw new Error("session.revert.stage: network error")
      return { messageID: messageId }
    }),
    commitRevert: mock(async () => { commitRevertCalls++; await commitRevertGate; if (commitRevertError) throw commitRevertError }),
    clearRevert: mock(async (sessionId: string) => {
      const record = sessionRecords.get(sessionId)
      if (record) sessionRecords.set(sessionId, { ...record, revert: undefined })
    }),
    forkSession: mock(async (
      sessionId: string,
      options?: { entryId?: string; before?: string; directory?: string | null; title?: string },
    ): Promise<Session> => {
      replyCalls.push({
        method: "session.fork",
        params: {
          sessionID: sessionId,
          entryID: options?.entryId,
          before: options?.before,
          directory: options?.directory,
          title: options?.title,
        },
      })
      beforeSessionForkResolve?.()
      if (sessionForkError) throw sessionForkError
      if (!sessionForkResult) throw new Error("Missing fork session fixture")
      return sessionForkResult
    }),
    getSessionTree: mock(async (sessionId: string, directory?: string | null) => {
      sessionTreeCalls.push({ sessionID: sessionId, directory: directory ?? undefined })
      return { tree: [], leafId: sessionTreeLeafId }
    }),
    updateSessionMetadata: mock(async (
      sessionId: string,
      patch: Metadata,
      directory?: string | null,
    ) => {
      metadataUpdates.push({ sessionID: sessionId, patch, directory })
      if (!metadataRouteResponse) throw new Error('metadata request failed')
      return metadataRouteResponse.body as Metadata
    }),
    updateSessionMetadataIfCurrent: mock(async (
      sessionId: string,
      patch: Metadata,
      _expected: Metadata,
      directory?: string | null,
    ) => {
      metadataUpdates.push({ sessionID: sessionId, patch, directory })
      if (!metadataRouteResponse) throw new Error('metadata request failed')
      if (metadataConflict) {
        const metadata = metadataConflict
        metadataConflict = null
        return { metadata, conflict: true }
      }
      return { metadata: metadataRouteResponse.body as Metadata, conflict: false }
    }),
    replyToPermission: mock(async (
      sessionId: string,
      requestId: string,
      reply: string,
      options?: { directory?: string | null },
    ) => {
      replyCalls.push({
        method: "permission.reply",
        params: { sessionID: sessionId, requestID: requestId, reply, directory: options?.directory },
      })
      if (permissionReplyError) throw permissionReplyError
      return true
    }),
    replyToForm: mock(async (
      sessionId: string,
      formId: string,
      answer: Record<string, unknown>,
      directory?: string | null,
    ) => {
      replyCalls.push({ method: "form.reply", params: { sessionID: sessionId, formID: formId, answer, directory } })
      formReplyGate?.()
      if (formReplyError) throw formReplyError
      return true
    }),
    applySendSelection: mock(async (
      sessionId: string,
      selection: { model?: { providerID: string; id: string; variant?: string | null }; agent?: string },
      directory?: string | null,
      _runtimeKey?: string,
    ) => {
      // The real entry checks the agent against the folder's list before it
      // switches anything; mirror that so the unavailable-agent case behaves.
      if (selectionApplyError) throw selectionApplyError
      await (selectionApplyGate as (() => Promise<void>) | null)?.()
      if (selection.model || selection.agent) {
        replyCalls.push({ method: "selection.apply", params: { sessionID: sessionId, selection, directory } })
      }
    }),
    cancelForm: mock(async (sessionId: string, formId: string, directory?: string | null, message?: string) => {
      replyCalls.push({ method: "form.cancel", params: { sessionID: sessionId, formID: formId, directory, message } })
      if (formCancelError) throw formCancelError
      return true
    }),
  },
}))

let idCounter = 0

// Mock useConfigStore. The composer selection fields are configurable per
// test: the form reply applies whatever the composer now shows (#6053).
type ComposerSelectionState = {
  currentProviderId: string
  currentModelId: string
  currentVariant?: string
  variantOverride?: string | null
  currentAgentName?: string
}
const configState: ComposerSelectionState = { currentProviderId: "", currentModelId: "" }
// Agents listed in the folder catalog for the current test; empty by default
// (nothing listed) so the unchanged-agent-not-in-catalog case passes through.
const listedAgents: string[] = []
mock.module("@/stores/useConfigStore", () => ({
  useConfigStore: {
    getState: () => ({
      isConnected: true,
      hasEverConnected: true,
      currentProviderId: configState.currentProviderId,
      currentModelId: configState.currentModelId,
      currentVariant: configState.currentVariant,
      currentVariantSelection: { override: configState.variantOverride },
      currentAgentName: configState.currentAgentName,
    }),
  },
  selectConfigAgentsForDirectory: () => listedAgents.map((id) => ({ id })),
  selectCatalogLoadedForDirectory: () => true,
}))

// The session the main chat shows; the composer in the config store is its own.
const mainSessionId: string | null = null

// Mock useSessionUIStore
type RecordedSend = {
  content: string
  providerID: string
  modelID: string
  agent?: string
  variant?: string | null
  queuedGoal?: null
  target?: { runtimeKey: string; sessionId: string; directory: string }
  metadata?: Metadata
}
const sendMessageCalls: RecordedSend[] = []
const sendMessageBehavior: () => Promise<void> = async () => {}

mock.module("./session-ui-store", () => ({
  useSessionUIStore: {
    getState: () => ({
      getDirectoryForSession: (sessionId: string) => {
        if (sessionId === "session-a") return "/test/project"
        if (sessionId === "session-b") return "/other/project"
        return null
      },
      currentSessionId: mainSessionId,
      setCurrentSession: (sessionId: string | null, directoryHint?: string | null) => {
        selectedSessions.push({ sessionId, directoryHint })
      },
      markSessionAsPialoCreated: () => {},
      availableWorktreesByProject,
      setWorktreeMetadata: (sessionID: string, metadata: WorktreeMetadata | null, cwd?: string) => {
        worktreeMetadataCalls.push({ sessionID, metadata, cwd })
      },
      setSessionDirectory: (sessionID: string, directory: string) => {
        movedSessionDirectories.push({ sessionID, directory })
      },
      sendMessage: async (
        content: string,
        providerID: string,
        modelID: string,
        agent?: string,
        attachments?: void,
        agentMentionName?: void,
        additionalParts?: void,
        variant?: string | null,
        inputMode?: void,
        options?: { userInitiated?: boolean; queuedGoal?: null; target?: { runtimeKey: string; sessionId: string; directory: string }; metadata?: Metadata },
      ) => {
        sendMessageCalls.push({ content, providerID, modelID, agent, variant, queuedGoal: options?.queuedGoal, target: options?.target, metadata: options?.metadata })
        await sendMessageBehavior()
      },
    }),
  },
}))

// Mock useSelectionStore (the model fallback for a recovered answer, and a
// session's own picks for a form reply)
const settledModelPicks: string[] = []
const selectionPicks = {
  models: new Map<string, { providerId: string; modelId: string }>(),
  agents: new Map<string, string>(),
  efforts: new Map<string, string | null>(),
  switched: false,
  settled: settledModelPicks,
}
mock.module("./selection-store", () => ({
  useSelectionStore: {
    getState: () => ({
      getSessionModelSelection: () => null,
      getSessionAgentSelection: () => null,
      getSessionModelPick: (sessionId: string) => selectionPicks.models.get(sessionId) ?? null,
      getSessionAgentPick: (sessionId: string) => selectionPicks.agents.get(sessionId) ?? null,
      getAgentModelVariantForSession: (sessionId: string, agent: string, providerId: string, modelId: string) =>
        selectionPicks.efforts.get(`${sessionId}/${agent}/${providerId}/${modelId}`),
      isSessionModelSwitched: () => selectionPicks.switched,
      captureSessionModelPickSettlement: (sessionId: string, providerId: string, modelId: string) => () => {
        selectionPicks.settled.push(`${sessionId}:${providerId}/${modelId}`)
      },
    }),
  },
}))

// Mock useInputStore
const inputState: Pick<InputState,
  "pendingComposerRestore" | "pendingInputText" | "pendingInputMode" | "pendingInputTarget" | "pendingSessionRestores" | "setPendingSessionRestore" | "attachedFiles"
  | "clearAttachedFiles" | "addRestoredAttachment" | "getAttachedFiles" | "setAttachedFiles"
> = {
  pendingComposerRestore: null,
  pendingInputText: "",
  pendingInputMode: "replace",
  pendingInputTarget: null,
  pendingSessionRestores: new Map(),
  setPendingSessionRestore: (sessionId, text) => {
    if (text === null) inputState.pendingSessionRestores.delete(sessionId)
    else inputState.pendingSessionRestores.set(sessionId, text)
  },
  attachedFiles: [],
  clearAttachedFiles: () => {
    inputState.attachedFiles = []
  },
  setAttachedFiles: (files) => {
    inputState.attachedFiles = files
  },
  getAttachedFiles: () => inputState.attachedFiles,
  addRestoredAttachment: (attachment) => {
    inputState.attachedFiles = [...inputState.attachedFiles, {
      id: attachment.url,
      file: new File([], attachment.filename, { type: attachment.mimeType }),
      dataUrl: attachment.url,
      mimeType: attachment.mimeType,
      filename: attachment.filename,
      size: 0,
      source: "server",
    }]
  },
}

mock.module("./input-store", () => ({
  useInputStore: {
    getState: () => inputState,
    setState: (patch: Partial<typeof inputState>) => Object.assign(inputState, patch),
  },
}))

mock.module("@/stores/useInlineCommentDraftStore", () => ({
  useInlineCommentDraftStore: {
    getState: () => ({
      getDrafts: () => [],
      clearDrafts: () => {},
      restoreDrafts: () => {},
      addDraft: () => {},
    }),
  },
}))

mock.module("@/stores/messageQueueStore", () => ({
  createMessageQueueTarget: (sessionId: string, directory: string) => ({ runtimeKey, directory, sessionId }),
  restoreAbortedQueueToStore: () => undefined,
  useMessageQueueStore: {
    getState: () => ({
      clearQueue: () => true,
      followSessionMove: (destination: { sessionId: string; directory: string }) => {
        queueMoves.push({ sessionId: destination.sessionId, directory: destination.directory })
      },
    }),
  },
}))

mock.module("@/stores/useSessionFoldersStore", () => ({
  useSessionFoldersStore: {
    getState: () => ({
      followSessionMove: (sessionId: string, directory: string, worktree: string | null) => {
        folderMoves.push({ sessionId, directory, worktree })
      },
    }),
  },
}))

mock.module("@/lib/sessionTabs", () => ({
  followSessionTabMove: (sessionId: string, directory: string) => {
    tabMoves.push({ sessionId, directory })
  },
}))

const { withTrackedArchive } = await import("@/stores/globalSessionStructure")
mock.module("@/stores/useGlobalSessionsStore", () => ({
  resolveGlobalSessionDirectory: (session: SessionWithDirectory) => session.directory ?? session.project?.worktree ?? null,
  withTrackedArchive,
  mergeSessionRecord: (incoming: Session, existing?: SessionWithDirectory | null): SessionWithDirectory => {
    if (!existing) return incoming as SessionWithDirectory
    const next = { ...(incoming as SessionWithDirectory) }
    if (!next.directory && existing.directory) next.directory = existing.directory
    if (!next.project && existing.project) next.project = existing.project
    if (next.project && !next.project.worktree && existing.project?.worktree) {
      next.project = { ...next.project, worktree: existing.project.worktree }
    }
    return next
  },
  useGlobalSessionsStore: {
    getState: () => ({
      activeSessions: globalActiveSessions,
      archivedSessions: globalArchivedSessions,
      entityById: new Map([...globalActiveSessions, ...globalArchivedSessions].map((session) => [session.id, session])),
      hasLoaded: globalHasLoaded,
      upsertSession: (session: unknown) => {
        globalUpsertedSessions.push(session)
      },
      upsertSessions: (sessions: Session[]) => {
        globalUpsertedSessionBatches.push(sessions)
        globalUpsertedSessions.push(...sessions)
      },
      removeSessions: (ids: Iterable<string>) => {
        globalRemovedSessionIds.push(...ids)
      },
    }),
  },
}))

const runtimeFetch = { ...await import("@/lib/runtime-fetch") }
mock.module("@/lib/runtime-fetch", () => ({
  ...runtimeFetch,
  runtimeFetch: async (path: string, init?: { body?: string }) => {
    const payload = JSON.parse(String(init?.body ?? "{}"))
    pialoRouteRequests.push({ path, body: payload })
    beforeArchiveRouteResolve?.(path)
    const answer = path.endsWith("/unarchive")
      ? unarchiveBatchResponse
      : path.endsWith("/links")
        ? linksRouteResponse
        : path.endsWith("/metadata") && metadataRouteResponse
          ? metadataRouteResponse
          : archiveBatchResponse
    return new Response(JSON.stringify(answer.body), {
      status: answer.status,
      headers: { "content-type": "application/json" },
    })
  },
}))

mock.module("./global-session-status", () => ({
  useGlobalSessionStatusStore: {
    getState: () => ({
      statusById: new Map<string, { type: string }>(),
    }),
  },
}))

mock.module("./session-message-loader", () => ({
  getImperativeSessionMessageLoader: () => ({
    invalidateSession: () => {},
    ensure: async () => {},
    refreshTail: async () => { refreshStarted = true; await refreshGate; refreshTailHandler?.() },
    initializeCreatedSession: () => {},
    getSnapshot: () => ({ status: "ready" as const }),
  }),
}))

mock.module("../lib/runtime-switch", () => ({
  getRuntimeApiBaseUrl: () => "http://session-actions.test",
  getRuntimeKey: () => runtimeKey,
  captureRuntimeInstance: () => {
    const captured = runtimeKey
    const generation = runtimeGeneration
    return () => captured === runtimeKey && generation === runtimeGeneration
  },
  switchRuntimeEndpoint: ({ runtimeKey: nextRuntimeKey }: { runtimeKey: string }) => {
    if (nextRuntimeKey !== runtimeKey) runtimeGeneration += 1
    runtimeKey = nextRuntimeKey
  },
  subscribeRuntimeEndpointWillChange: () => () => {},
  subscribeRuntimeEndpointChanged: () => () => {},
}))

mock.module("@/lib/relay/transport-error", () => ({
  ...transportErrors,
  markAmbiguousTransportFailure: (error: Error) => Object.assign(error, { [AMBIGUOUS_TRANSPORT_FAILURE]: true }),
  isAmbiguousTransportFailure: (error: unknown) => Boolean(
    error
    && typeof error === "object"
    && (error as { [AMBIGUOUS_TRANSPORT_FAILURE]?: boolean })[AMBIGUOUS_TRANSPORT_FAILURE],
  ),
}))

mock.module("./send-failure-classification", () => ({
  getErrorStatus: (error: unknown) => {
    if (!error || typeof error !== "object") return null
    const direct = (error as { status?: unknown }).status
    if (typeof direct === "number") return direct
    const response = (error as { response?: { status?: unknown } }).response
    return typeof response?.status === "number" ? response.status : null
  },
  isAmbiguousSendFailure: (error: unknown) => {
    if (error && typeof error === "object" && (error as { [AMBIGUOUS_TRANSPORT_FAILURE]?: boolean })[AMBIGUOUS_TRANSPORT_FAILURE]) {
      return true
    }

    const status = error && typeof error === "object"
      ? ((error as { status?: unknown }).status ?? (error as { response?: { status?: unknown } }).response?.status)
      : undefined
    if (status === 503 || status === 504 || status === 408) return true
    if (error instanceof TypeError) return true
    if (error instanceof DOMException && (error.name === "AbortError" || error.name === "TimeoutError")) return true

    const message = error instanceof Error
      ? error.message.toLowerCase()
      : typeof error === "string"
        ? error.toLowerCase()
        : ""
    return message.includes("timeout")
      || message.includes("timed out")
      || message.includes("failed to fetch")
      || message.includes("networkerror")
      || message.includes("network error")
      || message.includes("gateway timeout")
      || message.includes("econnreset")
      || message.includes("socket hang up")
  },
}))

const chatDirectories = { ...await import("@/lib/chatDirectories") }
mock.module("@/lib/chatDirectories", () => ({
  ...chatDirectories,
  deleteChatDirectory: async (directory: string) => {
    deletedChatDirectories.push(directory)
  },
}))

mock.module("./session-deletion-cleanup", () => ({
  cleanupPersistedSessionState: (identity: { runtimeKey: string; directory: string; sessionId: string }) => {
    deletedCleanupIdentities.push(identity)
  },
}))

// Lets a test place a session record where resolveSendSelection reads it.
let directoryStateOverride: ((directory?: string) => State | undefined) | null = null
mock.module("./sync-refs", () => ({
  getAllSyncSessionMap: () => sessionRecords,
  getDirectoryState: (directory?: string) => (directoryStateOverride ? directoryStateOverride(directory) : undefined),
  getSyncSessionDirectory: () => null,
  getAllSyncSessions: () => [],
  registerSessionDirectory: (sessionID: string, directory: string) => {
    registeredSessionDirectories.push({ sessionID, directory })
  },
}))

import { isFormRequestNotFoundError } from "./form-request-error"
import { INITIAL_STATE } from "./types"
import type { State } from "./types"
import type { DirectoryStore } from "./child-store"
import type { Message, Metadata, Part, Session, SessionStatus } from "@/lib/pi/model"

type OptimisticAddCall = { sessionID: string; directory?: string | null; message: Message; parts: Part[] }
type OptimisticRemoveCall = { sessionID: string; directory?: string | null; messageID: string }
type SessionWithDirectory = Session & {
  directory?: string | null
  project?: { worktree?: string | null }
}

type TestStoreApi<T> = {
  getState: () => T
  setState: (patch: Partial<T> | ((state: T) => Partial<T>)) => void
}

function createStore(
  permissions: Record<string, PermissionRequest[]>,
  state?: Partial<DirectoryStore>,
): TestStoreApi<DirectoryStore> {
  let currentState: DirectoryStore = {
    ...INITIAL_STATE,
    ...state,
    permission: permissions,
    patch: (partial) => setState(partial),
    replace: (next) => {
      currentState = { ...currentState, ...next }
    },
  }

  function setState(patch: Partial<DirectoryStore> | ((current: DirectoryStore) => Partial<DirectoryStore>)) {
    const nextPatch = typeof patch === "function" ? patch(currentState) : patch
    currentState = { ...currentState, ...nextPatch }
  }

  return {
    getState: () => currentState,
    setState,
  }
}

function createChildStores(entries: Array<[string, TestStoreApi<DirectoryStore>]>) {
  return {
    children: new Map(entries),
    ensureChild: (dir: string) => {
      const store = new Map(entries).get(dir)
      if (!store) throw new Error(`No store for ${dir}`)
      return store
    },
    getChild: (dir: string) => new Map(entries).get(dir),
  } as unknown as import("./child-store").ChildStoreManager
}


const sessionFixture = (id: string, overrides: Partial<Session> = {}): Session => ({
  id,
  projectID: "project",
  directory: "/test/project",
  title: id,
  cost: 0,
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  time: { created: 1, updated: 1 },
  ...overrides,
})

const archivedFixture = (id: string, overrides: Partial<Session> = {}): Session =>
  sessionFixture(id, { time: { created: 1, updated: 1, archived: 2 }, ...overrides })

const buildPermission = (id: string, sessionID: string): PermissionRequest => ({
  id,
  sessionID,
  action: "edit",
  resources: ["src/app.ts"],
})

const buildForm = (id: string, sessionID: string): FormRequest => ({
  id,
  sessionID,
  title: "Questions",
  fields: [{ key: "q0", title: "Color", type: "string" }],
})

describe("moveSessionToDirectory", () => {
  beforeEach(() => {
    replyCalls.length = 0
    registeredSessionDirectories.length = 0
    movedSessionDirectories.length = 0
    worktreeMetadataCalls.length = 0
    queueMoves.length = 0
    tabMoves.length = 0
    folderMoves.length = 0
    globalActiveSessions = []
    availableWorktreesByProject = new Map()
    globalUpsertedSessions.length = 0
  })

  test("moves through the control plane and reconciles directory stores", async () => {
    const message = {
      id: "message-a",
      sessionID: "session-a",
      role: "user",
      time: { created: 1 },
    } as Message
    const part = {
      id: "part-a",
      messageID: "message-a",
      type: "text",
      text: "hello",
    } as Part
    const source = createStore({ "session-a": [{ id: "permission-a" }] as never }, {
      session: [{ id: "session-a", title: "Move me", directory: "/source" } as Session],
      sessionTotal: 1,
      session_status: { "session-a": { type: "idle" } },
      form: { "session-a": [{ id: "form-a" }] as never },
      message: { "session-a": [message] },
      part: { "message-a": [part] },
    })
    const destination = createStore({})
    const childStores = createChildStores([["/source", source], ["/destination", destination]])
    const { moveSessionToDirectory, setActionRefs } = await import("./session-actions")
    setActionRefs(childStores, () => "/source")

    await moveSessionToDirectory(source.getState().session[0], "/source", "/destination")

    expect(replyCalls.filter((call) => call.method === "session.move")).toEqual([{
      method: "session.move",
      params: { sessionID: "session-a", directory: "/destination", sourceDirectory: "/source" },
    }])
    expect(source.getState().session).toHaveLength(0)
    expect(source.getState().sessionTotal).toBe(0)
    expect(source.getState().session_status["session-a"]).toBe(undefined)
    expect(source.getState().permission["session-a"]).toBe(undefined)
    expect(source.getState().form["session-a"]).toBe(undefined)
    expect(source.getState().message["session-a"]).toBe(undefined)
    expect(source.getState().part["message-a"]).toBe(undefined)
    expect(destination.getState().session[0]?.id).toBe("session-a")
    expect(destination.getState().sessionTotal).toBe(1)
    expect((destination.getState().session[0] as SessionWithDirectory)?.directory).toBe("/destination")
    expect(destination.getState().session_status["session-a"]?.type).toBe("idle")
    expect(destination.getState().permission["session-a"]?.[0]?.id).toBe("permission-a")
    expect(destination.getState().form["session-a"]?.[0]?.id).toBe("form-a")
    expect(destination.getState().message["session-a"]?.[0]?.id).toBe("message-a")
    expect(destination.getState().part["message-a"]?.[0]?.id).toBe("part-a")
    expect(registeredSessionDirectories).toEqual([{ sessionID: "session-a", directory: "/destination" }])
    expect(movedSessionDirectories).toEqual([{ sessionID: "session-a", directory: "/destination" }])
    expect((globalUpsertedSessions[0] as SessionWithDirectory).directory).toBe("/destination")

    await moveSessionToDirectory(destination.getState().session[0], "/destination", "/source")

    expect(replyCalls.filter((call) => call.method === "session.move")[1]?.params.directory).toBe("/source")
    expect(source.getState().session[0]?.id).toBe("session-a")
    expect(source.getState().message["session-a"]?.[0]?.id).toBe("message-a")
    expect(source.getState().part["message-a"]?.[0]?.id).toBe("part-a")
    expect(destination.getState().session).toHaveLength(0)
    expect(destination.getState().message["session-a"]).toBe(undefined)
    expect(destination.getState().part["message-a"]).toBe(undefined)
  })

  test("keeps the move the session.moved event already applied", async () => {
    const message = { id: "message-a", sessionID: "session-a", role: "user", time: { created: 1 } } as Message
    const requested = { id: "session-a", title: "Before", directory: "/source" } as Session
    const source = createStore({}, {
      session: [{ ...requested, title: "Renamed", directory: "/destination" } as Session],
      sessionTotal: 1,
      message: { "session-a": [message] },
    })
    const destination = createStore({})
    const childStores = createChildStores([["/source", source], ["/destination", destination]])
    const { adoptSessionMove, moveSessionToDirectory, setActionRefs } = await import("./session-actions")
    setActionRefs(childStores, () => "/source")

    adoptSessionMove("session-a", "/source", "/destination")
    await moveSessionToDirectory(requested, "/source", "/destination")

    expect(source.getState().session).toHaveLength(0)
    expect(destination.getState().session).toHaveLength(1)
    expect(destination.getState().session[0]?.title).toBe("Renamed")
    expect(destination.getState().sessionTotal).toBe(1)
    expect(destination.getState().message["session-a"]?.[0]?.id).toBe("message-a")
    expect((globalUpsertedSessions.at(-1) as Session).title).toBe("Renamed")
  })

  test("publishes nothing locally when the caller's server changed during the move", async () => {
    const source = createStore({}, {
      session: [{
        id: "session-a",
        projectID: "project",
        title: "Move me",
        directory: "/source",
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        time: { created: 1, updated: 1 },
      }],
      sessionTotal: 1,
    })
    const destination = createStore({})
    const childStores = createChildStores([["/source", source], ["/destination", destination]])
    const { moveSessionToDirectory, setActionRefs } = await import("./session-actions")
    setActionRefs(childStores, () => "/source")

    await moveSessionToDirectory(source.getState().session[0], "/source", "/destination", () => false)

    expect(replyCalls.filter((call) => call.method === "session.move")).toHaveLength(1)
    expect(source.getState().session[0]?.id).toBe("session-a")
    expect(destination.getState().session).toHaveLength(0)
    expect(globalUpsertedSessions).toHaveLength(0)
  })

  test("an event-applied move updates the global directory and the worktree attachment", async () => {
    // SAFETY: test fixture; only the worktree path and branch are read.
    const worktree = {
      path: "/destination",
      projectDirectory: "/repo",
      branch: "feature",
      label: "feature",
    } as WorktreeMetadata
    availableWorktreesByProject = new Map([["/repo", [worktree]]])
    const source = createStore({}, {
      // SAFETY: test fixture; the action reads id, title and directory.
      session: [{ id: "session-a", title: "Renamed", directory: "/destination" } as Session],
      sessionTotal: 1,
    })
    const destination = createStore({})
    const childStores = createChildStores([["/source", source], ["/destination", destination]])
    const { adoptSessionMove, setActionRefs } = await import("./session-actions")
    setActionRefs(childStores, () => "/source")

    adoptSessionMove("session-a", "/source", "/destination")

    expect(globalUpsertedSessions.at(-1)).toMatchObject({
      id: "session-a",
      title: "Renamed",
      directory: "/destination",
    })
    expect(worktreeMetadataCalls.at(-1)).toMatchObject({
      sessionID: "session-a",
      cwd: "/destination",
    })
    expect(worktreeMetadataCalls.at(-1)?.metadata?.path).toBe("/destination")
    expect(queueMoves).toEqual([{ sessionId: "session-a", directory: "/destination" }])
    expect(tabMoves).toEqual([{ sessionId: "session-a", directory: "/destination" }])
    expect(folderMoves).toEqual([{ sessionId: "session-a", directory: "/destination", worktree: "/destination" }])
  })

  test("an event-applied move of a session no open folder lists still moves its attachment, folders and tabs", async () => {
    // SAFETY: test fixture; only the worktree path and branch are read.
    const worktree = { path: "/destination", projectDirectory: "/repo", branch: "feature", label: "feature" } as WorktreeMetadata
    availableWorktreesByProject = new Map([["/repo", [worktree]]])
    // SAFETY: test fixture; the action reads id, title and directory.
    globalActiveSessions = [{ id: "session-a", title: "Elsewhere", directory: "/destination" } as Session]
    const destination = createStore({})
    const childStores = createChildStores([["/destination", destination]])
    const { adoptSessionMove, setActionRefs } = await import("./session-actions")
    setActionRefs(childStores, () => "/other")

    adoptSessionMove("session-a", "/source", "/destination")

    expect(destination.getState().session[0]?.id).toBe("session-a")
    expect(registeredSessionDirectories).toEqual([{ sessionID: "session-a", directory: "/destination" }])
    expect(worktreeMetadataCalls.at(-1)?.metadata?.path).toBe("/destination")
    expect(folderMoves).toEqual([{ sessionId: "session-a", directory: "/destination", worktree: "/destination" }])
    expect(tabMoves).toEqual([{ sessionId: "session-a", directory: "/destination" }])
  })

  test("an event-applied move out of a worktree clears the attachment", async () => {
    const source = createStore({}, {
      // SAFETY: test fixture; the action reads id, title and directory.
      session: [{ id: "session-a", title: "Renamed", directory: "/elsewhere" } as Session],
      sessionTotal: 1,
    })
    const destination = createStore({})
    const childStores = createChildStores([["/source", source], ["/elsewhere", destination]])
    const { adoptSessionMove, setActionRefs } = await import("./session-actions")
    setActionRefs(childStores, () => "/source")

    adoptSessionMove("session-a", "/source", "/elsewhere")

    expect(globalUpsertedSessions.at(-1)).toMatchObject({
      id: "session-a",
      directory: "/elsewhere",
    })
    expect(worktreeMetadataCalls.at(-1)).toMatchObject({
      sessionID: "session-a",
      metadata: null,
      cwd: "/elsewhere",
    })
  })
})

describe("confirmed session removal", () => {
  beforeEach(() => {
    replyCalls.length = 0
    globalUpsertedSessions.length = 0
    globalRemovedSessionIds.length = 0
    deletedCleanupIdentities.length = 0
    sessionDeleteError = null
    runtimeKey = "default-runtime"
    beforeSessionDeleteResolve = null
    beforeArchiveRouteResolve = null
    globalUpsertedSessionBatches.length = 0
    globalActiveSessions = []
    pialoRouteRequests.length = 0
    archiveBatchResponse = { status: 404, body: { error: 'not found' } }
    globalHasLoaded = true
    deletedChatDirectories.length = 0
  })

  test("does not remove live or persisted state when delete fails", async () => {
    sessionDeleteError = new Error("delete failed")
    const source = createStore({}, {
      session: [{ id: "session-a", directory: "/test/project", time: { created: 1 } } as Session],
    })
    const { deleteSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    expect(await deleteSession("session-a")).toBe(false)
    expect(source.getState().session.map((item) => item.id)).toEqual(["session-a"])
    expect(globalRemovedSessionIds).toEqual([])
    expect(deletedCleanupIdentities).toEqual([])
  })

  test("cleans persisted state after the server confirms deletion", async () => {
    const source = createStore({}, {
      session: [{ id: "session-a", directory: "/test/project", time: { created: 1 } } as Session],
    })
    const { deleteSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    expect(await deleteSession("session-a")).toBe(true)
    expect(source.getState().session).toEqual([])
    expect(globalRemovedSessionIds).toEqual(["session-a"])
    expect(deletedCleanupIdentities).toHaveLength(1)
    expect({
      directory: deletedCleanupIdentities[0]?.directory,
      sessionId: deletedCleanupIdentities[0]?.sessionId,
    }).toEqual({ directory: "/test/project", sessionId: "session-a" })
  })

  test("scopes persisted cleanup to the runtime captured when the delete started", async () => {
    const source = createStore({}, {
      session: [{ id: "session-a", directory: "/test/project", time: { created: 1 } } as Session],
    })
    const { getRuntimeKey, switchRuntimeEndpoint } = await import("../lib/runtime-switch")
    switchRuntimeEndpoint({ apiBaseUrl: "http://delete-scope.test", runtimeKey: "delete-scope" })
    const { deleteSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    expect(await deleteSession("session-a")).toBe(true)
    // The cleanup identity must carry the captured runtime, which is what lets
    // cleanupPersistedSessionState reject a stale identity instead of comparing
    // the live runtime key with itself.
    expect(deletedCleanupIdentities[0]?.runtimeKey).toBe("delete-scope")
    expect(deletedCleanupIdentities[0]?.runtimeKey).toBe(getRuntimeKey())
  })

  test("rejects a delete response that arrives after a runtime switch", async () => {
    const source = createStore({}, {
      session: [{ id: "session-a", directory: "/test/project", time: { created: 1 } } as Session],
    })
    const { switchRuntimeEndpoint } = await import("../lib/runtime-switch")
    switchRuntimeEndpoint({ apiBaseUrl: "http://delete-runtime-a.test", runtimeKey: "delete-runtime-a" })
    beforeSessionDeleteResolve = () => {
      switchRuntimeEndpoint({ apiBaseUrl: "http://delete-runtime-b.test", runtimeKey: "delete-runtime-b" })
    }
    const { deleteSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    expect(await deleteSession("session-a")).toBe(false)
    // Session IDs are not unique across runtimes: committing here could evict an
    // unrelated session and erase its queue, todos, drafts, folders, and pins.
    expect(source.getState().session.map((item) => item.id)).toEqual(["session-a"])
    expect(globalRemovedSessionIds).toEqual([])
    expect(deletedCleanupIdentities).toEqual([])
  })

  test("does not treat a 404 as an already-completed deletion after a runtime switch", async () => {
    sessionDeleteError = Object.assign(new Error("not found"), { status: 404 })
    const source = createStore({}, {
      session: [{ id: "session-a", directory: "/test/project", time: { created: 1 } } as Session],
    })
    const { switchRuntimeEndpoint } = await import("../lib/runtime-switch")
    switchRuntimeEndpoint({ apiBaseUrl: "http://delete-404-a.test", runtimeKey: "delete-404-a" })
    beforeSessionDeleteResolve = () => {
      switchRuntimeEndpoint({ apiBaseUrl: "http://delete-404-b.test", runtimeKey: "delete-404-b" })
    }
    const { deleteSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    // A 404 only proves "already deleted" for the captured runtime. After a
    // switch it describes the wrong runtime, so it must not commit cleanup.
    expect(await deleteSession("session-a")).toBe(false)
    expect(source.getState().session.map((item) => item.id)).toEqual(["session-a"])
    expect(globalRemovedSessionIds).toEqual([])
    expect(deletedCleanupIdentities).toEqual([])
  })

  test("still treats a 404 as an already-completed deletion while the runtime is stable", async () => {
    sessionDeleteError = Object.assign(new Error("not found"), { status: 404 })
    const source = createStore({}, {
      session: [{ id: "session-a", directory: "/test/project", time: { created: 1 } } as Session],
    })
    const { deleteSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    expect(await deleteSession("session-a")).toBe(true)
    expect(source.getState().session).toEqual([])
    expect(globalRemovedSessionIds).toEqual(["session-a"])
    expect(deletedCleanupIdentities).toHaveLength(1)
  })

  test("keeps committed deletions and fails the rest when the runtime changes mid-batch", async () => {
    const source = createStore({}, {
      session: [
        { id: "session-a", directory: "/test/project", time: { created: 1 } } as Session,
        { id: "session-b", directory: "/test/project", time: { created: 1 } } as Session,
        { id: "session-c", directory: "/test/project", time: { created: 1 } } as Session,
      ],
    })
    const { switchRuntimeEndpoint } = await import("../lib/runtime-switch")
    switchRuntimeEndpoint({ apiBaseUrl: "http://delete-batch-a.test", runtimeKey: "delete-batch-a" })
    beforeSessionDeleteResolve = (sessionId) => {
      if (sessionId === "session-b") {
        switchRuntimeEndpoint({ apiBaseUrl: "http://delete-batch-b.test", runtimeKey: "delete-batch-b" })
      }
    }
    const { deleteSessions, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    const result = await deleteSessions(["session-a", "session-b", "session-c"])

    // session-a was committed before the switch; session-b's response is stale
    // and session-c is never attempted, so both are reported as failures.
    expect(result).toEqual({ deletedIds: ["session-a"], failedIds: ["session-b", "session-c"] })
    expect(source.getState().session.map((item) => item.id)).toEqual(["session-b", "session-c"])
    expect(globalRemovedSessionIds).toEqual(["session-a"])
    expect(replyCalls.filter((call) => call.method === "session.delete").map((call) => call.params.sessionID))
      .toEqual(["session-a", "session-b"])
  })

  const chatDirectory = "/home/user/.config/pialo/chats/2026-09-05/session-abc"
  const chatSession = (id: string, parentID?: string): Session => ({
    id,
    projectID: "project-chats",
    directory: chatDirectory,
    title: id,
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 1, updated: 1 },
    parentID,
  })

  test("keeps a shared chat directory while another root session still uses it", async () => {
    const root = chatSession("chat-root")
    const fork = chatSession("chat-fork")
    globalActiveSessions = [root, fork]
    const source = createStore({}, { session: [root, fork] })
    const { deleteSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([[chatDirectory, source]]), () => chatDirectory)

    expect(await deleteSession("chat-root")).toBe(true)
    expect(deletedChatDirectories).toEqual([])

    globalActiveSessions = [fork]
    expect(await deleteSession("chat-fork")).toBe(true)
    expect(deletedChatDirectories).toEqual([chatDirectory])
  })

  test("removes the chat directory with its last root even though the root's own subagents share it", async () => {
    const root = chatSession("chat-root")
    const subagent = chatSession("chat-subagent", "chat-root")
    globalActiveSessions = [root, subagent]
    const source = createStore({}, { session: [root, subagent] })
    const { deleteSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([[chatDirectory, source]]), () => chatDirectory)

    expect(await deleteSession("chat-root")).toBe(true)
    expect(deletedChatDirectories).toEqual([chatDirectory])
  })

  test("keeps the chat directory when the global cache cannot prove it is unused", async () => {
    const root = chatSession("chat-root")
    globalActiveSessions = [root]
    globalHasLoaded = false
    const source = createStore({}, { session: [root] })
    const { deleteSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([[chatDirectory, source]]), () => chatDirectory)

    expect(await deleteSession("chat-root")).toBe(true)
    expect(deletedChatDirectories).toEqual([])
  })

  test("does not archive locally until the server returns the archived session", async () => {
    const source = createStore({}, {
      session: [{ id: "session-a", directory: "/test/project", time: { created: 1 } } as Session],
    })
    const { archiveSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    expect(await archiveSession("session-a")).toBe(false)
    expect(source.getState().session.map((item) => item.id)).toEqual(["session-a"])
    expect(globalUpsertedSessions).toEqual([])
  })

  test("moves the session to archived state after server confirmation", async () => {
    archiveBatchResponse = {
      status: 200,
      body: { archived: [{ id: "session-a", archivedAt: 2 }], failedIds: [] },
    }
    const source = createStore({}, {
      session: [{ id: "session-a", directory: "/test/project", time: { created: 1 } } as Session],
    })
    const { archiveSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    expect(await archiveSession("session-a")).toBe(true)
    expect(source.getState().session).toEqual([])
    expect((globalUpsertedSessions[0] as Session)?.time?.archived).toBe(2)
  })

  test("rejects an archive response that arrives after a runtime switch", async () => {
    archiveBatchResponse = {
      status: 200,
      body: { archived: [{ id: "session-a", archivedAt: 2 }], failedIds: [] },
    }
    const source = createStore({}, {
      session: [{ id: "session-a", directory: "/test/project", time: { created: 1 } } as Session],
    })
    const { getRuntimeKey, switchRuntimeEndpoint } = await import("../lib/runtime-switch")
    switchRuntimeEndpoint({ apiBaseUrl: "http://archive-runtime-a.test", runtimeKey: "archive-runtime-a" })
    beforeArchiveRouteResolve = () => {
      switchRuntimeEndpoint({ apiBaseUrl: "http://archive-runtime-b.test", runtimeKey: "archive-runtime-b" })
    }
    const { archiveSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    expect(await archiveSession("session-a")).toBe(false)
    expect(getRuntimeKey()).toBe("archive-runtime-b")
    // The stale response must not reconcile the runtime the user switched to.
    expect(source.getState().session.map((item) => item.id)).toEqual(["session-a"])
    expect(globalUpsertedSessions).toEqual([])
  })

  test("fails the whole batch when the runtime changes while the request is in flight", async () => {
    archiveBatchResponse = {
      status: 200,
      body: {
        archived: [
          { id: "session-a", archivedAt: 2 },
          { id: "session-b", archivedAt: 2 },
        ],
        failedIds: [],
      },
    }
    const source = createStore({}, {
      session: [
        { id: "session-a", directory: "/test/project", time: { created: 1 } } as Session,
        { id: "session-b", directory: "/test/project", time: { created: 1 } } as Session,
      ],
    })
    const { switchRuntimeEndpoint } = await import("../lib/runtime-switch")
    switchRuntimeEndpoint({ apiBaseUrl: "http://archive-batch-a.test", runtimeKey: "archive-batch-a" })
    beforeArchiveRouteResolve = () => {
      switchRuntimeEndpoint({ apiBaseUrl: "http://archive-batch-b.test", runtimeKey: "archive-batch-b" })
    }
    const { archiveSessions, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    const result = await archiveSessions(["session-a", "session-b"])

    // The archive is one server request now, so a runtime switch mid-flight
    // discards the whole answer instead of leaving part of it applied.
    expect(result.archivedIds).toEqual([])
    expect(result.failedIds).toEqual(["session-a", "session-b"])
    expect(source.getState().session.map((item) => item.id)).toEqual(["session-a", "session-b"])
    expect(globalUpsertedSessions).toEqual([])
  })

  test("archives every session when the runtime stays stable", async () => {
    archiveBatchResponse = {
      status: 200,
      body: {
        archived: [
          { id: "session-a", archivedAt: 2 },
          { id: "session-b", archivedAt: 2 },
        ],
        failedIds: [],
      },
    }
    const source = createStore({}, {
      session: [
        { id: "session-a", directory: "/test/project", time: { created: 1 } } as Session,
        { id: "session-b", directory: "/test/project", time: { created: 1 } } as Session,
      ],
    })
    const { getRuntimeKey } = await import("../lib/runtime-switch")
    const { archiveSessions, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    const result = await archiveSessions(["session-a", "session-b"], {
      expectedRuntimeKey: getRuntimeKey(),
    })

    expect(result).toEqual({ archivedIds: ["session-a", "session-b"], failedIds: [] })
    expect(source.getState().session).toEqual([])
  })
})

/** A minimal active-session record: enough for the actions' store mirroring. */
const liveSession = (id: string, metadata?: Record<string, unknown>): Session => ({
  id,
  directory: "/test/project",
  time: { created: 1 },
  ...(metadata ? { metadata } : {}),
} as unknown as Session)

describe("archiving a batch through the server", () => {
  const archivedSession = (id: string) => ({ id, archivedAt: 2 })

  beforeEach(() => {
    replyCalls.length = 0
    globalUpsertedSessions.length = 0
    globalUpsertedSessionBatches.length = 0
    globalActiveSessions = []
    pialoRouteRequests.length = 0
    beforeArchiveRouteResolve = null
    archiveBatchResponse = { status: 404, body: { error: "not found" } }
  })

  test("archives held sessions in one request and reconciles the stores once", async () => {
    globalActiveSessions = [liveSession("session-a"), liveSession("session-b")]
    archiveBatchResponse = {
      status: 200,
      body: { archived: [archivedSession("session-a"), archivedSession("session-b")], failedIds: [] },
    }
    const source = createStore({}, { session: [liveSession("session-a"), liveSession("session-b")] })
    const { archiveSessions, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    const result = await archiveSessions(["session-a", "session-b"])

    expect(result).toEqual({ archivedIds: ["session-a", "session-b"], failedIds: [] })
    expect(pialoRouteRequests).toHaveLength(1)
    expect(pialoRouteRequests[0].path).toBe("/api/pialo/sessions/archive")
    expect(pialoRouteRequests[0].body).toMatchObject({ directory: "/test/project", ids: ["session-a", "session-b"] })
    // The point of the batch: no per-session SDK call, and one store write for
    // the whole set instead of one per session.
    expect(replyCalls.filter((call) => call.method === "session.rename")).toEqual([])
    expect(globalUpsertedSessionBatches).toHaveLength(1)
    expect(source.getState().session).toEqual([])
    expect(source.getState().sessionRevision).toBe(1)
  })

  test("batches sessions held only by the live directory store", async () => {
    archiveBatchResponse = {
      status: 200,
      body: { archived: [archivedSession("session-a")], failedIds: [] },
    }
    const source = createStore({}, { session: [liveSession("session-a")] })
    const { archiveSessions, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    const result = await archiveSessions(["session-a"])

    expect(result).toEqual({ archivedIds: ["session-a"], failedIds: [] })
    expect(pialoRouteRequests).toHaveLength(1)
    expect(pialoRouteRequests[0].path).toBe("/api/pialo/sessions/archive")
    expect(pialoRouteRequests[0].body).toMatchObject({ directory: "/test/project", ids: ["session-a"] })
    expect(replyCalls.filter((call) => call.method === "session.rename")).toEqual([])
  })

  test("reports the sessions the server could not archive without losing the rest", async () => {
    globalActiveSessions = [liveSession("session-a"), liveSession("session-b")]
    archiveBatchResponse = {
      status: 200,
      body: { archived: [archivedSession("session-a")], failedIds: ["session-b"] },
    }
    const source = createStore({}, { session: [liveSession("session-a"), liveSession("session-b")] })
    const { archiveSessions, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    const result = await archiveSessions(["session-a", "session-b"])

    expect(result).toEqual({ archivedIds: ["session-a"], failedIds: ["session-b"] })
    expect(source.getState().session.map((item) => item.id)).toEqual(["session-b"])
  })

  test("reports every session as failed when the runtime does not serve the route", async () => {
    globalActiveSessions = [liveSession("session-a"), liveSession("session-b")]
    archiveBatchResponse = { status: 501, body: { error: "not supported in VS Code" } }
    const source = createStore({}, { session: [liveSession("session-a"), liveSession("session-b")] })
    const { archiveSessions, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    const result = await archiveSessions(["session-a", "session-b"])

    // Archive is Pialo's own route now, so a runtime that does not serve
    // it cannot archive at all — the sessions stay put rather than vanishing
    // locally on an unconfirmed write.
    expect(result.archivedIds).toEqual([])
    expect(result.failedIds.sort()).toEqual(["session-a", "session-b"])
    expect(source.getState().session.map((item) => item.id)).toEqual(["session-a", "session-b"])
  })

  test("treats a malformed batch answer as unavailable instead of as an empty success", async () => {
    globalActiveSessions = [liveSession("session-a")]
    archiveBatchResponse = { status: 200, body: { archived: [{ title: "no id" }], failedIds: [] } }
    const source = createStore({}, { session: [liveSession("session-a")] })
    const { archiveSessions, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    const result = await archiveSessions(["session-a"])

    expect(result.archivedIds).toEqual([])
    expect(result.failedIds).toEqual(["session-a"])
    expect(source.getState().session.map((item) => item.id)).toEqual(["session-a"])
  })

  test("keeps a session with a btw fork on the per-session path", async () => {
    const ordinary = [liveSession("session-a"), liveSession("session-b")]
    const parentWithFork = liveSession("session-parent", { pialo: { btwSessionID: "session-fork" } })
    globalActiveSessions = [...ordinary, parentWithFork]
    archiveBatchResponse = {
      status: 200,
      body: { archived: [archivedSession("session-a"), archivedSession("session-b")], failedIds: [] },
    }
    const source = createStore({}, { session: [...ordinary, parentWithFork] })
    const { archiveSessions, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    await archiveSessions(["session-a", "session-b", "session-parent"])

    // Unlinking a btw fork rewrites another session's metadata.
    const archiveRequests = pialoRouteRequests.filter((request) => request.path.endsWith("/archive"))
    expect(archiveRequests.map((request) => request.body.ids)).toEqual([
      ["session-a", "session-b"],
      ["session-parent"],
    ])
  })

  test("does not reconcile a batch answered after a runtime switch", async () => {
    globalActiveSessions = [liveSession("session-a")]
    archiveBatchResponse = {
      status: 200,
      body: { archived: [archivedSession("session-a")], failedIds: [] },
    }
    const source = createStore({}, { session: [liveSession("session-a")] })
    const { getRuntimeKey, switchRuntimeEndpoint } = await import("../lib/runtime-switch")
    switchRuntimeEndpoint({ apiBaseUrl: "http://archive-bulk-a.test", runtimeKey: "archive-bulk-a" })
    const capturedRuntimeKey = getRuntimeKey()
    const { archiveSessions, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    const pending = archiveSessions(["session-a"], { expectedRuntimeKey: capturedRuntimeKey })
    switchRuntimeEndpoint({ apiBaseUrl: "http://archive-bulk-b.test", runtimeKey: "archive-bulk-b" })
    const result = await pending

    expect(result).toEqual({ archivedIds: [], failedIds: ["session-a"] })
    expect(source.getState().session.map((item) => item.id)).toEqual(["session-a"])
    expect(globalUpsertedSessionBatches).toEqual([])
  })
})

describe("session restore (unarchive)", () => {
  // The route answers with stamps; the full record comes from the archived
  // list the global store already holds.
  const restored = (id: string, directory: string, archivedAt: number | null = null) => {
    globalArchivedSessions.push({
      id,
      projectID: "project-main",
      directory,
      title: `Title ${id}`,
      time: { created: 1, updated: 1, archived: 5 },
    } as unknown as Session)
    return { id, archivedAt }
  }

  beforeEach(async () => {
    replyCalls.length = 0
    registeredSessionDirectories.length = 0
    movedSessionDirectories.length = 0
    globalUpsertedSessions.length = 0
    globalActiveSessions.length = 0
    globalArchivedSessions.length = 0
    pialoRouteRequests.length = 0
    beforeArchiveRouteResolve = null
    unarchiveBatchResponse = { status: 404, body: { error: "not found" } }
    activeStatusSnapshot = {}
    readActiveStatusSnapshot = async () => activeStatusSnapshot
    runtimeKey = "default-runtime"
    globalHasLoaded = true
    deletedChatDirectories.length = 0
    const { resetSessionOrdering } = await import("./session-ordering")
    resetSessionOrdering()
  })

  test("does not restore locally until the server returns the restored session", async () => {
    const source = createStore({}, { session: [] })
    const { unarchiveSession, setActionRefs } = await import("./session-actions")
    const { takeSessionActionFailure } = await import("./session-action-failures")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    expect(await unarchiveSession("session-a")).toBe(false)
    expect(takeSessionActionFailure(["session-a"])?.message).toContain("unarchive failed")
    expect(globalUpsertedSessions).toEqual([])
    expect(registeredSessionDirectories).toEqual([])
    const { useSessionOrderingStore } = await import("./session-ordering")
    expect(useSessionOrderingStore.getState().rankById.has("session-a")).toBe(false)
  })

  test("upserts the restored session and re-registers its directory after confirmation", async () => {
    unarchiveBatchResponse = { status: 200, body: { restored: [restored("session-a", "/test/project")], failedIds: [] } }
    const source = createStore({}, { session: [] })
    const { unarchiveSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    expect(await unarchiveSession("session-a")).toBe(true)
    expect(pialoRouteRequests).toHaveLength(1)
    expect(pialoRouteRequests[0].path).toBe("/api/pialo/sessions/unarchive")
    expect(pialoRouteRequests[0].body).toMatchObject({ ids: ["session-a"] })
    expect((globalUpsertedSessions[0] as Session)?.time?.archived).toBeUndefined()
    expect((globalUpsertedSessions[0] as Session)?.title).toBe("Title session-a")
    expect(registeredSessionDirectories).toEqual([{ sessionID: "session-a", directory: "/test/project" }])
    const { useSessionOrderingStore } = await import("./session-ordering")
    const rank = useSessionOrderingStore.getState().rankById.get("session-a")
    expect(rank ?? 0).toBeGreaterThan(0)
  })

  test("restores a parent together with its archived subsessions", async () => {
    const parent = restored("parent", "/test/project")
    globalArchivedSessions.push(
      { ...sessionFixture("child"), directory: "/test/project", parentID: "parent", time: { created: 1, updated: 1, archived: 5 } } as unknown as Session,
      { ...sessionFixture("grandchild"), directory: "/test/project", parentID: "child", time: { created: 1, updated: 1, archived: 5 } } as unknown as Session,
    )
    beforeArchiveRouteResolve = (path) => {
      if (!path.endsWith("/unarchive")) return
      const ids = pialoRouteRequests.at(-1)?.body.ids
      const id = Array.isArray(ids) ? String(ids[0]) : ""
      unarchiveBatchResponse = { status: 200, body: { restored: [id === "parent" ? parent : { id, archivedAt: null }], failedIds: [] } }
    }
    const source = createStore({}, { session: [] })
    const { unarchiveSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    expect(await unarchiveSession("parent")).toBe(true)
    expect(pialoRouteRequests.map((request) => request.body.ids)).toEqual([["parent"], ["child"], ["grandchild"]])
  })

  test("restores a source session while leaving its archived forks untouched", async () => {
    globalArchivedSessions.push(
      { ...archivedFixture("fork"), fork: { sessionID: "session-a", boundary: { type: "through", messageID: "message" } } },
      { ...archivedFixture("promoted"), metadata: { pialo: { btwPromoted: true } }, fork: { sessionID: "session-a", boundary: { type: "through", messageID: "message" } } },
    )
    beforeArchiveRouteResolve = (path) => {
      if (!path.endsWith("/unarchive")) return
      const ids = pialoRouteRequests.at(-1)?.body.ids
      const id = Array.isArray(ids) ? String(ids[0]) : ""
      unarchiveBatchResponse = { status: 200, body: { restored: [{ id, archivedAt: null }], failedIds: [] } }
    }
    const source = createStore({}, { session: [] })
    const { unarchiveSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    expect(await unarchiveSession("session-a")).toBe(true)
    expect(pialoRouteRequests.map((request) => request.body.ids)).toEqual([["session-a"]])
  })

  test("restores a subsession on its own when its parent is active", async () => {
    globalActiveSessions = [sessionFixture("parent")]
    globalArchivedSessions.push({ ...archivedFixture("child"), parentID: "parent" }, { ...archivedFixture("grandchild"), parentID: "child" })
    beforeArchiveRouteResolve = (path) => {
      if (!path.endsWith("/unarchive")) return
      const ids = pialoRouteRequests.at(-1)?.body.ids
      unarchiveBatchResponse = { status: 200, body: { restored: [{ id: Array.isArray(ids) ? String(ids[0]) : "", archivedAt: null }], failedIds: [] } }
    }
    const source = createStore({}, { session: [] })
    const { unarchiveSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    // Its own archived subsessions come back with it.
    expect(await unarchiveSession("child")).toBe(true)
    expect(pialoRouteRequests.map((request) => request.body.ids)).toEqual([["child"], ["grandchild"]])
  })

  test("never restores a subsession of an archived or unknown parent on its own", async () => {
    globalArchivedSessions.push(
      { ...sessionFixture("child"), directory: "/test/project", parentID: "parent", time: { created: 1, updated: 1, archived: 5 } } as unknown as Session,
    )
    unarchiveBatchResponse = { status: 200, body: { restored: [{ id: "child", archivedAt: null }], failedIds: [] } }
    const source = createStore({}, { session: [] })
    const { unarchiveSession, unarchiveSessions, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    expect(await unarchiveSession("child")).toBe(false)
    expect(await unarchiveSessions(["child"])).toEqual({ restoredIds: [], failedIds: ["child"] })
    expect(pialoRouteRequests).toEqual([])

    // The same once the parent is known and archived.
    globalArchivedSessions.push(archivedFixture("parent"))
    expect(await unarchiveSession("child")).toBe(false)
    expect(pialoRouteRequests).toEqual([])

    // Undo puts back exactly what an archive just moved, subsessions included.
    expect(await unarchiveSessions(["child"], { undo: true })).toEqual({ restoredIds: ["child"], failedIds: [] })
  })

  test("archive then immediately restore recovers the running status instead of treating an old snapshot as idle", async () => {
    archiveBatchResponse = { status: 200, body: { archived: [{ id: "session-a", archivedAt: 2 }], failedIds: [] } }
    unarchiveBatchResponse = { status: 200, body: { restored: [restored("session-a", "/test/project")], failedIds: [] } }
    activeStatusSnapshot = { "session-a": { type: "busy" } }
    const source = createStore({}, {
      session: [{ ...sessionFixture("session-a"), directory: "/test/project" }],
      session_status: { "session-a": { type: "busy" } },
      sessionStatusReady: true,
    })
    const { archiveSession, unarchiveSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    expect(await archiveSession("session-a")).toBe(true)
    expect(source.getState().session_status["session-a"]).toBeUndefined()
    expect(source.getState().sessionStatusInvalidated?.["session-a"]).toBe(true)
    expect(await unarchiveSession("session-a")).toBe(true)
    expect(source.getState().session_status["session-a"]).toEqual({ type: "busy" })
    expect(source.getState().sessionStatusInvalidated?.["session-a"]).toBeUndefined()
  })

  test("reads the owning space's status before settling a restored session", async () => {
    const spaceDirectory = "/spaces/a1b2c3d4e5f6/app"
    unarchiveBatchResponse = { status: 200, body: { restored: [restored("session-a", spaceDirectory)], failedIds: [] } }
    const source = createStore({}, { sessionStatusReady: true, sessionStatusInvalidated: { "session-a": true } })
    const statusReadDirectories: Array<string | null | undefined> = []
    readActiveStatusSnapshot = async (directory): Promise<Record<string, SessionStatus>> => {
      expect(source.getState().sessionStatusInvalidated?.["session-a"]).toBe(true)
      expect(source.getState().session_status["session-a"]).toBeUndefined()
      statusReadDirectories.push(directory)
      return directory === spaceDirectory ? { "session-a": { type: "busy" } } : {}
    }
    const { unarchiveSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([[spaceDirectory, source]]), () => "/test/project")

    expect(await unarchiveSession("session-a")).toBe(true)
    expect(statusReadDirectories).toEqual([spaceDirectory])
    expect(source.getState().session_status["session-a"]).toEqual({ type: "busy" })
    expect(source.getState().sessionStatusInvalidated?.["session-a"]).toBeUndefined()
  })

  test("a failed restore status read leaves the session unknown without undoing the restore", async () => {
    unarchiveBatchResponse = { status: 200, body: { restored: [restored("session-a", "/test/project")], failedIds: [] } }
    activeStatusSnapshot = null
    const source = createStore({}, { sessionStatusReady: true, sessionStatusInvalidated: { "session-a": true } })
    const { unarchiveSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    expect(await unarchiveSession("session-a")).toBe(true)
    expect(source.getState().session_status["session-a"]).toBeUndefined()
    expect(source.getState().sessionStatusInvalidated?.["session-a"]).toBe(true)
  })

  test("a runtime switch during the status read keeps a confirmed restore in restoredIds", async () => {
    unarchiveBatchResponse = { status: 200, body: { restored: [restored("session-a", "/test/project")], failedIds: [] } }
    const source = createStore({}, { sessionStatusReady: true, sessionStatusInvalidated: { "session-a": true } })
    const { switchRuntimeEndpoint } = await import("../lib/runtime-switch")
    const { takeSessionActionFailure } = await import("./session-action-failures")
    const { unarchiveSessions, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")
    takeSessionActionFailure(["session-a", "session-b"])
    readActiveStatusSnapshot = async () => {
      switchRuntimeEndpoint({ apiBaseUrl: "http://restore-status-runtime-b.test", runtimeKey: "restore-status-runtime-b" })
      return { "session-a": { type: "busy" } }
    }

    expect(await unarchiveSessions(["session-a", "session-b"])).toEqual({
      restoredIds: ["session-a"], failedIds: ["session-b"],
    })
    expect(globalUpsertedSessions).toHaveLength(1)
    expect(source.getState().session_status["session-a"]).toBeUndefined()
    expect(source.getState().sessionStatusInvalidated?.["session-a"]).toBe(true)
    expect(pialoRouteRequests.map((request) => request.body.ids)).toEqual([["session-a"]])
    // A confirmed restore is not an action failure; the unattempted ID has no server error either.
    expect(takeSessionActionFailure(["session-a", "session-b"])).toBeNull()
  })

  test("a rejected status read cannot turn an already-confirmed restore into an action failure", async () => {
    unarchiveBatchResponse = { status: 200, body: { restored: [restored("session-a", "/test/project")], failedIds: [] } }
    const source = createStore({}, { sessionStatusReady: true, sessionStatusInvalidated: { "session-a": true } })
    const { takeSessionActionFailure } = await import("./session-action-failures")
    const { unarchiveSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")
    takeSessionActionFailure(["session-a"])
    readActiveStatusSnapshot = async () => { throw new Error("status read failed") }

    expect(await unarchiveSession("session-a")).toBe(true)
    expect(globalUpsertedSessions).toHaveLength(1)
    expect(source.getState().sessionStatusInvalidated?.["session-a"]).toBe(true)
    expect(takeSessionActionFailure(["session-a"])).toBeNull()
  })

  test("a status event during the restore read wins over its older snapshot", async () => {
    unarchiveBatchResponse = { status: 200, body: { restored: [restored("session-a", "/test/project")], failedIds: [] } }
    let resolveSnapshot: (snapshot: Record<string, SessionStatus>) => void = () => undefined
    let notifyReadStart: () => void = () => undefined
    const readStarted = new Promise<void>((resolve) => { notifyReadStart = resolve })
    readActiveStatusSnapshot = () => {
      notifyReadStart()
      return new Promise((resolve) => { resolveSnapshot = resolve })
    }
    const source = createStore({}, { sessionStatusReady: true, sessionStatusInvalidated: { "session-a": true } })
    const { unarchiveSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    const restoring = unarchiveSession("session-a")
    await readStarted
    source.setState({ session_status: { "session-a": { type: "busy" } }, sessionStatusInvalidated: {} })
    resolveSnapshot({})
    expect(await restoring).toBe(true)
    expect(source.getState().session_status["session-a"]).toEqual({ type: "busy" })
    expect(source.getState().sessionStatusInvalidated?.["session-a"]).toBeUndefined()
  })

  test("fails when the server keeps the session archived", async () => {
    unarchiveBatchResponse = { status: 200, body: { restored: [restored("session-a", "/test/project", 2)], failedIds: [] } }
    const source = createStore({}, { session: [] })
    const { unarchiveSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    // A silent server-side no-op must surface as a failure, not a success toast.
    expect(await unarchiveSession("session-a")).toBe(false)
    expect(globalUpsertedSessions).toEqual([])
    expect(registeredSessionDirectories).toEqual([])
    const { useSessionOrderingStore } = await import("./session-ordering")
    expect(useSessionOrderingStore.getState().rankById.has("session-a")).toBe(false)
  })

  test("fails when the answer omits the session that was asked for", async () => {
    unarchiveBatchResponse = { status: 200, body: { restored: [], failedIds: ["session-a"] } }
    const source = createStore({}, { session: [] })
    const { unarchiveSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    expect(await unarchiveSession("session-a")).toBe(false)
    expect(globalUpsertedSessions).toEqual([])
  })

  test("restores a worktree session into its own directory, not the parent project", async () => {
    const worktreeDirectory = "/projects/main/.worktrees/feature-a"
    unarchiveBatchResponse = { status: 200, body: { restored: [restored("session-worktree", worktreeDirectory)], failedIds: [] } }

    const { unarchiveSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([[worktreeDirectory, createStore({})]]), () => worktreeDirectory)

    expect(await unarchiveSession("session-worktree")).toBe(true)
    expect(movedSessionDirectories).toEqual([])
    expect(registeredSessionDirectories).toEqual([{ sessionID: "session-worktree", directory: worktreeDirectory }])
    expect((globalUpsertedSessions[0] as SessionWithDirectory).directory).toBe(worktreeDirectory)
  })

  test("rejects a restore response that arrives after a runtime switch", async () => {
    unarchiveBatchResponse = { status: 200, body: { restored: [restored("session-a", "/test/project")], failedIds: [] } }
    const source = createStore({}, { session: [] })
    const { getRuntimeKey, switchRuntimeEndpoint } = await import("../lib/runtime-switch")
    switchRuntimeEndpoint({ apiBaseUrl: "http://restore-runtime-a.test", runtimeKey: "restore-runtime-a" })
    beforeArchiveRouteResolve = () => {
      switchRuntimeEndpoint({ apiBaseUrl: "http://restore-runtime-b.test", runtimeKey: "restore-runtime-b" })
    }
    const { unarchiveSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    expect(await unarchiveSession("session-a")).toBe(false)
    expect(getRuntimeKey()).toBe("restore-runtime-b")
    // The stale response must not reconcile the runtime the user switched to.
    expect(globalUpsertedSessions).toEqual([])
    expect(registeredSessionDirectories).toEqual([])
    const { useSessionOrderingStore } = await import("./session-ordering")
    expect(useSessionOrderingStore.getState().rankById.has("session-a")).toBe(false)
  })

  test("keeps confirmed sessions and fails the rest when the runtime changes mid-batch", async () => {
    unarchiveBatchResponse = {
      status: 200,
      body: {
        restored: [
          restored("session-a", "/test/project"),
          restored("session-b", "/test/project"),
        ],
        failedIds: [],
      },
    }
    const source = createStore({}, { session: [] })
    const { switchRuntimeEndpoint } = await import("../lib/runtime-switch")
    switchRuntimeEndpoint({ apiBaseUrl: "http://restore-batch-a.test", runtimeKey: "restore-batch-a" })
    let requests = 0
    beforeArchiveRouteResolve = () => {
      requests += 1
      if (requests === 2) {
        switchRuntimeEndpoint({ apiBaseUrl: "http://restore-batch-b.test", runtimeKey: "restore-batch-b" })
      }
    }
    const { unarchiveSessions, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    const result = await unarchiveSessions(["session-a", "session-b", "session-c"])

    // session-a was confirmed before the switch and stays restored; session-b's
    // response is stale and session-c is never attempted, so both are reported
    // as failures instead of being silently dropped.
    expect(result).toEqual({ restoredIds: ["session-a"], failedIds: ["session-b", "session-c"] })
    expect(globalUpsertedSessions).toHaveLength(1)
    // session-c must not reach the server after the runtime changed.
    expect(pialoRouteRequests.map((request) => request.body.ids)).toEqual([["session-a"], ["session-b"]])
  })
})

describe("updateSessionTitle live state", () => {
  beforeEach(() => {
    replyCalls.length = 0
    globalUpsertedSessions.length = 0
    sessionRecords.clear()
    globalArchivedSessions.length = 0
  })

  test("updates the live directory store after renaming", async () => {
    const oldSession = { ...sessionFixture("session-a"), title: "Old Title" }
    const sessionStore = createStore({}, { session: [oldSession] })
    const childStores = createChildStores([["/test/project", sessionStore]])
    sessionRecords.set("session-a", oldSession)

    const { setActionRefs, updateSessionTitle } = await import("./session-actions")
    setActionRefs(childStores, () => "/current/project")

    await updateSessionTitle("session-a", "New Title")

    const renameCall = replyCalls.find((call) => call.method === "session.rename")
    expect(renameCall?.params.sessionID).toBe("session-a")
    expect(renameCall?.params.title).toBe("New Title")
    expect(renameCall?.params.directory).toBe("/test/project")
    // `session.update` answers with nothing, so the published record is the
    // re-read session rather than a locally patched copy.
    expect((globalUpsertedSessions[0] as Session)?.title).toBe("New Title")
    expect(sessionStore.getState().session[0].title).toBe("New Title")
  })

  test("renames a worktree session against its own directory, not the project root that indexes its status", async () => {
    const worktreeSession = { ...sessionFixture("session-wt"), directory: "/test/project/.worktrees/feature", title: "Old Title" }
    globalActiveSessions = [worktreeSession]
    sessionRecords.set("session-wt", worktreeSession)
    // The project root's store knows the session only through the status index
    // it receives for its worktrees; the session record itself lives elsewhere.
    const rootStore = createStore({}, { session: [], session_status: { "session-wt": { type: "idle" } } })
    const childStores = createChildStores([["/test/project", rootStore]])

    const { setActionRefs, updateSessionTitle } = await import("./session-actions")
    setActionRefs(childStores, () => "/test/project")

    await updateSessionTitle("session-wt", "New Title")

    const renameCall = replyCalls.find((call) => call.method === "session.rename")
    expect(renameCall?.params.directory).toBe("/test/project/.worktrees/feature")
    globalActiveSessions = []
  })

  test("keeps the archive state the store tracks when the host cache still carries the older stamp", async () => {
    // Renamed from the sidebar right after a restore from the archive page: the host cache was
    // last listed while the session was archived and still carries the stamp.
    const restored = { ...sessionFixture("session-a"), title: "Old Title" }
    globalActiveSessions = [restored]
    sessionRecords.set("session-a", { ...restored, time: { ...restored.time, archived: 2 } })
    const { setActionRefs, updateSessionTitle } = await import("./session-actions")
    setActionRefs(createChildStores([['/test/project', createStore({}, { session: [] })]]), () => "/test/project")

    await updateSessionTitle("session-a", "New Title")

    expect(globalUpsertedSessions[0]).toMatchObject({ title: "New Title" })
    expect((globalUpsertedSessions[0] as Session).time.archived).toBeUndefined()

    // The other way round: archived since the cache's last list, so the re-read record has no stamp.
    globalActiveSessions = [{ ...restored, title: "New Title", time: { ...restored.time, archived: 3 } }]
    sessionRecords.set("session-a", { ...restored, title: "New Title" })
    globalUpsertedSessions.length = 0

    await updateSessionTitle("session-a", "Renamed")

    expect(globalUpsertedSessions[0]).toMatchObject({ title: "Renamed" })
    expect((globalUpsertedSessions[0] as Session).time.archived).toBe(3)
    globalActiveSessions = []
  })

  test("does not write metadata when the host reports a read failure", async () => {
    const session = { ...sessionFixture("session-unavailable"), metadataUnavailable: true }
    sessionRecords.set(session.id, session)
    metadataUpdates.length = 0
    const { setActionRefs, patchSessionMetadata } = await import("./session-actions")
    setActionRefs(createChildStores([['/test/project', createStore({}, { session: [session] })]]), () => "/test/project")
    try {
      await expect(patchSessionMetadata(session.id, "/test/project", () => ({ pinned: true }))).rejects.toThrow("metadata is unavailable")
      expect(metadataUpdates).toEqual([])
    } finally {
      sessionRecords.delete(session.id)
    }
  })

  test("recomputes a metadata patch against a concurrent writer's value", async () => {
    const session = sessionFixture("session-cas")
    sessionRecords.set(session.id, session)
    metadataUpdates.length = 0
    metadataConflict = { items: ["other"] }
    metadataRouteResponse = { status: 200, body: { items: ["other", "mine"] } }
    const { setActionRefs, patchSessionMetadata } = await import("./session-actions")
    setActionRefs(createChildStores([['/test/project', createStore({}, { session: [session] })]]), () => "/test/project")
    try {
      await patchSessionMetadata(session.id, "/test/project", (metadata) => ({ ...metadata, items: [...(Array.isArray(metadata.items) ? metadata.items : []), "mine"] }))
      expect(metadataUpdates.map((update) => update.patch)).toEqual([{ items: ["mine"] }, { items: ["other", "mine"] }])
    } finally {
      metadataConflict = null
      metadataRouteResponse = null
      sessionRecords.delete(session.id)
    }
  })

  test("a metadata patch keeps the archive state the store tracks as well", async () => {
    const restored = { ...sessionFixture("session-a"), title: "Old Title" }
    globalActiveSessions = [restored]
    sessionRecords.set("session-a", { ...restored, time: { ...restored.time, archived: 2 } })
    metadataRouteResponse = { status: 200, body: { pinned: true } }
    const { setActionRefs, patchSessionMetadata } = await import("./session-actions")
    setActionRefs(createChildStores([['/test/project', createStore({}, { session: [] })]]), () => "/test/project")

    await patchSessionMetadata("session-a", "/test/project", (metadata) => ({ ...metadata, pinned: true }))

    expect(metadataUpdates.at(-1)?.patch).toMatchObject({ pinned: true })
    expect(globalUpsertedSessions[0]).toMatchObject({ metadata: { pinned: true } })
    expect((globalUpsertedSessions[0] as Session).time.archived).toBeUndefined()
    metadataRouteResponse = null
    globalActiveSessions = []
  })
})

describe("optimisticSend target directory", () => {
  beforeEach(() => {
    replyCalls.length = 0
    commitRevertError = null
  })

  test("passes the prompt directory to optimistic state during session switch races", async () => {
    const currentStore = createStore({})
    const targetStore = createStore({})
    const childStores = createChildStores([
      ["/current/project", currentStore],
      ["/target/project", targetStore],
    ])
    let optimisticAdd: OptimisticAddCall | null = null
    let optimisticRemove: OptimisticRemoveCall | null = null
    let sentMessageID = ""

    const { optimisticSend, setActionRefs, setOptimisticRefs } = await import("./session-actions")
    setActionRefs(childStores, () => "/current/project")
    setOptimisticRefs(
      (input) => {
        optimisticAdd = input
      },
      (input) => {
        optimisticRemove = input
      },
    )

    await optimisticSend({
      sessionId: "session-new",
      directory: "/target/project",
      content: "hello",
      send: async (messageID) => {
        sentMessageID = messageID
      },
    })

    expect(optimisticAdd).not.toBeNull()
    const add = optimisticAdd as unknown as OptimisticAddCall
    expect(add.directory).toBe("/target/project")
    expect(add.sessionID).toBe("session-new")
    expect(add.message.id).toBe(sentMessageID)
    expect(optimisticRemove).toBe(null)
    expect(targetStore.getState().session_status["session-new"]?.type).toBe("busy")
    expect(currentStore.getState().session_status["session-new"]).toBe(undefined)
  })

  test("marks the prompt as being sent until its request settles, accepted or rejected", async () => {
    const targetStore = createStore({})
    const childStores = createChildStores([["/target/project", targetStore]])
    const { optimisticSend, setActionRefs, setOptimisticRefs } = await import("./session-actions")
    const { hasPromptInFlight } = await import("./prompts-in-flight")
    setActionRefs(childStores, () => "/target/project")
    setOptimisticRefs(() => {}, () => {})

    let inFlightDuringSend = false
    await optimisticSend({
      sessionId: "session-cold",
      directory: "/target/project",
      content: "hello",
      send: async () => { inFlightDuringSend = hasPromptInFlight("session-cold") },
    })
    expect(inFlightDuringSend).toBe(true)
    expect(hasPromptInFlight("session-cold")).toBe(false)

    await expect(optimisticSend({
      sessionId: "session-cold",
      directory: "/target/project",
      content: "again",
      send: async () => { throw new Error("rejected") },
    })).rejects.toThrow("rejected")
    expect(hasPromptInFlight("session-cold")).toBe(false)
    expect(targetStore.getState().session_status["session-cold"]?.type).toBe("idle")
  })

  // A rejected steer must not turn a turn that is still running into an idle session:
  // the composer would swap Stop for Send while the agent keeps working.
  test("keeps an already running turn running when the send is rejected", async () => {
    const targetStore = createStore({}, { session_status: { "session-running": { type: "busy" } } })
    const childStores = createChildStores([["/target/project", targetStore]])
    const { optimisticSend, setActionRefs, setOptimisticRefs } = await import("./session-actions")
    setActionRefs(childStores, () => "/target/project")
    setOptimisticRefs(() => {}, () => {})

    await expect(optimisticSend({
      sessionId: "session-running",
      directory: "/target/project",
      content: "steer me",
      send: async () => { throw new Error("Agent is already processing.") },
    })).rejects.toThrow("Agent is already processing.")

    expect(targetStore.getState().session_status["session-running"]?.type).toBe("busy")
  })

  test("commits the new branch locally and discards its optimistic shadow when sending after a revert", async () => {
    const retainedMessage = { id: "msg_ffffffffffffRetained", role: "user", sessionID: "session-reverted", time: { created: 1 } } as Message
    const revertedMessage = { id: "msg_000000000000Reverted", role: "user", sessionID: "session-reverted", time: { created: 2 } } as Message
    const targetStore = createStore({}, {
      session: [{ id: "session-reverted", revert: { messageID: revertedMessage.id } } as Session],
      message: { "session-reverted": [retainedMessage, revertedMessage] },
      part: { [revertedMessage.id]: [{ id: "part_2", type: "text", text: "old branch" } as Part] },
    })
    const childStores = createChildStores([["/target/project", targetStore]])
    let optimisticMessage: Message | null = null
    const optimisticShadow = new Set([revertedMessage.id])

    const { optimisticSend, setActionRefs, setOptimisticRefs } = await import("./session-actions")
    setActionRefs(childStores, () => "/target/project")
    setOptimisticRefs(
      (input) => {
        optimisticMessage = input.message
        optimisticShadow.add(input.message.id)
        targetStore.setState((state) => ({
          message: { ...state.message, [input.sessionID]: [...(state.message[input.sessionID] ?? []), input.message] },
          part: { ...state.part, [input.message.id]: input.parts },
        }))
      },
      () => {},
      (input) => optimisticShadow.delete(input.messageID),
    )

    await optimisticSend({
      sessionId: "session-reverted",
      directory: "/target/project",
      content: "new branch",
      send: async () => {},
    })

    expect(targetStore.getState().session[0].revert).toBe(undefined)
    expect(targetStore.getState().message["session-reverted"].map((message) => message.id)).toEqual([
      retainedMessage.id,
      (optimisticMessage as unknown as Message).id,
    ])
    expect(targetStore.getState().part[revertedMessage.id]).toBe(undefined)
    expect(optimisticShadow.has(revertedMessage.id)).toBe(false)
    expect(optimisticShadow.has((optimisticMessage as unknown as Message).id)).toBe(true)
  })

  // A failed send puts the revert back only while the server still has it staged.
  for (const { outcome, commit, serverStaged, restored } of [
    { outcome: "before the commit", commit: "none", serverStaged: true, restored: true },
    { outcome: "after the server committed the revert", commit: "answered", serverStaged: false, restored: false },
    { outcome: "after a lost commit response the server applied", commit: "lost", serverStaged: false, restored: false },
    { outcome: "after a lost commit response the server did not apply", commit: "lost", serverStaged: true, restored: true },
  ] as const) test(`${restored ? "restores" : "keeps dropped"} the reverted branch when sending fails ${outcome}`, async () => {
    const retainedMessage = { id: "msg_ffffffffffffRetained", role: "user", sessionID: "session-reverted", time: { created: 1 } } as Message
    const revertedMessage = { id: "msg_000000000000Reverted", role: "user", sessionID: "session-reverted", time: { created: 2 } } as Message
    const revertedPart = { id: "part_2", type: "text", text: "old branch" } as Part
    const targetStore = createStore({}, {
      session: [{ id: "session-reverted", revert: { messageID: revertedMessage.id } } as Session],
      message: { "session-reverted": [retainedMessage, revertedMessage] },
      part: { [revertedMessage.id]: [revertedPart] },
    })
    const childStores = createChildStores([["/target/project", targetStore]])
    sessionRecords.set("session-reverted", serverStaged ? { ...sessionFixture("session-reverted"), revert: { messageID: revertedMessage.id } } : sessionFixture("session-reverted"))
    if (commit === "lost") commitRevertError = Object.assign(new Error("gateway timeout"), { status: 504 })

    const { optimisticSend, setActionRefs, setOptimisticRefs } = await import("./session-actions")
    setActionRefs(childStores, () => "/target/project")
    setOptimisticRefs(
      (input) => targetStore.setState((state) => ({
        message: { ...state.message, [input.sessionID]: [...(state.message[input.sessionID] ?? []), input.message] },
        part: { ...state.part, [input.message.id]: input.parts },
      })),
      (input) => targetStore.setState((state) => ({
        message: { ...state.message, [input.sessionID]: (state.message[input.sessionID] ?? []).filter((message) => message.id !== input.messageID) },
        part: Object.fromEntries(Object.entries(state.part).filter(([messageID]) => messageID !== input.messageID)),
      })),
    )

    await expect(optimisticSend({
      sessionId: "session-reverted",
      directory: "/target/project",
      content: "new branch",
      send: async (_messageID, _context, commitRevert) => {
        if (commit !== "none") await commitRevert?.()
        throw new Error("rejected")
      },
    })).rejects.toThrow()

    expect(targetStore.getState().session[0].revert).toEqual(restored ? { messageID: revertedMessage.id } : undefined)
    expect(targetStore.getState().message["session-reverted"]).toEqual(restored ? [retainedMessage, revertedMessage] : [retainedMessage])
    expect(targetStore.getState().part[revertedMessage.id]).toEqual(restored ? [revertedPart] : undefined)
  })

  test("runs appendSubmissions before revert cleanup and optimistic insertion", async () => {
    const revertedMessage = { id: "msg_000000000000Reverted", role: "user", sessionID: "session-reverted", time: { created: 2 } } as Message
    const targetStore = createStore({}, {
      session: [{ id: "session-reverted", revert: { messageID: revertedMessage.id } } as Session],
      message: { "session-reverted": [revertedMessage] },
      part: { [revertedMessage.id]: [{ id: "part_2", type: "text", text: "old branch" } as Part] },
    })
    const childStores = createChildStores([["/target/project", targetStore]])
    const callOrder: string[] = []

    const { optimisticSend, setActionRefs, setOptimisticRefs } = await import("./session-actions")
    setActionRefs(childStores, () => "/target/project")
    setOptimisticRefs(
      () => {
        callOrder.push("optimistic-add")
      },
      () => {},
      () => {
        callOrder.push("revert-confirm")
      },
    )

    await optimisticSend({
      sessionId: "session-reverted",
      directory: "/target/project",
      content: "new branch",
      appendSubmissions: () => {
        callOrder.push("append")
      },
      send: async () => {},
    })

    expect(callOrder).toEqual(["append", "revert-confirm", "optimistic-add"])
  })

  test("runs appendSubmissions once for a definite rejection", async () => {
    const targetStore = createStore({})
    const childStores = createChildStores([["/target/project", targetStore]])
    let appendCalls = 0

    const { optimisticSend, setActionRefs, setOptimisticRefs } = await import("./session-actions")
    setActionRefs(childStores, () => "/target/project")
    setOptimisticRefs(
      () => {},
      () => {},
    )

    await expect(optimisticSend({
      sessionId: "session-rejected",
      directory: "/target/project",
      content: "hello",
      appendSubmissions: () => {
        appendCalls += 1
      },
      send: async () => { throw new Error("rejected") },
    })).rejects.toThrow("rejected")

    expect(appendCalls).toBe(1)
  })

  test("rolls back a prompt and its visible context together", async () => {
    const targetStore = createStore({})
    const childStores = createChildStores([["/target/project", targetStore]])
    const added: Array<{ message: Message; parts: Part[] }> = []
    const removed: string[] = []
    let sent: { messageID: string; texts: string[] } | null = null

    const { optimisticSend, setActionRefs, setOptimisticRefs } = await import("./session-actions")
    setActionRefs(childStores, () => "/target/project")
    setOptimisticRefs((input) => { added.push(input) }, (input) => { removed.push(input.messageID) })

    const metadata = { pialoContext: { kind: "session" as const, sessionId: "child", title: "Child session" } }
    await expect(optimisticSend({
      sessionId: "session-context",
      directory: "/target/project",
      content: "pialo://session/child",
      context: [{ text: "first", metadata }, { text: "  " }, { text: "second" }],
      send: async (messageID, context) => {
        sent = { messageID, texts: context.flatMap((item) => item.text?.trim() ? [item.text] : []) }
        throw new Error("rejected")
      },
    })).rejects.toThrow("rejected")

    expect(added.map(({ message }) => message.role)).toEqual(["user"])
    expect(added[0]?.parts).toMatchObject([
      { type: "text", text: "", metadata },
      { type: "text", text: "pialo://session/child" },
    ])
    const messageID = added[0]?.message.id
    expect(sent).toEqual({ messageID, texts: ["first", "second"] })
    expect(removed).toEqual([messageID])
  })

  test("shows the prompt before the knowledge write finishes, and sends only after it", async () => {
    const targetStore = createStore({})
    const childStores = createChildStores([["/target/project", targetStore]])
    const added: Message[] = []
    let sent: { messageID: string; texts: string[] } | null = null
    let finishWrite: () => void = () => {}
    const ready = new Promise<void>((resolve) => { finishWrite = resolve })

    const { optimisticSend, setActionRefs, setOptimisticRefs } = await import("./session-actions")
    setActionRefs(childStores, () => "/target/project")
    setOptimisticRefs((input) => { added.push(input.message) }, () => {})

    const sending = optimisticSend({
      sessionId: "session-ready",
      directory: "/target/project",
      content: "hello",
      context: [{ text: "quoted" }],
      ready,
      send: async (messageID, context) => {
        sent = { messageID, texts: context.flatMap((item) => item.text?.trim() ? [item.text] : []) }
      },
    })
    for (let tick = 0; tick < 50 && !added.some((message) => message.role === "user"); tick += 1) {
      await Promise.resolve()
    }

    // The bubble is on screen while the knowledge is still being written, and
    // nothing has been sent ahead of it.
    expect(added.map((message) => message.role)).toEqual(["user"])
    expect(sent).toBe(null)

    finishWrite()
    await sending
    expect(sent).toEqual({ messageID: added[0].id, texts: ["quoted"] })
  })

  test("runs appendSubmissions once for an ambiguous confirmation", async () => {
    const targetStore = createStore({})
    const childStores = createChildStores([["/target/project", targetStore]])
    let appendCalls = 0

    const { optimisticSend, setActionRefs, setOptimisticRefs } = await import("./session-actions")
    setActionRefs(childStores, () => "/target/project")
    setOptimisticRefs(
      () => {},
      () => {},
      () => {},
    )

    await optimisticSend({
      sessionId: "session-confirmed",
      directory: "/target/project",
      content: "hello",
      appendSubmissions: () => {
        appendCalls += 1
      },
      send: async (messageID) => {
        sessionMessageRecords.set("session-confirmed", [{
          info: { id: messageID, role: "user", sessionID: "session-confirmed", time: { created: 1 } },
          parts: [{ id: "server-part", sessionID: "session-confirmed", messageID, type: "text", text: "hello" }],
        }])
        const error = new Error("Failed to send message (504): gateway timeout") as Error & { status?: number }
        error.status = 504
        throw error
      },
    })

    expect(appendCalls).toBe(1)
  })

  test("does not run appendSubmissions when the runtime changes before dispatch", async () => {
    const targetStore = createStore({})
    const childStores = createChildStores([["/target/project", targetStore]])
    let appendCalls = 0
    const { switchRuntimeEndpoint } = await import("../lib/runtime-switch")
    switchRuntimeEndpoint({ apiBaseUrl: "http://runtime-b.test", runtimeKey: "runtime-b" })

    const { optimisticSend, setActionRefs, setOptimisticRefs } = await import("./session-actions")
    setActionRefs(childStores, () => "/target/project")
    setOptimisticRefs(
      () => {},
      () => {},
    )

    await expect(optimisticSend({
      sessionId: "session-race",
      directory: "/target/project",
      runtimeKey: "runtime-a",
      content: "hello",
      appendSubmissions: () => {
        appendCalls += 1
      },
      send: async () => {},
    })).rejects.toThrow("runtime changed")

    expect(appendCalls).toBe(0)
  })

  test("rolls back a captured send when the runtime changes after optimistic insert", async () => {
    const targetStore = createStore({})
    const childStores = createChildStores([["/target/project", targetStore]])
    let optimisticAdd: OptimisticAddCall | null = null
    let optimisticRemove: OptimisticRemoveCall | null = null
    let finalSendCalled = false
    const { getRuntimeKey, switchRuntimeEndpoint } = await import("../lib/runtime-switch")
    switchRuntimeEndpoint({ apiBaseUrl: "http://runtime-a.test", runtimeKey: "runtime-a" })

    const { optimisticSend, setActionRefs, setOptimisticRefs } = await import("./session-actions")
    setActionRefs(childStores, () => "/target/project")
    setOptimisticRefs(
      (input) => {
        optimisticAdd = input
      },
      (input) => {
        optimisticRemove = input
      },
    )

    let caught: unknown = null
    try {
      await optimisticSend({
        sessionId: "session-race",
        directory: "/target/project",
        runtimeKey: "runtime-a",
        content: "hello",
        onOptimisticInsert: () => {
          expect(getRuntimeKey()).toBe("runtime-a")
          switchRuntimeEndpoint({ apiBaseUrl: "http://runtime-b.test", runtimeKey: "runtime-b" })
        },
        send: async () => {
          finalSendCalled = true
        },
      })
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(Error)
    expect((caught as Error).message).toContain("runtime changed")

    expect(optimisticAdd).not.toBeNull()
    expect(finalSendCalled).toBe(false)
    expect(optimisticRemove).not.toBeNull()
    expect((optimisticRemove as unknown as OptimisticRemoveCall).sessionID).toBe("session-race")
    expect(targetStore.getState().session_status["session-race"]?.type).toBe("idle")
  })

  test("confirms an ambiguous send failure with a recent message refetch", async () => {
    const targetStore = createStore({})
    const childStores = createChildStores([["/target/project", targetStore]])
    let optimisticRemove: OptimisticRemoveCall | null = null
    let optimisticConfirm: OptimisticRemoveCall | null = null
    let sentMessageID = ""

    const { optimisticSend, setActionRefs, setOptimisticRefs } = await import("./session-actions")
    setActionRefs(childStores, () => "/target/project")
    setOptimisticRefs(
      () => {},
      (input) => {
        optimisticRemove = input
      },
      (input) => {
        optimisticConfirm = input
      },
    )

    await optimisticSend({
      sessionId: "session-confirmed",
      directory: "/target/project",
      content: "hello",
      send: async (messageID) => {
        sentMessageID = messageID
        sessionMessageRecords.set("session-confirmed", [{
          info: { id: messageID, role: "user", sessionID: "session-confirmed", time: { created: 1 } },
          parts: [{ id: "server-part", sessionID: "session-confirmed", messageID, type: "text", text: "hello" }],
        }])
        const error = new Error("Failed to send message (504): gateway timeout") as Error & { status?: number }
        error.status = 504
        throw error
      },
    })

    expect(optimisticRemove).toBe(null)
    expect((optimisticConfirm as OptimisticRemoveCall | null)?.messageID).toBe(sentMessageID)
    expect(replyCalls.find((call) => call.method === "session.messages")?.params.limit).toBe(30)
    expect(targetStore.getState().message["session-confirmed"]?.[0]?.id).toBe(sentMessageID)
    expect(targetStore.getState().part[sentMessageID]?.[0]?.id).toBe("server-part")
  })

  // Relay tunnel aborts carry no HTTP status and no wording the text-matching
  // heuristic recognizes. Without the transport tag they were classified as
  // definite failures, the accepted prompt was rolled back, and the queue
  // re-sent a message the engine was already answering (#2425).
  test("confirms a tunnel-tagged transport failure that no text heuristic matches", async () => {
    const targetStore = createStore({})
    const childStores = createChildStores([["/target/project", targetStore]])
    let optimisticRemove: OptimisticRemoveCall | null = null
    let optimisticConfirm: OptimisticRemoveCall | null = null
    let sentMessageID = ""

    const { markAmbiguousTransportFailure } = await import("@/lib/relay/transport-error")
    const { optimisticSend, setActionRefs, setOptimisticRefs } = await import("./session-actions")
    setActionRefs(childStores, () => "/target/project")
    setOptimisticRefs(
      () => {},
      (input) => {
        optimisticRemove = input
      },
      (input) => {
        optimisticConfirm = input
      },
    )

    await optimisticSend({
      sessionId: "session-tunnel",
      directory: "/target/project",
      content: "hello",
      send: async (messageID) => {
        sentMessageID = messageID
        sessionMessageRecords.set("session-tunnel", [{
          info: { id: messageID, role: "user", sessionID: "session-tunnel", time: { created: 1 } },
          parts: [{ id: "server-part", sessionID: "session-tunnel", messageID, type: "text", text: "hello" }],
        }])
        throw markAmbiguousTransportFailure(new Error("stream aborted by host"))
      },
    })

    expect(optimisticRemove).toBe(null)
    expect((optimisticConfirm as OptimisticRemoveCall | null)?.messageID).toBe(sentMessageID)
    expect(targetStore.getState().message["session-tunnel"]?.[0]?.id).toBe(sentMessageID)
  })

  test("rolls back an ambiguous send failure when recent messages do not contain the sent ID", async () => {
    const targetStore = createStore({})
    const childStores = createChildStores([["/target/project", targetStore]])
    let optimisticRemove: OptimisticRemoveCall | null = null
    let optimisticConfirm: OptimisticRemoveCall | null = null

    const { optimisticSend, setActionRefs, setOptimisticRefs } = await import("./session-actions")
    setActionRefs(childStores, () => "/target/project")
    setOptimisticRefs(
      () => {},
      (input) => {
        optimisticRemove = input
      },
      (input) => {
        optimisticConfirm = input
      },
    )

    let caught: unknown = null
    try {
      await optimisticSend({
        sessionId: "session-missing",
        directory: "/target/project",
        content: "hello",
        send: async () => {
          const error = new Error("Failed to send message (504): gateway timeout") as Error & { status?: number }
          error.status = 504
          throw error
        },
      })
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(Error)
    expect((optimisticRemove as OptimisticRemoveCall | null)?.sessionID).toBe("session-missing")
    expect(optimisticConfirm).toBe(null)
    expect(replyCalls.filter((call) => call.method === "session.messages").every((call) => call.params.limit === 30)).toBe(true)
    expect(targetStore.getState().session_status["session-missing"]?.type).toBe("idle")
  })
})

describe("respondToPermission passes directory", () => {
  beforeEach(() => {
    replyCalls.length = 0
    permissionReplyError = null
    sessionRecords.clear()
    fetchedSessionRecords.clear()
    globalActiveSessions = []
    globalArchivedSessions.length = 0
    directoryStateOverride = null
    sessionRecords.set("session-a", sessionFixture("session-a"))
  })
  afterEach(() => {
    sessionRecords.clear()
    fetchedSessionRecords.clear()
  })

  test("passes directory from child store when permission is found", async () => {
    const permission: PermissionRequest = {
      id: "perm-1",
      sessionID: "session-a",
      action: "bash",
      resources: [],
      metadata: {},
    }

    const store = createStore({ "session-a": [permission] })
    const childStores = createChildStores([["/test/project", store]])

    const { setActionRefs, respondToPermission } = await import("./session-actions")
    setActionRefs(childStores, () => "/test/project")

    await respondToPermission("session-a", "perm-1", "once")

    expect(replyCalls.length).toBe(1)
    expect(replyCalls[0].params.requestID).toBe("perm-1")
    expect(replyCalls[0].params.reply).toBe("once")
    expect(replyCalls[0].params.directory).toBe("/test/project")
  })

  test("passes directory from session mapping when permission not in store", async () => {
    const childStores = createChildStores([])

    const { setActionRefs, respondToPermission } = await import("./session-actions")
    setActionRefs(childStores, () => "/test/project")

    // The server's record names no directory, so the guess stands.
    // SAFETY: the reply reads only the record's id and directory fields.
    fetchedSessionRecords.set("session-b", { id: "session-b" } as Session)
    await respondToPermission("session-b", "perm-2", "always")

    const replies = replyCalls.filter((call) => call.method === "permission.reply")
    expect(replies).toHaveLength(1)
    expect(replies[0].params.requestID).toBe("perm-2")
    expect(replies[0].params.reply).toBe("always")
    expect(replies[0].params.directory).toBe("/other/project")
  })

  test("passes directory from current directory as last resort", async () => {
    const childStores = createChildStores([])

    const { setActionRefs, respondToPermission } = await import("./session-actions")
    setActionRefs(childStores, () => "/fallback/dir")

    // SAFETY: the reply reads only the record's id and directory fields.
    fetchedSessionRecords.set("unknown-session", { id: "unknown-session" } as Session)
    await respondToPermission("unknown-session", "perm-3", "reject")

    const replies = replyCalls.filter((call) => call.method === "permission.reply")
    expect(replies).toHaveLength(1)
    expect(replies[0].params.requestID).toBe("perm-3")
    expect(replies[0].params.reply).toBe("reject")
    expect(replies[0].params.directory).toBe("/fallback/dir")
  })

  test("uses an explicit event directory before incomplete local routing state", async () => {
    const childStores = createChildStores([])

    const { setActionRefs, respondToPermission } = await import("./session-actions")
    setActionRefs(childStores, () => "/stale/current")

    await respondToPermission("unknown-session", "perm-event", "once", "/event/project")

    expect(replyCalls.filter((call) => call.method === "permission.reply").map((call) => call.params.directory)).toContain("/event/project")
    expect(replyCalls[0].params.directory).toBe("/event/project")
  })

  test("a worktree permission whose record no store holds is answered on the record's own directory (#6555)", async () => {
    const permission = buildPermission("perm-wt", "session-wt")
    const store = createStore({ "session-wt": [permission] })
    fetchedSessionRecords.set("session-wt", { ...sessionFixture("session-wt"), directory: "/test/project/wt" })

    const { setActionRefs, respondToPermission } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", store]]), () => "/test/project")

    await respondToPermission("session-wt", "perm-wt", "once")

    expect(replyCalls.filter((call) => call.method === "permission.reply").map((call) => call.params.directory)).toEqual(["/test/project/wt"])
  })

  test("a failed record read sends nothing and keeps the permission pending (#6555)", async () => {
    const permission = buildPermission("perm-unread", "session-unread")
    const store = createStore({ "session-unread": [permission] })

    const { setActionRefs, respondToPermission } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", store]]), () => "/test/project")

    await expect(respondToPermission("session-unread", "perm-unread", "once")).rejects.toThrow()

    expect(replyCalls.filter((call) => call.method === "permission.reply")).toHaveLength(0)
    expect(store.getState().permission["session-unread"]).toEqual([permission])
  })
})

describe("forkAfterMessage", () => {
  const sourceSession: Session = {
    id: "session-a",
    projectID: "project-a",
    directory: "/test/project",
    title: "Source session",
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 1, updated: 1 },
  }
  const forkedSession: Session = { ...sourceSession, id: "session-fork", title: "Forked session" }
  const message = (
    id: string,
    role: "user" | "assistant" | "compaction",
    options: { entryID?: string; completed?: number; finish?: "stop" | "tool-calls" } = {},
  ): Message => {
    // SAFETY: forkAfterMessage reads only id, role, entryID, finish and time.completed.
    const record = {
      id,
      role,
      sessionID: sourceSession.id,
      finish: options.finish,
      time: options.completed === undefined ? { created: 1 } : { created: 1, completed: options.completed },
    } as Message
    if (options.entryID !== undefined) record.entryID = options.entryID
    return record
  }
  const transcript = [
    message("msg-user-1", "user", { entryID: "entry-user-1" }),
    message("msg-answer-1", "assistant", { entryID: "entry-answer-1", completed: 2, finish: "stop" }),
    message("msg-user-2", "user", { entryID: "entry-user-2" }),
    message("msg-answer-2", "assistant", { entryID: "entry-answer-2", completed: 4, finish: "stop" }),
  ]

  beforeEach(() => {
    replyCalls.length = 0
    selectedSessions.length = 0
    runtimeKey = "fork-runtime"
    sessionForkResult = forkedSession
    sessionForkError = null
    beforeSessionForkResolve = null
    refreshStarted = false
    refreshTailHandler = null
    inputState.pendingComposerRestore = null
  })

  test("sends the target answer's own persistent entry", async () => {
    const source = createStore({}, { session: [sourceSession], message: { [sourceSession.id]: transcript } })
    const { forkAfterMessage, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([[sourceSession.directory, source]]), () => sourceSession.directory)

    await forkAfterMessage(sourceSession.id, "msg-answer-1")

    expect(replyCalls).toEqual([{
      method: "session.fork",
      params: { sessionID: sourceSession.id, entryID: "entry-answer-1", directory: sourceSession.directory },
    }])
    expect(selectedSessions).toEqual([{ sessionId: forkedSession.id, directoryHint: sourceSession.directory }])
    expect(source.getState().session).toEqual([sourceSession, forkedSession])
    expect(inputState.pendingComposerRestore).toBeNull()
  })

  test("passes an edited title to the fork", async () => {
    const source = createStore({}, { session: [sourceSession], message: { [sourceSession.id]: transcript } })
    const { forkAfterMessage, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([[sourceSession.directory, source]]), () => sourceSession.directory)

    await forkAfterMessage(sourceSession.id, "msg-answer-1", { title: "New direction" })

    expect(replyCalls).toEqual([{
      method: "session.fork",
      params: { sessionID: sourceSession.id, entryID: "entry-answer-1", directory: sourceSession.directory, title: "New direction" },
    }])
  })

  test("runs the completion callback before selecting the fork", async () => {
    const source = createStore({}, { session: [sourceSession], message: { [sourceSession.id]: transcript } })
    const { forkAfterMessage, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([[sourceSession.directory, source]]), () => sourceSession.directory)
    let called = false
    await forkAfterMessage(sourceSession.id, "msg-answer-1", {
      beforeOpen: () => {
        expect(selectedSessions).toEqual([])
        called = true
      },
    })
    expect(called).toBe(true)
    expect(selectedSessions).toHaveLength(1)
  })

  test("refetches the authoritative transcript when the target lacks a persistent entry", async () => {
    const withoutEntry = transcript.map((entry) => (
      entry.id === "msg-answer-1"
        ? message("msg-answer-1", "assistant", { completed: 2, finish: "stop" })
        : entry
    ))
    const source = createStore({}, { session: [sourceSession], message: { [sourceSession.id]: withoutEntry } })
    refreshTailHandler = () => source.setState({ message: { [sourceSession.id]: transcript } })
    const { forkAfterMessage, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([[sourceSession.directory, source]]), () => sourceSession.directory)

    await forkAfterMessage(sourceSession.id, "msg-answer-1")

    expect(refreshStarted).toBe(true)
    expect(replyCalls).toEqual([{
      method: "session.fork",
      params: { sessionID: sourceSession.id, entryID: "entry-answer-1", directory: sourceSession.directory },
    }])
  })

  test("throws when the refreshed transcript still lacks the target", async () => {
    const withoutTarget = transcript.filter((entry) => entry.id !== "msg-answer-1")
    const source = createStore({}, { session: [sourceSession], message: { [sourceSession.id]: withoutTarget } })
    const { forkAfterMessage, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([[sourceSession.directory, source]]), () => sourceSession.directory)

    await expect(forkAfterMessage(sourceSession.id, "msg-answer-1")).rejects.toThrow("Fork source message is not loaded")
    expect(refreshStarted).toBe(true)
    expect(replyCalls).toEqual([])
    expect(selectedSessions).toEqual([])
  })

  test("throws when the refreshed target still has no persistent entry", async () => {
    const withoutEntry = transcript.map((entry) => (
      entry.id === "msg-answer-1"
        ? message("msg-answer-1", "assistant", { completed: 2, finish: "stop" })
        : entry
    ))
    const source = createStore({}, { session: [sourceSession], message: { [sourceSession.id]: withoutEntry } })
    const { forkAfterMessage, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([[sourceSession.directory, source]]), () => sourceSession.directory)

    await expect(forkAfterMessage(sourceSession.id, "msg-answer-1")).rejects.toThrow("Fork source message has no persisted entry")
    expect(refreshStarted).toBe(true)
    expect(replyCalls).toEqual([])
  })

  test("refuses a target that is not a completed assistant reply", async () => {
    const toolCall = message("msg-tool-call", "assistant", { entryID: "entry-tool-call", completed: 3, finish: "tool-calls" })
    const source = createStore({}, {
      session: [sourceSession],
      message: { [sourceSession.id]: [...transcript, toolCall] },
    })
    const { forkAfterMessage, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([[sourceSession.directory, source]]), () => sourceSession.directory)

    await expect(forkAfterMessage(sourceSession.id, "msg-user-2")).rejects.toThrow("Fork source message is not a completed assistant reply")
    await expect(forkAfterMessage(sourceSession.id, "msg-tool-call")).rejects.toThrow("Fork source message is not a completed assistant reply")
    expect(replyCalls).toEqual([])
    expect(selectedSessions).toEqual([])
  })

  test("does not select a fork resolved after the runtime changes", async () => {
    const source = createStore({}, { session: [sourceSession], message: { [sourceSession.id]: transcript } })
    const sourceState = source.getState()
    const { forkAfterMessage, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([[sourceSession.directory, source]]), () => sourceSession.directory)
    beforeSessionForkResolve = () => { runtimeKey = "another-runtime" }

    let beforeOpenCalled = false
    expect(await forkAfterMessage(sourceSession.id, "msg-answer-1", {
      beforeOpen: () => { beforeOpenCalled = true },
    })).toBeNull()
    expect(beforeOpenCalled).toBe(false)
    expect(selectedSessions).toEqual([])
    expect(source.getState()).toBe(sourceState)
  })

  test("clears source-owned metadata from the fork", async () => {
    const inheritedFork: Session = {
      ...forkedSession,
      metadata: { pialo: { kind: "scheduled", btwSessionID: "source-btw", retained: "content" } },
    }
    const repairedMetadata = { pialo: { retained: "content" } }
    sessionForkResult = inheritedFork
    sessionRecords.set(forkedSession.id, inheritedFork)
    const previousArchiveResponse = archiveBatchResponse
    archiveBatchResponse = { status: 200, body: { metadata: repairedMetadata } }
    metadataRouteResponse = { status: 200, body: repairedMetadata }
    pialoRouteRequests.length = 0
    const source = createStore({}, { session: [sourceSession], message: { [sourceSession.id]: transcript } })
    try {
      const { forkAfterMessage, setActionRefs } = await import("./session-actions")
      setActionRefs(createChildStores([[sourceSession.directory, source]]), () => sourceSession.directory)
      await forkAfterMessage(sourceSession.id, "msg-answer-2")

      expect(selectedSessions).toEqual([{ sessionId: forkedSession.id, directoryHint: sourceSession.directory }])
      const metadataRequest = metadataUpdates.find((entry) => entry.sessionID === forkedSession.id)
      expect(metadataRequest?.patch).toEqual({ pialo: { kind: null, btwSessionID: null } })
      expect(source.getState().session[1]?.metadata).toEqual(repairedMetadata)
    } finally {
      sessionRecords.delete(forkedSession.id)
      archiveBatchResponse = previousArchiveResponse
      metadataRouteResponse = null
    }
  })
})

describe("forkCurrentBranch", () => {
  const sourceSession: Session = {
    id: "session-a",
    projectID: "project-a",
    directory: "/test/project",
    title: "Source session",
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 1, updated: 1 },
  }
  // SAFETY: the fork path reads only id, role, entryID and time from a transcript entry.
  const message = (id: string, role: "user" | "assistant", completed?: number) =>
    ({ id, role, sessionID: sourceSession.id, entryID: `entry-${id}`, time: { created: 1, completed } }) as Message

  const actionsOn = async (state: Partial<DirectoryStore> = {}) => {
    const actions = await import("./session-actions")
    const source = createStore({}, { session: [sourceSession], ...state })
    actions.setActionRefs(createChildStores([[sourceSession.directory, source]]), () => sourceSession.directory)
    return actions
  }

  beforeEach(() => {
    replyCalls.length = 0
    selectedSessions.length = 0
    sessionTreeCalls.length = 0
    runtimeKey = "fork-runtime"
    sessionForkResult = { ...sourceSession, id: "session-fork" }
    sessionForkError = null
    beforeSessionForkResolve = null
    sessionTreeLeafId = "entry-leaf"
  })

  test("forks at the branch leaf the host reports", async () => {
    const { forkCurrentBranch } = await actionsOn()

    await forkCurrentBranch(sourceSession.id)

    expect(sessionTreeCalls).toEqual([{ sessionID: sourceSession.id, directory: sourceSession.directory }])
    expect(replyCalls).toEqual([{
      method: "session.fork",
      params: { sessionID: sourceSession.id, entryID: "entry-leaf", directory: sourceSession.directory },
    }])
  })

  // The entry being streamed is not persisted yet, so the leaf is the last settled
  // entry; the fork point does not depend on whether a turn is running.
  test("forks at the branch leaf while a turn is running too", async () => {
    sessionTreeLeafId = "entry-u2"
    const { forkCurrentBranch } = await actionsOn({
      message: {
        [sourceSession.id]: [message("u1", "user"), message("a1", "assistant", 2), message("u2", "user")],
      },
      session_status: { [sourceSession.id]: { type: "busy" } },
    })

    await forkCurrentBranch(sourceSession.id)

    expect(replyCalls).toEqual([{
      method: "session.fork",
      params: { sessionID: sourceSession.id, entryID: "entry-u2", directory: sourceSession.directory },
    }])
  })

  // When the last step stopped on tool calls and nothing answered it, that step is
  // the leaf; the host refuses the fork there and the action surfaces the refusal.
  test("surfaces the host refusal when the leaf ends in an unanswered tool call", async () => {
    sessionTreeLeafId = "entry-a2-step"
    sessionForkError = new Error("session.fork failed (400): The fork point ends in an unanswered tool call")
    const { forkCurrentBranch } = await actionsOn()

    await expect(forkCurrentBranch(sourceSession.id)).rejects.toThrow("unanswered tool call")
    expect(replyCalls).toEqual([{
      method: "session.fork",
      params: { sessionID: sourceSession.id, entryID: "entry-a2-step", directory: sourceSession.directory },
    }])
    expect(selectedSessions).toEqual([])
  })

  test("refuses a session whose branch has no entry yet", async () => {
    sessionTreeLeafId = null
    const { forkCurrentBranch, NothingToForkError } = await actionsOn()

    await expect(forkCurrentBranch(sourceSession.id)).rejects.toThrow(NothingToForkError)
    expect(replyCalls).toEqual([])
    expect(selectedSessions).toEqual([])
  })
})

describe("revertToMessage passes session directory", () => {
  beforeEach(() => {
    replyCalls.length = 0
    sessionMessageRecords.clear()
    sessionRecords.clear()
    failingRevertSessionIds.clear()
    lostStageResponseSessionIds.clear()
    sessionReadErrorOnce = null
    stageRevertGate = null
    stageRevertGates.clear()
    messageReadGate = null
    refreshGate = null
    refreshStarted = false
    sessionReadGate = null
    gatedSessionReadStarted = false
    commitRevertCalls = 0
    commitRevertGate = null
    Object.assign(inputState, {
      pendingInputText: "previous draft",
      pendingInputMode: "replace",
      pendingInputTarget: null,
      pendingSessionRestores: new Map(),
      attachedFiles: [],
    })
  })

  test("waits for the pending revert before sending a new prompt", async () => {
    const session = sessionFixture("session-a")
    sessionRecords.set(session.id, session)
    const message: Message = { id: "msg_2", sessionID: session.id, role: "user", time: { created: 2 } }
    const store = createStore({}, { session: [session], message: { [session.id]: [message] } })
    const { setActionRefs, setOptimisticRefs, revertToMessage, optimisticSend } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", store]]), () => "/test/project")
    setOptimisticRefs(() => {}, () => {})
    let releaseStage = () => {}
    stageRevertGate = new Promise<void>((resolve) => { releaseStage = resolve })

    const reverting = revertToMessage(session.id, message.id)
    while (!replyCalls.some((call) => call.method === "session.revert.stage")) await Promise.resolve()
    let sent = false
    const sending = optimisticSend({
      sessionId: session.id,
      directory: "/test/project",
      content: "new branch",
      send: async () => { sent = true },
    })
    await new Promise((resolve) => setTimeout(resolve, 10))
    const sentBeforeStage = sent
    releaseStage()
    await Promise.all([reverting, sending])
    expect(sentBeforeStage).toBe(false)
    expect(sent).toBe(true)
  })

  test("waits before committing a revert for non-prompt input", async () => {
    const session = sessionFixture("session-a")
    sessionRecords.set(session.id, session)
    const message: Message = { id: "msg_2", sessionID: session.id, role: "user", time: { created: 2 } }
    const store = createStore({}, { session: [session], message: { [session.id]: [message] } })
    const { setActionRefs, revertToMessage, commitStagedRevert } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", store]]), () => "/test/project")
    let releaseStage = () => {}
    stageRevertGate = new Promise<void>((resolve) => { releaseStage = resolve })
    const reverting = revertToMessage(session.id, message.id)
    while (!replyCalls.some((call) => call.method === "session.revert.stage")) await Promise.resolve()
    let committed = false
    const committing = commitStagedRevert(session.id, "/test/project").then(() => { committed = true })
    await new Promise((resolve) => setTimeout(resolve, 10))
    const committedBeforeStage = committed
    releaseStage()
    await Promise.all([reverting, committing])
    expect(committedBeforeStage).toBe(false)
    expect(committed).toBe(true)
    expect(commitRevertCalls).toBe(1)
  })

  test("does not send when the pending revert fails", async () => {
    const session = sessionFixture("session-a")
    const message: Message = { id: "msg_2", sessionID: session.id, role: "user", time: { created: 2 } }
    const store = createStore({}, { session: [session], message: { [session.id]: [message] } })
    const { setActionRefs, setOptimisticRefs, revertToMessage, optimisticSend } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", store]]), () => "/test/project")
    setOptimisticRefs(() => {}, () => {})
    failingRevertSessionIds.add(session.id)
    let releaseStage = () => {}
    stageRevertGate = new Promise<void>((resolve) => { releaseStage = resolve })
    const reverting = revertToMessage(session.id, message.id)
    const revertResult = reverting.catch((error: Error) => error)
    while (!replyCalls.some((call) => call.method === "session.revert.stage")) await Promise.resolve()
    let sent = false
    const sending = optimisticSend({ sessionId: session.id, directory: "/test/project", content: "new branch", send: async () => { sent = true } })
    const sendResult = sending.catch((error: Error) => error)
    await new Promise((resolve) => setTimeout(resolve, 10))
    releaseStage()
    expect(await revertResult).toBeInstanceOf(Error)
    expect(await sendResult).toBeInstanceOf(Error)
    expect(sent).toBe(false)
  })

  test("waits for history refresh before sending", async () => {
    const session = sessionFixture("session-a")
    sessionRecords.set(session.id, session)
    const message: Message = { id: "msg_2", sessionID: session.id, role: "user", time: { created: 2 } }
    const store = createStore({}, { session: [session], message: { [session.id]: [message] } })
    const { setActionRefs, setOptimisticRefs, revertToMessage, optimisticSend } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", store]]), () => "/test/project")
    setOptimisticRefs(() => {}, () => {})
    let releaseRead = () => {}
    refreshGate = new Promise<void>((resolve) => { releaseRead = resolve })
    const reverting = revertToMessage(session.id, message.id, { refresh: true })
    while (!refreshStarted) await Promise.resolve()
    let sent = false
    const sending = optimisticSend({ sessionId: session.id, directory: "/test/project", content: "new branch", send: async () => { sent = true } })
    await new Promise((resolve) => setTimeout(resolve, 10))
    const sentBeforeRefresh = sent
    releaseRead()
    await Promise.all([reverting, sending])
    expect(sentBeforeRefresh).toBe(false)
    expect(sent).toBe(true)
  })

  test("holds descendant input during a parent revert", async () => {
    const parent = sessionFixture("parent")
    const child: Session = { ...sessionFixture("child"), parentID: parent.id }
    sessionRecords.set(parent.id, parent)
    sessionRecords.set(child.id, child)
    const message: Message = { id: "msg_2", sessionID: parent.id, role: "user", time: { created: 2 } }
    const store = createStore({}, { session: [parent, child], message: { [parent.id]: [message] } })
    const { setActionRefs, setOptimisticRefs, revertToMessage, optimisticSend } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", store]]), () => "/test/project")
    setOptimisticRefs(() => {}, () => {})
    let releaseRead = () => {}
    messageReadGate = new Promise<void>((resolve) => { releaseRead = resolve })
    const reverting = revertToMessage(parent.id, message.id)
    while (!replyCalls.some((call) => call.method === "session.messages" && call.params.sessionID === child.id)) await Promise.resolve()
    let sent = false
    const sending = optimisticSend({ sessionId: child.id, directory: "/test/project", content: "child prompt", send: async () => { sent = true } })
    await new Promise((resolve) => setTimeout(resolve, 10))
    const sentBeforeCascade = sent
    releaseRead()
    await Promise.all([reverting, sending])
    expect(sentBeforeCascade).toBe(false)
    expect(sent).toBe(true)
  })

  test("includes a child created during history refresh and holds its input", async () => {
    const parent = sessionFixture("parent")
    const child: Session = { ...sessionFixture("child"), parentID: parent.id }
    const parentMessage: Message = { id: "parent-message", sessionID: parent.id, role: "user", time: { created: 2 } }
    const childMessage: Message = { id: "child-message", sessionID: child.id, role: "user", time: { created: 3 } }
    sessionRecords.set(parent.id, parent)
    sessionRecords.set(child.id, child)
    sessionMessageRecords.set(child.id, [{ info: childMessage, parts: [] }])
    const store = createStore({}, { session: [parent], message: { [parent.id]: [parentMessage], [child.id]: [childMessage] } })
    const { setActionRefs, setOptimisticRefs, revertToMessage, optimisticSend } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", store]]), () => "/test/project")
    setOptimisticRefs(() => {}, () => {})
    let releaseRead = () => {}
    refreshGate = new Promise<void>((resolve) => { releaseRead = resolve })
    const reverting = revertToMessage(parent.id, parentMessage.id, { refresh: true })
    while (!refreshStarted) await Promise.resolve()
    store.setState({ session: [parent, child] })
    let sent = false
    const sending = optimisticSend({ sessionId: child.id, directory: "/test/project", content: "child prompt", send: async () => { sent = true } })
    await new Promise((resolve) => setTimeout(resolve, 10))
    const sentBeforeRefresh = sent
    releaseRead()
    await Promise.all([reverting, sending])
    expect(sentBeforeRefresh).toBe(false)
    expect(replyCalls.some((call) => call.method === "session.revert.stage" && call.params.sessionID === child.id)).toBe(true)
    expect(sent).toBe(true)
  })

  test("waits for an issued revert after a runtime round trip", async () => {
    const session = sessionFixture("runtime-session")
    sessionRecords.set(session.id, session)
    const message: Message = { id: "msg_2", sessionID: session.id, role: "user", time: { created: 2 } }
    const store = createStore({}, { session: [session], message: { [session.id]: [message] } })
    const { setActionRefs, setOptimisticRefs, revertToMessage, optimisticSend } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", store]]), () => "/test/project")
    setOptimisticRefs(() => {}, () => {})
    let releaseStage = () => {}
    stageRevertGate = new Promise<void>((resolve) => { releaseStage = resolve })
    const reverting = revertToMessage(session.id, message.id).catch((error: Error) => error)
    while (!replyCalls.some((call) => call.method === "session.revert.stage")) await Promise.resolve()
    runtimeGeneration += 2
    inputState.setPendingSessionRestore(session.id, "newer draft")
    let sent = false
    const sending = optimisticSend({ sessionId: session.id, directory: "/test/project", content: "new runtime", send: async () => { sent = true } }).catch((error: Error) => error)
    await new Promise((resolve) => setTimeout(resolve, 10))
    const sentBeforeOldStage = sent
    releaseStage()
    expect(await reverting).toBeInstanceOf(Error)
    expect(await sending).toBeInstanceOf(Error)
    expect(sentBeforeOldStage).toBe(false)
    expect(sent).toBe(false)
    expect(store.getState().session[0].revert?.messageID).toBe(message.id)
    expect(inputState.pendingSessionRestores.get(session.id)).toBe("newer draft")
  })

  test("does not apply a stale reconciliation over a newer revert", async () => {
    const session = sessionFixture("reconcile-session")
    sessionRecords.set(session.id, session)
    const first: Message = { id: "msg_1", sessionID: session.id, role: "user", time: { created: 1 } }
    const second: Message = { id: "msg_2", sessionID: session.id, role: "user", time: { created: 2 } }
    const store = createStore({}, { session: [session], message: { [session.id]: [first, second] } })
    const { setActionRefs, setOptimisticRefs, revertToMessage, optimisticSend } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", store]]), () => "/test/project")
    setOptimisticRefs(() => {}, () => {})
    let releaseStage = () => {}
    stageRevertGate = new Promise<void>((resolve) => { releaseStage = resolve })
    const stale = revertToMessage(session.id, first.id).catch((error: Error) => error)
    while (!replyCalls.some((call) => call.method === "session.revert.stage")) await Promise.resolve()
    runtimeGeneration += 2
    let releaseRead = () => {}
    sessionReadGate = new Promise<void>((resolve) => { releaseRead = resolve })
    let sent = false
    const sending = optimisticSend({ sessionId: session.id, directory: "/test/project", content: "new prompt", send: async () => { sent = true } }).catch((error: Error) => error)
    releaseStage()
    await stale
    while (!gatedSessionReadStarted) await Promise.resolve()
    const newer = revertToMessage(session.id, second.id)
    await newer
    releaseRead()
    expect(await sending).toBeInstanceOf(Error)
    expect(sent).toBe(false)
    expect(store.getState().session[0].revert?.messageID).toBe(second.id)
  })

  test("does not restore a cleared revert from an older reconciliation read", async () => {
    const session = sessionFixture("clear-session")
    sessionRecords.set(session.id, session)
    const message: Message = { id: "msg_1", sessionID: session.id, role: "user", time: { created: 1 } }
    const store = createStore({}, { session: [session], message: { [session.id]: [message] } })
    const { setActionRefs, setOptimisticRefs, revertToMessage, clearStagedRevert, optimisticSend } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", store]]), () => "/test/project")
    setOptimisticRefs(() => {}, () => {})
    let releaseStage = () => {}
    stageRevertGate = new Promise<void>((resolve) => { releaseStage = resolve })
    const stale = revertToMessage(session.id, message.id).catch((error: Error) => error)
    while (!replyCalls.some((call) => call.method === "session.revert.stage")) await Promise.resolve()
    runtimeGeneration += 2
    let releaseRead = () => {}
    sessionReadGate = new Promise<void>((resolve) => { releaseRead = resolve })
    const sending = optimisticSend({ sessionId: session.id, directory: "/test/project", content: "new prompt", send: async () => {} }).catch((error: Error) => error)
    releaseStage()
    await stale
    while (!gatedSessionReadStarted) await Promise.resolve()
    await clearStagedRevert(session.id)
    releaseRead()
    expect(await sending).toBeInstanceOf(Error)
    expect(store.getState().session[0].revert).toBeUndefined()
  })

  test("reconciles and commits a stage whose response was lost before admitting non-prompt input", async () => {
    const session = sessionFixture("lost-stage")
    sessionRecords.set(session.id, session)
    const message: Message = { id: "msg_1", sessionID: session.id, role: "user", time: { created: 1 } }
    const store = createStore({}, { session: [session], message: { [session.id]: [message] } })
    const { setActionRefs, revertToMessage, commitStagedRevert } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", store]]), () => "/test/project")
    lostStageResponseSessionIds.add(session.id)

    expect(await revertToMessage(session.id, message.id).catch((error: Error) => error)).toBeInstanceOf(Error)
    // The rollback hides the marker the server now holds.
    expect(store.getState().session[0].revert).toBeUndefined()
    expect(sessionRecords.get(session.id)?.revert?.messageID).toBe(message.id)

    await commitStagedRevert(session.id, "/test/project")
    expect(replyCalls.filter((call) => call.method === "session.get" && call.params.sessionID === session.id)).toHaveLength(1)
    expect(store.getState().session[0].revert?.messageID).toBe(message.id)
    expect(commitRevertCalls).toBe(1)
  })

  test("keeps input blocked and the reconciliation pending when the read after a lost stage fails", async () => {
    const session = sessionFixture("lost-stage-read")
    sessionRecords.set(session.id, session)
    const message: Message = { id: "msg_1", sessionID: session.id, role: "user", time: { created: 1 } }
    const store = createStore({}, { session: [session], message: { [session.id]: [message] } })
    const { setActionRefs, revertToMessage, commitStagedRevert } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", store]]), () => "/test/project")
    lostStageResponseSessionIds.add(session.id)
    await revertToMessage(session.id, message.id).catch(() => undefined)

    sessionReadErrorOnce = new Error("session.get: network error")
    expect(await commitStagedRevert(session.id, "/test/project").catch((error: Error) => error)).toBeInstanceOf(Error)
    expect(commitRevertCalls).toBe(0)
    expect(store.getState().session[0].revert).toBeUndefined()

    await commitStagedRevert(session.id, "/test/project")
    expect(store.getState().session[0].revert?.messageID).toBe(message.id)
    expect(commitRevertCalls).toBe(1)
  })

  test("shares an in-flight reconciliation read between concurrent sends", async () => {
    const session = sessionFixture("shared-read")
    sessionRecords.set(session.id, session)
    const message: Message = { id: "msg_1", sessionID: session.id, role: "user", time: { created: 1 } }
    const store = createStore({}, { session: [session], message: { [session.id]: [message] } })
    const { setActionRefs, setOptimisticRefs, revertToMessage, optimisticSend } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", store]]), () => "/test/project")
    setOptimisticRefs(() => {}, () => {})
    let releaseStage = () => {}
    stageRevertGate = new Promise<void>((resolve) => { releaseStage = resolve })
    const stale = revertToMessage(session.id, message.id).catch((error: Error) => error)
    while (!replyCalls.some((call) => call.method === "session.revert.stage")) await Promise.resolve()
    runtimeGeneration += 2
    let releaseRead = () => {}
    sessionReadGate = new Promise<void>((resolve) => { releaseRead = resolve })
    const send = () => optimisticSend({ sessionId: session.id, directory: "/test/project", content: "new prompt", send: async () => {} }).catch((error: Error) => error)
    const first = send()
    releaseStage()
    await stale
    while (!gatedSessionReadStarted) await Promise.resolve()
    const second = send()
    await new Promise((resolve) => setTimeout(resolve, 10))
    const readsBeforeRelease = replyCalls.filter((call) => call.method === "session.get").length
    releaseRead()
    await Promise.all([first, second])
    expect(readsBeforeRelease).toBe(1)
  })

  test("a parent commit does not wait for a child's independent revert", async () => {
    const parent: Session = { ...sessionFixture("parent"), revert: { messageID: "parent-message" } }
    // A failed stage leaves its session for the next input to reconcile, so
    // this child keeps an id of its own.
    const child: Session = { ...sessionFixture("independent-child"), parentID: parent.id }
    const message: Message = { id: "child-message", sessionID: child.id, role: "user", time: { created: 2 } }
    sessionRecords.set(child.id, child)
    const store = createStore({}, { session: [parent, child], message: { [child.id]: [message] } })
    const { setActionRefs, revertToMessage, commitSessionRevert } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", store]]), () => "/test/project")
    let releaseChild = () => {}
    stageRevertGate = new Promise<void>((resolve) => { releaseChild = resolve })
    failingRevertSessionIds.add(child.id)
    const reverting = revertToMessage(child.id, message.id).catch((error: Error) => error)
    while (!replyCalls.some((call) => call.method === "session.revert.stage")) await Promise.resolve()
    let committed = false
    const committing = commitSessionRevert(parent.id, "/test/project").then(() => { committed = true })
    await new Promise((resolve) => setTimeout(resolve, 10))
    const committedBeforeChild = committed
    releaseChild()
    await Promise.all([reverting, committing])
    expect(committedBeforeChild).toBe(true)
    expect(commitRevertCalls).toBe(1)
  })

  test("a parent-only commit does not hold a child's input", async () => {
    const parent = sessionFixture("parent")
    const child: Session = { ...sessionFixture("child"), parentID: parent.id }
    const store = createStore({}, { session: [parent, child] })
    const { setActionRefs, setOptimisticRefs, commitSessionRevert, optimisticSend } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", store]]), () => "/test/project")
    setOptimisticRefs(() => {}, () => {})
    let releaseCommit = () => {}
    commitRevertGate = new Promise<void>((resolve) => { releaseCommit = resolve })
    const committing = commitSessionRevert(parent.id, "/test/project")
    while (commitRevertCalls === 0) await Promise.resolve()
    let sent = false
    const sending = optimisticSend({ sessionId: child.id, directory: "/test/project", content: "child prompt", send: async () => { sent = true } })
    await new Promise((resolve) => setTimeout(resolve, 10))
    const sentBeforeCommit = sent
    releaseCommit()
    await Promise.all([committing, sending])
    expect(sentBeforeCommit).toBe(true)
  })

  test("keeps sibling input waiting until every earlier revert settles", async () => {
    const parent = sessionFixture("parent")
    const a: Session = { ...sessionFixture("a"), parentID: parent.id }
    const b: Session = { ...sessionFixture("b"), parentID: parent.id }
    const message = (id: string): Message => ({ id: `msg-${id}`, sessionID: id, role: "user", time: { created: 2 } })
    for (const session of [parent, a, b]) sessionRecords.set(session.id, session)
    const store = createStore({}, { session: [parent, a, b], message: { parent: [message("parent")], a: [message("a")], b: [message("b")] } })
    const { setActionRefs, setOptimisticRefs, revertToMessage, optimisticSend } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", store]]), () => "/test/project")
    setOptimisticRefs(() => {}, () => {})
    let releaseA = () => {}
    let releaseB = () => {}
    stageRevertGates.set("a", new Promise<void>((resolve) => { releaseA = resolve }))
    stageRevertGates.set("b", new Promise<void>((resolve) => { releaseB = resolve }))
    failingRevertSessionIds.add("a")
    const first = revertToMessage("a", "msg-a").catch((error: Error) => error)
    const second = revertToMessage("b", "msg-b")
    while (replyCalls.filter((call) => call.method === "session.revert.stage").length < 2) await Promise.resolve()
    const parentRevert = revertToMessage("parent", "msg-parent").catch((error: Error) => error)
    releaseA()
    expect(await first).toBeInstanceOf(Error)
    await new Promise((resolve) => setTimeout(resolve, 10))
    let sent = false
    const sending = optimisticSend({ sessionId: "b", directory: "/test/project", content: "child prompt", send: async () => { sent = true } }).catch((error: Error) => error)
    await new Promise((resolve) => setTimeout(resolve, 10))
    const sentBeforeB = sent
    releaseB()
    await second
    expect(await parentRevert).toBeInstanceOf(Error)
    expect(await sending).toBeInstanceOf(Error)
    expect(sentBeforeB).toBe(false)
    expect(sent).toBe(false)
  })

  test("routes revert through the session directory instead of the current directory", async () => {
    const session = sessionFixture("session-a")
    sessionRecords.set(session.id, session)
    const targetMessage = { id: "msg_2", sessionID: "session-a", role: "user", time: { created: 2 } } as Message
    const targetPart = { id: "prt_2", messageID: "msg_2", type: "text", text: "edit this" } as Part
    const sessionStore = createStore({}, {
      session: [session],
      message: { "session-a": [targetMessage] },
      part: { "msg_2": [targetPart] },
    })
    const currentStore = createStore({})
    const childStores = createChildStores([
      ["/test/project", sessionStore],
      ["/current/project", currentStore],
    ])
    const { setActionRefs, revertToMessage } = await import("./session-actions")
    setActionRefs(childStores, () => "/current/project")

    await revertToMessage("session-a", "msg_2")

    expect(replyCalls.find((call) => call.method === "session.revert.stage")?.params.directory).toBe("/test/project")
    expect((sessionStore.getState().session[0] as Session & { revert?: { messageID?: string } }).revert?.messageID).toBe("msg_2")
    expect(currentStore.getState().session).toHaveLength(0)
    expect(inputState.pendingSessionRestores.get("session-a")).toBe("edit this")
    // The reverted message's session, not whatever address was left behind.
    expect(inputState.pendingInputText).toBe("previous draft")
    expect(inputState.pendingInputTarget).toBeNull()
  })

  test("cuts the transcript at the message's context carriers so they leave with it", async () => {
    const session = sessionFixture("session-a")
    sessionRecords.set(session.id, session)
    const earlier = { id: "msg_1", sessionID: "session-a", role: "user", time: { created: 1 } } as Message
    const firstCarrier = { id: "msg_ctx_1", sessionID: "session-a", role: "synthetic", time: { created: 2 }, text: "quoted selection" } as Message
    const secondCarrier = { id: "msg_ctx_2", sessionID: "session-a", role: "synthetic", time: { created: 3 }, text: "review comment" } as Message
    const targetMessage = { id: "msg_2", sessionID: "session-a", role: "user", time: { created: 4 } } as Message
    const sessionStore = createStore({}, {
      session: [session],
      message: { "session-a": [earlier, firstCarrier, secondCarrier, targetMessage] },
      part: { "msg_2": [{ id: "prt_2", messageID: "msg_2", type: "text", text: "edit this" } as Part] },
    })
    const { setActionRefs, revertToMessage } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", sessionStore]]), () => "/test/project")
    pialoRouteRequests.length = 0

    await revertToMessage("session-a", "msg_2")

    expect(replyCalls.find((call) => call.method === "session.revert.stage")?.params.messageID).toBe("msg_ctx_1")
    expect((sessionStore.getState().session[0] as Session & { revert?: { messageID?: string } }).revert?.messageID).toBe("msg_ctx_1")
    expect(inputState.pendingSessionRestores.get("session-a")).toBe("edit this")
  })

  test("rolls back optimistic revert when the SDK returns an error", async () => {
    const session = sessionFixture("session-a")
    const targetMessage = { id: "msg_2", sessionID: "session-a", role: "user", time: { created: 2 } } as Message
    const targetPart = { id: "prt_2", messageID: "msg_2", type: "text", text: "edit this" } as Part
    const sessionStore = createStore({}, {
      session: [session],
      message: { "session-a": [targetMessage] },
      part: { "msg_2": [targetPart] },
    })
    const childStores = createChildStores([["/test/project", sessionStore]])
    failingRevertSessionIds.add("session-a")
    inputState.setPendingSessionRestore("session-a", "earlier restore")
    inputState.setPendingSessionRestore("session-other", "other restore")

    const { setActionRefs, revertToMessage } = await import("./session-actions")
    setActionRefs(childStores, () => "/test/project")

    let thrown: unknown
    try {
      await revertToMessage("session-a", "msg_2")
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(Error)
    expect((thrown as Error).message).toContain("session.revert.stage failed (500)")
    expect((sessionStore.getState().session[0] as Session & { revert?: { messageID?: string } }).revert).toBe(undefined)
    expect(inputState.pendingInputText).toBe("previous draft")
    expect(inputState.pendingSessionRestores.get("session-a")).toBe("earlier restore")
    expect(inputState.pendingSessionRestores.get("session-other")).toBe("other restore")
  })

  test("reverts recursive descendants at their first user message on or after the parent cutoff", async () => {
    const rootMessage = { id: "root-cutoff", sessionID: "root", role: "user", time: { created: 20 } } as Message
    const sessions = [
      { ...sessionFixture("root"), directory: "/tree", time: { created: 1, updated: 1 } },
      { ...sessionFixture("child"), parentID: "root", directory: "/tree", time: { created: 2, updated: 2 } },
      { ...sessionFixture("grandchild"), parentID: "child", directory: "/tree", time: { created: 3, updated: 3 } },
      { ...sessionFixture("old-child"), parentID: "root", directory: "/tree", time: { created: 4, updated: 4 } },
    ] as Session[]
    const store = createStore({}, { session: sessions, message: { root: [rootMessage] } })
    sessionMessageRecords.set("child", [
      { info: { id: "child-before", sessionID: "child", role: "user", time: { created: 10 } } as Message, parts: [] },
      { info: { id: "child-boundary", sessionID: "child", role: "user", time: { created: 20 } } as Message, parts: [] },
      { info: { id: "child-later", sessionID: "child", role: "user", time: { created: 30 } } as Message, parts: [] },
    ])
    sessionMessageRecords.set("grandchild", [
      { info: { id: "grandchild-assistant", sessionID: "grandchild", role: "assistant", time: { created: 20 } } as Message, parts: [] },
      { info: { id: "grandchild-user", sessionID: "grandchild", role: "user", time: { created: 21 } } as Message, parts: [] },
    ])
    sessionMessageRecords.set("old-child", [
      { info: { id: "old-child-user", sessionID: "old-child", role: "user", time: { created: 19 } } as Message, parts: [] },
    ])

    const { setActionRefs, revertToMessage } = await import("./session-actions")
    setActionRefs(createChildStores([["/tree", store]]), () => "/tree")

    await revertToMessage("root", "root-cutoff")

    expect(replyCalls.filter((call) => call.method === "session.revert.stage").map((call) => [
      call.params.sessionID,
      call.params.messageID,
    ])).toEqual([
      ["child", "child-boundary"],
      ["grandchild", "grandchild-user"],
      ["root", "root-cutoff"],
    ])
  })

  test("reverting a subagent run report reverts its child from the start and leaves the composer alone", async () => {
    const earlier = { id: "root-context", sessionID: "root", role: "synthetic", time: { created: 5 }, text: "ctx" } as Message
    const report = {
      id: "root-report",
      sessionID: "root",
      role: "synthetic",
      time: { created: 40 },
      text: "done",
      metadata: { source: "subagent", childID: "child", state: "completed" },
    } as Message
    const sessions = [
      { ...sessionFixture("root"), directory: "/tree", time: { created: 1, updated: 1 } },
      { ...sessionFixture("child"), parentID: "root", directory: "/tree", time: { created: 10, updated: 10 } },
    ] as Session[]
    const store = createStore({}, { session: sessions, message: { root: [earlier, report] } })
    sessionMessageRecords.set("child", [
      { info: { id: "child-prompt", sessionID: "child", role: "user", time: { created: 11 } } as Message, parts: [] },
    ])
    inputState.pendingInputText = "still typing"

    const { setActionRefs, revertToMessage } = await import("./session-actions")
    setActionRefs(createChildStores([["/tree", store]]), () => "/tree")

    await revertToMessage("root", "root-report")

    expect(replyCalls.filter((call) => call.method === "session.revert.stage").map((call) => [
      call.params.sessionID,
      call.params.messageID,
    ])).toEqual([
      ["child", "child-prompt"],
      ["root", "root-report"],
    ])
    expect(inputState.pendingInputText).toBe("still typing")
  })

  test("continues reverting other descendants and the parent when one child fails", async () => {
    const rootMessage = { id: "root-cutoff", sessionID: "root", role: "user", time: { created: 20 } } as Message
    const sessions = [
      { ...sessionFixture("root"), directory: "/tree", time: { created: 1, updated: 1 } },
      { ...sessionFixture("failing-child"), parentID: "root", directory: "/tree", time: { created: 2, updated: 2 } },
      { ...sessionFixture("healthy-child"), parentID: "root", directory: "/tree", time: { created: 3, updated: 3 } },
    ] as Session[]
    const store = createStore({}, { session: sessions, message: { root: [rootMessage] } })
    for (const id of ["failing-child", "healthy-child"]) {
      sessionMessageRecords.set(id, [{
        info: { id: `${id}-target`, sessionID: id, role: "user", time: { created: 20 } } as Message,
        parts: [],
      }])
    }
    failingRevertSessionIds.add("failing-child")

    const { setActionRefs, revertToMessage } = await import("./session-actions")
    setActionRefs(createChildStores([["/tree", store]]), () => "/tree")

    await revertToMessage("root", "root-cutoff")

    expect(replyCalls.filter((call) => call.method === "session.revert.stage").map((call) => call.params.sessionID)).toEqual([
      "failing-child",
      "healthy-child",
      "root",
    ])
  })

  test("aborts a busy descendant before reverting it", async () => {
    const rootMessage = { id: "root-cutoff", sessionID: "root", role: "user", time: { created: 20 } } as Message
    const sessions = [
      { ...sessionFixture("root"), directory: "/tree", time: { created: 1, updated: 1 } },
      { ...sessionFixture("busy-child"), parentID: "root", directory: "/tree", time: { created: 2, updated: 2 } },
      { ...sessionFixture("idle-child"), parentID: "root", directory: "/tree", time: { created: 3, updated: 3 } },
    ] as Session[]
    const store = createStore({}, {
      session: sessions,
      message: { root: [rootMessage] },
      session_status: { "busy-child": { type: "busy" }, "idle-child": { type: "idle" } },
    })
    for (const id of ["busy-child", "idle-child"]) {
      sessionMessageRecords.set(id, [{
        info: { id: `${id}-target`, sessionID: id, role: "user", time: { created: 20 } } as Message,
        parts: [],
      }])
    }

    const { setActionRefs, revertToMessage } = await import("./session-actions")
    setActionRefs(createChildStores([["/tree", store]]), () => "/tree")

    await revertToMessage("root", "root-cutoff")

    expect(replyCalls.filter((call) => call.method === "session.abort").map((call) => call.params.sessionID))
      .toEqual(["busy-child"])
    const busyAbortIndex = replyCalls.findIndex((call) => call.method === "session.abort")
    const busyRevertIndex = replyCalls.findIndex(
      (call) => call.method === "session.revert.stage" && call.params.sessionID === "busy-child",
    )
    expect(busyAbortIndex).toBeLessThan(busyRevertIndex)
    expect(replyCalls.filter((call) => call.method === "session.revert.stage").map((call) => call.params.sessionID)).toEqual([
      "busy-child",
      "idle-child",
      "root",
    ])
  })
})

describe("revertToMessage paged message lookup", () => {
  beforeEach(() => {
    replyCalls.length = 0
    sessionMessageRecords.clear()
    sessionRecords.clear()
    failingRevertSessionIds.clear()
    cursorMessagePages = null
    Object.assign(inputState, {
      pendingInputText: "",
      pendingInputMode: "replace",
      attachedFiles: [],
    })
  })

  test("stages the revert when the target message is only on a later page", async () => {
    const session = sessionFixture("session-a")
    sessionRecords.set(session.id, session)
    const newer: Message = { id: "msg_newer", sessionID: "session-a", role: "user", time: { created: 3 } }
    const older: Message = { id: "msg_old", sessionID: "session-a", role: "user", time: { created: 1 } }
    const sessionStore = createStore({}, {
      session: [session],
      message: { "session-a": [newer] },
      part: {},
    })
    const currentStore = createStore({})
    const childStores = createChildStores([
      ["/test/project", sessionStore],
      ["/current/project", currentStore],
    ])
    // The local store holds only the newest page; the target sits behind a cursor.
    cursorMessagePages = [
      { items: [{ info: newer, parts: [] }], cursor: { next: "1" } },
      { items: [{ info: older, parts: [] }], cursor: {} },
    ]
    const { setActionRefs, revertToMessage } = await import("./session-actions")
    setActionRefs(childStores, () => "/current/project")

    await revertToMessage("session-a", "msg_old")

    expect(replyCalls.find((call) => call.method === "session.revert.stage")?.params.messageID).toBe("msg_old")
    expect(sessionStore.getState().session[0]?.revert?.messageID).toBe("msg_old")
    expect(replyCalls.filter((call) => call.method === "session.messages")).toHaveLength(2)
  })
})

describe("dismissPermission passes directory", () => {
  beforeEach(() => {
    replyCalls.length = 0
    formReplyError = null
    permissionReplyError = null
  })

  test("passes directory and reply=reject", async () => {
    const permission: PermissionRequest = {
      id: "perm-10",
      sessionID: "session-a",
      action: "edit",
      resources: [],
      metadata: {},
    }

    const store = createStore({ "session-a": [permission] })
    const childStores = createChildStores([["/test/project", store]])

    const { setActionRefs, dismissPermission } = await import("./session-actions")
    setActionRefs(childStores, () => "/test/project")

    await dismissPermission("session-a", "perm-10")

    expect(replyCalls.length).toBe(1)
    expect(replyCalls[0].params.requestID).toBe("perm-10")
    expect(replyCalls[0].params.reply).toBe("reject")
    expect(replyCalls[0].params.directory).toBe("/test/project")
  })

  test("a failed record read rejects nothing and keeps the permission pending (#6555)", async () => {
    const permission = buildPermission("perm-unread", "session-unread")
    const store = createStore({ "session-unread": [permission] })
    fetchedSessionRecords.clear()

    const { setActionRefs, dismissPermission } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", store]]), () => "/test/project")

    await expect(dismissPermission("session-unread", "perm-unread")).rejects.toThrow()

    expect(replyCalls.filter((call) => call.method === "permission.reply")).toHaveLength(0)
    expect(store.getState().permission["session-unread"]).toEqual([permission])
  })
})

describe("replyToForm passes directory", () => {
  // Seeded here so each test stands alone: the reply needs the form session's record.
  beforeEach(() => {
    replyCalls.length = 0
    formReplyError = null
    sessionRecords.clear()
    fetchedSessionRecords.clear()
    sessionRecords.set("session-a", sessionFixture("session-a"))
  })
  afterEach(() => {
    sessionRecords.clear()
  })

  test("passes directory to form.reply", async () => {
    const childStores = createChildStores([])

    const { setActionRefs, replyToForm } = await import("./session-actions")
    setActionRefs(childStores, () => "/test/project")

    await replyToForm("session-a", "q-1", { choice: true })

    expect(replyCalls.length).toBe(1)
    expect(replyCalls[0].params.formID).toBe("q-1")
    expect(replyCalls[0].params.directory).toBe("/test/project")
    expect(replyCalls.filter((call) => call.method.endsWith(".reply") || call.method === "form.cancel").map((call) => call.params.directory)).toEqual(["/test/project"])
  })

  test("removes stale form from child store when reply returns not found", async () => {
    const form = buildForm("q-stale", "session-a")
    const store = createStore({}, { form: { "session-a": [form] } })
    const childStores = createChildStores([["/test/project", store]])
    formReplyError = Object.assign(new Error("form.reply failed (404): FormNotFoundError"), { status: 404 })

    const { setActionRefs, replyToForm } = await import("./session-actions")
    setActionRefs(childStores, () => "/test/project")

    let thrown: unknown
    try {
      await replyToForm("session-a", "q-stale", { choice: true })
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(Error)
    expect(store.getState().form["session-a"]).toBe(undefined)
  })
})

describe("cancelForm passes directory", () => {
  beforeEach(() => {
    replyCalls.length = 0
    formReplyError = null
    formCancelError = null
    sessionRecords.clear()
    fetchedSessionRecords.clear()
  })
  afterEach(() => {
    sessionRecords.clear()
    fetchedSessionRecords.clear()
  })

  test("passes directory to form.cancel", async () => {
    const childStores = createChildStores([])

    const { setActionRefs, cancelForm } = await import("./session-actions")
    setActionRefs(childStores, () => "/test/project")

    sessionRecords.set("session-a", sessionFixture("session-a"))
    await cancelForm("session-a", "q-2")

    expect(replyCalls.length).toBe(1)
    expect(replyCalls[0].params.formID).toBe("q-2")
    expect(replyCalls[0].params.directory).toBe("/test/project")
  })

  test("a worktree form whose record no store holds is cancelled on the record's own directory (#6555)", async () => {
    const form = buildForm("q-wt", "session-wt")
    const store = createStore({}, { form: { "session-wt": [form] } })
    fetchedSessionRecords.set("session-wt", { ...sessionFixture("session-wt"), directory: "/test/project/wt" })

    const { setActionRefs, cancelForm } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", store]]), () => "/test/project")

    await cancelForm("session-wt", "q-wt")

    expect(replyCalls.filter((call) => call.method === "form.cancel").map((call) => call.params.directory)).toEqual(["/test/project/wt"])
    expect(store.getState().form["session-wt"]).toBe(undefined)
  })

  test("a failed record read cancels nothing and keeps the form pending (#6555)", async () => {
    const form = buildForm("q-unread", "session-unread")
    const store = createStore({}, { form: { "session-unread": [form] } })

    const { setActionRefs, cancelForm } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", store]]), () => "/test/project")

    let thrown: unknown
    try {
      await cancelForm("session-unread", "q-unread")
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(Error)
    expect(isFormRequestNotFoundError(thrown)).toBe(false)
    expect(replyCalls.filter((call) => call.method === "form.cancel")).toHaveLength(0)
    expect(store.getState().form["session-unread"]).toEqual([form])
  })
})


describe("a session created with a title", () => {
  beforeEach(() => {
    replyCalls.length = 0
    globalUpsertedSessions.length = 0
    registeredSessionDirectories.length = 0
  })

  test("records the user's title and preserves existing metadata", async () => {
    const source = createStore({}, { session: [] })
    const { createSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    const session = await createSession("My task", "/test/project", { custom: "kept", pialo: { kind: "review" } })

    expect(session?.id).toBe("created")
    const created = replyCalls.find((call) => call.method === "session.create")
    expect(created?.params.metadata).toEqual({
      custom: "kept",
      pialo: { kind: "review", workTitle: { title: "My task", by: "user" } },
    })
  })

  test("leaves the metadata alone when no title is given", async () => {
    const source = createStore({}, { session: [] })
    const { createSession, setActionRefs } = await import("./session-actions")
    setActionRefs(createChildStores([["/test/project", source]]), () => "/test/project")

    const session = await createSession(undefined, "/test/project")

    expect(session?.id).toBe("created")
    const created = replyCalls.find((call) => call.method === "session.create")
    expect(created?.params.metadata).toBeUndefined()
  })
})
