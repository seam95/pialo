import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import type { Session, SessionCompletion } from "@/lib/pi/model"
import { piClient } from "@/lib/pi/client"
import { useGlobalSessionsStore } from "@/stores/useGlobalSessionsStore"
import * as metadataRoute from "./session-archive-batch"
import {
  getUnreadSessionIds,
  isSessionMarkedUnread,
  isSessionUnread,
  isSessionUnreadWithError,
  markSessionsUnreadSeen,
  markSessionUnread,
  markSessionUnreadSeen,
  releaseKeptUnreadMarks,
} from "./session-unread"

const session = (id: string, time: Partial<Session["time"]> = {}, extra: Partial<Session> = {}): Session => ({
  id, directory: "/repo", projectID: "project", title: id, cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1, ...time },
  ...extra,
})

const record = (id: string) => useGlobalSessionsStore.getState().entityById.get(id)

const receipt = (unread: boolean, outcome: SessionCompletion["outcome"] = "succeeded"): SessionCompletion => ({
  completionId: "completion:run", outcome, unread,
})

describe("isSessionUnread", () => {
  test("a finished turn is unread until the host acknowledges its receipt", () => {
    expect(isSessionUnread(session("a"))).toBe(false)
    expect(isSessionUnread(session("a", { idle: 10 }))).toBe(false)
    expect(isSessionUnread(session("a", {}, { completion: receipt(true) }))).toBe(true)
    expect(isSessionUnread(session("a", {}, { completion: receipt(false) }))).toBe(false)
    expect(isSessionUnread(undefined)).toBe(false)
  })

  test("a child completion is unread independently of its parent", () => {
    expect(isSessionUnread(session("parent"))).toBe(false)
    expect(isSessionUnread(session("child", {}, { parentID: "parent", completion: receipt(true) }))).toBe(true)
    expect(isSessionUnread(session("child", {}, { parentID: "parent", completion: receipt(false) }))).toBe(false)
    expect(isSessionUnread(session("child", { archived: 20 }, { parentID: "parent", completion: receipt(true) }))).toBe(false)
  })

  test("an unread failed turn carries the error mark", () => {
    expect(isSessionUnreadWithError(session("a", {}, { completion: receipt(true, "failed") }))).toBe(true)
    expect(isSessionUnreadWithError(session("a", {}, { completion: receipt(true, "succeeded") }))).toBe(false)
    expect(isSessionUnreadWithError(session("a", {}, { completion: receipt(false, "failed") }))).toBe(false)
  })
})

