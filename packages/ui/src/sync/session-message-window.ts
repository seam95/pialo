import type { Message, Part } from "@/lib/pi/model"
import type { DirectoryStore } from "./child-store"
import type { OptimisticItem } from "./optimistic"

type MessageWindow = { session: Message[] }

export type FetchedMessageWindow = {
  session: Message[]
  partsByMessageID: Map<string, Part[]>
  cursor: string | undefined
  complete: boolean
}

export type WindowExtensionGoal = {
  isSatisfied: (window: FetchedMessageWindow) => boolean
  targetTurns: number
}

export const needsInitialWindowExtension = (
  page: FetchedMessageWindow,
  goal: WindowExtensionGoal,
  countTurns: (messages: Message[]) => number,
  maxRecords: number,
): boolean => (
  !page.complete
  && !goal.isSatisfied(page)
  && Boolean(page.cursor)
  && (countTurns(page.session) === 0 || maxRecords - page.session.length > 0)
)

export const extendInitialMessageWindow = async (input: {
  firstPage: FetchedMessageWindow
  goal: WindowExtensionGoal
  countTurns: (messages: Message[]) => number
  maxRecords: number
  maxPageSize: number
  headroom: number
  isCurrent: () => boolean
  fetchOlder: (limit: number, cursor: string) => Promise<FetchedMessageWindow>
}): Promise<FetchedMessageWindow | null> => {
  let window = input.firstPage
  const visited = new Set<string>()
  while (!window.complete && !input.goal.isSatisfied(window)) {
    const held = window.session.length
    const turns = input.countTurns(window.session)
    const remaining = input.maxRecords - held
    if (turns > 0 && remaining <= 0) break
    const cursor = window.cursor
    if (!cursor || visited.has(cursor)) break
    visited.add(cursor)
    const estimate = turns > 0
      ? Math.ceil((held * input.goal.targetTurns * input.headroom) / turns) - held
      : input.maxPageSize
    const limit = turns > 0 ? Math.max(1, Math.min(estimate, remaining)) : estimate
    const older = await input.fetchOlder(limit, cursor)
    if (!input.isCurrent()) return null
    if (older.session.length === 0 && !older.complete) break
    window = {
      session: [...older.session, ...window.session],
      partsByMessageID: new Map([...window.partsByMessageID, ...older.partsByMessageID]),
      cursor: older.cursor,
      complete: older.complete,
    }
  }
  return window
}

export const withoutHistoryOutsideWindow = (
  state: DirectoryStore,
  sessionID: string,
  page: MessageWindow,
  optimistic: ReadonlyMap<string, OptimisticItem>,
  preserved: ReadonlySet<string>,
  replacedIDs?: ReadonlySet<string>,
): DirectoryStore => {
  const messages = state.message[sessionID]
  if (!messages) return state
  const pageIDs = new Set(page.session.map((message) => message.id))
  const newestWindowTime = page.session.at(-1)?.time.created ?? Number.NEGATIVE_INFINITY
  const dropped: string[] = []
  const kept = messages.filter((message) => {
    if (pageIDs.has(message.id) || optimistic.has(message.id) || preserved.has(message.id)) return true
    if (replacedIDs ? !replacedIDs.has(message.id) : message.time.created > newestWindowTime) return true
    dropped.push(message.id)
    return false
  })
  if (dropped.length === 0) return state
  const part = { ...state.part }
  for (const messageID of dropped) delete part[messageID]
  return { ...state, message: { ...state.message, [sessionID]: kept }, part }
}

export const withoutEchoedOptimisticRecords = (
  state: DirectoryStore,
  sessionID: string,
  page: MessageWindow,
  optimistic: ReadonlyMap<string, OptimisticItem>,
): DirectoryStore => {
  const messages = state.message[sessionID]
  if (!messages || optimistic.size === 0) return state
  const pageIDs = new Set(page.session.map((message) => message.id))
  const kept = messages.filter((message) => (
    !pageIDs.has(message.id) || optimistic.get(message.id)?.message !== message
  ))
  return kept.length === messages.length ? state : { ...state, message: { ...state.message, [sessionID]: kept } }
}
