import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import type { Conversation, Phase } from '@/lib/voice/conversation';

type KeepFocusProps = {
    onMouseDown: (event: React.MouseEvent) => void;
    onPointerDownCapture: (event: React.PointerEvent) => void;
};

function resolveConversationPhaseLabel(phase: Phase, t: ReturnType<typeof useI18n>['t']): string {
    switch (phase) {
        case 'starting': return t('voice.chat.starting');
        case 'speaking': return t('voice.chat.speaking');
        case 'reading': return t('voice.chat.reading');
        case 'working': return t('voice.chat.working');
        case 'transcribing': return t('chat.dictation.processing');
        case 'finishing': return t('voice.chat.finishing');
        case 'draftFailed': return t('voice.chat.draftFailed');
        case 'failed': return t('voice.chat.failed');
        case 'paused': return t('voice.chat.paused');
        case 'listening': return t('voice.chat.listening');
    }
}

export const ConversationOverlayHeader: React.FC<{
    conversation: Conversation;
    phase: Phase;
    detached: boolean;
    allowed: boolean;
    destination?: React.ReactNode;
    keepKeyboardFocusProps: KeepFocusProps;
}> = ({ conversation, phase, detached, allowed, destination, keepKeyboardFocusProps }) => {
    const { t } = useI18n();
    return (
        <div className="space-y-1">
            {destination}
            <div className={cn('flex min-w-0 items-center gap-2', detached ? 'typography-meta' : 'typography-ui-label')}>
                <span role="status" className="min-w-0 flex-1 truncate text-muted-foreground">
                    {resolveConversationPhaseLabel(phase, t)}
                </span>
                {phase === 'working' || phase === 'reading' ? (
                    <button
                        type="button"
                        {...keepKeyboardFocusProps}
                        className="shrink-0 text-foreground hover:text-primary"
                        onClick={() => conversation.stopAgent()}
                    >
                        {t('voice.chat.stop')}
                    </button>
                ) : allowed && !detached && conversation.canSwitch() ? (
                    <button
                        type="button"
                        {...keepKeyboardFocusProps}
                        className="shrink-0 text-foreground hover:text-primary"
                        onClick={() => conversation.switchToDictation()}
                    >
                        {t('voice.chat.dictationMode')}
                    </button>
                ) : null}
            </div>
        </div>
    );
};

export const ConversationOverlayActions: React.FC<{
    conversation: Conversation;
    phase: Phase;
    running: boolean;
    detached: boolean;
    allowed: boolean;
    isMobile: boolean;
    footerIconButtonClass: string;
    iconSizeClass: string;
    keepKeyboardFocusProps: KeepFocusProps;
}> = ({
    conversation,
    phase,
    running,
    detached,
    allowed,
    isMobile,
    footerIconButtonClass,
    iconSizeClass,
    keepKeyboardFocusProps,
}) => {
    const { t } = useI18n();
    if (phase === 'draftFailed') {
        return (
            <>
                <button
                    type="button"
                    {...keepKeyboardFocusProps}
                    aria-label={t('chat.dictation.discard')}
                    title={t('chat.dictation.discard')}
                    className={cn(footerIconButtonClass, 'text-muted-foreground hover:text-foreground', isMobile && 'size-9')}
                    onClick={conversation.discardDraft}
                >
                    <Icon name="close" className={iconSizeClass} />
                </button>
                <button
                    type="button"
                    {...keepKeyboardFocusProps}
                    aria-label={t('chat.dictation.retry')}
                    title={t('chat.dictation.retry')}
                    className={cn(footerIconButtonClass, isMobile && 'size-9')}
                    onClick={conversation.retryDraft}
                >
                    <Icon name="refresh" className={iconSizeClass} />
                </button>
                <button
                    type="button"
                    {...keepKeyboardFocusProps}
                    aria-label={t('voice.chat.end')}
                    title={t('voice.chat.end')}
                    className={cn(footerIconButtonClass, 'text-[var(--status-error-text)]', isMobile && 'size-9')}
                    onClick={conversation.end}
                >
                    <Icon name="phone-off" className={iconSizeClass} />
                </button>
            </>
        );
    }

    const toggleDisabled = !running && (detached ? !conversation.canResume() : !allowed || !conversation.canResume());
    return (
        <>
            <button
                type="button"
                {...keepKeyboardFocusProps}
                disabled={toggleDisabled}
                aria-label={running ? t('voice.chat.mute') : t('voice.chat.resume')}
                title={running ? t('voice.chat.mute') : t('voice.chat.resume')}
                className={cn(footerIconButtonClass, 'disabled:opacity-50', isMobile && 'size-9')}
                onClick={() => (running ? conversation.pause() : conversation.resume())}
            >
                <Icon name={running ? 'mic-off' : 'mic'} className={iconSizeClass} />
            </button>
            <button
                type="button"
                {...keepKeyboardFocusProps}
                aria-label={t('voice.chat.end')}
                title={t('voice.chat.end')}
                className={cn(footerIconButtonClass, 'text-[var(--status-error-text)]', isMobile && 'size-9')}
                onClick={conversation.finish}
            >
                <Icon name="phone-off" className={iconSizeClass} />
            </button>
        </>
    );
};
