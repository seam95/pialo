import React from 'react';

import { BackgroundConversation, VoiceDestination } from '@/components/chat/column/BackgroundConversation';
import { useConversation } from '@/hooks/useConversation';
import { useConversationRequests } from '@/hooks/useConversationRequests';
import type { Conversation } from '@/lib/voice/conversation';
import { ConversationContext } from './ConversationContext';

function ConversationRequests({ conversation, sessionId }: { conversation: Conversation; sessionId: string }) {
    useConversationRequests(conversation, sessionId);
    return null;
}

export function ConversationProvider({ allowed, children }: React.PropsWithChildren<{ allowed: boolean }>) {
    const voice = useConversation(allowed);
    const activeSessionId = voice.instance?.target.sessionId ?? null;
    const contextValue = React.useMemo(() => {
        const instance = voice.instance;
        const renderDestination = instance && voice.detached && activeSessionId
            ? (isMobile: boolean) => (
                <VoiceDestination conversation={instance} sessionId={activeSessionId} isMobile={isMobile} />
            )
            : undefined;
        return { ...voice, renderDestination };
    }, [voice, activeSessionId]);
    return (
        <ConversationContext.Provider value={contextValue}>
            {voice.instance && activeSessionId ? (
                <ConversationRequests conversation={voice.instance} sessionId={activeSessionId} />
            ) : null}
            {voice.instance && voice.detached && activeSessionId ? (
                <BackgroundConversation conversation={voice.instance} sessionId={activeSessionId} />
            ) : null}
            {children}
        </ConversationContext.Provider>
    );
}
