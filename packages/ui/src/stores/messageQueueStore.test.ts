import { afterEach, beforeEach, describe, expect, test } from "bun:test"

import type { QueuedMessageContent, RemovedQueuedMessage } from "@pialo/contracts"
import { piClient } from "@/lib/pi/client"
import { sendPiMessage } from "@/lib/pi/client-send"
import type { PiWsClient } from "@/lib/pi/ws-client"
import { promptFileInput } from "@/sync/session-prompt-parts"
import { useInputStore } from "@/sync/input-store"
import {
  createMessageQueueTarget,
  getMessageQueueKey,
  migrateMessageQueueState,
  parseMessageQueueKey,
  restoreAbortedQueueToStore,
  useMessageQueueStore,
  type QueuedMessage,
} from "./messageQueueStore"

const DIRECTORY = "/repo"
const SESSION_ID = "session-1"

const originalSendMessage = piClient.sendMessage
const originalRemoveQueued = piClient.removeQueued
const originalClearSessionQueue = piClient.clearSessionQueue

const target = () => createMessageQueueTarget(SESSION_ID, DIRECTORY, "runtime-a")!

const queued = (id: string, text: string, lane: "steering" | "followUp" = "followUp"): QueuedMessage => ({
  id,
  content: text,
  text,
  lane,
  createdAt: 1,
})

const hostRemoval = (removed: QueuedMessageContent | null, queueRevision = 0): RemovedQueuedMessage => ({
  removed,
  queue: { steering: [], followUp: [], queueRevision },
})

beforeEach(() => {
  piClient.sendMessage = (async () => "followUp") as typeof piClient.sendMessage
  piClient.removeQueued = async () => hostRemoval(null)
  piClient.clearSessionQueue = (async () => ({ steering: [], followUp: [] })) as typeof piClient.clearSessionQueue
  useMessageQueueStore.setState({
    queuedMessages: {},
    queueRevisions: {},
    queueHasImages: {},
    followUpBehavior: "queue",
    sendingIds: {},
  })
})

afterEach(() => {
  piClient.sendMessage = originalSendMessage
  piClient.removeQueued = originalRemoveQueued
  piClient.clearSessionQueue = originalClearSessionQueue
})

