import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { DiffCount } from '@/components/ui/diff-count';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { dispatchRowExpand } from '../lib/scroll/timelineScrollIntent';
import type { FoldedActivityGroup } from '../lib/turns/foldedReplyDividers';
import { fileBaseName, formatLiveActivityLabels, resolveActivityGroupIcon } from './activitySummaryLabel';
import { ActivityScrollBox } from './ActivityScrollBox';
import { ChangedFileChip } from './ChangedFileChip';
import { FoldedActivityGroupBody } from './FoldedActivityGroupBody';

const MAX_INLINE_FILE_CHIPS = 1;

interface FoldedActivityDividerProps {
    group: FoldedActivityGroup;
    currentDetail?: string;
    currentStepKey?: string;
    isLive?: boolean;
    isThinking?: boolean;
    className?: string;
}

export const FoldedActivityDivider: React.FC<FoldedActivityDividerProps> = ({
    group,
    currentDetail,
    currentStepKey,
    isLive = false,
    isThinking,
    className,
}) => {
    const { t } = useI18n();
    const { summary, messages } = group;
    const { fileLabel, details, accessibleLabel } = formatLiveActivityLabels(summary, t, { isThinking });
    const [expanded, setExpanded] = React.useState(false);
    const contentId = React.useId();
    const stepCount = messages.reduce((total, message) => total + message.parts.length, 0);
    const singlePart = stepCount === 1 ? messages.find((message) => message.parts.length > 0)?.parts[0] : undefined;
    const isSingleStepInline = !isLive
        && !currentDetail
        && singlePart?.type === 'tool'
        && singlePart.state.status !== 'running'
        && singlePart.state.status !== 'pending'
        && summary.toolCalls <= 1;

    if (isSingleStepInline) {
        return (
            <div
                data-folded-activity-divider="true"
                data-folded-activity-single="true"
                data-export-ignore="true"
                className={cn('first:pt-0 pt-2 pb-2', className)}
            >
                <FoldedActivityGroupBody messages={messages} />
            </div>
        );
    }

    const showInlineChangedFiles = !expanded && !currentDetail && !details && summary.changedFiles.length > 0;
    const inlineFiles = showInlineChangedFiles ? summary.changedFiles.slice(0, MAX_INLINE_FILE_CHIPS) : [];
    const overflowFileCount = showInlineChangedFiles ? Math.max(0, summary.changedFiles.length - inlineFiles.length) : 0;
    const groupIcon = resolveActivityGroupIcon(summary);
    const singleChangedFile = showInlineChangedFiles && summary.changedFiles.length === 1 ? summary.changedFiles[0] : undefined;
    const label = singleChangedFile
        ? `${t('chat.liveActivity.changed')} ${fileBaseName(singleChangedFile.path)}`
        : [accessibleLabel, expanded ? undefined : currentDetail].filter(Boolean).join(' ');

    const handleToggle = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (!expanded) dispatchRowExpand(event.currentTarget);
        setExpanded(!expanded);
    };

    const chevron = (
        <Icon
            name={expanded ? 'arrow-down-s' : 'arrow-right-s'}
            className={cn(
                'size-3 shrink-0 text-[var(--tools-detail)] transition-opacity',
                expanded
                    ? 'opacity-100'
                    : 'opacity-0 group-hover/fold:opacity-100 group-focus-visible/fold:opacity-100 group-has-[:focus-visible]/fold:opacity-100 [@media(hover:none)]:opacity-100',
            )}
        />
    );

    return (
        <div
            data-folded-activity-divider="true"
            data-export-ignore="true"
            className={cn('@container first:pt-0 pt-2 pb-2', className)}
        >
            {showInlineChangedFiles ? (
                <div className="group/fold flex min-h-8 w-fit max-w-full items-center gap-1.5 py-1 typography-meta text-[var(--tools-description)] select-none">
                    <button
                        type="button"
                        data-folded-activity-trigger="true"
                        onClick={handleToggle}
                        aria-label={label}
                        aria-expanded={expanded}
                        aria-controls={contentId}
                        title={label}
                        className="inline-flex min-w-0 shrink-0 cursor-pointer items-center gap-1.5 rounded-xs transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                        <Icon
                            name={groupIcon}
                            className="size-3.5 shrink-0 text-[var(--tools-icon)] transition-colors group-hover/fold:text-foreground"
                        />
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
                    <span aria-hidden="true" className="inline-flex shrink-0 items-center">
                        {chevron}
                    </span>
                </div>
            ) : (
                <button
                    type="button"
                    data-folded-activity-trigger="true"
                    onClick={handleToggle}
                    aria-label={label}
                    aria-expanded={expanded}
                    aria-controls={contentId}
                    title={label}
                    className="group/fold inline-flex h-auto min-h-8 w-fit max-w-full cursor-pointer items-center justify-start gap-1.5 rounded-md py-1 text-[var(--tools-description)] select-none transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                >
                    <Icon
                        name={groupIcon}
                        className="size-3.5 shrink-0 text-[var(--tools-icon)] transition-colors group-hover/fold:text-foreground"
                    />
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
                    {!expanded && currentDetail ? (
                        <span
                            key={currentStepKey ?? 'detail'}
                            className="tr-step-enter inline-block min-w-0 truncate text-start typography-meta text-[var(--tools-detail)]"
                        >
                            {fileLabel || details ? '· ' : null}{currentDetail}
                        </span>
                    ) : null}
                    {chevron}
                </button>
            )}
            {expanded ? (
                <div className="tr-fold-reveal">
                    <ActivityScrollBox
                        scrollId={contentId}
                        autoFollow={false}
                        className="mt-2"
                        contentClassName="relative ms-2 ps-4 before:pointer-events-none before:absolute before:inset-y-0 before:inset-s-[-1px] before:border-s before:border-edge-muted"
                    >
                        <div data-folded-activity-group-body="true" className="min-w-0">
                            <FoldedActivityGroupBody messages={messages} />
                        </div>
                    </ActivityScrollBox>
                </div>
            ) : (
                <div id={contentId} hidden />
            )}
        </div>
    );
};
