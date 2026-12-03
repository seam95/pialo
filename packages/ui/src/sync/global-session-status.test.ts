import { beforeEach, describe, expect, test } from "bun:test"
import type { SyncEvent } from "@/lib/pi/events"
import {
  applyGlobalSessionStatusEvent,
  applyGlobalSessionStatusEvents,
  applyGlobalSessionStatusSnapshot,
  collectTurnSessionActivityIds,
  getDirectoryOwnedSessionIds,
  hasActiveSubagent,
  resolveWakingParentId,
  setSessionParentResolver,
  useGlobalSessionStatusStore,
  replaceGlobalSessionStatusById,
  resolveSessionTurnActivity,
  subscribeSessionStatusTransitions,
} from "./global-session-status"
import { resetSessionOrdering, useSessionOrderingStore } from "./session-ordering"
import { resetSessionActivityTiming, useSessionActivityTimingStore } from "./session-activity-timing"
import { applyBackgroundShellEvents, applySessionResourcesChanged, resetBackgroundShells, useBackgroundShellsStore } from "@/sync/background-shells"
import { clearBackgroundSubagents, forgetSessionBackgroundSubagents, resetBackgroundSubagents, useBackgroundSubagentsStore } from "@/sync/background-subagents"

beforeEach(() => {
  replaceGlobalSessionStatusById(new Map())
  resetSessionOrdering()
  resetSessionActivityTiming()
  resetBackgroundSubagents()
})

