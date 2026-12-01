import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { DiffCount } from '@/components/ui/diff-count';
import { useI18n } from '@/lib/i18n';
import { isStoppedAssistantMessage } from '@/lib/messages/assistantError';
import { summarizeLiveActivity } from '../lib/turns/liveActivitySummary';
import type { TurnRecord } from '../lib/turns/types';
import { dispatchRowExpand } from '../lib/scroll/timelineScrollIntent';
import { formatLiveActivityLabels } from './activitySummaryLabel';

interface TurnFoldProps {
    turn: TurnRecord;
    settled: boolean;
    expanded: boolean;
    finalMessageId: string | undefined;
    onToggle: () => void;
}

export function TurnFold({ turn, expanded, finalMessageId, onToggle }: TurnFoldProps) {
    const { t } = useI18n();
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
    const baseLabel = stopped ? `${workedLabel} · ${t('chat.toolPart.background.stoppedLabel')}` : workedLabel;

    const summary = React.useMemo(
        () => (expanded ? null : summarizeLiveActivity(turn.assistantMessages, { excludeFinalMessageId: finalMessageId })),
        [expanded, finalMessageId, turn.assistantMessages],
    );
    const { fileLabel, details } = React.useMemo(
        () => (summary ? formatLiveActivityLabels(summary, t) : { fileLabel: null, details: '' }),
        [summary, t],
    );

    const accessibleLabel = !expanded && (fileLabel || details)
        ? [baseLabel, fileLabel, details].filter(Boolean).join(' · ')
        : baseLabel;

    const handleToggle = React.useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
        if (!expanded) dispatchRowExpand(event.currentTarget);
        onToggle();
    }, [expanded, onToggle]);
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