describe("markSessionUnreadSeen", () => {
  let acknowledge: ReturnType<typeof spyOn<typeof piClient, "acknowledgeCompletion">>

  beforeEach(() => {
    acknowledge = spyOn(piClient, "acknowledgeCompletion").mockResolvedValue(undefined)
    useGlobalSessionsStore.getState().applySnapshot([session("a", {}, { completion: receipt(true) })], [], "ready")
  })

  afterEach(() => {
    acknowledge.mockRestore()
    useGlobalSessionsStore.getState().resetForRuntimeSwitch()
  })

  test("opening the parent leaves the child unread until the child is opened", () => {
    const child = session("child", {}, { parentID: "a", completion: receipt(true) })
    useGlobalSessionsStore.getState().upsertSession(child)
    markSessionUnreadSeen("a")
    expect(acknowledge.mock.calls).toEqual([["a", "completion:run"]])
    expect(isSessionUnread(record("child"))).toBe(true)

    markSessionUnreadSeen("child")
    expect(acknowledge.mock.calls).toEqual([["a", "completion:run"], ["child", "completion:run"]])
    useGlobalSessionsStore.getState().upsertSession({ ...child, completion: receipt(false) })
    expect(isSessionUnread(record("child"))).toBe(false)
  })

  test("Mark as read acknowledges the unread completion, and the host's answer clears it", () => {
    expect(markSessionsUnreadSeen(["a"], { explicit: true })).toEqual(["a"])
    expect(acknowledge.mock.calls).toEqual([["a", "completion:run"]])
    expect(isSessionUnread(record("a"))).toBe(true)

    useGlobalSessionsStore.getState().upsertSession(session("a", {}, { completion: receipt(false) }))
    expect(isSessionUnread(record("a"))).toBe(false)
  })

  test("hidden descendants do not appear among unread sessions", () => {
    useGlobalSessionsStore.getState().upsertSessions([
      session("workflow", {}, { parentID: "a", metadata: { pialo: { kind: "workflow-agent" } }, completion: receipt(true) }),
      session("workflow-child", {}, { parentID: "workflow", completion: receipt(true) }),
      session("archived", { archived: 20 }),
      session("archived-child", {}, { parentID: "archived" }),
      session("archived-grandchild", {}, { parentID: "archived-child", completion: receipt(true) }),
      session("pending-parent-child", {}, { parentID: "not-loaded", completion: receipt(true) }),
    ])
    expect(isSessionUnread(record("workflow"))).toBe(false)
    expect(getUnreadSessionIds().sort()).toEqual(["a", "pending-parent-child"])
  })

  test("a session without an unread completion acknowledges nothing", () => {
    useGlobalSessionsStore.getState().upsertSessions([session("a", {}, { completion: receipt(false) }), session("b")])
    markSessionsUnreadSeen(["a", "b", "missing"], { explicit: true })
    expect(acknowledge.mock.calls).toEqual([])
  })

  test("a failed acknowledgement is reported and the session stays unread until the host answers", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => undefined)
    acknowledge.mockRejectedValue(new Error("offline"))
    markSessionUnreadSeen("a", { explicit: true })
    await Promise.resolve()
    await Promise.resolve()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(isSessionUnread(record("a"))).toBe(true)
    warn.mockRestore()
  })
})

const marked = (at = 50) => ({ metadata: { pialo: { markedUnread: { at } } } })