describe("global session status index", () => {
  const activeSessionIds = (): ReadonlySet<string> => useGlobalSessionStatusStore.getState().activeSessionIds

  test("transition listeners see intermediate activity before a single batch publication and unsubscribe", () => {
    const transitions: string[][] = []
    let publications = 0
    const unsubscribeStore = useGlobalSessionStatusStore.subscribe(() => { publications += 1 })
    const unsubscribe = subscribeSessionStatusTransitions((_id, active) => {
      transitions.push([...active])
    })
    try {
      applyGlobalSessionStatusEvents("/repo", [
        { type: "session.status", properties: { sessionID: "parent", status: { type: "busy" } } },
        { type: "session.status", properties: { sessionID: "child", status: { type: "busy" } } },
        { type: "session.idle", properties: { sessionID: "parent" } },
        { type: "session.idle", properties: { sessionID: "child" } },
      ])
      expect(transitions).toEqual([["parent"], ["parent", "child"], ["child"], []])
      expect(publications).toBe(1)
      unsubscribe()
      applyGlobalSessionStatusEvent("/repo", {
        type: "session.idle", properties: { sessionID: "parent" },
      })
      expect(transitions).toHaveLength(4)
    } finally {
      unsubscribe()
      unsubscribeStore()
    }
  })

  test("a busy child lifts its parent row, and a background shell lifts only its own row", () => {
    setSessionParentResolver((sessionId) => (sessionId === "child" ? "parent" : undefined))
    try {
      applyGlobalSessionStatusEvent("/repo", {
        type: "session.status",
        properties: { sessionID: "child", status: { type: "busy" } },
      } as SyncEvent)
      useBackgroundShellsStore.setState({ sessionIds: new Set(["shell-session"]) })

      const ids = collectTurnSessionActivityIds()
      expect(ids.has("child")).toBe(true)
      expect(ids.has("parent")).toBe(true)
      expect(ids.has("shell-session")).toBe(true)
      expect(ids.has("shell-parent")).toBe(false)
    } finally {
      setSessionParentResolver(() => undefined)
      useBackgroundShellsStore.setState({ sessionIds: new Set() })
    }
  })

  test("a parent directory snapshot cannot settle a worktree session merely contained in its list", () => {
    const sessions = ["/repo", "/tree"].map((directory) => ({
      id: directory, directory, projectID: "project", title: "Session", cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: { created: 1, updated: 1 },
    }))
    applyGlobalSessionStatusSnapshot("/tree", { "/tree": { type: "busy" } })
    const ownedIds = getDirectoryOwnedSessionIds("/repo", sessions)
    expect(ownedIds).toEqual(["/repo"])
    applyGlobalSessionStatusSnapshot("/repo", {}, ownedIds)
    expect(activeSessionIds().has("/tree")).toBe(true)
  })

  test("preserves full retry status details from live events", () => {
    applyGlobalSessionStatusEvent("/repo", {
      type: "session.status",
      properties: {
        sessionID: "session-a",
        status: { type: "retry", attempt: 2, message: "waiting" },
      },
    } as SyncEvent)

    expect(useGlobalSessionStatusStore.getState().statusById.get("session-a")?.status).toEqual({
      type: "retry",
      attempt: 2,
      message: "waiting",
    })
  })

  test("keeps active membership stable across active status detail and directory updates", () => {
    applyGlobalSessionStatusEvent("/repo", {
      type: "session.status",
      properties: { sessionID: "session-a", status: { type: "busy" } },
    } as SyncEvent)
    const before = activeSessionIds()

    applyGlobalSessionStatusEvent("/other-repo", {
      type: "session.status",
      properties: { sessionID: "session-a", status: { type: "retry", attempt: 2, message: "waiting" } },
    } as SyncEvent)

    expect(activeSessionIds()).toBe(before)
  })

  test("replaces active membership only when a session becomes idle or active", () => {
    applyGlobalSessionStatusEvent("/repo", {
      type: "session.status",
      properties: { sessionID: "session-a", status: { type: "busy" } },
    } as SyncEvent)
    const active = activeSessionIds()

    applyGlobalSessionStatusEvent("/repo", {
      type: "session.idle",
      properties: { sessionID: "session-a" },
    } as SyncEvent)
    const idle = activeSessionIds()
    expect(idle).not.toBe(active)
    expect(idle?.has("session-a")).toBe(false)

    applyGlobalSessionStatusEvent("/repo", {
      type: "session.status",
      properties: { sessionID: "session-a", status: { type: "busy" } },
    } as SyncEvent)
    expect(activeSessionIds()).not.toBe(idle)
    expect(activeSessionIds()?.has("session-a")).toBe(true)
  })

  test("removes deleted sessions from active membership", () => {
    // SAFETY: This fixture matches the SDK event shape consumed by the status event reducer.
    applyGlobalSessionStatusEvent("/repo", {
      type: "session.status",
      properties: { sessionID: "session-a", status: { type: "busy" } },
    } as SyncEvent)
    const active = activeSessionIds()

    applyGlobalSessionStatusEvent("/repo", {
      type: "session.deleted",
      properties: { sessionID: "session-a" },
    } as SyncEvent)

    expect(activeSessionIds()).not.toBe(active)
    expect(activeSessionIds().has("session-a")).toBe(false)
    expect(useGlobalSessionStatusStore.getState().statusById.has("session-a")).toBe(false)
  })

  test("promotes on the edge into activity and leaves the finished session in place", () => {
    applyGlobalSessionStatusEvent("/repo", {
      type: "session.status",
      properties: { sessionID: "session-a", status: { type: "busy" } },
    } as SyncEvent)
    const busyRank = useSessionOrderingStore.getState().rankById.get("session-a")
    expect(busyRank ?? 0).toBeGreaterThan(0)

    applyGlobalSessionStatusEvent("/repo", {
      type: "session.status",
      properties: { sessionID: "session-a", status: { type: "retry", attempt: 1, message: "wait", next: 1 } },
    } as SyncEvent)
    expect(useSessionOrderingStore.getState().rankById.get("session-a")).toBe(busyRank)

    applyGlobalSessionStatusEvent("/repo", {
      type: "session.idle",
      properties: { sessionID: "session-a" },
    } as SyncEvent)
    expect(useSessionOrderingStore.getState().rankById.get("session-a")).toBe(busyRank)

    applyGlobalSessionStatusEvent("/repo", {
      type: "session.error",
      properties: { sessionID: "session-a" },
    } as SyncEvent)
    expect(useSessionOrderingStore.getState().rankById.get("session-a")).toBe(busyRank)
  })

  test("authoritative snapshots clear absent active entries for their directory", () => {
    applyGlobalSessionStatusSnapshot("/repo", { "session-a": { type: "busy" } }, ["session-a"])
    expect(useGlobalSessionStatusStore.getState().statusById.get("session-a")?.status.type).toBe("busy")

    applyGlobalSessionStatusSnapshot("/repo", {}, ["session-a"])
    expect(useGlobalSessionStatusStore.getState().statusById.has("session-a")).toBe(false)
  })

  test("keeps active membership stable for snapshots with the same active IDs", () => {
    applyGlobalSessionStatusSnapshot("/repo", { "session-a": { type: "busy" } }, ["session-a"])
    const before = activeSessionIds()

    applyGlobalSessionStatusSnapshot("/repo", {
      "session-a": { type: "retry", attempt: 1, message: "wait", next: 1 },
    }, ["session-a"])

    expect(activeSessionIds()).toBe(before)
  })

  test("updates active membership when a snapshot adds and removes IDs", () => {
    applyGlobalSessionStatusSnapshot("/repo", { "session-a": { type: "busy" } }, ["session-a"])
    const before = activeSessionIds()

    applyGlobalSessionStatusSnapshot("/repo", {
      "session-a": { type: "busy" },
      "session-b": { type: "busy" },
    }, ["session-a", "session-b"])
    const added = activeSessionIds()
    expect(added).not.toBe(before)
    expect(added?.has("session-a")).toBe(true)
    expect(added?.has("session-b")).toBe(true)

    applyGlobalSessionStatusSnapshot("/repo", { "session-b": { type: "busy" } }, ["session-a", "session-b"])
    const removed = activeSessionIds()
    expect(removed).not.toBe(added)
    expect(removed?.has("session-a")).toBe(false)
    expect(removed?.has("session-b")).toBe(true)
  })

  test("clears active membership when a runtime reset replaces status state", () => {
    applyGlobalSessionStatusEvent("/repo", {
      type: "session.status",
      properties: { sessionID: "session-a", status: { type: "busy" } },
    } as SyncEvent)

    replaceGlobalSessionStatusById(new Map())

    expect(activeSessionIds()?.size).toBe(0)
  })

  test("clears an explicitly idle known session when directory aliases differ", () => {
    applyGlobalSessionStatusSnapshot("/canonical/repo", { "session-a": { type: "busy" } }, ["session-a"])

    applyGlobalSessionStatusSnapshot("/alias/repo", { "session-a": { type: "idle" } }, ["session-a"])

    expect(useGlobalSessionStatusStore.getState().statusById.has("session-a")).toBe(false)
  })

  test("publishes status, ordering, and timing once for a large event batch", () => {
    let statusPublications = 0
    let orderingPublications = 0
    let timingPublications = 0
    const unsubscribeStatus = useGlobalSessionStatusStore.subscribe(() => { statusPublications += 1 })
    const unsubscribeOrdering = useSessionOrderingStore.subscribe(() => { orderingPublications += 1 })
    const unsubscribeTiming = useSessionActivityTimingStore.subscribe(() => { timingPublications += 1 })
    const events = Array.from({ length: 1_000 }, (_, index) => ({
      type: "session.status",
      properties: { sessionID: `session-${index}`, status: { type: "busy" }, turnStart: { at: Date.now(), source: "live" } },
    } as SyncEvent))

    applyGlobalSessionStatusEvents("/repo", events)

    unsubscribeStatus()
    unsubscribeOrdering()
    unsubscribeTiming()
    expect(useGlobalSessionStatusStore.getState().activeSessionIds.size).toBe(1_000)
    expect(statusPublications).toBe(1)
    expect(orderingPublications).toBe(1)
    expect(timingPublications).toBe(1)
  })

  test("keeps lifecycle event order inside a batch", () => {
    applyGlobalSessionStatusEvents("/repo", [
      {
        type: "session.status",
        properties: { sessionID: "session-a", status: { type: "busy" } },
      } as SyncEvent,
      {
        type: "session.deleted",
        properties: { sessionID: "session-a" },
      } as SyncEvent,
    ])

    expect(useGlobalSessionStatusStore.getState().statusById.has("session-a")).toBe(false)
    expect(useSessionOrderingStore.getState().rankById.has("session-a")).toBe(false)
    expect(useSessionActivityTimingStore.getState().startedAt.has("session-a")).toBe(false)
  })
})

