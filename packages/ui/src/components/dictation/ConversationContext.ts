import React from 'react';
import type { useConversation } from '@/hooks/useConversation';

export type ConversationContextValue = ReturnType<typeof useConversation> & {
    renderDestination?: (isMobile: boolean) => React.ReactNode;
};

export const ConversationContext = React.createContext<ConversationContextValue>({
    allowed: false,
    start: () => {},
    phase: null,
    duration: 0,
    running: false,
    instance: null,
    detached: false,
    preferred: () => false,
});
