import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { DiffCount } from '@/components/ui/diff-count';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { dispatchRowExpand } from '../lib/scroll/timelineScrollIntent';
import { summarizeLiveActivity } from '../lib/turns/liveActivitySummary';
import { LIVE_GROUP_PREVIEW_STEPS, type ActivityGroupView } from '../lib/turns/timelineRows';
import type { ChatMessageEntry } from '../lib/turns/types';
import { fileBaseName, formatLiveActivityLabels, resolveActivityGroupIcon } from './activitySummaryLabel';
import { ChangedFileChip } from './ChangedFileChip';

const MAX_INLINE_FILE_CHIPS = 1;

export interface ActivityGroupLineProps {
    groupKey: string;
    groupMessages: readonly ChatMessageEntry[];
    view: ActivityGroupView;
    earlierSteps: number;
    stepCount: number;
    isLiveGroup: boolean;
    onToggleGroup: () => void;
    onTogglePreview: () => void;
}

export const ActivityGroupLine: React.FC<ActivityGroupLineProps> = ({
    groupKey,
    groupMessages,
    view,
    earlierSteps,
    stepCount,
    isLiveGroup,
    onToggleGroup,
    onTogglePreview,
}) => {
    const { t } = useI18n();
    const summary = React.useMemo(
        () => summarizeLiveActivity(groupMessages, { includePiExploration: true }),
        [groupMessages],
    );
    const isThinking = isLiveGroup && groupMessages.some((message) => (
        message.parts.some((part) => part.type === 'reasoning' && part.time?.end === undefined)
    ));
    const { fileLabel, details, accessibleLabel } = React.useMemo(
        () => formatLiveActivityLabels(summary, t, { isThinking }),
        [isThinking, summary, t],
    );
    const isOpen = view !== 'closed';
    const groupIcon = resolveActivityGroupIcon(summary);
    const showInlineChangedFiles = !isOpen && !details && summary.changedFiles.length > 0;
    const inlineFiles = showInlineChangedFiles ? summary.changedFiles.slice(0, MAX_INLINE_FILE_CHIPS) : [];
    const overflowFileCount = showInlineChangedFiles ? Math.max(0, summary.changedFiles.length - inlineFiles.length) : 0;
    const singleChangedFile = showInlineChangedFiles && summary.changedFiles.length === 1 ? summary.changedFiles[0] : undefined;
    const label = singleChangedFile
        ? `${t('chat.liveActivity.changed')} ${fileBaseName(singleChangedFile.path)}`
        : [fileLabel, details].filter(Boolean).join(' · ') || accessibleLabel;
    const showEarlierButton = (view === 'preview' && earlierSteps > 0)
        || (view === 'all' && isLiveGroup && stepCount > LIVE_GROUP_PREVIEW_STEPS);

    const handleToggleGroup = React.useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
        if (!isOpen) dispatchRowExpand(event.currentTarget);
        onToggleGroup();
    }, [isOpen, onToggleGroup]);

    const handleTogglePreview = React.useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
        if (view !== 'all') dispatchRowExpand(event.currentTarget);
        onTogglePreview();
    }, [onTogglePreview, view]);

    const leadingIcon = (
        <span className="relative inline-flex size-3.5 shrink-0 items-center justify-center" aria-hidden="true">
            <Icon
                name={groupIcon}
                className={cn(
                    'size-3.5 text-[var(--tools-icon)] transition-opacity',
                    isOpen
                        ? 'opacity-0'
                        : 'opacity-100 group-hover/fold:opacity-0 group-focus-visible/fold:opacity-0 group-has-[:focus-visible]/fold:opacity-0 [@media(hover:none)]:opacity-0',
                )}
            />
            <Icon
                name={isOpen ? 'arrow-down-s' : 'arrow-right-s'}
                className={cn(
                    'absolute inset-0 m-auto size-3 text-[var(--tools-detail)] transition-opacity group-hover/fold:text-foreground',
                    isOpen
                        ? 'opacity-100'
                        : 'opacity-0 group-hover/fold:opacity-100 group-focus-visible/fold:opacity-100 group-has-[:focus-visible]/fold:opacity-100 [@media(hover:none)]:opacity-100',
                )}
            />
        </span>
    );

    return (
        <div
            data-activity-group-line={groupKey}
            data-export-ignore="true"
            className="@container first:pt-0 pt-1.5 pb-1"
        >
            {showInlineChangedFiles ? (
                <div className="group/fold flex min-h-8 w-fit max-w-full items-center gap-1.5 py-1 typography-meta text-[var(--tools-description)] select-none">
                    <button
                        type="button"
                        data-activity-group-trigger={groupKey}
                        onClick={handleToggleGroup}
                        aria-label={label}
                        aria-expanded={isOpen}
                        title={label}
                        className="inline-flex min-w-0 shrink-0 cursor-pointer items-center gap-1.5 rounded-xs transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                        {leadingIcon}
                        <span className={singleChangedFile ? 'shrink-0' : 'min-w-0 truncate'}>
                            {singleChangedFile ? t('chat.liveActivity.changed') : fileLabel}
                        </span>
                    </button>
                    {singleChangedFile ? (
                        <ChangedFileChip filePath={singleChangedFile.path} />
                    ) : (
                        <>
                            <span className="hidden @[460px]:inline-flex min-w-0 items-center gap-1.5">
                                {inlineFiles.map((file) => (
                                    <ChangedFileChip key={file.path} filePath={file.path} />
                                ))}
                            </span>
                            {overflowFileCount > 0 ? (
                                <span className="shrink-0 text-[var(--tools-detail)]">
                                    {t('chat.liveActivity.moreChangedFiles', { count: overflowFileCount })}
                                </span>
                            ) : null}
                        </>
                    )}
                    {summary.hasCompleteDiff && (summary.additions > 0 || summary.deletions > 0) ? (
                        <DiffCount added={summary.additions} removed={summary.deletions} />
                    ) : null}
                </div>
            ) : (
                <button
                    type="button"
                    data-activity-group-trigger={groupKey}
                    onClick={handleToggleGroup}
                    aria-label={label}
                    aria-expanded={isOpen}
                    title={label}
                    className="group/fold inline-flex h-auto min-h-8 w-fit max-w-full cursor-pointer items-center justify-start gap-1.5 rounded-md py-1 text-[var(--tools-description)] select-none transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                >
                    {leadingIcon}
                    {fileLabel ? (
                        <span className="inline-flex min-w-0 shrink items-center gap-1.5 typography-meta">
                            <span className="min-w-0 truncate">{fileLabel}</span>
                            {summary.hasCompleteDiff && (summary.additions > 0 || summary.deletions > 0) ? (
                                <DiffCount added={summary.additions} removed={summary.deletions} />
                            ) : null}
                        </span>
                    ) : null}
                    {details ? (
                        <span className="min-w-0 truncate text-start typography-meta">
                            {fileLabel ? '· ' : null}{details}
                        </span>
                    ) : null}
                </button>
            )}
            {showEarlierButton ? (
                <div className="relative ms-2 ps-4 before:pointer-events-none before:absolute before:inset-y-0 before:inset-s-[-1px] before:border-s before:border-edge-muted">
                    <button
                        type="button"
                        data-activity-group-earlier="true"
                        aria-expanded={view === 'all'}
                        onClick={handleTogglePreview}
                        className="inline-flex min-h-6 w-fit cursor-pointer items-center rounded-xs py-0.5 typography-meta text-[var(--tools-detail)] transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                        {view === 'all'
                            ? t('chat.liveActivity.hideEarlierSteps')
                            : t(
                                earlierSteps === 1
                                    ? 'chat.liveActivity.showEarlierStep'
                                    : 'chat.liveActivity.showEarlierSteps',
                                { count: earlierSteps },
                            )}
                    </button>
                </div>
            ) : null}
        </div>
    );
};
