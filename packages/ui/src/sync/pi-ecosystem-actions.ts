import { create } from 'zustand'
import type {
  ExtUiDialogRequest,
  ExtUiRequest,
  ExtUiResponse,
  SessionStateRecord,
  WireJson,
  WsMethodName,
  WsParams,
  WsPush,
  WsResult,
} from '@pialo/contracts'
import { WS_METHODS } from '@pialo/contracts'

import type { FormField, FormRequest, Metadata } from '@/lib/pi/model'
import { piClient } from '@/lib/pi/client'
import { isRecord } from '@/lib/utils'
import { forgetPiQuestionToast, rememberPiQuestionTitle } from './pi-pending-questions'
import { clearAllPiPendingDialogs, setPiPendingDialogs } from './global-blocking-requests'

export type PiFormAnswer = Record<string, string | number | boolean | string[]>

export interface PiEcosystemClient {
  connect: () => {
    request: <Method extends WsMethodName>(method: Method, params: WsParams<Method>) => Promise<WsResult<Method>>
  }
  getSdkClient: () => { runtimeKey: string; generation: number }
}

const isString = (value: unknown): value is string => typeof value === 'string'

export interface PiQuestionOption {
  label: string
  description?: string
}

export interface PiQuestion {
  question: string
  header?: string
  options?: PiQuestionOption[]
  multiSelect?: boolean
  allowOther?: boolean
}

export interface PendingPiQuestion {
  sessionId: string
  toolCallId: string
  questions: PiQuestion[]
  form: FormRequest
}

type PiEcosystemState = {
  dialogs: ReadonlyMap<string, ExtUiDialogRequest>
  questions: ReadonlyMap<string, PendingPiQuestion>
}

const EMPTY_STATE: PiEcosystemState = {
  dialogs: new Map(),
  questions: new Map(),
}

export const usePiEcosystemStore = create<PiEcosystemState>(() => EMPTY_STATE)

const questionKey = (sessionId: string, toolCallId: string): string => `${sessionId}\u0000${toolCallId}`

const CLOSED_QUESTION_LIMIT = 512

const closedQuestions = new Set<string>()
let revision = 0
let activeHydration = 0

function rememberQuestionClosed(key: string): void {
  closedQuestions.delete(key)
  closedQuestions.add(key)
  if (closedQuestions.size <= CLOSED_QUESTION_LIMIT) return
  const oldest = closedQuestions.values().next().value
  if (oldest !== undefined) closedQuestions.delete(oldest)
}

type RuntimeEpoch = { runtimeKey: string; generation: number }

const sameRuntimeEpoch = (left: RuntimeEpoch, right: RuntimeEpoch): boolean => (
  left.runtimeKey === right.runtimeKey && left.generation === right.generation
)

function questionOptions(value: WireJson | undefined): PiQuestionOption[] | undefined {
  if (!Array.isArray(value)) return undefined
  const options: PiQuestionOption[] = []
  for (const raw of value) {
    if (!isRecord(raw) || !isString(raw.label)) continue
    const option: PiQuestionOption = { label: raw.label }
    if (isString(raw.description)) option.description = raw.description
    options.push(option)
  }
  return options.length > 0 ? options : undefined
}

export function parsePiQuestions(args: WireJson | undefined): PiQuestion[] {
  if (!isRecord(args) || !Array.isArray(args.questions)) return []
  const questions: PiQuestion[] = []
  for (const raw of args.questions.slice(0, 4)) {
    if (!isRecord(raw) || !isString(raw.question)) continue
    const question: PiQuestion = { question: raw.question }
    if (isString(raw.header)) question.header = raw.header
    const options = questionOptions(raw.options)
    if (options) question.options = options
    if (typeof raw.multiSelect === 'boolean') question.multiSelect = raw.multiSelect
    if (typeof raw.allowOther === 'boolean') question.allowOther = raw.allowOther
    questions.push(question)
  }
  return questions
}

