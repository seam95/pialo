import React from 'react';

import type { ChatMessageEntry } from '../lib/turns/types';
import type { StreamPhase } from '../message/types';
import type { LiveTailStore } from './liveTailStore';
import type { ToggleTurnActivity } from './types';

export type TimelineRowContextValue = {
    scrollToBottom?: () => void;
    onToggleTurnActivity: ToggleTurnActivity;
    shouldAnimateUserMessage: (message: ChatMessageEntry) => boolean;
    onUserAnimationConsumed: (messageId: string) => void;
    streamingTailKey: string | null;
    liveTail: LiveTailStore;
    sessionIsWorking: boolean;
    activeStreamingMessageId: string | null;
    activeStreamingPhase: StreamPhase | null;
    onCommentHold?: (ownerKey: string, rowKeys: string[] | null) => void;
};

export const TimelineRowContext = React.createContext<TimelineRowContextValue | null>(null);
