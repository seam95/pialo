
import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { ReasoningTimelineBlock } from './parts/ReasoningPart';
import ToolPart from './parts/ToolPart';
import { QuietAction } from './parts/ToolResultParts';
import { getLastOutputLine } from './parts/toolOutput';
import { PIALO_TOOLS } from '@/lib/pi/tools';
import { readSubagentRun, type SubagentRun } from '@/lib/chat/subagent-run';
import { readDispatchedSessionResult, type DispatchedSessionResult } from '@/lib/chat/dispatched-session';
import { readSessionNotice } from '@/lib/chat/session-notices';
import { SessionNoticeBlock } from './SessionNoticeBlock';
import { openSessionLink } from '@/lib/router/openSessionFromRoute';
import type { IconName } from '@/components/icon/icons';
import { useUIStore } from '@/stores/useUIStore';
import { useSession } from '@/sync/sync-context';
import { HoverTooltip } from '@/components/ui/row-tooltip';
import { useI18n } from '@/lib/i18n';
import type { Message, ToolPart as ToolPartType } from '@/lib/pi/model';
import { cn } from '@/lib/utils';

const NoticeRow: React.FC<{ children: React.ReactNode; spacingClassName?: string }> = ({ children, spacingClassName = 'pb-2' }) => (
    <div className={cn('w-full', spacingClassName)}>
        <div className="chat-message-column">{children}</div>
    </div>
);

const CompactionNotice: React.FC<{ message: Extract<Message, { role: 'compaction' }> }> = ({ message }) => {
    const { t } = useI18n();
    const running = message.status === 'running';
    const failed = message.status === 'failed';
    const summary = message.summary.trim();
    const model = message.status === 'completed' && message.model
        ? `${message.model.providerID}/${message.model.id}`
        : undefined;
    const title = (
        <>
            {running ? t('chat.compaction.running') : failed ? t('chat.compaction.failed') : t('chat.compaction.completed')}
            {model ? <bdi className="font-normal break-all" style={{ color: 'var(--tools-description)' }} title={model}> · {model}</bdi> : null}
        </>
    );

    return (
        <NoticeRow spacingClassName="pt-1">
            <ReasoningTimelineBlock
                text={summary}
                blockId={message.id}
                isStreaming={running}
                presentation={{
                    icon: failed ? 'error-warning' : 'scissors',
                    iconClassName: failed ? 'text-[var(--status-error)]' : undefined,
                    title,
                    expandLabel: t('chat.compaction.showSummary'),
                    collapseLabel: t('chat.compaction.hideSummary'),
                    markdownVariant: 'assistant',
                    maxHeightClassName: 'max-h-[60vh]',
                }}
            />
            {!running && !summary ? (
                <div className="flex min-h-8 items-center gap-1.5 py-1 typography-meta" style={{ color: 'var(--tools-description)' }}>
                    <Icon
                        name={failed ? 'error-warning' : 'scissors'}
                        className={cn('h-3.5 w-3.5 shrink-0', failed && 'text-[var(--status-error)]')}
                        style={failed ? undefined : { color: 'var(--tools-icon)' }}
                    />
                    <span>{title}</span>
                </div>
            ) : null}
            {message.error ? (
                <div className="ps-6 typography-meta text-[var(--status-error)] break-words">{message.error.message}</div>
            ) : null}
        </NoticeRow>
    );
};

type ShellRow = { part: ToolPartType; failureReason?: string };

const toShellRow = (message: Extract<Message, { role: 'shell' }>): ShellRow => {
    const input = { command: message.command };
    const start = message.time.created;
    const end = message.time.completed ?? start;
    const output = message.output?.output ?? '';
    const failed = message.status === 'killed'
        || message.status === 'timeout'
        || message.signal !== undefined
        || (message.exit !== undefined && message.exit !== 0);
    const base = {
        id: `${message.id}:shell`,
        sessionID: message.sessionID,
        messageID: message.id,
        type: 'tool' as const,
        callID: message.shellID,
        tool: PIALO_TOOLS.shell,
    };
    if (message.status === 'running') {
        return { part: { ...base, state: { status: 'running', input, metadata: { output }, time: { start } } } };
    }
    if (failed) {
        const detail = message.signal ?? message.exit;
        const reason = detail !== undefined ? `${message.status} (${detail})` : message.status;
        const lastLineIsReason = message.status === 'exited'
            && message.signal === undefined
            && message.output?.truncated !== true;
        const stopped = message.status === 'killed';
        const state: Extract<ToolPartType['state'], { status: 'error' }> = {
            status: 'error', input, error: reason, output, time: { start, end },
        };
        if (stopped) state.errorSource = 'local';
        return {
            part: { ...base, state },
            failureReason: (lastLineIsReason ? getLastOutputLine(output) : undefined) ?? reason,
        };
    }
    return { part: { ...base, state: { status: 'completed', input, output, time: { start, end } } } };
};

const ShellNotice: React.FC<{ message: Extract<Message, { role: 'shell' }>; isFirstRow: boolean }> = ({ message, isFirstRow }) => {
    const isMobile = useUIStore((state) => state.isMobile);
    const [expanded, setExpanded] = React.useState(false);
    const { part, failureReason } = React.useMemo(() => toShellRow(message), [message]);
    const toggle = React.useCallback(() => setExpanded((value) => !value), []);

    return (
        <NoticeRow spacingClassName={cn('pb-2', isFirstRow && (isMobile ? 'pt-2' : 'pt-4'))}>
            <ToolPart part={part} isExpanded={expanded} onToggle={toggle} isMobile={isMobile} failureReason={failureReason} />
        </NoticeRow>
    );
};

