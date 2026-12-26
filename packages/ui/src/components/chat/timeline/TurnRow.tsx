import React from 'react';

import TurnItem from '../components/TurnItem';
import { TurnFold } from '../components/LiveTurnActivity';
import { currentTurnWorkStep } from '../lib/turns/currentWorkDetail';
import { ActivityGroupLine } from '../components/ActivityGroupLine';
import { FoldedActivityDivider } from '../components/FoldedActivityDivider';
import { groupMembersToMessages } from '../lib/turns/activityGroups';
import { groupExpansionKey, groupPreviewAllKey } from '../lib/turns/timelineRows';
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
import type { Message, Part } from '@/lib/pi/model';
import type { TurnChangedFile } from '../lib/turns/types';
import type { RenderRow, ToggleTurnActivity, TurnEntry } from './types';
import { useTurnMessageRenderer, type TurnRendererInput } from './useTurnMessageRenderer';
import { isSameTurnMessageRow, turnMessageState } from './turnMessageRows';

const SyncEffectiveChangedFilesCard = ({ files, turnId }: { files: TurnChangedFile[]; turnId: string }) => {
    const effectiveDirectory = useEffectiveDirectory();
    return <TurnChangedFilesCard files={files} directory={effectiveDirectory} turnId={turnId} />;
};

const resolveLiveGroupMessages = (
    row: Extract<RenderRow, { kind: 'turn-group' }>,
    entry: TurnEntry,
) => {
    if (entry === row.entry) return row.groupMessages;
    const infoById = new Map<string, Message>();
    const partByKey = new Map<string, Part>();
    for (const message of entry.turn.assistantMessages) {
        infoById.set(message.info.id, message.info);
        for (const part of message.parts) {
            partByKey.set(`${message.info.id}:${part.id}`, part);
        }
    }
    let changed = false;
    const members = row.members.map((member) => {
        const livePart = partByKey.get(`${member.messageId}:${member.part.id}`);
        if (!livePart || livePart === member.part) return member;
        changed = true;
        return { ...member, part: livePart };
    });
    if (!changed) return row.groupMessages;
    return groupMembersToMessages(members, infoById);
};

const TurnChangedFilesRow = React.memo(({ files, turnId }: { files: TurnChangedFile[]; turnId: string }) => {
    const chatSurfaceMode = useChatSurfaceMode();
    const transcriptDirectory = useChatTranscriptDirectory();
    const hasSyncRuntime = React.useContext(SyncRuntimeContext) !== null;
    if (chatSurfaceMode === 'peek') return null;
    return (
        <div className="chat-message-column mt-2 mb-1">
            {transcriptDirectory || !hasSyncRuntime ? (
                <TurnChangedFilesCard files={files} directory={transcriptDirectory ?? undefined} turnId={turnId} />
            ) : (
                <SyncEffectiveChangedFilesCard files={files} turnId={turnId} />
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
    const currentStep = runningDetail ? currentTurnWorkStep(turn, showReasoningTraces, t) : undefined;
    const currentDetail = currentStep?.detail;
    const isThinking = runningDetail && row.kind === 'turn-activity-group' && row.group.messages.some((message) => (
        message.parts.some((part) => part.type === 'reasoning' && part.time?.end === undefined)
    ));
    const handleToggleActivity = React.useCallback((options?: { deep?: boolean }) => {
        onToggleTurnActivity(turn.turnId, row.activityExpanded, options);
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
            <TurnFold
                turn={turn}
                settled={row.settled}
                expanded={isActivityExpanded}
                finalMessageId={row.finalMessageId}
                hiddenItems={row.hiddenItems}
                variant={row.activityState !== undefined ? 'standard' : 'default'}
                onToggle={handleToggleActivity}
            />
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
    } else if (row.kind === 'turn-group') {
        const isOpen = row.view !== 'closed';
        const isAll = row.view === 'all';
        const groupMessages = resolveLiveGroupMessages(row, entry);
        content = (
            <div className="chat-message-column">
                <ActivityGroupLine
                    groupKey={row.groupKey}
                    groupMessages={groupMessages}
                    view={row.view}
                    earlierSteps={row.earlierSteps}
                    stepCount={row.stepCount}
                    isLiveGroup={row.isLiveGroup}
                    onToggleGroup={() => onToggleTurnActivity(groupExpansionKey(turn.turnId, row.groupKey), isOpen)}
                    onTogglePreview={() => onToggleTurnActivity(groupPreviewAllKey(turn.turnId, row.groupKey), isAll)}
                />
            </div>
        );
    } else if (row.kind === 'turn-changed-files') {
        content = <TurnChangedFilesRow files={row.files} turnId={turn.turnId} />;
    } else {
        const message = turnMessageState(turn, rendererInput.activeStreamingMessageId).assistantById.get(row.messageId);
        if (message) {
            const inner = (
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
            content = row.groupKey ? (
                <div className="chat-message-column">
                    <div
                        data-standard-group-step="true"
                        className="relative ms-2 ps-4 before:pointer-events-none before:absolute before:inset-y-0 before:inset-s-[-1px] before:border-s before:border-edge-muted"
                    >
                        {inner}
                    </div>
                </div>
            ) : inner;
        }
    }

    return (
        <div
            className={cn(
                'relative w-full',
                (row.gapBelow || hasProcessBlockBottomGap || (row.kind === 'turn-message' && row.lastInGroup)) && 'pb-2',
            )}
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