function formFieldOf(question: PiQuestion, index: number): FormField {
  const base = {
    key: `q${index}`,
    title: question.question,
    required: true,
  }
  if (question.options && question.multiSelect) {
    return { ...base, type: 'multiselect', options: question.options.map((option) => ({ value: option.label, label: option.label, ...(option.description === undefined ? {} : { description: option.description }) })), ...(question.allowOther === false ? {} : { custom: true }) }
  }
  if (question.options) {
    return { ...base, type: 'string', options: question.options.map((option) => ({ value: option.label, label: option.label, ...(option.description === undefined ? {} : { description: option.description }) })), ...(question.allowOther === false ? {} : { custom: true }) }
  }
  return { ...base, type: 'string', custom: true }
}

function metadataOf(toolCallId: string): Metadata {
  return { kind: 'question', tool: { id: toolCallId } }
}

export function notePiToolStart(sessionId: string, toolCallId: string, toolName: string, args: WireJson | undefined): void {
  if (toolName === 'start_session') {
    if (isRecord(args) && args.initiation === 'offer' && args.prompt === undefined && isString(args.title) && args.title.trim().length > 0) {
      rememberPiQuestionTitle(sessionId, toolCallId, args.title.trim())
    }
    return
  }
  if (toolName !== 'ask_user_question') return
  const questions = parsePiQuestions(args)
  if (questions.length === 0) return
  const form: FormRequest = {
    id: toolCallId,
    sessionID: sessionId,
    title: questions.map((question) => question.header ?? question.question).join(' · '),
    fields: questions.map((question, index) => formFieldOf(question, index)),
    metadata: metadataOf(toolCallId),
  }
  usePiEcosystemStore.setState((state) => ({
    questions: new Map(state.questions).set(questionKey(sessionId, toolCallId), { sessionId, toolCallId, questions, form }),
  }))
  rememberPiQuestionTitle(sessionId, toolCallId, form.title)
}

export function notePiToolEnd(sessionId: string, toolCallId: string): void {
  rememberQuestionClosed(questionKey(sessionId, toolCallId))
  forgetPiQuestionToast(sessionId, toolCallId)
  usePiEcosystemStore.setState((state) => {
    const key = questionKey(sessionId, toolCallId)
    if (!state.questions.has(key)) return state
    const questions = new Map(state.questions)
    questions.delete(key)
    return { questions }
  })
}

export function notePiExtensionUi(request: ExtUiRequest): void {
  usePiEcosystemStore.setState((state) => {
    if (request.kind === 'dismiss') {
      if (!state.dialogs.has(request.id)) return state
      const dialogs = new Map(state.dialogs)
      dialogs.delete(request.id)
      return { dialogs }
    }
    if (request.kind !== 'select' && request.kind !== 'confirm' && request.kind !== 'input' && request.kind !== 'editor') {
      return state
    }
    return { dialogs: new Map(state.dialogs).set(request.id, request) }
  })
  setPiPendingDialogs(request.sessionId, [...usePiEcosystemStore.getState().dialogs.values()]
    .filter((dialog) => dialog.sessionId === request.sessionId)
    .map((dialog) => ({ id: dialog.id, sessionID: dialog.sessionId })))
}

export function notePiPush(push: WsPush): void {
  if (push.channel === 'pi.extensionUi') {
    notePiExtensionUi(push.data as ExtUiRequest)
    return
  }
  if (push.channel !== 'pi.event') return
  const payload = push.data as { sessionId?: unknown; event?: unknown }
  if (!isString(payload.sessionId) || !isRecord(payload.event)) return
  const event = payload.event
  if (event.type === 'tool_execution_start' && isString(event.toolCallId) && isString(event.toolName)) {
    notePiToolStart(payload.sessionId, event.toolCallId, event.toolName, event.args as WireJson | undefined)
  }
  if (event.type === 'tool_execution_end' && isString(event.toolCallId)) {
    notePiToolEnd(payload.sessionId, event.toolCallId)
  }
}

export async function respondExtUiDialog(
  request: ExtUiDialogRequest,
  value: string | boolean | null,
  reason?: string,
): Promise<void> {
  const trimmed = reason?.trim()
  const response: ExtUiResponse = { id: request.id, value }
  if (trimmed) response.reason = trimmed
  await piClient.extUiReply(response)
  notePiExtensionUi({ id: request.id, sessionId: request.sessionId, kind: 'dismiss' })
}

