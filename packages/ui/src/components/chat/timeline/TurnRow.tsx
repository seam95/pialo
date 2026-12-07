import React from 'react';

import TurnItem from '../components/TurnItem';
import { TurnFold } from '../components/LiveTurnActivity';
import { currentTurnWorkStep } from '../lib/turns/currentWorkDetail';
import { foldedDividerKey, getFoldedReplyGroups } from '../lib/turns/foldedReplyDividers';
import { formatLiveActivityLabels } from '../components/activitySummaryLabel';
import { ActivityScrollBox } from '../components/ActivityScrollBox';
import { FoldedActivityDivider } from '../components/FoldedActivityDivider';
import { FoldedActivityGroupBody } from '../components/FoldedActivityGroupBody';
import { DiffCount } from '@/components/ui/diff-count';
import { MessageFoldedDividersContext } from '../message/messageFoldedDividersContext';
import { MessageTurnCollapsedContext } from '../message/messageTurnCollapsedContext';
import { MessageReplyOnlyContext } from '../message/messageReplyOnlyContext';
import { MessageSliceContext } from '../message/messageSliceContext';
import { TurnChangedFilesCard } from '../message/body/TurnChangedFilesCard';
import { useChatTranscriptDirectory } from '../chatColumnSession';
import { useChatSurfaceMode } from '../useChatSurfaceMode';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { SyncRuntimeContext } from '@/sync/sync-runtime-context';
import { useI18n } from '@/lib/i18n';
import { useUIStore } from '@/stores/useUIStore';
import { cn } from '@/lib/utils';
import type { TurnChangedFile } from '../lib/turns/types';
import type { RenderRow, ToggleTurnActivity, TurnEntry } from './types';
import { useTurnMessageRenderer, type TurnRendererInput } from './useTurnMessageRenderer';
import { isSameTurnMessageRow, turnMessageState } from './turnMessageRows';

const SyncEffectiveChangedFilesCard = ({ files }: { files: TurnChangedFile[] }) => {
    const effectiveDirectory = useEffectiveDirectory();
    return <TurnChangedFilesCard files={files} directory={effectiveDirectory} />;
};

const TurnChangedFilesRow = React.memo(({ files }: { files: TurnChangedFile[] }) => {
    const chatSurfaceMode = useChatSurfaceMode();
    const transcriptDirectory = useChatTranscriptDirectory();
    const hasSyncRuntime = React.useContext(SyncRuntimeContext) !== null;
    if (chatSurfaceMode === 'peek') return null;
    return (
        <div className="chat-message-column mt-2 mb-1">
            {transcriptDirectory || !hasSyncRuntime ? (
                <TurnChangedFilesCard files={files} directory={transcriptDirectory ?? undefined} />
            ) : (
                <SyncEffectiveChangedFilesCard files={files} />
            )}
        </div>
    );
});
TurnChangedFilesRow.displayName = 'TurnChangedFilesRow';

type TurnRowProps = Omit<TurnRendererInput, 'turn' | 'isLastTurn' | 'nextEntryFirstMessage'> & {
    row: Exclude<RenderRow, { kind: 'ungrouped' }>;
    entry: TurnEntry;
    onToggleTurnActivity: ToggleTurnActivity;
};

