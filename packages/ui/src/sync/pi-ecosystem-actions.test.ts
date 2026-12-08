import { beforeEach, describe, expect, test } from 'bun:test'
import type { SessionStateRecord, TranscriptMessage, WsMethodName, WsParams, WsResult } from '@pialo/contracts'

import {
  hydratePiEcosystem,
  notePiExtensionUi,
  notePiPush,
  notePiToolEnd,
  resetPiEcosystem,
  usePiEcosystemStore,
  type PiEcosystemClient,
} from './pi-ecosystem-actions'
import { useGlobalBlockingRequestsStore } from './global-blocking-requests'
import { applyPiPendingQuestionState, resetPiPendingQuestionsState } from './pi-pending-questions'

const sessionId = 'ses_question'
const directory = '/project'
const toolCallId = 'call_question_1'

type Deferred<Value> = { promise: Promise<Value>; resolve: (value: Value) => void }

const deferred = <Value>(): Deferred<Value> => {
  let resolve!: (value: Value) => void
  const promise = new Promise<Value>((settle) => { resolve = settle })
  return { promise, resolve }
}

const questionMessage: TranscriptMessage = {
  role: 'assistant',
  entryId: 'entry-1',
  content: [{
    type: 'toolCall',
    id: toolCallId,
    name: 'ask_user_question',
    arguments: { questions: [{ question: 'Which approach?' }] },
  }],
  api: 'openai-responses',
  provider: 'openai',
  model: 'test-model',
  usage: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
  stopReason: 'toolUse',
  timestamp: 1,
}

const messagePage = (): WsResult<'session.getMessages'> => ({
  summary: {
    sessionId,
    directory,
    title: 'Question',
    model: null,
    thinkingLevel: 'medium',
    isStreaming: true,
    messageCount: 1,
    updatedAt: 1,
    live: true,
  },
  messages: [questionMessage],
  hasMore: false,
  oldestEntryId: 'entry-1',
})

const stateRecords = (needing: boolean): SessionStateRecord[] => [{
  sessionId,
  directory,
  lastActivityAt: 1,
  state: {
    execution: needing ? 'running' : 'idle',
    runId: null,
    needsInput: needing ? { interactionId: 'interaction-1', kind: 'tool-response', toolCallId } : null,
    completion: null,
    completionUnread: false,
    queuedCount: 0,
    backgroundWork: false,
  },
}]

interface Harness {
  client: PiEcosystemClient
  requests: string[]
  messages: Deferred<WsResult<'session.getMessages'>>
  stateReadStarted: Promise<void>
  needingInput: { value: boolean }
  advanceRuntime: () => void
}

const harness = (stateReply?: Promise<SessionStateRecord[]>): Harness => {
  const requests: string[] = []
  const messages = deferred<WsResult<'session.getMessages'>>()
  const needingInput = { value: true }
  const stateReadStarted = deferred<void>()
  let generation = 1
  const request = async <Method extends WsMethodName>(
    method: Method,
    _params: WsParams<Method>,
  ): Promise<WsResult<Method>> => {
    requests.push(method)
    if (method === 'session.getMessages') {
      // SAFETY: the fixture always asks for the one message page it supplies.
      return (await messages.promise) as WsResult<Method>
    }
    if (method === 'session.stateList') {
      stateReadStarted.resolve()
      // SAFETY: the fixture supplies the records for this test's single session.
      return { records: stateReply ? await stateReply : stateRecords(needingInput.value) } as WsResult<Method>
    }
    throw new Error(`unexpected request ${method}`)
  }
  const client: PiEcosystemClient = {
    connect: () => ({ request }),
    getSdkClient: () => ({ runtimeKey: 'runtime-a', generation }),
  }
  return { client, requests, messages, needingInput, stateReadStarted: stateReadStarted.promise, advanceRuntime: () => { generation += 1 } }
}

const pendingQuestion = () => usePiEcosystemStore.getState().questions.get(`${sessionId}\u0000${toolCallId}`)

beforeEach(() => {
  resetPiEcosystem()
})