export async function respondPiQuestion(question: PendingPiQuestion, answer: PiFormAnswer): Promise<void> {
  const epoch = piClient.getSdkClient()
  const answers: Record<string, WireJson> = {}
  question.questions.forEach((entry, index) => {
    const value = answer[`q${index}`]
    answers[entry.question] = value === undefined ? null : value
  })
  await piClient.respondToTool(question.sessionId, question.toolCallId, { answers })
  if (sameRuntimeEpoch(piClient.getSdkClient(), epoch)) notePiToolEnd(question.sessionId, question.toolCallId)
}

async function readLiveNeeds(client: PiEcosystemClient, directory: string): Promise<Map<string, string> | null> {
  try {
    const result = await client.connect().request(WS_METHODS.sessionStateList, { directory })
    const records = Array.isArray(result.records) ? result.records : null
    if (records === null) return null
    const needs = new Map<string, string>()
    for (const record of records) {
      if (!isRecord(record) || !isString(record.sessionId) || !isRecord(record.state)) continue
      const input = record.state.needsInput
      if (!isRecord(input) || input.kind !== 'tool-response' || !isString(input.toolCallId)) continue
      needs.set(record.sessionId, input.toolCallId)
    }
    return needs
  } catch {
    return null
  }
}

function pageHasResultPage(messages: readonly unknown[], toolCallId: string): boolean {
  for (const message of messages) {
    if (!isRecord(message) || message.role !== 'toolResult' || message.toolCallId !== toolCallId) continue
    return true
  }
  return false
}

function applyQuestionFromMessages(
  need: { sessionId: string; toolCallId: string },
  messages: readonly unknown[],
): void {
  for (const message of messages) {
    if (!isRecord(message) || message.role !== 'assistant' || !Array.isArray(message.content)) continue
    for (const block of message.content) {
      if (!isRecord(block) || block.type !== 'toolCall') continue
      if (block.id !== need.toolCallId || block.name !== 'ask_user_question') continue
      // SAFETY: a Pi tool call's arguments are JSON written by the model, which the wire carries unchanged.
      notePiToolStart(need.sessionId, need.toolCallId, block.name, block.arguments as WireJson | undefined)
      return
    }
  }
}

export async function hydratePiEcosystem(client: PiEcosystemClient, records: readonly SessionStateRecord[]): Promise<void> {
  const epoch = client.getSdkClient()
  const start = ++revision
  activeHydration = start
  const isCurrent = () => activeHydration === start && sameRuntimeEpoch(client.getSdkClient(), epoch)
  const needs: Array<{ sessionId: string; directory: string; toolCallId: string }> = []
  for (const record of records) {
    const input = record.state.needsInput
    if (!input) continue
    if (input.kind === 'dialog') {
      notePiExtensionUi(input.request)
      continue
    }
    if (!usePiEcosystemStore.getState().questions.has(questionKey(record.sessionId, input.toolCallId))) {
      needs.push({ sessionId: record.sessionId, directory: record.directory, toolCallId: input.toolCallId })
    }
  }
  for (const need of needs) {
    if (!isCurrent()) return
    let result: { messages: readonly unknown[] }
    try {
      result = await client.connect().request(WS_METHODS.sessionGetMessages, {
        directory: need.directory,
        sessionId: need.sessionId,
        limit: 200,
      })
    } catch {
      continue
    }
    if (!isCurrent()) return
    const key = questionKey(need.sessionId, need.toolCallId)
    const hasLocalDecision = () => usePiEcosystemStore.getState().questions.has(key) || closedQuestions.has(key)
    if (hasLocalDecision()) continue
    if (pageHasResultPage(result.messages, need.toolCallId)) continue
    const liveNeeds = await readLiveNeeds(client, need.directory)
    if (!isCurrent()) return
    if (liveNeeds?.get(need.sessionId) !== need.toolCallId || hasLocalDecision()) continue
    applyQuestionFromMessages(need, result.messages)
  }
}

export function resetPiEcosystem(): void {
  closedQuestions.clear()
  cancelPiEcosystemHydration()
  usePiEcosystemStore.setState(EMPTY_STATE)
  clearAllPiPendingDialogs()
}

export function cancelPiEcosystemHydration(): void {
  activeHydration = ++revision
}
