import type {
  AgentDefinition,
  AgentDefinitionsSnapshot,
  CacheWarmingMode,
  CacheWarmingSetting,
  CustomEndpoint,
  CustomEndpointInput,
  CustomEndpointProbeResult,
  HostEnvironmentStatus,
  HostEnvironmentUpdate,
  HostEnvironmentUpdateResult,
  HostPiSettings,
  LeadBriefContent,
  HostPiSettingsUpdate,
  ModelContextSettings,
  ProviderLoginMethod,
  ProviderLoginState,
  DeleteBatchResult,
  DeletePreview,
  ProviderStatus,
  RemoveAgentDefinitionInput,
  SaveAgentDefinitionInput,
  SessionSummary,
  SessionTarget,
  SessionWaitsSnapshot,
  SubsessionProposal,
  SubsessionQueuedNotesSnapshot,
  WireModel,
} from "@pialo/contracts"
import { WS_METHODS } from "@pialo/contracts"

import type { PiClient } from "./client"
import { PiWsError } from "./ws-client"
import { sessionWaitsSnapshotSchema, subsessionQueuedNotesSnapshotSchema } from "./ws-schemas"

export async function providerStatus(client: PiClient): Promise<ProviderStatus[]> {
  return (await client.connection().request(WS_METHODS.providerStatus, {})).providers
}

export async function providerLoginStart(
  client: PiClient,
  provider: string,
  method: ProviderLoginMethod,
): Promise<ProviderLoginState> {
  return (await client.connection().request(WS_METHODS.providerLoginStart, { provider, method })).login
}

export async function providerLoginReply(
  client: PiClient,
  loginId: string,
  value: string,
): Promise<void> {
  await client.connection().request(WS_METHODS.providerLoginReply, { loginId, value })
}

export async function providerLoginCancel(client: PiClient, loginId: string): Promise<boolean> {
  return (await client.connection().request(WS_METHODS.providerLoginCancel, { loginId })).cancelled
}

export async function providerLogout(client: PiClient, provider: string): Promise<void> {
  await client.connection().request(WS_METHODS.providerLogout, { provider })
}

export async function listCustomEndpoints(client: PiClient): Promise<CustomEndpoint[]> {
  return (await client.connection().request(WS_METHODS.customEndpointsList, {})).endpoints
}

export async function probeCustomEndpoint(
  client: PiClient,
  input: { baseUrl: string; api: CustomEndpoint["api"]; apiKey?: string; endpointId?: string },
): Promise<CustomEndpointProbeResult> {
  return (await client.connection().request(WS_METHODS.customEndpointsProbe, input)).result
}

export async function saveCustomEndpoint(
  client: PiClient,
  input: CustomEndpointInput,
): Promise<CustomEndpoint> {
  return (await client.connection().request(WS_METHODS.customEndpointsSave, input)).endpoint
}

export async function removeCustomEndpoint(client: PiClient, id: string): Promise<boolean> {
  return (await client.connection().request(WS_METHODS.customEndpointsRemove, { id })).removed
}

export async function modelList(client: PiClient): Promise<WireModel[]> {
  return (await client.connection().request(WS_METHODS.modelList, {})).models
}

export async function modelContextSettings(client: PiClient): Promise<ModelContextSettings> {
  return client.connection().request(WS_METHODS.modelContextSettings, {})
}

export async function setContextWindow(
  client: PiClient,
  provider: string,
  id: string,
  contextWindow: number | null,
): Promise<ModelContextSettings> {
  return client.connection().request(WS_METHODS.modelSetContextWindow, { provider, id, contextWindow })
}

export async function hostEnvironmentStatus(client: PiClient): Promise<HostEnvironmentStatus> {
  return (await client.connection().request(WS_METHODS.hostEnvironmentStatus, {})).status
}

export async function updateHostEnvironment(
  client: PiClient,
  updates: HostEnvironmentUpdate,
): Promise<HostEnvironmentUpdateResult> {
  return (await client.connection().request(WS_METHODS.hostUpdateEnvironment, { updates })).result
}

export async function cacheWarmingGet(client: PiClient): Promise<CacheWarmingSetting> {
  return client.connection().request(WS_METHODS.hostCacheWarmingGet, {})
}

