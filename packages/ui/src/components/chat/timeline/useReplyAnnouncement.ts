import React from 'react';
import { useI18n } from '@/lib/i18n';
import type { ChatMessageEntry } from '../lib/turns/types';

const PREVIEW_LIMIT = 160;

export function extractReplyPreview(
    messages: readonly ChatMessageEntry[],
    messageId: string,
): string | null {
    const entry = messages.find((item) => item.info.id === messageId);
    if (!entry || entry.info.role !== 'assistant') return null;
    const text = entry.parts
        .flatMap((part) => (part.type === 'text' ? [part.text] : []))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!text) return null;
    return text.length > PREVIEW_LIMIT ? `${text.slice(0, PREVIEW_LIMIT)}...` : text;
}

type AnnouncementState = {
    sessionKey: string;
    activeStreamingMessageId: string | null;
    announcement: string;
};

export function useReplyAnnouncement(
    sessionKey: string,
    messages: readonly ChatMessageEntry[],
    activeStreamingMessageId: string | null,
): string {
    const { t } = useI18n();
    const [state, setState] = React.useState<AnnouncementState>({
        sessionKey,
        activeStreamingMessageId,
        announcement: '',
    });

    if (state.sessionKey !== sessionKey) {
        setState({ sessionKey, activeStreamingMessageId, announcement: '' });
    } else if (state.activeStreamingMessageId !== activeStreamingMessageId) {
        const finishedId = state.activeStreamingMessageId;
        let nextAnnouncement = state.announcement;
        if (finishedId !== null) {
            const preview = extractReplyPreview(messages, finishedId);
            nextAnnouncement = preview
                ? t('chat.accessibility.assistantRepliedWithPreview', { preview })
                : t('chat.accessibility.assistantReplied');
        }
        setState({
            sessionKey,
            activeStreamingMessageId,
            announcement: nextAnnouncement,
        });
    }

    return state.sessionKey === sessionKey ? state.announcement : '';
}