const TurnRowView = ({
    row,
    entry,
    onToggleTurnActivity,
    ...rendererInput
}: TurnRowProps) => {
    const { turn } = entry;
    const { t } = useI18n();
    const showReasoningTraces = useUIStore((state) => state.showReasoningTraces);
    const renderMessage = useTurnMessageRenderer({
        ...rendererInput,
        turn,
        isLastTurn: entry.isLastTurn,
        nextEntryFirstMessage: entry.nextEntryFirstMessage,
    });
    const isActivityExpanded = row.activityExpanded;
    const hasProcessBlockBottomGap = row.kind === 'turn-message'
        && row.replyOnly
        && !row.final
        && !row.slice?.to
        && !row.gapBelow;
    const runningDetail = row.kind === 'turn-activity-group' && row.runningDetail === true;
    const showsCurrentDetail = runningDetail || row.kind === 'turn-live-activity';
    const currentStep = showsCurrentDetail ? currentTurnWorkStep(turn, showReasoningTraces, t) : undefined;
    const currentDetail = currentStep?.detail;
    const isThinking = runningDetail && row.kind === 'turn-activity-group' && row.group.messages.some((message) => (
        message.parts.some((part) => part.type === 'reasoning' && part.time?.end === undefined)
    ));
    const handleToggleActivity = React.useCallback(() => {
        onToggleTurnActivity(turn.turnId, row.activityExpanded);
    }, [onToggleTurnActivity, row.activityExpanded, turn.turnId]);
    const rowFoldedDividers = row.kind === 'turn-message' ? row.foldedDividers : null;
    const foldedDividersContext = React.useMemo(
        () => (rowFoldedDividers ? { dividers: rowFoldedDividers, turnOpen: isActivityExpanded } : null),
        [isActivityExpanded, rowFoldedDividers],
    );

    if (row.kind === 'turn-head') {
        return <TurnItem turn={turn} gapBelow={row.gapBelow} renderMessage={renderMessage} />;
    }

    let content: React.ReactNode = null;
    if (row.kind === 'turn-fold') {
        content = (
            <TurnFold turn={turn} settled={row.settled} expanded={isActivityExpanded}
                finalMessageId={row.finalMessageId} onToggle={handleToggleActivity} />
        );
    } else if (row.kind === 'turn-activity-group') {
        content = (
            <div className="chat-message-column">
                <FoldedActivityDivider
                    group={row.group}
                    currentDetail={currentDetail}
                    currentStepKey={currentStep?.key}
                    isLive={runningDetail}
                    isThinking={isThinking}
                />
            </div>
        );
    } else if (row.kind === 'turn-live-activity') {
        const liveGroups = getFoldedReplyGroups(turn, showReasoningTraces);
        const expectedAnchor = liveGroups.lastVisibleContent
            ? foldedDividerKey(liveGroups.lastVisibleContent.messageId, liveGroups.lastVisibleContent.partId)
            : 'leading';
        const liveGroup = (row.position === 'leading'
            ? (liveGroups.lastVisibleContent === null ? liveGroups.leading : undefined)
            : (expectedAnchor === row.anchorKey ? liveGroups.trailing : undefined)) ?? row.group;
        const stepCount = liveGroup.messages.reduce((total, message) => total + message.parts.length, 0);
        const { fileLabel } = formatLiveActivityLabels(liveGroup.summary, t);
        const progressLabel = currentDetail ?? (stepCount === 1
            ? t('chat.liveActivity.runningStepCountSingle', { count: stepCount })
            : t('chat.liveActivity.runningStepCountPlural', { count: stepCount }));
        const progressKey = currentStep?.key ?? `count:${stepCount}`;
        const headerSummary = (
            <>
                <span>{t('chat.liveActivity.working')}</span>
                <span aria-hidden="true">·</span>
                <span key={progressKey} className={cn('tr-step-enter inline-block', currentDetail && 'truncate')}>{progressLabel}</span>
                {fileLabel ? (
                    <>
                        <span aria-hidden="true">·</span>
                        <span className="truncate text-foreground">{fileLabel}</span>
                        {liveGroup.summary.hasCompleteDiff && (liveGroup.summary.additions > 0 || liveGroup.summary.deletions > 0) ? (
                            <DiffCount added={liveGroup.summary.additions} removed={liveGroup.summary.deletions} />
                        ) : null}
                    </>
                ) : null}
            </>
        );
        content = (
            <div className="chat-message-column">
                <ActivityScrollBox autoFollow stepCount={stepCount} headerSummary={headerSummary}>
                    <FoldedActivityGroupBody
                        messages={liveGroup.messages}
                        activeStreamingMessageId={rendererInput.activeStreamingMessageId}
                        activeStreamingPhase={rendererInput.activeStreamingPhase}
                    />
                </ActivityScrollBox>
            </div>
        );
    } else if (row.kind === 'turn-changed-files') {
        content = <TurnChangedFilesRow files={row.files} />;
    } else {
        const message = turnMessageState(turn, rendererInput.activeStreamingMessageId).assistantById.get(row.messageId);
        if (message) {
            content = (
                <MessageFoldedDividersContext.Provider value={foldedDividersContext}>
                    <MessageTurnCollapsedContext.Provider value={row.turnCollapsed}>
                        <MessageReplyOnlyContext.Provider value={row.replyOnly}>
                            <MessageSliceContext.Provider value={row.slice}>
                                {renderMessage(message)}
                            </MessageSliceContext.Provider>
                        </MessageReplyOnlyContext.Provider>
                    </MessageTurnCollapsedContext.Provider>
                </MessageFoldedDividersContext.Provider>
            );
        }
    }

    return (
        <div
            className={cn('relative w-full', (row.gapBelow || hasProcessBlockBottomGap) && 'pb-2')}
            data-turn-row={turn.turnId}
        >
            {content}
        </div>
    );
};

export const TurnRow = React.memo(TurnRowView, (prev, next) => (
    prev.row === next.row
    && prev.onToggleTurnActivity === next.onToggleTurnActivity
    && prev.scrollToBottom === next.scrollToBottom
    && prev.sessionIsWorking === next.sessionIsWorking
    && prev.shouldAnimateUserMessage === next.shouldAnimateUserMessage
    && prev.onUserAnimationConsumed === next.onUserAnimationConsumed
    && prev.activeStreamingMessageId === next.activeStreamingMessageId
    && prev.activeStreamingPhase === next.activeStreamingPhase
    && (prev.entry === next.entry || isSameTurnMessageRow(prev, next))
));

TurnRow.displayName = 'TurnRow';