describe("what a session row says keeps its turn open", () => {
  test("the session's own run outranks a subsession, which outranks a hidden subagent, a command and an image", () => {
    expect(resolveSessionTurnActivity(true, true, true, true, true)).toBe("running")
    expect(resolveSessionTurnActivity(false, true, true, true, true)).toBe("subsession")
    expect(resolveSessionTurnActivity(false, false, true, true, true)).toBe("subagent")
    expect(resolveSessionTurnActivity(false, false, false, true, false)).toBe("shell")
    expect(resolveSessionTurnActivity(false, false, false, false, true)).toBe("image")
    expect(resolveSessionTurnActivity(false, false, false, false)).toBeNull()
  })
})

describe("background subagent keeps its parent's turn open", () => {
  // Turns this client saw begin: the start rides on the event.
  const busy = (sessionID: string): SyncEvent => ({
    type: "session.status",
    properties: { sessionID, status: { type: "busy" }, turnStart: { at: Date.now(), source: "live" } },
  })
  const idle = (sessionID: string): SyncEvent => ({ type: "session.idle", properties: { sessionID } } as SyncEvent)
  const timing = () => useSessionActivityTimingStore.getState()

  beforeEach(() => {
    setSessionParentResolver((sessionId) => (sessionId === "child" ? "parent" : undefined))
  })

  test("the parent's timer runs through the pause and settles when the subagent ends", () => {
    applyGlobalSessionStatusEvents("/repo", [busy("parent"), busy("child")])
    applyGlobalSessionStatusEvents("/repo", [idle("parent")])

    const active = useGlobalSessionStatusStore.getState().activeSessionIds
    expect(active.has("parent")).toBe(false)
    expect(hasActiveSubagent("parent", active)).toBe(true)
    expect(timing().startedAt.has("parent")).toBe(true)
    expect(timing().settledMs.has("parent")).toBe(false)

    applyGlobalSessionStatusEvents("/repo", [idle("child")])
    expect(timing().startedAt.has("parent")).toBe(false)
    expect(timing().settledMs.has("parent")).toBe(true)
  })

  test("the parent's resumed run does not move the start of the turn it belongs to", () => {
    const hostBusy = (sessionID: string, at: number): SyncEvent => ({
      type: "session.status",
      properties: { sessionID, status: { type: "busy" }, turnStart: { at, source: "host" } },
    })
    applyGlobalSessionStatusEvents("/repo", [hostBusy("parent", Date.now() - 60_000), busy("child")])
    applyGlobalSessionStatusEvents("/repo", [idle("parent")])
    const start = timing().startedAt.get("parent")

    applyGlobalSessionStatusEvents("/repo", [hostBusy("parent", Date.now())])
    expect(timing().startedAt.get("parent")).toBe(start)
  })

  test("a caller can resolve nested lineage without changing the display resolver", () => {
    const parents = new Map([["grandchild", "nested-child"], ["nested-child", "nested-parent"]])
    const active = new Set(["grandchild"])
    expect(hasActiveSubagent("nested-parent", active, (id) => parents.get(id))).toBe(true)
    expect(hasActiveSubagent("nested-parent", active)).toBe(false)
    expect(hasActiveSubagent("parent", new Set(["child"]))).toBe(true)
  })

  test("a subagent ending while the parent runs again leaves the parent's timer alone", () => {
    applyGlobalSessionStatusEvents("/repo", [busy("parent"), busy("child")])
    applyGlobalSessionStatusEvents("/repo", [idle("parent")])
    applyGlobalSessionStatusEvents("/repo", [idle("child"), busy("parent")])

    expect(timing().startedAt.has("parent")).toBe(true)
    applyGlobalSessionStatusEvents("/repo", [idle("parent")])
    expect(timing().settledMs.has("parent")).toBe(true)
  })

  test("a status snapshot does not settle a parent whose subagent is running", () => {
    applyGlobalSessionStatusEvents("/repo", [busy("parent"), busy("child")])
    applyGlobalSessionStatusSnapshot("/repo", { child: { type: "busy" } }, ["parent", "child"])
    expect(timing().startedAt.has("parent")).toBe(true)
  })
})

