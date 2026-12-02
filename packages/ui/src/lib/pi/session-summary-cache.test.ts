import { describe, expect, test } from "bun:test"
import type { SessionState, SessionSummary, WireModel } from "@pialo/contracts"
import { SessionSummaryCache } from "./session-summary-cache"

const state: SessionState = {
  execution: "idle", runId: "run-1", needsInput: null, queuedCount: 0, backgroundWork: false,
  completion: { completionId: "completion:run-1", outcome: "succeeded" }, completionUnread: true,
}
const summary: SessionSummary = {
  sessionId: "ses_1", directory: "/repo", title: "Title", model: null, thinkingLevel: "medium",
  isStreaming: false, messageCount: 2, updatedAt: 10, live: false, archivedAt: 20, state,
}

// Rename and metadata actions read the cached record and upsert the result. A cache that kept the
// receipt from before the acknowledgement would bring the unread mark back after the user read the turn.
describe("SessionSummaryCache", () => {
  test("keeps known metadata during a failed read and clears the failure after an update", () => {
    const cache = new SessionSummaryCache()
    cache.remember({ ...summary, metadata: { pinned: true } })
    cache.remember({ ...summary, metadataUnavailable: true })
    expect(cache.projected("ses_1")).toMatchObject({ metadata: { pinned: true }, metadataUnavailable: true })
    cache.patchMetadata("ses_1", { pinned: false })
    expect(cache.projected("ses_1")).toMatchObject({ metadata: { pinned: false } })
    expect(cache.projected("ses_1")?.metadataUnavailable).toBeUndefined()
  })

  test("a session.state push restamps the cached record and keeps the rest of the summary", () => {
    const cache = new SessionSummaryCache()
    cache.remember(summary)
    expect(cache.projected("ses_1")).toMatchObject({ time: { archived: 20 }, completion: { unread: true } })

    cache.ingest({ channel: "session.state", data: {
      sessionId: "ses_1", directory: "/repo", lastActivityAt: 11,
      state: { ...state, completionUnread: false },
    } })
    expect(cache.projected("ses_1")).toMatchObject({ time: { archived: 20 }, completion: { unread: false } })
    expect(cache.directoryOf("ses_1")).toBe("/repo")
  })

  test("a metadata push updates the cached session", () => {
    const cache = new SessionSummaryCache()
    cache.remember(summary)
    cache.ingest({ channel: "session.metadataChanged", data: { sessionId: "ses_1", directory: "/repo", metadata: { pinned: true } } })
    expect(cache.projected("ses_1")?.metadata).toEqual({ pinned: true })
  })

  test("a state push for an unknown session caches nothing, and a deletion forgets the record", () => {
    const cache = new SessionSummaryCache()
    cache.ingest({ channel: "session.state", data: { sessionId: "ses_1", directory: "/repo", state } })
    expect(cache.projected("ses_1")).toBeUndefined()

    cache.remember(summary)
    cache.ingest({ channel: "session.deleted", data: { sessionId: "ses_1", directory: "/repo" } })
    expect(cache.projected("ses_1")).toBeUndefined()
    expect(cache.directoryOf("ses_1")).toBeUndefined()
  })

  // updateSessionTitle reads the cached record right after the rename RPC and upserts it, so a title push
  // that only reached the raw summary would put the old title back in the store.
  test("a title push updates the record getSession returns", () => {
    const cache = new SessionSummaryCache()
    cache.remember(summary)
    cache.ingest({ channel: "pi.event", data: { sessionId: "ses_1", event: { type: "session_info_changed", name: "Renamed" } } })
    expect(cache.projected("ses_1")).toMatchObject({ title: "Renamed", time: { archived: 20 }, completion: { unread: true } })
  })

  test("a session.directoryChanged push updates the cached session directory", () => {
    const cache = new SessionSummaryCache()
    cache.remember(summary)
    cache.ingest({ channel: "session.directoryChanged", data: { sessionId: "ses_1", from: "/repo", to: "/repo-relocated" } })
    expect(cache.directoryOf("ses_1")).toBe("/repo-relocated")
    expect(cache.projected("ses_1")).toMatchObject({ directory: "/repo-relocated", title: "Title" })
  })

  test("a model change updates the cached session and its thinking level", () => {
    const cache = new SessionSummaryCache()
    const model: WireModel = { provider: "fixture", id: "a", name: "A", reasoning: true, contextWindow: 1000,
      thinkingLevels: ["low", "high"], cost: { input: 0, output: 0 }, input: ["text"] }
    cache.remember({ ...summary, model, thinkingLevel: "high" })
    expect(cache.projected("ses_1")?.model).toEqual({ providerID: "fixture", id: "a", variant: "high" })
    cache.ingest({ channel: "pi.event", data: { sessionId: "ses_1", event: {
      type: "session_model_changed", model: { ...model, id: "b" }, thinkingLevel: "low",
    } } })
    expect(cache.projected("ses_1")?.model).toEqual({ providerID: "fixture", id: "b", variant: "low" })
  })

  // A list response built before the acknowledgement can land after the state push that cleared it.
  // The host never marks the same completion unread again, so the older receipt is the stale one.
  test("a list summary cannot bring an acknowledged receipt back", () => {
    const cache = new SessionSummaryCache()
    cache.remember(summary)
    cache.ingest({ channel: "session.state", data: { sessionId: "ses_1", directory: "/repo", lastActivityAt: 12, state: { ...state, completionUnread: false } } })

    cache.remember({ ...summary, title: "Relisted", updatedAt: 13 })
    expect(cache.projected("ses_1")).toMatchObject({ title: "Relisted", time: { updated: 13 }, completion: { unread: false } })

    // A new turn has a new completion id, so its unread receipt is not stale.
    cache.remember({ ...summary, state: { ...state, completion: { completionId: "completion:run-2", outcome: "succeeded" }, completionUnread: true } })
    expect(cache.projected("ses_1")?.completion).toMatchObject({ completionId: "completion:run-2", unread: true })
  })

  test("a session.lineageChanged push detaches or updates the cached session lineage", () => {
    const cache = new SessionSummaryCache()
    cache.remember({ ...summary, lineage: { kind: "subsession", parentSessionId: "parent-1", name: "worker" } })
    expect(cache.projected("ses_1")?.parentID).toBe("parent-1")

    cache.ingest({ channel: "session.lineageChanged", data: { sessionId: "ses_1", directory: "/repo", lineage: null } })
    expect(cache.projected("ses_1")?.parentID).toBeUndefined()
  })
})
