import React from 'react';

import { useChatColumnSession } from '@/components/chat/chatColumnSession';
import type { ComposerDraftControls } from '@/components/chat/composer/state/useComposerDraft';
import { ConversationContext } from '@/components/dictation/ConversationContext';
import { toast } from '@/components/ui';
import { createChatDraftIdentity, type ChatDraftIdentity } from '@/lib/chatDraftPersistence';
import { useDictationAudioSource } from '@/lib/dictation/use-dictation-audio-source';
import { useI18n } from '@/lib/i18n';
import type { LatestReplyRecord } from '@/lib/messages/latestReply';
import { flattenAssistantTextParts } from '@/lib/messages/messageText';
import { Conversation, prefersConversation, rememberConversation, type Phase, type TakeRecordingResult } from '@/lib/voice/conversation';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useSessionDirectory, useSessionPartsForMessages } from '@/sync/sync-context';
import { useDurationTickerNow } from './useDurationTicker';

export function useConversationDraft(
    identity: ChatDraftIdentity | null,
    currentSessionId: string | null,
    isBtwActive: boolean,
    restoreDraft: ComposerDraftControls['restoreDraft'],
): void {
    const { instance } = React.useContext(ConversationContext);
    const { t } = useI18n();
    React.useLayoutEffect(() => {
        if (!instance || !identity || isBtwActive || instance.target.sessionId !== currentSessionId) return;
        instance.saveDraft = (text) => {
            const { sessionId, directory } = instance.target;
            const target = sessionId && sessionId !== identity.sessionId
                ? createChatDraftIdentity(identity.runtimeKey, directory ?? identity.directory, sessionId)
                : identity;
            restoreDraft(target, text, new Set());
            if (sessionId && sessionId !== useSessionUIStore.getState().currentSessionId) {
                toast.info(t('chat.chatInput.toast.dictationKeptForOriginalSession'));
            }
        };
    }, [instance, identity, currentSessionId, isBtwActive, restoreDraft, t]);
}

export function useConversation(allowed: boolean) {
    const target = useChatColumnSession();
    const [phase, setPhase] = React.useState<Phase | null>(null);
    const ref = React.useRef<Conversation | null>(null);
    const mic = useDictationAudioSource({
        onFrame: (frame) => ref.current?.accept(frame),
        onPcmSegment: () => {},
        onError: () => ref.current?.pause(true),
    });
    const running = phase !== null
        && phase !== 'paused'
        && phase !== 'failed'
        && phase !== 'finishing'
        && phase !== 'draftFailed';
    const now = useDurationTickerNow(running);
    const duration = Math.max(0, Math.floor((now - (ref.current?.startedAt ?? now)) / 1000));

    const start = React.useCallback((takeRecording?: (reuseStream: boolean) => TakeRecordingResult, transfer = false) => {
        const previous = ref.current;
        if (!allowed || !target || (previous && (!transfer || !previous.canSwitch()))) return;
        const ui = useSessionUIStore.getState();
        if (target.sessionId ? target.sessionId !== ui.currentSessionId : !ui.newSessionDraft.open) return;
        previous?.end();
        rememberConversation(true);
        const instance = new Conversation({ ...target }, mic, (next) => {
            if (ref.current !== instance) return;
            if (!next) ref.current = null;
            setPhase(next);
        });
        ref.current = instance;
        instance.start(takeRecording, transfer && !running);
    }, [allowed, mic, target, running]);

    React.useLayoutEffect(() => () => {
        const instance = ref.current;
        ref.current = null;
        instance?.end();
    }, []);

    const detached = Boolean(ref.current && ref.current.target.sessionId !== target?.sessionId);
    return {
        allowed: allowed && Boolean(target),
        start,
        phase,
        duration,
        running,
        instance: ref.current,
        detached,
        preferred: prefersConversation,
    };
}

export function useVoiceDirectory(conversation: Conversation, sessionId: string): string | null {
    const directory = useSessionDirectory(sessionId) || conversation.target.directory;
    React.useLayoutEffect(() => {
        if (directory) conversation.target.directory = directory;
        else conversation.end();
    }, [conversation, directory]);
    return directory;
}

export function useConversationSession(
    conversation: Conversation | null,
    sessionId: string | null,
    working: boolean,
    blocked: boolean,
): void {
    React.useLayoutEffect(() => {
        if (!conversation) return;
        if (conversation.target.sessionId === sessionId) {
            conversation.activity(working, blocked);
        }
    }, [conversation, sessionId, working, blocked]);
}

export function useConversationSpeech(
    conversation: Conversation | null,
    messages: readonly LatestReplyRecord[],
    ready: boolean,
    streamingMessageId: string | null,
    directory: string | undefined,
): void {
    const liveIds = React.useMemo(() => (streamingMessageId ? [streamingMessageId] : []), [streamingMessageId]);
    const partsByMessage = useSessionPartsForMessages(liveIds, directory);

    React.useLayoutEffect(() => {
        if (!conversation || !ready) return;
        conversation.observe(messages, true);
    }, [conversation, messages, ready]);

    React.useLayoutEffect(() => {
        if (!conversation || !ready || !streamingMessageId) return;
        const record = messages.find((entry) => entry.info.id === streamingMessageId);
        const parts = partsByMessage[streamingMessageId] ?? [];
        if (!record || parts.length === 0) return;
        conversation.stream(record, parts);
        const text = flattenAssistantTextParts(parts);
        if (text) {
            conversation.prepare(streamingMessageId, text);
        }
    }, [conversation, messages, partsByMessage, ready, streamingMessageId]);
}