describe("a background command keeps its session's turn open", () => {
  // Turns this client saw begin: the start rides on the event.
  const busy = (sessionID: string): SyncEvent => ({
    type: "session.status",
    properties: { sessionID, status: { type: "busy" }, turnStart: { at: Date.now(), source: "live" } },
  })
  const idle = (sessionID: string): SyncEvent => ({ type: "session.idle", properties: { sessionID } } as SyncEvent)
  const started: SyncEvent = {
    type: "shell.started",
    properties: { shell: { id: "sh_1", sessionID: "session", command: "sleep 300", file: "/tmp/sh_1.out", startedAt: 1 } },
  }
  const ended: SyncEvent = { type: "shell.ended", properties: { shellID: "sh_1", end: { kind: "exited", status: "exited", exit: 0 }, endedAt: 2 } }
  const timing = () => useSessionActivityTimingStore.getState()

  beforeEach(() => resetBackgroundShells())

  test("the timer runs through the pause and settles when the command ends", () => {
    applyGlobalSessionStatusEvents("/repo", [busy("session")])
    applyBackgroundShellEvents("/repo", [started])
    applyGlobalSessionStatusEvents("/repo", [idle("session")])

    expect(useGlobalSessionStatusStore.getState().activeSessionIds.has("session")).toBe(false)
    expect(timing().startedAt.has("session")).toBe(true)

    applyBackgroundShellEvents("/repo", [ended])
    expect(timing().startedAt.has("session")).toBe(false)
    expect(timing().settledMs.has("session")).toBe(true)
  })

  test("a command ending while the session runs again leaves the timer alone", () => {
    applyGlobalSessionStatusEvents("/repo", [busy("session")])
    applyBackgroundShellEvents("/repo", [started])
    applyGlobalSessionStatusEvents("/repo", [idle("session"), busy("session")])
    applyBackgroundShellEvents("/repo", [ended])
    expect(timing().startedAt.has("session")).toBe(true)
  })

  test("a status snapshot does not settle a session waiting on its command", () => {
    applyGlobalSessionStatusEvents("/repo", [busy("session")])
    applyBackgroundShellEvents("/repo", [started])
    applyGlobalSessionStatusSnapshot("/repo", {}, ["session"])
    expect(timing().startedAt.has("session")).toBe(true)
  })
})

