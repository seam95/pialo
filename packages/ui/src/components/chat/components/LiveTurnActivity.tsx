import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { DiffCount } from '@/components/ui/diff-count';
import { useWaitingBlink } from '@/hooks/useDurationTicker';
import { useI18n } from '@/lib/i18n';
import { isStoppedAssistantMessage } from '@/lib/messages/assistantError';
import { cn } from '@/lib/utils';
import { summarizeLiveActivity } from '../lib/turns/liveActivitySummary';
import type { TurnRecord } from '../lib/turns/types';
import { dispatchRowExpand } from '../lib/scroll/timelineScrollIntent';
import { formatLiveActivityLabels } from './activitySummaryLabel';

interface TurnFoldProps {
    turn: TurnRecord;
    settled: boolean;
    expanded: boolean;
    finalMessageId: string | undefined;
    hiddenItems?: number;
    variant?: 'default' | 'standard';
    onToggle: (options?: { deep?: boolean }) => void;
}

export function TurnFold({
    turn,
    settled,
    expanded,
    finalMessageId,
    hiddenItems = 0,
    variant = 'default',
    onToggle,
}: TurnFoldProps) {
    const { t } = useI18n();
    const isStandard = variant === 'standard';
    const waitingBlink = useWaitingBlink(isStandard && !settled);
    const [settleState, setSettleState] = React.useState({
        turnId: turn.turnId,
        settled,
        generation: 0,
    });
    let settleGeneration = settleState.turnId === turn.turnId ? settleState.generation : 0;
    if (settleState.turnId !== turn.turnId || settleState.settled !== settled) {
        const nextGeneration = isStandard
            && settleState.turnId === turn.turnId
            && !settleState.settled
            && settled
            && hiddenItems > 0
            && !expanded
            ? settleState.generation + 1
            : (settleState.turnId === turn.turnId ? settleState.generation : 0);
        settleGeneration = nextGeneration;
        setSettleState({ turnId: turn.turnId, settled, generation: nextGeneration });
    }

    const durationMs = turn.durationMs ?? (
        turn.startedAt !== undefined && turn.completedAt !== undefined && turn.completedAt >= turn.startedAt
            ? turn.completedAt - turn.startedAt
            : 0
    );
    const totalSeconds = Math.max(0, Math.round(durationMs / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    const workedLabel = minutes > 0
        ? t('chat.liveActivity.workedFor', { minutes, seconds })
        : t('chat.liveActivity.workedForSeconds', { seconds });
    const lastAssistant = turn.assistantMessages[turn.assistantMessages.length - 1];
    const stopped = turn.outcome === 'interrupted'
        || (lastAssistant !== undefined && isStoppedAssistantMessage(lastAssistant.info));
    const baseLabel = isStandard && !settled
        ? t('chat.liveActivity.working')
        : (stopped ? `${workedLabel} · ${t('chat.toolPart.background.stoppedLabel')}` : workedLabel);

    const hiddenLabel = isStandard && !settled && hiddenItems > 0
        ? t(
            hiddenItems === 1
                ? 'chat.liveActivity.hiddenItemsSingle'
                : 'chat.liveActivity.hiddenItemsPlural',
            { count: hiddenItems },
        )
        : null;

    const showStats = isStandard ? settled : !expanded;
    const summary = React.useMemo(
        () => (showStats
            ? summarizeLiveActivity(turn.assistantMessages, {
                excludeFinalMessageId: finalMessageId,
                includePiExploration: isStandard,
            })
            : null),
        [finalMessageId, isStandard, showStats, turn.assistantMessages],
    );
    const { fileLabel, details } = React.useMemo(
        () => (summary ? formatLiveActivityLabels(summary, t) : { fileLabel: null, details: '' }),
        [summary, t],
    );

    const accessibleParts = [baseLabel, hiddenLabel];
    if (showStats) accessibleParts.push(fileLabel, details);
    const accessibleLabel = accessibleParts.filter(Boolean).join(' · ');

    const handleToggle = React.useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
        if (!expanded || event.altKey) dispatchRowExpand(event.currentTarget);
        onToggle(event.altKey ? { deep: true } : undefined);
    }, [expanded, onToggle]);

    if (isStandard) {
        const headerClass = 'group/turn-fold h-auto min-h-6 w-fit max-w-full justify-start gap-2 normal-case !px-0 py-0.5 text-[var(--tools-description)] hover:text-foreground hover:!bg-transparent active:!bg-transparent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring';
        return (
            <div
                className={cn('relative z-0 pt-1 pb-1.5', settleGeneration > 0 && 'tr-fold-reveal')}
                data-live-turn-activity={turn.turnId}
                data-summary-settle={settleGeneration > 0 ? String(settleGeneration) : undefined}
            >
                <div className="chat-message-column @container">
                    <Button
                        variant="ghost"
                        size="sm"
                        className={headerClass}
                        onClick={handleToggle}
                        aria-label={accessibleLabel}
                        aria-expanded={expanded}
                    >
                        <span className="relative inline-flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
                            {!settled ? (
                                <span
                                    className={cn(
                                        'inline-flex size-4 items-center justify-center transition-opacity',
                                        expanded
                                            ? 'opacity-0'
                                            : 'opacity-100 group-hover/turn-fold:opacity-0 group-focus-visible/turn-fold:opacity-0 [@media(hover:none)]:opacity-0',
                                    )}
                                >
                                    <span className={cn('size-1.5 rounded-full bg-[var(--status-info)]', !expanded && waitingBlink)} />
                                </span>
                            ) : (
                                <Icon
                                    name="stack"
                                    className={cn(
                                        'size-4 text-[var(--tools-icon)] transition-opacity',
                                        expanded
                                            ? 'opacity-0'
                                            : 'opacity-100 group-hover/turn-fold:opacity-0 group-focus-visible/turn-fold:opacity-0 [@media(hover:none)]:opacity-0',
                                    )}
                                />
                            )}
                            <Icon
                                name={expanded ? 'arrow-down-s' : 'arrow-right-s'}
                                className={cn(
                                    'absolute inset-0 m-auto size-3.5 text-[var(--tools-detail)] transition-opacity group-hover/turn-fold:text-foreground',
                                    expanded
                                        ? 'opacity-100'
                                        : 'opacity-0 group-hover/turn-fold:opacity-100 group-focus-visible/turn-fold:opacity-100 [@media(hover:none)]:opacity-100',
                                )}
                            />
                        </span>
                        <span className="min-w-0 truncate text-start typography-meta" title={accessibleLabel} dir="auto">
                            <span>{baseLabel}</span>
                            {hiddenLabel ? <span className="text-[var(--tools-detail)]">{' · '}{hiddenLabel}</span> : null}
                            {summary ? (
                                <>
                                    {fileLabel ? (
                                        <span className={details ? 'hidden @[560px]:inline' : 'inline'}>
                                            {' · '}
                                            <span className="text-foreground">{fileLabel}</span>
                                            {summary.hasCompleteDiff && (summary.additions > 0 || summary.deletions > 0) ? (
                                                <>
                                                    {' '}
                                                    <DiffCount added={summary.additions} removed={summary.deletions} />
                                                </>
                                            ) : null}
                                        </span>
                                    ) : null}
                                    {details ? <span className="text-[var(--tools-detail)]">{' · '}{details}</span> : null}
                                </>
                            ) : null}
                        </span>
                    </Button>
                </div>
            </div>
        );
    }

    const headerClass = 'group/turn-fold h-auto min-h-6 w-fit max-w-full justify-start gap-1.5 normal-case !px-0 py-0.5 text-[var(--tools-description)] hover:text-foreground hover:!bg-transparent active:!bg-transparent';
    return (
        <div className="relative z-0 pt-1 pb-3" data-live-turn-activity={turn.turnId}>
            <div className="chat-message-column @container">
                <div className="border-b border-edge-muted pb-2" data-turn-summary-divider="true">
                    <Button variant="ghost" size="sm" className={headerClass} onClick={handleToggle}
                        aria-label={accessibleLabel} aria-expanded={expanded}>
                        <span className="min-w-0 truncate text-start typography-meta" title={accessibleLabel} dir="auto">
                            <span>{baseLabel}</span>
                            {!expanded && summary ? (
                                <>
                                    {fileLabel ? (
                                        <span className={details ? 'hidden @[560px]:inline' : 'inline'}>
                                            {' · '}
                                            <span className="text-foreground">{fileLabel}</span>
                                            {summary.hasCompleteDiff && (summary.additions > 0 || summary.deletions > 0) ? (
                                                <>
                                                    {' '}
                                                    <DiffCount added={summary.additions} removed={summary.deletions} />
                                                </>
                                            ) : null}
                                        </span>
                                    ) : null}
                                    {details ? <span className="text-[var(--tools-detail)]">{' · '}{details}</span> : null}
                                </>
                            ) : null}
                        </span>
                        <Icon
                            name={expanded ? 'arrow-down-s' : 'arrow-right-s'}
                            className="size-3.5 shrink-0 text-[var(--tools-detail)] transition-colors group-hover/turn-fold:text-foreground"
                        />
                    </Button>
                </div>
            </div>
        </div>
    );
}