export async function cacheWarmingSet(
  client: PiClient,
  mode: CacheWarmingMode,
): Promise<CacheWarmingSetting> {
  return client.connection().request(WS_METHODS.hostCacheWarmingSet, { mode })
}

export async function piSettingsGet(client: PiClient): Promise<HostPiSettings> {
  return client.connection().request(WS_METHODS.hostPiSettingsGet, {})
}

export async function piSettingsSet(
  client: PiClient,
  update: HostPiSettingsUpdate,
): Promise<HostPiSettings> {
  return client.connection().request(WS_METHODS.hostPiSettingsSet, update)
}

export async function listSubsessionProposals(
  client: PiClient,
  parentSessionId: string,
): Promise<SubsessionProposal[]> {
  return (await client.connection().request(WS_METHODS.subsessionListProposals, { parentSessionId })).proposals
}

export async function startSubsessionProposal(
  client: PiClient,
  parentSessionId: string,
  proposalId: string,
): Promise<SessionSummary> {
  return (await client.connection().request(WS_METHODS.subsessionStartProposal, { parentSessionId, proposalId })).session
}

export async function dismissSubsessionProposal(
  client: PiClient,
  parentSessionId: string,
  proposalId: string,
): Promise<void> {
  await client.connection().request(WS_METHODS.subsessionDismissProposal, { parentSessionId, proposalId })
}

export async function listSubsessionQueuedNotes(
  client: PiClient,
  parentSessionId: string,
): Promise<SubsessionQueuedNotesSnapshot> {
  return client.connection().request(WS_METHODS.subsessionListQueuedNotes, { parentSessionId })
}

export async function resumeSubsessionWake(
  client: PiClient,
  sessionId: string,
): Promise<SubsessionQueuedNotesSnapshot> {
  const result = await client.connection().request(WS_METHODS.subsessionResumeWake, { parentSessionId: sessionId })
  return result.snapshot
}

export function parseSubsessionQueuedNotesPush(data: unknown): SubsessionQueuedNotesSnapshot | null {
  const parsed = subsessionQueuedNotesSnapshotSchema.safeParse(data)
  return parsed.success ? parsed.data : null
}

export async function listSessionWaits(client: PiClient, sessionId: string): Promise<SessionWaitsSnapshot> {
  return client.connection().request(WS_METHODS.sessionListWaits, { sessionId })
}

export async function stopSessionWait(
  client: PiClient,
  sessionId: string,
  waitId?: string,
): Promise<SessionWaitsSnapshot> {
  const params = waitId === undefined ? { sessionId } : { sessionId, waitId }
  return client.connection().request(WS_METHODS.sessionStopWait, params)
}

export function parseSessionWaitsPush(data: unknown): SessionWaitsSnapshot | null {
  const parsed = sessionWaitsSnapshotSchema.safeParse(data)
  return parsed.success ? parsed.data : null
}

export interface SubsessionTakeOverResult {
  detached: true
  parentSessionId: string | null
}

export async function takeOverSubsession(
  client: PiClient,
  sessionId: string,
  directory: string,
): Promise<SubsessionTakeOverResult> {
  return client.connection().request(WS_METHODS.subsessionTakeOver, { sessionId, directory })
}

export async function setLeadEnabled(
  client: PiClient,
  sessionId: string,
  directory: string,
  enabled: boolean,
): Promise<{ active: boolean }> {
  return client.connection().request(WS_METHODS.leadSetEnabled, { sessionId, directory, enabled })
}

export async function readLeadBrief(client: PiClient, sessionId: string): Promise<LeadBriefContent> {
  return client.connection().request(WS_METHODS.leadReadBrief, { sessionId })
}

export async function dismissLeadSuggestion(
  client: PiClient,
  sessionId: string,
  suggestion: string,
): Promise<void> {
  await client.connection().request(WS_METHODS.leadDismissSuggestion, { sessionId, suggestion })
}

export async function handOverSessionToLead(
  client: PiClient,
  sessionId: string,
  directory: string,
  leadSessionId: string,
): Promise<void> {
  await client.connection().request(WS_METHODS.leadHandOverSession, { sessionId, directory, leadSessionId })
}