type SyntheticMessage = Extract<Message, { role: 'synthetic' }>;

const toSubagentToolPart = (message: SyntheticMessage, run: SubagentRun, startedAt: number): ToolPartType => {
    const input = { agent: run.agent ?? 'subagent', description: run.description ?? '' };
    const metadata = { sessionID: run.childSessionID };
    const end = message.time.created;
    const base = {
        id: `${message.id}:subagent`,
        sessionID: message.sessionID,
        messageID: message.id,
        type: 'tool' as const,
        callID: run.childSessionID,
        tool: PIALO_TOOLS.subagent,
    };
    switch (run.state) {
        case 'running':
            return { ...base, state: { status: 'running', input, metadata, time: { start: startedAt } } };
        case 'completed':
            return { ...base, state: { status: 'completed', input, metadata, output: run.output, time: { start: startedAt, end } } };
        case 'error':
        case 'cancelled':
            return { ...base, state: { status: 'error', input, metadata, error: run.output, time: { start: startedAt, end } } };
    }
};



const SubagentRunNotice: React.FC<{ message: SyntheticMessage; run: SubagentRun }> = ({ message, run }) => {
    const isMobile = useUIStore((state) => state.isMobile);
    const [expanded, setExpanded] = React.useState(false);
    const child = useSession(run.childSessionID);
    const startedAt = child?.time.created ?? message.time.created;
    const part = React.useMemo(() => toSubagentToolPart(message, run, startedAt), [message, run, startedAt]);
    const toggle = React.useCallback(() => setExpanded((value) => !value), []);

    return (
        <NoticeRow>
            <div className="group/subagent-run">
                <ToolPart part={part} isExpanded={expanded} onToggle={toggle} isMobile={isMobile} />
            </div>
        </NoticeRow>
    );
};

const dispatchedSessionTitle = (
    result: DispatchedSessionResult,
    t: ReturnType<typeof useI18n>['t'],
): string => {
    const title = result.title?.trim();
    switch (result.state) {
        case 'completed':
            return title ? t('chat.dispatchedSession.completed', { title }) : t('chat.dispatchedSession.completedUntitled');
        case 'error':
            return title ? t('chat.dispatchedSession.failed', { title }) : t('chat.dispatchedSession.failedUntitled');
        case 'cancelled':
            return title ? t('chat.dispatchedSession.cancelled', { title }) : t('chat.dispatchedSession.cancelledUntitled');
    }
};

const DISPATCHED_SESSION_ICONS: Record<DispatchedSessionResult['state'], IconName> = {
    completed: 'chat-ai-3',
    error: 'error-warning',
    cancelled: 'close-circle',
};

const DispatchedSessionNotice: React.FC<{ message: SyntheticMessage; result: DispatchedSessionResult }> = ({ message, result }) => {
    const { t } = useI18n();
    const handleOpen = React.useCallback(() => {
        void openSessionLink(result.sessionID, null);
    }, [result.sessionID]);

    return (
        <NoticeRow>
            <ReasoningTimelineBlock
                text={result.output}
                blockId={message.id}
                presentation={{
                    icon: DISPATCHED_SESSION_ICONS[result.state],
                    iconClassName: result.state === 'error' ? 'text-[var(--status-error)]' : undefined,
                    title: dispatchedSessionTitle(result, t),
                    expandLabel: t('chat.dispatchedSession.showAnswer'),
                    collapseLabel: t('chat.dispatchedSession.hideAnswer'),
                    markdownVariant: 'assistant',
                    maxHeightClassName: 'max-h-[60vh]',
                }}
                actions={(
                    <HoverTooltip label={t('contextTooltips.chat.dispatchedOpen')}>
                        <QuietAction icon="external-link" label={t('chat.dispatchedSession.open')} onClick={handleOpen} />
                    </HoverTooltip>
                )}
            />
        </NoticeRow>
    );
};

const SubagentNotice: React.FC<{ message: SyntheticMessage }> = ({ message }) => {
    const run = React.useMemo(() => readSubagentRun(message), [message]);
    const dispatched = React.useMemo(() => (run ? undefined : readDispatchedSessionResult(message)), [message, run]);
    if (run) return <SubagentRunNotice message={message} run={run} />;
    return dispatched ? <DispatchedSessionNotice message={message} result={dispatched} /> : null;
};

export const TimelineNotice: React.FC<{ message: Message; isFirstRow?: boolean }> = ({ message, isFirstRow = false }) => {
    const notice = readSessionNotice(message);
    if (notice) {
        return (
            <NoticeRow>
                <SessionNoticeBlock notice={notice} blockId={`notice:${message.id}`} sessionId={message.sessionID} />
            </NoticeRow>
        );
    }
    switch (message.role) {
        case 'synthetic':
            return <SubagentNotice message={message} />;
        case 'compaction':
            return <CompactionNotice message={message} />;
        case 'shell':
            return <ShellNotice message={message} isFirstRow={isFirstRow} />;
        default:
            return null;
    }
};