describe("Pi message queue", () => {
  test("round trips a composite queue key", () => {
    expect(parseMessageQueueKey(getMessageQueueKey(target()))).toEqual(target())
  })

  test("migrates only the follow-up preference from persisted state", () => {
    expect(migrateMessageQueueState({ followUpBehavior: "immediate" }).followUpBehavior).toBe("steer")
    expect(migrateMessageQueueState({ queueModeEnabled: false }).followUpBehavior).toBe("steer")
    expect(migrateMessageQueueState({ queueModeEnabled: true }).followUpBehavior).toBe("queue")
  })

  test("sends a queued message through the Pi follow-up lane", async () => {
    const calls: Array<{ delivery?: string; files: number }> = []
    piClient.sendMessage = (async (params) => {
      calls.push({ delivery: params.delivery, files: params.files?.length ?? 0 })
      return "followUp"
    }) as typeof piClient.sendMessage

    await useMessageQueueStore.getState().addToQueue(target(), {
      content: "later",
      sendConfig: { providerID: "provider", modelID: "model" },
    })

    expect(calls).toEqual([{ delivery: "followUp", files: 0 }])
    const key = getMessageQueueKey(target())
    expect(useMessageQueueStore.getState().queuedMessages[key]?.map((message) => message.text)).toEqual(["later"])
  })

  test("falls back to a follow-up turn when steering drops the message", async () => {
    useMessageQueueStore.setState({ followUpBehavior: "steer" })
    const deliveries: Array<string | undefined> = []
    piClient.sendMessage = (async (params) => {
      deliveries.push(params.delivery)
      return params.delivery === "steer" ? "dropped" : "followUp"
    }) as typeof piClient.sendMessage

    await useMessageQueueStore.getState().addToQueue(target(), {
      content: "steer me",
      sendConfig: { providerID: "provider", modelID: "model" },
    })

    expect(deliveries).toEqual(["steer", "followUp"])
    const key = getMessageQueueKey(target())
    expect(useMessageQueueStore.getState().queuedMessages[key]?.[0]?.lane).toBe("followUp")
  })

  test("reconciles authoritative queue state without dropping local attachments", () => {
    const key = getMessageQueueKey(target())
    const local = queued("queued-1", "keep me")
    local.attachments = [{
      id: "attachment-1",
      file: new File(["x"], "note.png", { type: "image/png" }),
      dataUrl: "data:image/png;base64,eA==",
      mimeType: "image/png",
      filename: "note.png",
      size: 1,
      source: "local",
    }]
    useMessageQueueStore.setState({ queuedMessages: { [key]: [local] } })

    useMessageQueueStore.getState().applyPiQueueState(target(), {
      steering: [],
      followUp: ["keep me", "server only"],
      hasImages: true,
      queueRevision: 3,
    })

    const messages = useMessageQueueStore.getState().queuedMessages[key] ?? []
    expect(messages.map((message) => message.text)).toEqual(["keep me", "server only"])
    expect(messages[0]?.attachments?.[0]?.filename).toBe("note.png")
    expect(useMessageQueueStore.getState().queueHasImages[key]).toBe(true)
    expect(useMessageQueueStore.getState().queueRevisions[key]).toBe(3)
  })

  test("ignores stale queue revisions", () => {
    const key = getMessageQueueKey(target())
    useMessageQueueStore.getState().applyPiQueueState(target(), {
      steering: ["newest"],
      followUp: [],
      queueRevision: 5,
    })
    useMessageQueueStore.getState().applyPiQueueState(target(), {
      steering: ["older"],
      followUp: [],
      queueRevision: 4,
    })

    expect(useMessageQueueStore.getState().queuedMessages[key]?.map((message) => message.text)).toEqual(["newest"])
  })

  test("removes a queued message through the revision-checked Pi request", async () => {
    const calls: Array<{ kind: string; index: number; queueRevision?: number; expectedText?: string }> = []
    piClient.removeQueued = async (_id, kind, index, expected) => {
      calls.push({ kind, index, queueRevision: expected?.queueRevision, expectedText: expected?.expectedText })
      return hostRemoval(null)
    }
    const key = getMessageQueueKey(target())
    useMessageQueueStore.setState({
      queuedMessages: { [key]: [queued("q1", "first"), queued("q2", "second")] },
      queueRevisions: { [key]: 7 },
    })

    useMessageQueueStore.getState().removeFromQueue(target(), "q2")

    expect(useMessageQueueStore.getState().queuedMessages[key]?.map((message) => message.id)).toEqual(["q1"])
    expect(calls).toEqual([{ kind: "followUp", index: 1, queueRevision: 7, expectedText: "second" }])
  })

  test("refuses to clear a queue for compaction when it holds images or the host rejects", async () => {
    const key = getMessageQueueKey(target())
    useMessageQueueStore.setState({
      queuedMessages: { [key]: [queued("q1", "image")] },
      queueHasImages: { [key]: true },
    })

    expect(await useMessageQueueStore.getState().clearQueue(target(), { requireTextOnly: true })).toBe(false)
    expect(useMessageQueueStore.getState().queuedMessages[key]).toHaveLength(1)

    const clearSessionQueue = piClient.clearSessionQueue
    piClient.clearSessionQueue = async () => { throw new Error("Wait for delivery") }
    await expect(useMessageQueueStore.getState().clearQueue(target())).rejects.toThrow("Wait for delivery")
    expect(useMessageQueueStore.getState().queuedMessages[key]).toHaveLength(1)
    piClient.clearSessionQueue = clearSessionQueue
    expect(await useMessageQueueStore.getState().clearQueue(target())).toBe(true)
    expect(useMessageQueueStore.getState().queuedMessages[key]).toBeUndefined()
  })

  test("takes queued messages out of the Pi queue before returning them", async () => {
    const calls: Array<{ kind: string; index: number }> = []
    const text = "pialo://session/child"
    const context = { text: "Read the child session", metadata: { pialoContext: { kind: "session", sessionId: "child", title: "Child" } } }
    piClient.removeQueued = async (_id, kind, index) => {
      calls.push({ kind, index })
      return hostRemoval(kind === "followUp" ? { text: `${context.text}\n\n${text}`, inputDisplay: { text, contextParts: [{ metadata: context.metadata }] } } : null, calls.length)
    }
    const key = getMessageQueueKey(target())
    useMessageQueueStore.setState({
      queuedMessages: { [key]: [queued("q1", "one", "steering"), queued("q2", text)] },
    })

    const taken = await useMessageQueueStore.getState().takeForSend(target())

    expect(taken.map((message) => message.id)).toEqual(["q1", "q2"])
    expect(taken[1]).toMatchObject({ text, modelText: context.text, context: [{ kind: "context", text: "", metadata: context.metadata }] })
    expect(calls.sort((left, right) => left.kind.localeCompare(right.kind))).toEqual([
      { kind: "followUp", index: 0 },
      { kind: "steering", index: 0 },
    ])
    expect(useMessageQueueStore.getState().queuedMessages[key]).toBeUndefined()
  })

  // Each removal bumps the host's revision, so the next one must carry the revision the
  // host just returned. A bulk send with the initial revision lost every row after the first.
  test("a bulk take carries the revision each removal returned", async () => {
    const seen: Array<number | undefined> = []
    piClient.removeQueued = async (_id, _kind, _index, expected) => {
      seen.push(expected?.queueRevision)
      return hostRemoval(null, (expected?.queueRevision ?? 0) + 3)
    }
    const key = getMessageQueueKey(target())
    useMessageQueueStore.setState({
      queuedMessages: { [key]: [queued("q1", "one"), queued("q2", "two"), queued("q3", "three")] },
      queueRevisions: { [key]: 7 },
    })

    const taken = await useMessageQueueStore.getState().takeForSend(target())

    expect(taken.map((message) => message.text)).toEqual(["one", "two", "three"])
    expect(seen).toEqual([7, 10, 13])
    expect(useMessageQueueStore.getState().queuedMessages[key]).toBeUndefined()
  })

  // A row the host refuses to give up is still queued there. Sending it anyway would deliver it twice.
  test("a bulk take leaves a rejected row queued and does not return it", async () => {
    piClient.removeQueued = async (_id, _kind, index) => {
      if (index === 0) throw new Error("The queued messages changed")
      return hostRemoval(null, 4)
    }
    const key = getMessageQueueKey(target())
    useMessageQueueStore.setState({ queuedMessages: { [key]: [queued("q1", "stays"), queued("q2", "leaves")] } })

    const taken = await useMessageQueueStore.getState().takeForSend(target())

    expect(taken.map((message) => message.text)).toEqual(["leaves"])
    expect(useMessageQueueStore.getState().queuedMessages[key]?.map((message) => message.text)).toEqual(["stays"])
  })

  test("keeps a selected item queued when the host rejects its removal", async () => {
    piClient.removeQueued = async () => { throw new Error("The queue changed") }
    const message = queued("q1", "retry me")
    const key = getMessageQueueKey(target())
    useMessageQueueStore.setState({ queuedMessages: { [key]: [message] } })

    await expect(useMessageQueueStore.getState().takeForSend(target(), "q1")).rejects.toThrow("The queue changed")
    expect(useMessageQueueStore.getState().getQueueForTarget(target())).toEqual([message])
  })

  test("can take an item restored by stop after an empty host update", async () => {
    piClient.removeQueued = async () => { throw new Error("The host already drained the queue") }
    const text = "pialo://session/child"
    const context = { text: "Read the child session", metadata: { pialoContext: { kind: "session", sessionId: "child", title: "Child" } } }
    restoreAbortedQueueToStore(target(), {
      steering: [{ text: `${context.text}\n\n${text}`, inputDisplay: { text, contextParts: [{ metadata: context.metadata }] } }],
      followUp: [],
    })
    const store = useMessageQueueStore.getState()
    store.applyPiQueueState(target(), { steering: [], followUp: [], queueRevision: 4 })
    const message = store.getQueueForTarget(target())[0]
    if (!message) throw new Error("No restored message")
    expect(await store.takeForSend(target(), message.id)).toMatchObject([{
      text, modelText: context.text, context: [{ kind: "context", text: "", metadata: context.metadata }],
    }])
    expect(store.getQueueForTarget(target())).toEqual([])
  })

  test("restores the label of a text attachment that stop put back", () => {
    restoreAbortedQueueToStore(target(), {
      steering: [{
        text: "File: pasted-context-1.txt\n\nhello\n\n[pasted-context-1.txt]",
        inputDisplay: { text: "[pasted-context-1.txt]", textAttachmentNames: ["pasted-context-1.txt"] },
      }],
      followUp: [],
    })

    const message = useMessageQueueStore.getState().getQueueForTarget(target())[0]
    expect(message?.content).toBe("[pasted-context-1.txt]")
    expect(message?.attachments?.map((file) => ({ filename: file.filename, dataUrl: file.dataUrl }))).toEqual([
      { filename: "pasted-context-1.txt", dataUrl: "" },
    ])
  })

  test("resends a stopped PDF once from either the queue or the editor", async () => {
    const path = "/other/plan.pdf"
    restoreAbortedQueueToStore(target(), {
      steering: [{
        text: "File: plan-2.pdf\n\nFile on disk: /other/plan.pdf\n\n[plan-2.pdf]",
        inputDisplay: { text: "[plan-2.pdf]", textAttachmentNames: ["plan-2.pdf"], textAttachmentPaths: [path] },
      }],
      followUp: [],
    })
    const [message] = await useMessageQueueStore.getState().takeForSend(target())
    const attachments = message.attachments ?? []
    useInputStore.getState().clearAttachedFiles()
    const sent: QueuedMessageContent[] = []
    const client = new Proxy({} as PiWsClient, {
      get: () => async (_method: string, prompt: QueuedMessageContent) => { sent.push(prompt) },
    })
    const draft = useInputStore.getState()
    draft.restoreAttachedFiles(attachments, null)
    const edited = useInputStore.getState().attachedFiles
    draft.clearAttachedFiles()
    for (const [files, context] of [
      [edited, []],
      [attachments, [{ text: "", modelText: message.modelText }]],
    ] as const) {
      await sendPiMessage(client, 1, () => 1, {
        id: SESSION_ID, providerID: "fixture", text: message.content, files: files.map(promptFileInput), context,
      })
      const prompt = sent.at(-1)
      expect(prompt?.text.split(path)).toHaveLength(2)
      expect(prompt?.inputDisplay?.textAttachmentNames).toEqual(["plan-2.pdf"])
      expect(prompt?.inputDisplay?.textAttachmentPaths).toEqual([path])
    }
  })

  test("drops queues that belong to the previous runtime", () => {
    const current = createMessageQueueTarget(SESSION_ID, DIRECTORY, "runtime-b")!
    const previous = createMessageQueueTarget(SESSION_ID, DIRECTORY, "runtime-a")!
    useMessageQueueStore.setState({
      queuedMessages: {
        [getMessageQueueKey(current)]: [queued("current", "current")],
        [getMessageQueueKey(previous)]: [queued("previous", "previous")],
      },
    })

    useMessageQueueStore.getState().resetForRuntimeSwitch("runtime-a")

    expect(useMessageQueueStore.getState().queuedMessages[getMessageQueueKey(current)]).toHaveLength(1)
    expect(useMessageQueueStore.getState().queuedMessages[getMessageQueueKey(previous)]).toBeUndefined()
  })

  test("queues /compact locally, preserves it across host updates, skips it in takeForSend, and drains only when host queue is empty", async () => {
    const sendCalls: unknown[] = []
    piClient.sendMessage = (async (params) => {
      sendCalls.push(params)
      return "followUp"
    }) as typeof piClient.sendMessage

    await useMessageQueueStore.getState().addToQueue(target(), {
      content: "/compact keep auth notes",
      text: "keep auth notes",
      action: "compact",
      sendConfig: { providerID: "provider", modelID: "model", variant: "high" },
    })

    expect(sendCalls).toEqual([])
    const key = getMessageQueueKey(target())
    expect(useMessageQueueStore.getState().queuedMessages[key]?.[0]).toMatchObject({
      action: "compact",
      content: "/compact keep auth notes",
      text: "keep auth notes",
      lane: "followUp",
      sendConfig: { providerID: "provider", modelID: "model", variant: "high" },
    })

    useMessageQueueStore.getState().applyPiQueueState(target(), {
      steering: [],
      followUp: ["server msg"],
      queueRevision: 2,
    })
    expect(useMessageQueueStore.getState().queuedMessages[key]?.map((item) => item.action ?? item.text)).toEqual([
      "server msg",
      "compact",
    ])

    expect(useMessageQueueStore.getState().takeQueuedAction(target(), "compact")).toBeNull()

    const taken = await useMessageQueueStore.getState().takeForSend(target())
    expect(taken.map((item) => item.text)).toEqual(["server msg"])
    expect(useMessageQueueStore.getState().queuedMessages[key]?.map((item) => item.action)).toEqual(["compact"])

    const action = useMessageQueueStore.getState().takeQueuedAction(target(), "compact")
    expect(action?.action).toBe("compact")
    expect(useMessageQueueStore.getState().queuedMessages[key]).toBeUndefined()
    expect(useMessageQueueStore.getState().sendingIds[key]).toEqual([action!.id])
    expect(useMessageQueueStore.getState().takeQueuedAction(target(), "compact")).toBeNull()

    useMessageQueueStore.getState().clearSending(target(), action!.id)
    expect(useMessageQueueStore.getState().sendingIds[key]).toBeUndefined()
  })

  test("keeps submittedSteering separate, skips it on bulk take, and blocks cross-partition reorder", async () => {
    const key = getMessageQueueKey(target())
    const calls: Array<{ kind: string; index: number; submitted?: boolean }> = []
    piClient.removeQueued = async (_id, kind, index, expected) => {
      calls.push({ kind, index, submitted: expected?.submitted })
      return hostRemoval({ text: expected?.expectedText ?? "" }, 11)
    }

    useMessageQueueStore.getState().applyPiQueueState(target(), {
      submittedSteering: ["sent steer"],
      steering: ["queued steer"],
      followUp: ["after"],
      queueRevision: 10,
    })

    const rows = useMessageQueueStore.getState().getQueueForTarget(target())
    expect(rows.map((row) => [row.text, row.lane, row.submitted ?? false])).toEqual([
      ["sent steer", "steering", true],
      ["queued steer", "steering", false],
      ["after", "followUp", false],
    ])

    useMessageQueueStore.getState().reorderQueue(target(), rows[0].id, rows[1].id)
    expect(useMessageQueueStore.getState().getQueueForTarget(target()).map((row) => row.id)).toEqual(rows.map((row) => row.id))

    const taken = await useMessageQueueStore.getState().takeForSend(target())
    expect(taken.map((row) => row.text)).toEqual(["queued steer", "after"])
    expect(useMessageQueueStore.getState().getQueueForTarget(target()).map((row) => row.text)).toEqual(["sent steer"])
    expect(useMessageQueueStore.getState().queueRevisions[key]).toBe(11)
    expect(calls).toEqual([
      { kind: "steering", index: 0, submitted: undefined },
      { kind: "followUp", index: 0, submitted: undefined },
    ])
  })

  test("withdrawSteeringMessage reports withdrawn or delivered and applies returned queue state", async () => {
    const calls: Array<{ kind: string; index: number; submitted?: boolean; queueRevision?: number }> = []
    piClient.removeQueued = async (_id, kind, index, expected) => {
      calls.push({ kind, index, submitted: expected?.submitted, queueRevision: expected?.queueRevision })
      return {
        removed: { text: "redirect me" },
        queue: { steering: [], followUp: [], queueRevision: 6 },
      }
    }
    const key = getMessageQueueKey(target())
    useMessageQueueStore.getState().applyPiQueueState(target(), {
      submittedSteering: ["redirect me"],
      steering: [],
      followUp: [],
      queueRevision: 5,
    })
    const row = useMessageQueueStore.getState().getQueueForTarget(target())[0]
    const result = await useMessageQueueStore.getState().withdrawSteeringMessage(target(), row.id)
    expect(result.status).toBe("withdrawn")
    if (result.status === "withdrawn") expect(result.message.text).toBe("redirect me")
    expect(calls).toEqual([{ kind: "steering", index: 0, submitted: true, queueRevision: 5 }])
    expect(useMessageQueueStore.getState().queuedMessages[key]).toBeUndefined()
    expect(useMessageQueueStore.getState().queueRevisions[key]).toBe(6)

    piClient.removeQueued = async () => ({
      removed: null,
      queue: { steering: [], followUp: [], queueRevision: 8 },
    })
    useMessageQueueStore.getState().applyPiQueueState(target(), {
      submittedSteering: ["already gone"],
      steering: [],
      followUp: [],
      queueRevision: 7,
    })
    const lateRow = useMessageQueueStore.getState().getQueueForTarget(target())[0]
    const late = await useMessageQueueStore.getState().withdrawSteeringMessage(target(), lateRow.id)
    expect(late).toEqual({ status: "delivered" })
  })

  test("deferSteeringToFollowUp forces followUp even in steer mode and falls back to restore on error", async () => {
    useMessageQueueStore.setState({ followUpBehavior: "steer" })
    const deliveries: Array<string | undefined> = []
    piClient.removeQueued = async () => ({
      removed: { text: "wait for turn" },
      queue: { steering: [], followUp: [], queueRevision: 4 },
    })
    piClient.sendMessage = (async (params) => {
      deliveries.push(params.delivery)
      return "followUp"
    }) as typeof piClient.sendMessage

    useMessageQueueStore.getState().applyPiQueueState(target(), {
      submittedSteering: ["wait for turn"],
      steering: [],
      followUp: [],
      queueRevision: 3,
    })
    const row = useMessageQueueStore.getState().getQueueForTarget(target())[0]
    const deferred = await useMessageQueueStore.getState().deferSteeringToFollowUp(target(), row.id, {
      providerID: "provider",
      modelID: "model",
    })
    expect(deferred).toEqual({ status: "deferred" })
    expect(deliveries).toEqual(["followUp"])
    expect(useMessageQueueStore.getState().getQueueForTarget(target())[0]?.lane).toBe("followUp")

    piClient.removeQueued = async () => ({
      removed: { text: "restore me" },
      queue: { steering: [], followUp: [], queueRevision: 6 },
    })
    piClient.sendMessage = (async () => { throw new Error("offline") }) as typeof piClient.sendMessage
    useMessageQueueStore.getState().applyPiQueueState(target(), {
      submittedSteering: ["restore me"],
      steering: [],
      followUp: [],
      queueRevision: 5,
    })
    const restoreRow = useMessageQueueStore.getState().getQueueForTarget(target()).find((item) => item.submitted)!
    const restored = await useMessageQueueStore.getState().deferSteeringToFollowUp(target(), restoreRow.id, {
      providerID: "provider",
      modelID: "model",
    })
    expect(restored.status).toBe("restore")
    if (restored.status === "restore") expect(restored.message.text).toBe("restore me")
  })
})