export async function promoteSubagent(
  client: PiClient,
  input: { sessionId: string; directory: string; childSessionId: string },
): Promise<SessionSummary> {
  return (await client.connection().request(WS_METHODS.subagentPromote, input)).session
}

export async function listAgentDefinitions(
  client: PiClient,
  directory?: string | null,
): Promise<AgentDefinitionsSnapshot> {
  return client.connection().request(WS_METHODS.agentsList, directory ? { directory } : {})
}

export type AgentDefinitionSaveAnswer =
  | { ok: true; definition: AgentDefinition; snapshot: AgentDefinitionsSnapshot }
  | { ok: false; reason: "conflict"; message: string }

export async function saveAgentDefinition(
  client: PiClient,
  input: SaveAgentDefinitionInput,
): Promise<AgentDefinitionSaveAnswer> {
  try {
    const saved = await client.connection().request(WS_METHODS.agentsSave, input)
    return { ok: true, ...saved }
  } catch (error) {
    if (error instanceof PiWsError && error.code === "SESSION_CONFLICT") {
      return { ok: false, reason: "conflict", message: error.message }
    }
    throw error
  }
}

export type AgentDefinitionRemoveAnswer =
  | { ok: true; snapshot: AgentDefinitionsSnapshot }
  | { ok: false; reason: "conflict"; message: string }

export async function removeAgentDefinition(
  client: PiClient,
  input: RemoveAgentDefinitionInput,
): Promise<AgentDefinitionRemoveAnswer> {
  try {
    return { ok: true, ...(await client.connection().request(WS_METHODS.agentsRemove, input)) }
  } catch (error) {
    if (error instanceof PiWsError && error.code === "SESSION_CONFLICT") {
      return { ok: false, reason: "conflict", message: error.message }
    }
    throw error
  }
}

export type DeleteConfirmationAnswer =
  | { ok: true; batch: DeleteBatchResult }
  | { ok: false; reason: "confirmation_required" | "preview_changed"; message: string }

export const deletionNeedsConfirmation = (error: unknown): boolean => (
  error instanceof PiWsError && error.code === "DELETE_CONFIRMATION_REQUIRED"
)

const deletionRefusal = (error: unknown): DeleteConfirmationAnswer | null => (
  error instanceof PiWsError && error.code === "DELETE_CONFIRMATION_REQUIRED"
    ? { ok: false, reason: "confirmation_required", message: error.message }
    : error instanceof PiWsError && error.code === "DELETE_PREVIEW_CHANGED"
      ? { ok: false, reason: "preview_changed", message: error.message }
      : null
)

export async function previewDeleteSessions(client: PiClient, roots: SessionTarget[]): Promise<DeletePreview> {
  return client.connection().request(WS_METHODS.sessionPreviewDelete, { roots })
}

export async function confirmDeleteSessions(
  client: PiClient,
  input: { roots: SessionTarget[]; version: string; subsessionPolicy?: "delete" | "detach" },
): Promise<DeleteConfirmationAnswer> {
  try {
    return { ok: true, batch: await client.connection().request(WS_METHODS.sessionConfirmDelete, input) }
  } catch (error) {
    const refusal = deletionRefusal(error)
    if (refusal) return refusal
    throw error
  }
}

export async function detachSubsessions(client: PiClient, roots: SessionTarget[]): Promise<{ detachedIds: string[] }> {
  return client.connection().request(WS_METHODS.sessionDetachSubsessions, { roots })
}

export async function retryDeleteBatch(client: PiClient, batchId: string): Promise<DeleteConfirmationAnswer> {
  try {
    return { ok: true, batch: await client.connection().request(WS_METHODS.sessionRetryDeleteBatch, { batchId }) }
  } catch (error) {
    const refusal = deletionRefusal(error)
    if (refusal) return refusal
    throw error
  }
}

export async function cancelDeleteBatch(client: PiClient, batchId: string): Promise<DeleteConfirmationAnswer> {
  try {
    return { ok: true, batch: await client.connection().request(WS_METHODS.sessionCancelDeleteBatch, { batchId }) }
  } catch (error) {
    const refusal = deletionRefusal(error)
    if (refusal) return refusal
    throw error
  }
}