describe("sessions the user marked unread", () => {
  let acknowledge: ReturnType<typeof spyOn<typeof piClient, "acknowledgeCompletion">>
  let update = spyOn(metadataRoute, "requestSessionMetadataUpdate")

  beforeEach(() => {
    acknowledge = spyOn(piClient, "acknowledgeCompletion").mockResolvedValue(undefined)
    update = spyOn(metadataRoute, "requestSessionMetadataUpdate")
      .mockImplementation(async (_id, patch) => ({ outcome: "updated", metadata: patch }))
    releaseKeptUnreadMarks()
    useGlobalSessionsStore.getState().applySnapshot([session("a", {}, { completion: receipt(false) })], [], "ready")
  })

  afterEach(() => {
    acknowledge.mockRestore()
    update.mockRestore()
    releaseKeptUnreadMarks()
    useGlobalSessionsStore.getState().resetForRuntimeSwitch()
  })

  test("a mark makes a read session unread, without the failed-turn mark", () => {
    expect(isSessionUnread(session("a", {}, marked()))).toBe(true)
    expect(isSessionMarkedUnread(session("a", {}, marked()))).toBe(true)
    expect(isSessionUnreadWithError(session("a", {}, { ...marked(), completion: receipt(false, "failed") }))).toBe(false)
    expect(isSessionUnread(session("child", {}, { ...marked(), parentID: "parent" }))).toBe(true)
    expect(isSessionUnread(session("a", { archived: 20 }, marked()))).toBe(false)
  })

  test("marking writes the mark into the session metadata and shows it at once", async () => {
    const saved = markSessionUnread("a")
    expect(isSessionMarkedUnread(record("a"))).toBe(true)
    expect(await saved).toBe(true)
    expect(update.mock.calls.length).toBe(1)
    const [id, patch, directory] = update.mock.calls[0]
    expect(id).toBe("a")
    expect(directory).toBe("/repo")
    expect(/^\{"pialo":\{"markedUnread":\{"at":\d+\}\}\}$/.test(JSON.stringify(patch))).toBe(true)
    expect(isSessionUnread(record("a"))).toBe(true)
  })

  test("a failed write takes the mark back", async () => {
    update.mockResolvedValue({ outcome: "unavailable", reason: "offline" })
    expect(await markSessionUnread("a")).toBe(false)
    expect(isSessionUnread(record("a"))).toBe(false)
  })

  test("looking at the session keeps the mark until the user opens another one", async () => {
    await markSessionUnread("a")
    markSessionUnreadSeen("a")
    expect(isSessionMarkedUnread(record("a"))).toBe(true)
    expect(update.mock.calls.length).toBe(1)

    releaseKeptUnreadMarks()
    markSessionUnreadSeen("a")
    expect(isSessionUnread(record("a"))).toBe(false)
    expect(update.mock.calls[1]?.[1]).toEqual({ pialo: { markedUnread: null } })
    await Promise.resolve()
    expect(isSessionUnread(record("a"))).toBe(false)
  })

  test("Mark as read clears a mark made in this window at once", async () => {
    await markSessionUnread("a")
    markSessionUnreadSeen("a", { explicit: true })
    expect(isSessionUnread(record("a"))).toBe(false)
    // Opening it later does not bring a kept mark back.
    markSessionUnreadSeen("a")
    expect(update.mock.calls.length).toBe(2)
  })

  test("a mark from another device clears when the session is opened here", () => {
    useGlobalSessionsStore.getState().upsertSession(session("a", { updated: 2 }, marked()))
    markSessionUnreadSeen("a")
    expect(isSessionUnread(record("a"))).toBe(false)
    expect(acknowledge.mock.calls).toEqual([])
    expect(update.mock.calls.map(([id, patch]) => [id, patch])).toEqual([["a", { pialo: { markedUnread: null } }]])
  })

  test("a late answer keeps metadata another feature wrote meanwhile", async () => {
    let answer: (value: metadataRoute.SessionMetadataUpdateResult) => void = () => undefined
    update.mockImplementation(() => new Promise((resolve) => { answer = resolve }))
    const saved = markSessionUnread("a")
    // A pin lands while the mark is on its way; the answer predates it.
    const current = record("a")
    if (!current) throw new Error("missing session")
    useGlobalSessionsStore.getState().upsertSession({
      ...current,
      metadata: { pialo: { markedUnread: { at: 1 }, pinned: { at: 7 } } },
    })
    answer({ outcome: "updated", metadata: { pialo: { markedUnread: { at: 1 } } } })
    expect(await saved).toBe(true)
    expect(record("a")?.metadata).toMatchObject({ pialo: { pinned: { at: 7 } } })
    expect(isSessionMarkedUnread(record("a"))).toBe(true)
  })

  test("a failed clear keeps the mark without sending it again on the next view", async () => {
    useGlobalSessionsStore.getState().upsertSession(session("a", { updated: 2 }, marked()))
    const writes: Promise<metadataRoute.SessionMetadataUpdateResult>[] = []
    update.mockImplementation(() => {
      const answer = Promise.resolve({ outcome: "unavailable", reason: "offline" } as const)
      writes.push(answer)
      return answer
    })
    markSessionUnreadSeen("a")
    // The store write happens right after the request settles, so one microtask is enough.
    await writes[0]
    await Promise.resolve()
    expect(isSessionMarkedUnread(record("a"))).toBe(true)
    markSessionUnreadSeen("a")
    expect(update.mock.calls.length).toBe(1)
    markSessionUnreadSeen("a", { explicit: true })
    expect(update.mock.calls.length).toBe(2)
  })

  test("marking all read clears marks and acknowledges unread completions together", async () => {
    useGlobalSessionsStore.getState().upsertSessions([session("b", {}, { completion: receipt(true) }), session("c")])
    await markSessionUnread("a")
    const cleared = markSessionsUnreadSeen(getUnreadSessionIds(), { explicit: true })
    expect(cleared.sort()).toEqual(["a", "b"])
    expect(isSessionMarkedUnread(record("a"))).toBe(false)
    expect(acknowledge.mock.calls).toEqual([["b", "completion:run"]])
  })
})
