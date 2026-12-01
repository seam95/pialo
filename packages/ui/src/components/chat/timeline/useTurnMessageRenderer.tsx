import React from 'react';

import type { ChatMessageEntry } from '../lib/turns/types';
import type { StreamPhase } from '../message/types';
import { MessageRow } from './MessageRow';
import { messageRowInputs, turnMessageState } from './turnMessageRows';

export interface TurnRendererInput {
    turn: import('../lib/turns/types').TurnRecord;
    isLastTurn: boolean;
    nextEntryFirstMessage?: ChatMessageEntry;
    sessionIsWorking: boolean;
    scrollToBottom?: () => void;
    shouldAnimateUserMessage: (message: ChatMessageEntry) => boolean;
    onUserAnimationConsumed: (messageId: string) => void;
    activeStreamingMessageId?: string | null;
    activeStreamingPhase?: StreamPhase | null;
}

export const useTurnMessageRenderer = (input: TurnRendererInput) => {
    const state = turnMessageState(input.turn, input.activeStreamingMessageId);
    const {
        turn,
        isLastTurn,
        nextEntryFirstMessage,
        sessionIsWorking,
        scrollToBottom,
        shouldAnimateUserMessage,
        onUserAnimationConsumed,
        activeStreamingPhase,
    } = input;

    return React.useCallback(
        (message: ChatMessageEntry) => {
            const row = messageRowInputs(turn, state, message, {
                isLastTurn,
                nextEntryFirstMessage,
                sessionIsWorking,
                activeStreamingPhase,
            });
            return (
                <MessageRow
                    key={message.info.id}
                    message={row.message}
                    nextMessage={row.nextMessage}
                    turnGroupingContext={row.turnGroupingContext}
                    assistantHeaderMessageId={row.assistantHeaderMessageId}
                    isInActiveTurn={row.isInActiveTurn}
                    activeStreamingPhase={row.activeStreamingPhase}
                    animateUserOnMount={shouldAnimateUserMessage(message)}
                    onUserAnimationConsumed={onUserAnimationConsumed}
                    scrollToBottom={scrollToBottom}
                />
            );
        },
        [
            turn,
            state,
            isLastTurn,
            nextEntryFirstMessage,
            sessionIsWorking,
            scrollToBottom,
            shouldAnimateUserMessage,
            onUserAnimationConsumed,
            activeStreamingPhase,
        ]
    );
};