describe("a hidden background subagent keeps its session's turn open", () => {
  const busy = (sessionID: string): SyncEvent => ({
    type: "session.status",
    properties: { sessionID, status: { type: "busy" }, turnStart: { at: Date.now(), source: "live" } },
  })
  const idle = (sessionID: string): SyncEvent => ({ type: "session.idle", properties: { sessionID } } as SyncEvent)
  const timing = () => useSessionActivityTimingStore.getState()
  const resources = (sessionId: string, status: "queued" | "running" | "completed") => ({
    sessionId,
    backgroundCommands: [],
    subagents: [{
      childSessionId: "sub_1",
      role: "reviewer",
      description: "Review diff",
      status,
      startedAt: 1,
    }],
  })

  beforeEach(() => {
    resetBackgroundShells()
    resetBackgroundSubagents()
  })

  test("the timer runs while the parent is idle and settles when the hidden subagent ends, without extra notifications on repeat pushes", () => {
    let publications = 0
    const unsubscribe = useBackgroundSubagentsStore.subscribe(() => { publications += 1 })
    try {
      applyGlobalSessionStatusEvents("/repo", [busy("session")])
      applySessionResourcesChanged("session", resources("session", "queued"), "/repo")
      applySessionResourcesChanged("session", resources("session", "running"), "/repo")
      expect(publications).toBe(1)

      applyGlobalSessionStatusEvents("/repo", [idle("session")])
      expect(useGlobalSessionStatusStore.getState().activeSessionIds.has("session")).toBe(false)
      expect(useBackgroundSubagentsStore.getState().sessionIds.has("session")).toBe(true)
      expect(collectTurnSessionActivityIds().has("session")).toBe(true)
      expect(timing().startedAt.has("session")).toBe(true)

      applySessionResourcesChanged("session", resources("session", "completed"), "/repo")
      expect(publications).toBe(2)
      expect(useBackgroundSubagentsStore.getState().sessionIds.has("session")).toBe(false)
      expect(timing().startedAt.has("session")).toBe(false)
      expect(timing().settledMs.has("session")).toBe(true)
    } finally {
      unsubscribe()
    }
  })

  test("idle state without backgroundWork clears a stale hidden subagent and deleted sessions ignore late snapshots", () => {
    applySessionResourcesChanged("session", resources("session", "running"), "/repo")
    clearBackgroundSubagents("session")
    expect(useBackgroundSubagentsStore.getState().sessionIds.has("session")).toBe(false)

    forgetSessionBackgroundSubagents("deleted")
    applySessionResourcesChanged("deleted", resources("deleted", "running"), "/repo")
    expect(useBackgroundSubagentsStore.getState().sessionIds.has("deleted")).toBe(false)

    resetBackgroundSubagents()
    applySessionResourcesChanged("deleted", resources("deleted", "running"), "/repo")
    expect(useBackgroundSubagentsStore.getState().sessionIds.has("deleted")).toBe(true)
  })

  test("a hidden subagent arriving after the parent already went idle reopens and holds the parent's timer", () => {
    applyGlobalSessionStatusEvents("/repo", [busy("session"), idle("session")])
    expect(timing().startedAt.has("session")).toBe(false)

    applySessionResourcesChanged("session", resources("session", "running"), "/repo")
    expect(useBackgroundSubagentsStore.getState().sessionIds.has("session")).toBe(true)
    expect(timing().settledMs.has("session")).toBe(false)

    applySessionResourcesChanged("session", resources("session", "completed"), "/repo")
    expect(useBackgroundSubagentsStore.getState().sessionIds.has("session")).toBe(false)
  })

  test("resolveWakingParentId ignores subsessions that do not wake their parent", () => {
    expect(resolveWakingParentId({ parentID: "parent" })).toBe("parent")
    expect(resolveWakingParentId({ parentID: "parent", wakeParentWhenDone: true })).toBe("parent")
    expect(resolveWakingParentId({ parentID: "parent", wakeParentWhenDone: false })).toBeUndefined()
    expect(resolveWakingParentId(undefined)).toBeUndefined()
  })
})
