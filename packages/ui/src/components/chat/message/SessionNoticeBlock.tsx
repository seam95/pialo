
import React from 'react';

import { useI18n } from '@/lib/i18n';
import type { SessionNotice } from '@/lib/chat/session-notices';
import { ReasoningTimelineBlock } from './parts/ReasoningPart';

const folderName = (path: string): string => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path;

const useNoticeTitle = (notice: SessionNotice): string => {
    const { t } = useI18n();
    switch (notice.kind) {
        case 'plugin':
            return notice.label;
        case 'restart':
            return t('chat.sessionNotice.restart');
        case 'command-failed':
            return t('chat.sessionNotice.commandFailed', { command: notice.command });
        case 'moved':
            return notice.folder
                ? t('chat.sessionNotice.moved', { folder: folderName(notice.folder) })
                : t('chat.sessionNotice.movedUnknown');
        case 'subagent-completion':
            if (notice.count > 1) {
                if (notice.status === 'failed') return t('chat.sessionNotice.subagent.batchFailed', { count: notice.count });
                if (notice.status === 'stopped') return t('chat.sessionNotice.subagent.batchStopped', { count: notice.count });
                return t('chat.sessionNotice.subagent.batchCompleted', { count: notice.count });
            }
            if (notice.status === 'failed') {
                return notice.name
                    ? t('chat.sessionNotice.subagent.failed', { name: notice.name })
                    : t('chat.sessionNotice.subagent.failedUnnamed');
            }
            if (notice.status === 'stopped') {
                return notice.name
                    ? t('chat.sessionNotice.subagent.stopped', { name: notice.name })
                    : t('chat.sessionNotice.subagent.stoppedUnnamed');
            }
            return notice.name
                ? t('chat.sessionNotice.subagent.completed', { name: notice.name })
                : t('chat.sessionNotice.subagent.completedUnnamed');
        case 'side-sessions-event':
            return notice.waiting
                ? t('chat.sessionNotice.sideSessions.waiting')
                : t('chat.sessionNotice.sideSessions.updated');
        case 'background-command-completion':
            if (notice.status === 'failed') {
                return notice.commandId
                    ? t('chat.sessionNotice.backgroundCommand.failed', { commandId: notice.commandId })
                    : t('chat.sessionNotice.backgroundCommand.failedUnnamed');
            }
            if (notice.status === 'stopped') {
                return notice.commandId
                    ? t('chat.sessionNotice.backgroundCommand.stopped', { commandId: notice.commandId })
                    : t('chat.sessionNotice.backgroundCommand.stoppedUnnamed');
            }
            return notice.commandId
                ? t('chat.sessionNotice.backgroundCommand.completed', { commandId: notice.commandId })
                : t('chat.sessionNotice.backgroundCommand.completedUnnamed');
    }
};

const noticeVisual = (notice: SessionNotice) => {
    switch (notice.kind) {
        case 'command-failed':
            return { icon: 'error-warning' as const, failed: true };
        case 'subagent-completion':
            if (notice.status === 'failed') return { icon: 'error-warning' as const, failed: true };
            if (notice.status === 'stopped') return { icon: 'close-circle' as const, failed: false };
            return { icon: 'robot-2' as const, failed: false };
        case 'side-sessions-event':
            return { icon: 'chat-ai-3' as const, failed: false };
        case 'background-command-completion':
            if (notice.status === 'failed') return { icon: 'error-warning' as const, failed: true };
            if (notice.status === 'stopped') return { icon: 'close-circle' as const, failed: false };
            return { icon: 'terminal-box' as const, failed: false };
        default:
            return { icon: 'information' as const, failed: false };
    }
};

const FoldedNotice: React.FC<{ notice: SessionNotice; blockId: string }> = ({ notice, blockId }) => {
    const { t } = useI18n();
    const title = useNoticeTitle(notice);
    const { icon, failed } = noticeVisual(notice);
    return (
        <ReasoningTimelineBlock
            text={notice.text}
            blockId={blockId}
            presentation={{
                icon,
                iconClassName: failed ? 'text-[var(--status-error)]' : undefined,
                title,
                expandLabel: t('chat.sessionNotice.showDetails'),
                collapseLabel: t('chat.sessionNotice.hideDetails'),
                markdownVariant: 'assistant',
                maxHeightClassName: 'max-h-[60vh]',
            }}
        />
    );
};

export const SessionNoticeBlock: React.FC<{ notice: SessionNotice; blockId: string }> = ({ notice, blockId }) => (
    <FoldedNotice notice={notice} blockId={blockId} />
);
