import type { Message } from '@/lib/pi/model';
import { readDispatchedSessionResult } from '@/lib/chat/dispatched-session';
import { readSessionNotice } from '@/lib/chat/session-notices';
import { readSubagentRun } from '@/lib/chat/subagent-run';

const NOTICE_ROLES = new Set<Message['role']>(['compaction', 'shell']);

const SKIPPED_ROLES = new Set<Message['role']>([
    'synthetic',
    'system',
    'skill',
    'location-switched',
    'idle',
    'agent-switched',
    'model-switched',
]);

export const isTimelineNoticeRole = (role: Message['role']): boolean => NOTICE_ROLES.has(role);

export const isSkippedTimelineRole = (role: Message['role']): boolean => SKIPPED_ROLES.has(role);

export const isBackgroundReportEntry = (message: Message): boolean =>
    readSubagentRun(message) !== undefined
    || readDispatchedSessionResult(message) !== undefined;

export const isTurnOpeningNotice = (message: Message): boolean =>
    message.role === 'compaction' || isBackgroundReportEntry(message);

export const isSkippedTimelineMessage = (message: Message): boolean =>
    isSkippedTimelineRole(message.role) && !isBackgroundReportEntry(message);

export const createNoticeTurnSplitter = () => {
    let afterAnswer = false;
    let noticeIndex = -1;
    let noticeVisible = false;
    return (message: Message, index: number): number => {
        if (message.role === 'idle') {
            return -1;
        }
        if (message.role === 'assistant') {
            const splitAt = noticeIndex;
            afterAnswer = message.finish === 'stop';
            noticeIndex = -1;
            noticeVisible = false;
            return splitAt;
        }
        if (afterAnswer && isSkippedTimelineMessage(message)) {
            const visible = readSessionNotice(message) !== undefined;
            if (visible || !noticeVisible) {
                noticeIndex = index;
                noticeVisible = visible;
            }
            return -1;
        }
        afterAnswer = false;
        noticeIndex = -1;
        noticeVisible = false;
        return -1;
    };
};