describe('reconnect question hydration', () => {
  test('restores a question that is still waiting for input', async () => {
    const testHarness = harness()
    const hydration = hydratePiEcosystem(testHarness.client, stateRecords(true))
    testHarness.messages.resolve(messagePage())
    await hydration
    expect(pendingQuestion()).toBeDefined()
    expect(testHarness.requests).toEqual(['session.getMessages', 'session.stateList'])
  })

  test('never revives a question answered while the history was loading', async () => {
    const testHarness = harness()
    const hydration = hydratePiEcosystem(testHarness.client, stateRecords(true))
    testHarness.needingInput.value = false
    testHarness.messages.resolve(messagePage())
    await hydration
    expect(pendingQuestion()).toBeUndefined()
  })

  test('never revives a question whose tool ended while the history was loading', async () => {
    const testHarness = harness()
    const hydration = hydratePiEcosystem(testHarness.client, stateRecords(true))
    notePiToolEnd(sessionId, toolCallId)
    testHarness.messages.resolve(messagePage())
    await hydration
    expect(pendingQuestion()).toBeUndefined()
  })

  test('a tool completion during the second state read takes precedence over its reply', async () => {
    const stateReply = deferred<SessionStateRecord[]>()
    const testHarness = harness(stateReply.promise)
    const hydration = hydratePiEcosystem(testHarness.client, stateRecords(true))
    testHarness.messages.resolve(messagePage())
    await testHarness.stateReadStarted
    notePiToolEnd(sessionId, toolCallId)
    stateReply.resolve(stateRecords(true))
    await hydration
    expect(pendingQuestion()).toBeUndefined()
  })

  test('a newer hydration with no questions invalidates an older history read', async () => {
    const testHarness = harness()
    const hydration = hydratePiEcosystem(testHarness.client, stateRecords(true))
    await hydratePiEcosystem(testHarness.client, stateRecords(false))
    testHarness.messages.resolve(messagePage())
    await hydration
    expect(pendingQuestion()).toBeUndefined()
  })

  test('a reset during loading drops the late answer', async () => {
    const testHarness = harness()
    const hydration = hydratePiEcosystem(testHarness.client, stateRecords(true))
    resetPiEcosystem()
    testHarness.messages.resolve(messagePage())
    await hydration
    expect(pendingQuestion()).toBeUndefined()
  })

  test('a runtime switch during loading drops the late answer', async () => {
    const testHarness = harness()
    const hydration = hydratePiEcosystem(testHarness.client, stateRecords(true))
    testHarness.advanceRuntime()
    testHarness.messages.resolve(messagePage())
    await hydration
    expect(pendingQuestion()).toBeUndefined()
  })

  test('a failed state read keeps the form hidden instead of guessing', async () => {
    const messages = deferred<WsResult<'session.getMessages'>>()
    const failing: PiEcosystemClient = {
      connect: () => ({
        request: async <Method extends WsMethodName>(method: Method): Promise<WsResult<Method>> => {
          if (method !== 'session.getMessages') throw new Error('state read failed')
          // SAFETY: the one page this client is asked for comes from the fixture.
          return (await messages.promise) as WsResult<Method>
        },
      }),
      getSdkClient: () => ({ runtimeKey: 'runtime-a', generation: 1 }),
    }
    const hydration = hydratePiEcosystem(failing, stateRecords(true))
    messages.resolve(messagePage())
    await hydration
    expect(pendingQuestion()).toBeUndefined()
  })

  test('a question does not come back after it was shown and answered', async () => {
    const first = harness()
    const hydration = hydratePiEcosystem(first.client, stateRecords(true))
    first.messages.resolve(messagePage())
    await hydration
    expect(pendingQuestion()).toBeDefined()
    notePiToolEnd(sessionId, toolCallId)

    const second = harness()
    const again = hydratePiEcosystem(second.client, stateRecords(true))
    second.messages.resolve(messagePage())
    await again
    expect(pendingQuestion()).toBeUndefined()
  })

  test('tracks start_session offer title globally across sessions from tool execution events', () => {
    resetPiPendingQuestionsState()
    const offerCallId = 'call_offer_1'
    notePiPush({
      channel: 'pi.event',
      data: {
        sessionId,
        event: {
          type: 'tool_execution_start',
          toolCallId: offerCallId,
          toolName: 'start_session',
          args: { initiation: 'offer', title: 'Separate refactor' },
        },
      },
    })
    applyPiPendingQuestionState({
      sessionId,
      directory,
      lastActivityAt: 1,
      state: {
        execution: 'running',
        runId: 'run-1',
        needsInput: { interactionId: `tool:${offerCallId}`, kind: 'tool-response', toolCallId: offerCallId },
        completion: null,
        completionUnread: false,
        queuedCount: 0,
        backgroundWork: false,
      },
    })
    expect(useGlobalBlockingRequestsStore.getState().bySession.get(sessionId)?.questions).toEqual([
      { id: offerCallId, sessionID: sessionId, title: 'Separate refactor' },
    ])

    notePiPush({
      channel: 'pi.event',
      data: {
        sessionId,
        event: {
          type: 'tool_execution_end',
          toolCallId: offerCallId,
          toolName: 'start_session',
          result: { content: [], details: {} },
          isError: false,
        },
      },
    })
    applyPiPendingQuestionState({
      sessionId,
      directory,
      lastActivityAt: 2,
      state: {
        execution: 'idle',
        runId: 'run-1',
        needsInput: null,
        completion: null,
        completionUnread: false,
        queuedCount: 0,
        backgroundWork: false,
      },
    })
    expect(useGlobalBlockingRequestsStore.getState().bySession.has(sessionId)).toBe(false)
  })
})

test('reset clears a pending extension dialog from the ecosystem store and the blocking index', () => {
  notePiExtensionUi({
    id: 'dialog-reset',
    sessionId,
    kind: 'confirm',
    title: 'Continue?',
    message: 'A worktree move is waiting.',
  })
  expect(usePiEcosystemStore.getState().dialogs.has('dialog-reset')).toBe(true)
  expect(useGlobalBlockingRequestsStore.getState().bySession.get(sessionId)?.dialogs).toEqual([
    { id: 'dialog-reset', sessionID: sessionId },
  ])

  resetPiEcosystem()

  expect(usePiEcosystemStore.getState().dialogs.size).toBe(0)
  expect(useGlobalBlockingRequestsStore.getState().bySession.get(sessionId)).toBeUndefined()
})
