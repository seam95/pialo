import type { useComposerSessionScope } from './useComposerSessionScope';
import type { useComposerSessionLifecycle } from './useComposerSessionLifecycle';
import type { useComposerQueueState } from './useComposerQueueState';
import type { useComposerInlineContext } from './useComposerInlineContext';
import type { useComposerEditorState } from './useComposerEditorState';
import type { useComposerDraftText } from './useComposerDraftText';
import React from 'react';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useBtwStore } from '@/stores/useBtwStore';
import { selectComposerQueue } from '../../composer/submit/buildOutgoingMessage';

type Dependencies = {
    draftText: Pick<ReturnType<typeof useComposerDraftText>, 'hasText' | 'composerText'>;
    editorState: Pick<ReturnType<typeof useComposerEditorState>, 'composerRef'>;
    sessionScope: Pick<ReturnType<typeof useComposerSessionScope>, 'attachedFiles' | 'isBtwActive' | 'currentSessionId' | 'btwPanel' | 'btwPanelSessionId'>;
    inlineContext: Pick<ReturnType<typeof useComposerInlineContext>, 'hasDrafts'>;
    queueState: Pick<ReturnType<typeof useComposerQueueState>, 'queuedMessages'>;
    sessionLifecycle: Pick<ReturnType<typeof useComposerSessionLifecycle>, 'sessionPhase'>;
};

export function useComposerSendAvailability({
    draftText, editorState, sessionScope, inlineContext, queueState, sessionLifecycle,
}: Dependencies) {
    const { hasText, composerText } = draftText;
    const { composerRef } = editorState;
    const { attachedFiles, isBtwActive, currentSessionId, btwPanel, btwPanelSessionId } = sessionScope;
    const { hasDrafts } = inlineContext;
    const { queuedMessages } = queueState;
    const { sessionPhase } = sessionLifecycle;

    const hasContent = hasText || attachedFiles.length > 0 || hasDrafts;

    const composerQueuedMessages = selectComposerQueue(queuedMessages);

    const hasQueuedMessages = composerQueuedMessages.length > 0;

    const preparingBtwSend = useBtwStore((state) => Boolean(btwPanelSessionId && state.byParent[btwPanelSessionId]?.pendingSend));

    const pendingFirstSend = useSessionUIStore((s) => (currentSessionId ? s.pendingDraftSends.get(currentSessionId) ?? null : null));

    const canSend = (hasContent || hasQueuedMessages) && !(isBtwActive && (btwPanel.creating || preparingBtwSend)) && !pendingFirstSend;

    const canAbort = sessionPhase !== 'idle' && !pendingFirstSend;

    const getCurrentInputSnapshot = React.useCallback(() => {
        const currentMessage = composerRef.current?.getSettledValue() ?? composerText.get();
        return {
            message: currentMessage,
            hasContent: currentMessage.trim().length > 0 || attachedFiles.length > 0 || hasDrafts,
        };
    }, [attachedFiles.length, composerText, hasDrafts, composerRef]);


    return {
        getCurrentInputSnapshot, pendingFirstSend,
        composerQueuedMessages, hasQueuedMessages, hasContent, canAbort, canSend,
    };
}
