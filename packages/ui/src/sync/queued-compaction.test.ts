import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { piClient } from '@/lib/pi/client'
import { getRuntimeKey } from '@/lib/runtime-switch'
import { createMessageQueueTarget, getMessageQueueKey, useMessageQueueStore } from '@/stores/messageQueueStore'
import { resetGlobalBlockingRequests, setPiPendingDialogs } from './global-blocking-requests'
import { applyGlobalSessionStatusEvent, useGlobalSessionStatusStore } from './global-session-status'
import { drainQueuedCompactionForSession } from './queued-compaction'

const originalCompact = piClient.compactSession
const originalSwitchModel = piClient.switchSessionModel
const originalClearQueue = piClient.clearSessionQueue
const originalGetSession = piClient.getSession

describe('queued compaction drain', () => {
  const runtimeKey = getRuntimeKey()
  const directory = '/repo-queued-compaction-test'
  const sessionId = 'ses_queued_compact'
  const target = () => createMessageQueueTarget(sessionId, directory, runtimeKey)!

  beforeEach(() => {
    resetGlobalBlockingRequests()
    useGlobalSessionStatusStore.setState({
      statusById: new Map(),
      observedById: new Map(),
      activeSessionIds: new Set(),
    })
    useMessageQueueStore.setState({
      queuedMessages: {},
      queueRevisions: {},
      queueHasImages: {},
      followUpBehavior: 'queue',
      sendingIds: {},
    })
    piClient.switchSessionModel = async (_id, model) => ({
      provider: model.providerID,
      id: model.id,
      name: model.id,
      reasoning: false,
      contextWindow: 128_000,
      thinkingLevels: [],
    })
    piClient.clearSessionQueue = (async () => ({ steering: [], followUp: [] })) as typeof piClient.clearSessionQueue
    piClient.getSession = (async () => { throw new Error('offline') }) as typeof piClient.getSession
  })

  afterEach(() => {
    piClient.compactSession = originalCompact
    piClient.switchSessionModel = originalSwitchModel
    piClient.clearSessionQueue = originalClearQueue
    piClient.getSession = originalGetSession
    resetGlobalBlockingRequests()
  })

  test('waits until idle, unblocked, and host-queue-empty before compacting once with captured config and instructions', async () => {
    const compacted: Array<{ id: string; instructions?: string }> = []
    let finishCompact: () => void = () => {}
    const compactCalled = new Promise<void>((resolve) => { finishCompact = resolve })
    piClient.compactSession = (async (id, _dir, instructions) => {
      compacted.push({ id, instructions })
      finishCompact()
    }) as typeof piClient.compactSession

    await useMessageQueueStore.getState().addToQueue(target(), {
      content: '/compact preserve auth',
      text: 'preserve auth',
      action: 'compact',
      sendConfig: { providerID: 'prov', modelID: 'mod', variant: 'high' },
    })

    applyGlobalSessionStatusEvent(directory, { type: 'session.status', properties: { sessionID: sessionId, status: { type: 'busy' } } })
    drainQueuedCompactionForSession(target())
    expect(compacted).toEqual([])

    applyGlobalSessionStatusEvent(directory, { type: 'session.idle', properties: { sessionID: sessionId } })
    setPiPendingDialogs(sessionId, [{ id: 'dlg_1', sessionID: sessionId }])
    drainQueuedCompactionForSession(target())
    expect(compacted).toEqual([])

    setPiPendingDialogs(sessionId, [])
    useMessageQueueStore.getState().applyPiQueueState(target(), { steering: [], followUp: ['followup'], queueRevision: 1 })
    drainQueuedCompactionForSession(target())
    expect(compacted).toEqual([])

    useMessageQueueStore.getState().applyPiQueueState(target(), { steering: [], followUp: [], queueRevision: 2 })
    drainQueuedCompactionForSession(target())
    drainQueuedCompactionForSession(target())
    expect(useMessageQueueStore.getState().sendingIds[getMessageQueueKey(target())]).toHaveLength(1)
    await compactCalled
    for (let round = 0; round < 10; round += 1) await Promise.resolve()

    expect(compacted).toEqual([{ id: sessionId, instructions: 'preserve auth' }])
    expect(useMessageQueueStore.getState().queuedMessages[getMessageQueueKey(target())]).toBeUndefined()
    expect(useMessageQueueStore.getState().sendingIds[getMessageQueueKey(target())]).toBeUndefined()
  })
})
