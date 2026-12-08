import type { CatalogChangedPush, PiEvent, ServerWelcome, SessionStateRecord, SessionSummary, WsPush } from "@pialo/contracts"

import { hostTurnStart, type SyncEvent } from "@/lib/pi/events"
import type { PiClient } from "@/lib/pi/client"
import { createPiSessionEventBatcher, type PiSessionEventBatcher } from "@/lib/pi/event-batcher"
import { projectSessionCompletion, projectSessionSummary } from "@/lib/pi/projection"
import { initialPiReducerState, reducePiSessionEvent, type PiReducerState } from "./pi-session-reducer"
import { useBuiltinPluginsStore } from "@/stores/useBuiltinPluginsStore"
import { useSessionUIStore } from "./session-ui-store"
import { reconcileSessionWorktreeMetadata, seedKnownWorktree } from "./worktree-move-reconcile"

import { hydratePiSessionStates } from "./pi-state-hydration"
import { applySessionResourcesChanged, forgetSessionBackgroundCommands, hydrateBackgroundCommands, resetBackgroundShells } from "./background-shells"
import { clearBackgroundSubagents, forgetSessionBackgroundSubagents, resetBackgroundSubagents } from "./background-subagents"
import { hasBackgroundWork, useGlobalSessionStatusStore } from "./global-session-status"
import { applySessionActivityTimingMutations, type SessionActivityTimingMutation } from "./session-activity-timing"
import { noteCompletionReceipt } from "./completion-receipts"
import { cancelPiEcosystemHydration, hydratePiEcosystem, notePiPush, notePiToolEnd, resetPiEcosystem } from "./pi-ecosystem-actions"
import {
  applyPiPendingQuestionSnapshot,
  applyPiPendingQuestionState,
  forgetPiPendingQuestions,
  resetPiPendingQuestionsState,
} from "./pi-pending-questions"

export interface PiEventPipelineInput {
  client: PiClient
  sdk?: unknown
  onEvents: (directory: string, events: readonly SyncEvent[]) => void
  routeDirectory?: (directory: string, event: SyncEvent) => string
  onStreamActivity?: () => void
  onReconnect?: (details: { replayReset: boolean; replayed: boolean }) => void
  onDisconnect?: (reason: string) => void
  onTransportSwitch?: () => void
  onWelcome?: (welcome: ServerWelcome, changed: boolean) => void
  onHostChanged?: (previous: string | null, next: string) => void
}

export interface PiEventPipeline {
  cleanup: () => void
  reconnect: (reason?: string) => void
}

const sessionStateEvents = (record: SessionStateRecord, serverTime: number | undefined): SyncEvent[] => {
  const { sessionId, state, turnStartedAt } = record
  const completion = projectSessionCompletion(state)
  noteCompletionReceipt(sessionId, state.completion, state.completionUnread)
  const events: SyncEvent[] = [
    { type: "session.patched", properties: { sessionID: sessionId, patch: { completion: completion ?? null } } },
  ]
  if (state.execution === "running") {
    const properties: Extract<SyncEvent, { type: "session.status" }>["properties"] = {
      sessionID: sessionId, status: { type: "busy" },
    }
    if (turnStartedAt !== undefined && serverTime !== undefined) {
      properties.turnStart = hostTurnStart(turnStartedAt, serverTime)
    }
    events.push({ type: "session.status", properties })
    return events
  }
  events.push({ type: "session.status", properties: { sessionID: sessionId, status: { type: "idle" } } })
  if (state.completion) {
    events.push({ type: "session.idle", properties: { sessionID: sessionId, outcome: completion?.outcome ?? "interrupted" } })
  }
  return events
}

