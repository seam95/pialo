
import React from 'react';

import { useI18n } from '@/lib/i18n';
import type { SessionNotice } from '@/lib/chat/session-notices';
import { ReasoningTimelineBlock } from './parts/ReasoningPart';

const folderName = (path: string): string => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path;

const SUBAGENT_BATCH_KEYS = {
    completed: 'chat.sessionNotice.subagent.batchCompleted',
    failed: 'chat.sessionNotice.subagent.batchFailed',
    stopped: 'chat.sessionNotice.subagent.batchStopped',
} as const;

const SUBAGENT_SINGLE_KEYS = {
    completed: {
        named: 'chat.sessionNotice.subagent.completed',
        unnamed: 'chat.sessionNotice.subagent.completedUnnamed',
    },
    failed: {
        named: 'chat.sessionNotice.subagent.failed',
        unnamed: 'chat.sessionNotice.subagent.failedUnnamed',
    },
    stopped: {
        named: 'chat.sessionNotice.subagent.stopped',
        unnamed: 'chat.sessionNotice.subagent.stoppedUnnamed',
    },
} as const;

const BACKGROUND_COMMAND_KEYS = {
    exited: {
        named: 'chat.sessionNotice.backgroundCommand.completed',
        unnamed: 'chat.sessionNotice.backgroundCommand.completedUnnamed',
    },
    failed: {
        named: 'chat.sessionNotice.backgroundCommand.failed',
        unnamed: 'chat.sessionNotice.backgroundCommand.failedUnnamed',
    },
    stopped: {
        named: 'chat.sessionNotice.backgroundCommand.stopped',
        unnamed: 'chat.sessionNotice.backgroundCommand.stoppedUnnamed',
    },
} as const;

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
        case 'subagent-completion': {
            if (notice.count > 1) return t(SUBAGENT_BATCH_KEYS[notice.status], { count: notice.count });
            const keys = SUBAGENT_SINGLE_KEYS[notice.status];
            return notice.name ? t(keys.named, { name: notice.name }) : t(keys.unnamed);
        }
        case 'side-sessions-event':
            return notice.waiting
                ? t('chat.sessionNotice.sideSessions.waiting')
                : t('chat.sessionNotice.sideSessions.updated');
        case 'background-command-completion': {
            const keys = BACKGROUND_COMMAND_KEYS[notice.status];
            return notice.commandId ? t(keys.named, { commandId: notice.commandId }) : t(keys.unnamed);
        }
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
            text={notice.text.trim() || title}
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
