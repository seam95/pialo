import { useCallback } from "react"
import { z } from "zod"
import type { Metadata, Session } from "@/lib/pi/model"
import { piClient } from "@/lib/pi/client"
import { getRuntimeKey } from "@/lib/runtime-switch"
import { isWorkflowAgentSession } from "@/lib/sessionWorkflowMetadata"
import { resolveGlobalSessionDirectory, useGlobalSessionsStore } from "@/stores/useGlobalSessionsStore"
import { clearCompletionReceipt } from "./completion-receipts"
import { requestSessionMetadataUpdate } from "./session-archive-batch"

const markSchema = z.object({ pialo: z.object({ markedUnread: z.object({ at: z.number() }) }) })
const pialoSchema = z.object({ pialo: z.record(z.string(), z.json()) })

const markByMetadata = new WeakMap<Metadata, number | null>()

const markOf = (session: Session): number | null => {
  const metadata = session.metadata
  if (!metadata) return null
  const cached = markByMetadata.get(metadata)
  if (cached !== undefined) return cached
  const at = markSchema.safeParse(metadata).data?.pialo.markedUnread.at ?? null
  markByMetadata.set(metadata, at)
  return at
}

const hasUnreadMark = (session: Session): boolean => markOf(session) !== null

export const canSessionBeUnread = (session: Session | undefined): session is Session => (
  Boolean(session) && session?.time.archived === undefined && !isWorkflowAgentSession(session)
)

const hasUnreadCompletion = (session: Session): boolean => session.completion?.unread === true

const hasHiddenParent = (session: Session, sessionsById: ReadonlyMap<string, Session> | undefined): boolean => {
  if (!sessionsById || !session.parentID) return false
  const visited = new Set<string>()
  let parentId: string | undefined = session.parentID
  while (parentId && !visited.has(parentId)) {
    visited.add(parentId)
    const parent = sessionsById.get(parentId)
    if (!parent) return false
    if (!canSessionBeUnread(parent)) return true
    parentId = parent.parentID
  }
  return false
}

export const isSessionUnread = (
  session: Session | undefined,
  sessionsById?: ReadonlyMap<string, Session>,
): boolean => (
  canSessionBeUnread(session) && (hasUnreadCompletion(session) || hasUnreadMark(session))
  && !hasHiddenParent(session, sessionsById)
)

export const isSessionMarkedUnread = (session: Session | undefined): boolean => (
  canSessionBeUnread(session) && hasUnreadMark(session)
)

export const isSessionUnreadWithError = (session: Session | undefined): boolean => (
  canSessionBeUnread(session) && hasUnreadCompletion(session) && session.completion?.outcome === "failed"
)

export const useSessionUnread = (sessionId: string): boolean => (
  useGlobalSessionsStore(useCallback((state) => isSessionUnread(state.entityById.get(sessionId), state.entityById), [sessionId]))
)

export const useSessionMarkedUnread = (sessionId: string): boolean => (
  useGlobalSessionsStore(useCallback((state) => isSessionMarkedUnread(state.entityById.get(sessionId)), [sessionId]))
)

const hasUnreadSession = (state: { entityById: ReadonlyMap<string, Session> }): boolean => {
  for (const session of state.entityById.values()) {
    if (isSessionUnread(session, state.entityById)) return true
  }
  return false
}

export const useHasUnreadSession = (): boolean => useGlobalSessionsStore(hasUnreadSession)

const keptMarks = new Set<string>()

export const releaseKeptUnreadMarks = (): void => {
  keptMarks.clear()
}

const withMarkedUnread = (metadata: Metadata | undefined, at: number | null): Metadata => {
  const current = metadata ?? {}
  const namespace = { ...pialoSchema.safeParse(current).data?.pialo }
  if (at === null) delete namespace.markedUnread
  else namespace.markedUnread = { at }
  return { ...current, pialo: namespace }
}

const setLocalMark = (sessionId: string, at: number | null): void => {
  const current = useGlobalSessionsStore.getState().entityById.get(sessionId)
  if (!current || markOf(current) === at) return
  useGlobalSessionsStore.getState().upsertSession({ ...current, metadata: withMarkedUnread(current.metadata, at) })
}

const markWrites = new Map<string, number>()
let lastMarkWrite = 0

const writeUnreadMark = async (session: Session, at: number | null): Promise<boolean> => {
  const runtimeKey = getRuntimeKey()
  const sessionId = session.id
  const previous = markOf(session)
  const write = ++lastMarkWrite
  markWrites.set(sessionId, write)
  setLocalMark(sessionId, at)

  const result = await requestSessionMetadataUpdate(
    sessionId,
    { pialo: { markedUnread: at === null ? null : { at } } },
    resolveGlobalSessionDirectory(session),
  )
  const newest = markWrites.get(sessionId) === write
  if (newest) markWrites.delete(sessionId)
  if (runtimeKey !== getRuntimeKey()) return false
  if (result.outcome === "updated") {
    if (newest) setLocalMark(sessionId, at)
    return true
  }
  console.warn("[session-unread] failed to save the unread mark", result.outcome === "unavailable" ? result.reason : "metadata conflict")
  const current = useGlobalSessionsStore.getState().entityById.get(sessionId)
  if (newest && current && markOf(current) === at) {
    setLocalMark(sessionId, previous)
    if (at === null) keptMarks.add(sessionId)
  }
  return false
}

export const acknowledgeCompletion = (sessionId: string, completionId: string): Promise<void> => {
  const runtimeKey = getRuntimeKey()
  return piClient.acknowledgeCompletion(sessionId, completionId)
    .then(() => {
      if (runtimeKey === getRuntimeKey()) clearCompletionReceipt(sessionId, completionId)
    })
    .catch((error) => {
      console.warn("[session-unread] failed to acknowledge a completion:", error)
    })
}

export const markSessionUnread = async (sessionId: string): Promise<boolean> => {
  const session = useGlobalSessionsStore.getState().entityById.get(sessionId)
  if (!canSessionBeUnread(session)) return false
  keptMarks.add(sessionId)
  if (hasUnreadMark(session)) return true
  return writeUnreadMark(session, Date.now())
}

type MarkSeenOptions = {
  explicit?: boolean
}

export const markSessionsUnreadSeen = (sessionIds: Iterable<string>, options: MarkSeenOptions = {}): string[] => {
  const store = useGlobalSessionsStore.getState()
  const seen: string[] = []
  for (const sessionId of sessionIds) {
    const session = store.entityById.get(sessionId)
    if (!canSessionBeUnread(session)) continue
    if (options.explicit) keptMarks.delete(sessionId)
    const clearsMark = hasUnreadMark(session) && !keptMarks.has(sessionId)
    const completion = session.completion?.unread ? session.completion : undefined
    if (!clearsMark && !completion) continue
    seen.push(sessionId)
    if (clearsMark) void writeUnreadMark(session, null)
    if (completion) void acknowledgeCompletion(sessionId, completion.completionId)
  }
  return seen
}

export const markSessionUnreadSeen = (sessionId: string, options?: MarkSeenOptions): void => {
  markSessionsUnreadSeen([sessionId], options)
}

export const getUnreadSessionIds = (): string[] => {
  const ids: string[] = []
  const { entityById } = useGlobalSessionsStore.getState()
  for (const session of entityById.values()) {
    if (isSessionUnread(session, entityById)) ids.push(session.id)
  }
  return ids
}