export function createPiEventPipeline(input: PiEventPipelineInput): PiEventPipeline {
  const client = input.client.connect()
  const reducers = new Map<string, PiReducerState>()
  let hydrationGeneration = 0
  let connected = false
  let disconnected = false
  let lastHost: string | null = null
  let batcher: PiSessionEventBatcher | null = null
  let liveStateSequence = 0
  const liveStateSequenceBySession = new Map<string, number>()
  const deletedSessionIds = new Set<string>()
  const sessionDirectories = new Map<string, string>()

  const flushEvents = (directory: string, events: readonly SyncEvent[]): void => {
    if (events.length === 0) return
    input.onStreamActivity?.()
    input.onEvents(directory, events)
  }

  const ensureBatcher = (): PiSessionEventBatcher => {
    if (batcher) return batcher
    batcher = createPiSessionEventBatcher({
      onSessionEvents: (sessionId, events) => {
        let state = reducers.get(sessionId) ?? initialPiReducerState()
        const projected: SyncEvent[] = []
        for (const event of events) {
          const result = reducePiSessionEvent(sessionId, event, state)
          state = result.state
          projected.push(...result.events)
        }
        reducers.set(sessionId, state)
        flushEvents("", projected)
      },
    })
    return batcher
  }

  const handlePush = (push: WsPush): void => {
    notePiPush(push)
    if (push.channel === "catalog.changed") {
      // SAFETY: the WebSocket boundary validates catalog.changed before delivery.
      const payload = push.data as CatalogChangedPush
      if (payload.scope === "global") void useBuiltinPluginsStore.getState().refresh()
    }
    switch (push.channel) {
      case "server.welcome": {
        const welcome = push.data as ServerWelcome
        const replayReset = disconnected
        const hostChanged = lastHost !== null && lastHost !== welcome.hostInstanceId
        lastHost = welcome.hostInstanceId
        connected = true
        disconnected = false
        if (hostChanged) {
          reducers.clear()
          liveStateSequenceBySession.clear()
          deletedSessionIds.clear()
          resetPiEcosystem()
          resetPiPendingQuestionsState()
          resetBackgroundShells()
          resetBackgroundSubagents()
          sessionDirectories.clear()
        }
        input.onWelcome?.(welcome, hostChanged)
        void useBuiltinPluginsStore.getState().refresh()
        const generation = ++hydrationGeneration
        const snapshotSequence = liveStateSequence
        void hydratePiSessionStates(input.client).then(({ records, serverTime }) => {
          if (generation !== hydrationGeneration) return
          batcher?.flush()
          const protectedSessionIds = new Set(
            [...liveStateSequenceBySession]
              .filter(([, sequence]) => sequence > snapshotSequence)
              .map(([sessionId]) => sessionId),
          )
          for (const record of records) sessionDirectories.set(record.sessionId, record.directory)
          for (const { sessionId, question } of applyPiPendingQuestionSnapshot(
            records.filter((record) => !deletedSessionIds.has(record.sessionId)),
            protectedSessionIds,
          )) {
            notePiToolEnd(sessionId, question.id)
          }
          deletedSessionIds.clear()
          const events: SyncEvent[] = []
          for (const record of records) {
            events.push(...sessionStateEvents(record, serverTime))
          }
          flushEvents("", events)
          void hydrateBackgroundCommands(records, (sessionId) => input.client.sessionResources(sessionId))
            .then(() => {
              if (generation !== hydrationGeneration || serverTime === undefined) return
              const activeIds = useGlobalSessionStatusStore.getState().activeSessionIds
              const timingMutations: SessionActivityTimingMutation[] = []
              for (const record of records) {
                if (record.state.execution === "running" || !record.state.backgroundWork || record.turnStartedAt === undefined) continue
                if (activeIds.has(record.sessionId) || !hasBackgroundWork(record.sessionId, activeIds)) continue
                timingMutations.push(
                  { type: "observe", sessionId: record.sessionId, phase: "active", turnStart: hostTurnStart(record.turnStartedAt, serverTime) },
                  { type: "hold", sessionId: record.sessionId },
                )
              }
              applySessionActivityTimingMutations(timingMutations)
            })
            .catch(() => undefined)
          return hydratePiEcosystem(input.client, records)
        }).catch(() => undefined)
        input.onReconnect?.({ replayReset, replayed: false })
        if (replayReset || hostChanged) {
          flushEvents("global", [{ type: "catalog.updated", properties: { kind: "provider" } }])
        }
        return
      }
      case "pi.event": {
        const payload = push.data as { sessionId: string; event: PiEvent }
        ensureBatcher().push({ sessionId: payload.sessionId, event: payload.event })
        return
      }
      case "session.created": {
        const summary = push.data as SessionSummary
        flushEvents("", [{
          type: "session.created",
          properties: { info: projectSessionSummary(summary) },
        }])
        return
      }
      case "session.metadataChanged": {
        // SAFETY: the WebSocket boundary validates this channel's payload.
        const payload = push.data as { sessionId: string; directory: string; metadata: import("@/lib/pi/model").Metadata }
        flushEvents(payload.directory, [{ type: "session.patched", properties: { sessionID: payload.sessionId, patch: { metadata: payload.metadata } } }])
        return
      }
      case "session.lineageChanged": {
        // SAFETY: the WebSocket boundary validates this channel's payload.
        const payload = push.data as { sessionId: string; directory: string; lineage: import("@pialo/contracts").SessionLineage | null }
        const lineage = payload.lineage
        flushEvents(payload.directory, [{
          type: "session.patched",
          properties: {
            sessionID: payload.sessionId,
            patch: lineage === null
              ? { parentID: null, kind: null, wakeParentWhenDone: null }
              : { parentID: lineage.parentSessionId, kind: "subsession", wakeParentWhenDone: lineage.wakeParentWhenDone ?? null },
          },
        }])
        return
      }
      case "session.directoryChanged": {
        // SAFETY: the WebSocket boundary validates this channel's payload.
        const payload = push.data as {
          sessionId: string
          from: string
          to: string
          worktree?: import("@pialo/contracts").SessionDirectoryWorktreeDescriptor
        }
        if (payload.worktree) seedKnownWorktree(payload.worktree)
        batcher?.flush()
        sessionDirectories.set(payload.sessionId, payload.to)
        flushEvents(payload.to, [{
          type: "session.patched",
          properties: { sessionID: payload.sessionId, patch: { directory: payload.to } },
        }])
        return
      }
      case "session.deleted": {
        const payload = push.data as { sessionId: string }
        reducers.delete(payload.sessionId)
        liveStateSequenceBySession.delete(payload.sessionId)
        deletedSessionIds.add(payload.sessionId)
        sessionDirectories.delete(payload.sessionId)
        forgetSessionBackgroundCommands(payload.sessionId)
        forgetSessionBackgroundSubagents(payload.sessionId)
        for (const question of forgetPiPendingQuestions(payload.sessionId)) notePiToolEnd(payload.sessionId, question.id)
        flushEvents("", [{ type: "session.deleted", properties: { sessionID: payload.sessionId } }])
        return
      }
      case "session.state": {
        const record = push.data as SessionStateRecord
        batcher?.flush()
        sessionDirectories.set(record.sessionId, record.directory)
        liveStateSequenceBySession.set(record.sessionId, ++liveStateSequence)
        if (!record.state.backgroundWork) clearBackgroundSubagents(record.sessionId)
        for (const question of applyPiPendingQuestionState(record)) notePiToolEnd(record.sessionId, question.id)
        flushEvents("", sessionStateEvents(record, record.lastActivityAt))
        return
      }
      case "provider.changed": {
        flushEvents("global", [{ type: "catalog.updated", properties: { kind: "provider" } }])
        return
      }
      case "session.resourcesChanged": {
        const payload = push.data as { sessionId: string; resources: import("@pialo/contracts").SessionResourcesSnapshot }
        applySessionResourcesChanged(payload.sessionId, payload.resources, sessionDirectories.get(payload.sessionId))
        return
      }
      default:
        return
    }
  }

  const unsubscribeWorktreeReconcile = useSessionUIStore.subscribe((state, prev) => {
    if (state.availableWorktreesByProject !== prev.availableWorktreesByProject) {
      reconcileSessionWorktreeMetadata(state.availableWorktreesByProject)
    }
  })
  const unsubscribePush = input.client.subscribePushes(handlePush)
  const unsubscribeStatus = input.client.subscribeStatus((status) => {
    if (status === "closed" || status === "connecting") {
      if (connected) {
        disconnected = true
        connected = false
        hydrationGeneration += 1
        cancelPiEcosystemHydration()
        input.onDisconnect?.(status)
      }
    }
  })

  const welcome = client.getWelcome()
  if (welcome) handlePush({ channel: "server.welcome", data: welcome })
  else client.connect()

  return {
    cleanup: () => {
      batcher?.dispose()
      batcher = null
      unsubscribePush()
      unsubscribeStatus()
      unsubscribeWorktreeReconcile()
      hydrationGeneration += 1
      resetPiEcosystem()
      resetPiPendingQuestionsState()
      deletedSessionIds.clear()
      sessionDirectories.clear()
    },
    reconnect: () => {
      disconnected = true
      input.client.connect().reconnect()
    },
  }
}
