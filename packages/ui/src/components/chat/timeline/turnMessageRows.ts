import type { ChatMessageEntry, TurnRecord, TurnGroupingContext } from '../lib/turns/types';
import type { StreamPhase } from '../message/types';
import { earlierAssistantText } from '../lib/turns/earlierAssistantText';
import { isEmptyTextPart } from '../message/partUtils';
import {
  areOptionalRenderRelevantMessagesEqual,
  areRelevantTurnGroupingContextsEqual,
  areRenderRelevantMessagesEqual,
} from '../message/renderCompare';
import type { RenderRow, ToggleTurnActivity, TurnEntry } from './types';

export interface TurnMessageState {
  streamingAssistantMessageId: string | null;
  streamingMessageCompleted: boolean;
  earlierText: string[];
  assistantIndexById: Map<string, number>;
  assistantById: Map<string, ChatMessageEntry>;
  activityOwnerMessageId: string | undefined;
  answerTextOpenerId: string | undefined;
  groupingBase: {
    summaryBody?: string;
    activityParts: TurnRecord['activityParts'];
    headerMessageId?: string;
    hasTools: boolean;
    hasReasoning: boolean;
    changedFiles?: TurnRecord['changedFiles'];
    userMessageCreatedAt?: number;
    assistantVariant?: string;
  };
}

const isAssistantMessageCompleted = (message: ChatMessageEntry): boolean => {
  const info = message.info as { time?: { completed?: unknown }; status?: unknown };
  const completed = info.time?.completed;
  const status = info.status;
  if (typeof completed !== 'number' || completed <= 0) return false;
  if (typeof status === 'string') return status === 'completed';
  return true;
};

const statesByTurn = new WeakMap<TurnRecord, Map<string | null, TurnMessageState>>();

const buildState = (turn: TurnRecord, activeStreamingMessageId: string | null): TurnMessageState => {
  let streamingAssistantMessageId: string | null = null;
  if (activeStreamingMessageId && turn.assistantMessages.some((assistant) => assistant.info.id === activeStreamingMessageId)) {
    streamingAssistantMessageId = activeStreamingMessageId;
  } else {
    for (let index = turn.assistantMessages.length - 1; index >= 0; index -= 1) {
      const assistant = turn.assistantMessages[index];
      if (!isAssistantMessageCompleted(assistant)) {
        streamingAssistantMessageId = assistant.info.id;
        break;
      }
    }
  }

  const streamingMessage = streamingAssistantMessageId
    ? turn.assistantMessages.find((assistant) => assistant.info.id === streamingAssistantMessageId)
    : undefined;
  const streamingMessageCompleted = streamingMessage ? isAssistantMessageCompleted(streamingMessage) : false;

  const assistantIndexById = new Map<string, number>();
  const assistantById = new Map<string, ChatMessageEntry>();
  turn.assistantMessages.forEach((assistant, index) => {
    assistantIndexById.set(assistant.info.id, index);
    assistantById.set(assistant.info.id, assistant);
  });

  const turnIsInActiveStream = Boolean(streamingAssistantMessageId)
    && (turn.userMessage.info.id === streamingAssistantMessageId
      || turn.assistantMessages.some((assistant) => assistant.info.id === streamingAssistantMessageId));

  const activityOwnerMessageId = turnIsInActiveStream && streamingAssistantMessageId
    ? streamingAssistantMessageId
    : turn.assistantMessages[0]?.info.id;

  const answerTextOpenerId = turn.assistantMessages.find((entry) => (
    entry.parts.some((part) => part.type === 'text' && !isEmptyTextPart(part))
  ))?.info.id;

  const userCreatedAt = (turn.userMessage.info.time as { created?: number } | undefined)?.created;
  let assistantVariant: string | undefined;
  for (const entry of turn.assistantMessages) {
    const variant = entry.info.role === 'assistant' ? entry.info.variant?.trim() : undefined;
    if (variant) {
      assistantVariant = variant;
      break;
    }
  }

  return {
    streamingAssistantMessageId,
    streamingMessageCompleted,
    earlierText: earlierAssistantText(turn.assistantMessages),
    assistantIndexById,
    assistantById,
    activityOwnerMessageId,
    answerTextOpenerId,
    groupingBase: {
      summaryBody: turn.summaryText,
      activityParts: turn.activityParts,
      headerMessageId: turn.headerMessageId,
      hasTools: turn.hasTools,
      hasReasoning: turn.hasReasoning,
      changedFiles: turn.changedFiles,
      userMessageCreatedAt: typeof userCreatedAt === 'number' ? userCreatedAt : undefined,
      assistantVariant,
    },
  };
};

export const turnMessageState = (turn: TurnRecord, activeStreamingMessageId?: string | null): TurnMessageState => {
  let byStream = statesByTurn.get(turn);
  if (!byStream) {
    byStream = new Map();
    statesByTurn.set(turn, byStream);
  }
  const key = activeStreamingMessageId ?? null;
  const cached = byStream.get(key);
  if (cached) return cached;
  const state = buildState(turn, key);
  byStream.set(key, state);
  return state;
};

export type MessageRowSettings = {
  isLastTurn: boolean;
  nextEntryFirstMessage?: ChatMessageEntry;
  sessionIsWorking: boolean;
  activeStreamingPhase?: StreamPhase | null;
};

export type MessageRowInputs = {
  message: ChatMessageEntry;
  nextMessage?: ChatMessageEntry;
  turnGroupingContext?: TurnGroupingContext;
  assistantHeaderMessageId?: string;
  isInActiveTurn: boolean;
  activeStreamingPhase: StreamPhase | null | undefined;
};

