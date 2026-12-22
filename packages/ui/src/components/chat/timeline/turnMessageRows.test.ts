import { expect, test } from 'bun:test';

import type { ChatMessageEntry, TurnRecord } from '../lib/turns/types';
import type { TurnEntry } from './types';
import { isSameTurnMessageRow, messageRowInputs, turnMessageState, type TurnMessageRow, type TurnRowComparisonInput } from './turnMessageRows';

const message = (id: string, role: 'user' | 'assistant', text: string): ChatMessageEntry => ({
  // SAFETY: the test only reads id, role, time and text.
  info: { id, role, sessionID: 'session-1', time: { created: 1 } } as ChatMessageEntry['info'],
  // SAFETY: the test only reads the text part.
  parts: [{ type: 'text', text }] as ChatMessageEntry['parts'],
});

const makeTurn = (assistantText: string, overrides: Partial<TurnRecord> = {}): TurnRecord => ({
  turnId: 'turn-1',
  userMessageId: 'user-1',
  userMessage: message('user-1', 'user', 'hello'),
  messages: [],
  assistantMessageIds: ['assistant-1'],
  assistantMessages: [message('assistant-1', 'assistant', assistantText)],
  activityParts: [],
  summary: {},
  hasTools: false,
  hasReasoning: false,
  stream: { isStreaming: true, isRetrying: false },
  ...overrides,
});

const row = (overrides: Partial<TurnMessageRow> = {}): TurnMessageRow => ({
  kind: 'turn-message',
  key: 'step:assistant-1',
  messageId: 'assistant-1',
  slice: null,
  final: false,
  replyOnly: false,
  turnCollapsed: false,
  foldedDividers: null,
  entry: { kind: 'turn', key: 'turn:turn-1', turn: makeTurn('answer'), isLastTurn: true },
  underFold: true,
  finalMessageId: undefined,
  gapBelow: false,
  activityExpanded: false,
  ...overrides,
});

const stableToggle = () => {};
const stableAnimate = () => false;
const stableConsumed = () => {};

const input = (turn: TurnRecord, messageRow: TurnMessageRow, overrides: Partial<TurnRowComparisonInput> = {}): TurnRowComparisonInput => ({
  row: messageRow,
  // SAFETY: this fixture supplies the turn record and key shape read by the comparator.
  entry: { kind: 'turn', key: `turn:${turn.turnId}`, turn, isLastTurn: true } as TurnEntry,
  onToggleTurnActivity: stableToggle,
  sessionIsWorking: true,
  shouldAnimateUserMessage: stableAnimate,
  onUserAnimationConsumed: stableConsumed,
  activeStreamingMessageId: 'assistant-1',
  activeStreamingPhase: 'streaming',
  ...overrides,
});

test('a row with an unchanged message skips the render even under a fold', () => {
  const messageRow = row();
  const prev = input(makeTurn('answer'), messageRow);
  const next = input(makeTurn('answer'), messageRow);
  // Pialo sets underFold for every turn that can fold, in every render mode.
  expect(messageRow.underFold).toBe(true);
  expect(isSameTurnMessageRow(prev, next)).toBe(true);
});

test('a streamed text change renders the row', () => {
  const messageRow = row();
  expect(isSameTurnMessageRow(input(makeTurn('answer'), messageRow), input(makeTurn('answer grows'), messageRow))).toBe(false);
});

test('a final row always renders', () => {
  const finalRow = row({ final: true });
  expect(isSameTurnMessageRow(input(makeTurn('answer'), finalRow), input(makeTurn('answer'), finalRow))).toBe(false);
});

test('a turn group row always renders', () => {
  // SAFETY: intentionally constructs a turn-group row to verify non-message rows always render.
  const groupRow = {
    ...row(),
    kind: 'turn-group',
    groupKey: 'assistant-1:r1',
    phase: 'explore',
    members: [],
    groupMessages: [],
    view: 'preview',
    earlierSteps: 0,
    stepCount: 2,
    isLiveGroup: true,
  } as never;
  expect(isSameTurnMessageRow(input(makeTurn('answer'), groupRow), input(makeTurn('answer'), groupRow))).toBe(false);
});

test('a different row object renders', () => {
  expect(isSameTurnMessageRow(input(makeTurn('answer'), row()), input(makeTurn('answer'), row()))).toBe(false);
});

test('changed turn activity renders the row', () => {
  const messageRow = row();
  const prev = input(makeTurn('answer'), messageRow);
  // SAFETY: the comparator reads the record fields it names, not the part body.
  const activity = { id: 'tool-1', turnId: 'turn-1', messageId: 'assistant-1', kind: 'tool', partIndex: 0, endedAt: 2, part: { type: 'tool', tool: 'read', state: { status: 'completed' } } as never } as never;
  const next = input(makeTurn('answer', { activityParts: [activity] }), messageRow);
  expect(isSameTurnMessageRow(prev, next)).toBe(false);
});

test('the message row inputs carry the state the comparator reads', () => {
  const turn = makeTurn('answer');
  const state = turnMessageState(turn, 'assistant-1');
  const inputs = messageRowInputs(turn, state, turn.assistantMessages[0], {
    isLastTurn: true,
    sessionIsWorking: true,
    activeStreamingPhase: 'streaming',
  });
  expect(inputs.isInActiveTurn).toBe(true);
  expect(inputs.activeStreamingPhase).toBe('streaming');
  expect(inputs.assistantHeaderMessageId).toBe('assistant-1');
  expect(inputs.turnGroupingContext?.isWorking).toBe(true);
});