export const messageRowInputs = (
  turn: TurnRecord,
  state: TurnMessageState,
  message: ChatMessageEntry,
  settings: MessageRowSettings,
): MessageRowInputs => {
  const assistantIndex = state.assistantIndexById.get(message.info.id) ?? -1;
  const isAssistantMessage = assistantIndex >= 0;
  const isFirstAssistant = assistantIndex === 0;
  const isLastAssistant = assistantIndex === turn.assistantMessages.length - 1;
  const isActivityOwner = Boolean(state.activityOwnerMessageId) && message.info.id === state.activityOwnerMessageId;
  const shouldAttachFullTurnContext = isActivityOwner || isFirstAssistant || isLastAssistant;
  const assistantHeaderMessageId = turn.assistantMessages[0]?.info.id ?? turn.headerMessageId;
  const nextMessage = isAssistantMessage && isLastAssistant ? settings.nextEntryFirstMessage : undefined;
  const base = state.groupingBase;

  const turnGroupingContext = isAssistantMessage
    ? {
      turnId: turn.turnId,
      isFirstAssistantInTurn: isFirstAssistant,
      isLastAssistantInTurn: isLastAssistant,
      opensAnswerText: message.info.id === state.answerTextOpenerId,
      earlierAssistantText: isLastAssistant && state.earlierText.length > 0 ? state.earlierText : undefined,
      isLatestTurn: settings.isLastTurn,
      isWorking: settings.isLastTurn && settings.sessionIsWorking && message.info.id === state.streamingAssistantMessageId,
      hasTools: turn.hasTools,
      hasReasoning: turn.hasReasoning,
      ...(shouldAttachFullTurnContext ? {
        summaryBody: base.summaryBody,
        activityParts: base.activityParts,
        headerMessageId: base.headerMessageId,
        changedFiles: base.changedFiles,
        userMessageCreatedAt: base.userMessageCreatedAt,
        assistantVariant: base.assistantVariant,
      } : {}),
    } satisfies TurnGroupingContext
    : undefined;

  return {
    message,
    nextMessage,
    turnGroupingContext,
    assistantHeaderMessageId,
    isInActiveTurn: Boolean(state.streamingAssistantMessageId) && message.info.id === state.streamingAssistantMessageId,
    activeStreamingPhase: message.info.id === state.streamingAssistantMessageId ? settings.activeStreamingPhase : null,
  };
};

export type TurnMessageRow = Extract<RenderRow, { kind: 'turn-message' }>;

export type TurnRowComparisonInput = {
  row: Exclude<RenderRow, { kind: 'ungrouped' }>;
  entry: TurnEntry;
  onToggleTurnActivity: ToggleTurnActivity;
  sessionIsWorking: boolean;
  scrollToBottom?: () => void;
  shouldAnimateUserMessage: (message: ChatMessageEntry) => boolean;
  onUserAnimationConsumed: (messageId: string) => void;
  activeStreamingMessageId?: string | null;
  activeStreamingPhase?: StreamPhase | null;
};

export const isSameTurnMessageRow = (prev: TurnRowComparisonInput, next: TurnRowComparisonInput): boolean => {
  if (prev.row !== next.row) return false;
  const row = next.row;
  if (row.kind !== 'turn-message' || row.final) return false;
  const turn = next.entry.turn;
  if (prev.entry.turn.turnId !== turn.turnId) return false;
  const message = turn.assistantMessages.find((assistant) => assistant.info.id === row.messageId);
  if (!message || message.info.role === 'user') return false;
  const previousMessage = prev.entry.turn.assistantMessages.find((assistant) => assistant.info.id === row.messageId);
  if (!previousMessage) return false;

  const prevState = turnMessageState(prev.entry.turn, prev.activeStreamingMessageId);
  const nextState = turnMessageState(turn, next.activeStreamingMessageId);
  if (prevState.streamingAssistantMessageId !== nextState.streamingAssistantMessageId) return false;
  if (prevState.streamingMessageCompleted !== nextState.streamingMessageCompleted) return false;
  if (!areRenderRelevantMessagesEqual(previousMessage, message)) return false;
  if (!areOptionalRenderRelevantMessagesEqual(prev.entry.nextEntryFirstMessage, next.entry.nextEntryFirstMessage)) return false;
  if (prev.entry.isLastTurn !== next.entry.isLastTurn) return false;

  const prevInputs = messageRowInputs(prev.entry.turn, prevState, previousMessage, {
    isLastTurn: prev.entry.isLastTurn,
    nextEntryFirstMessage: prev.entry.nextEntryFirstMessage,
    sessionIsWorking: prev.sessionIsWorking,
    activeStreamingPhase: prev.activeStreamingPhase,
  });
  const nextInputs = messageRowInputs(turn, nextState, message, {
    isLastTurn: next.entry.isLastTurn,
    nextEntryFirstMessage: next.entry.nextEntryFirstMessage,
    sessionIsWorking: next.sessionIsWorking,
    activeStreamingPhase: next.activeStreamingPhase,
  });
  if (prevInputs.assistantHeaderMessageId !== nextInputs.assistantHeaderMessageId) return false;
  if (prevInputs.isInActiveTurn !== nextInputs.isInActiveTurn) return false;
  if (prevInputs.activeStreamingPhase !== nextInputs.activeStreamingPhase) return false;
  if (!areRelevantTurnGroupingContextsEqual(prevInputs.turnGroupingContext, nextInputs.turnGroupingContext, message.info.id, false)) {
    return false;
  }

  return prev.onToggleTurnActivity === next.onToggleTurnActivity
    && prev.scrollToBottom === next.scrollToBottom
    && prev.sessionIsWorking === next.sessionIsWorking
    && prev.shouldAnimateUserMessage === next.shouldAnimateUserMessage
    && prev.onUserAnimationConsumed === next.onUserAnimationConsumed;
};
