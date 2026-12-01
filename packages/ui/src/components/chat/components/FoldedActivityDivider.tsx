import React from 'react';
import { useMobileAppActions } from '@/apps/mobileAppContext';
import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { FileTypeIcon } from '@/components/icons/FileTypeIcon';
import { DiffCount } from '@/components/ui/diff-count';
import { isStagedStatusFile, isWorkingStatusFile } from '@/components/views/diffView/diffData';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { useI18n } from '@/lib/i18n';
import { getRelativeFilePath, toAbsoluteFilePath } from '@/lib/path-utils';
import { cn } from '@/lib/utils';
import { useGitStore, useIsGitRepo } from '@/stores/useGitStore';
import { useUIStore } from '@/stores/useUIStore';
import { SyncRuntimeContext } from '@/sync/sync-runtime-context';
import { useChatTranscriptDirectory } from '../chatColumnSession';
import { dispatchRowExpand } from '../lib/scroll/timelineScrollIntent';
import type { FoldedActivityGroup } from '../lib/turns/foldedReplyDividers';
import type { LiveActivitySummary } from '../lib/turns/liveActivitySummary';
import { formatLiveActivityLabels } from './activitySummaryLabel';
import { ActivityScrollBox } from './ActivityScrollBox';
import { FoldedActivityGroupBody } from './FoldedActivityGroupBody';

const MAX_INLINE_FILE_CHIPS = 2;

const fileBaseName = (filePath: string): string => {
    const normalized = filePath.replace(/\\/g, '/');
    const slash = normalized.lastIndexOf('/');
    return slash >= 0 ? normalized.slice(slash + 1) : normalized;
};

const resolveGroupIcon = (summary: LiveActivitySummary): IconName => {
    if (summary.files > 0) return 'pencil';
    if (summary.commands > 0) return 'terminal-box';
    if (summary.explored || summary.researched) return 'search';
    if (
        summary.toolCalls === 0
        && summary.subagents === 0
        && summary.forms === 0
        && summary.pages === 0
        && summary.notices === 0
        && summary.intermediateReplies === 0
    ) {
        return 'brain';
    }
    return 'stack';
};

const SyncFileChipButton: React.FC<{ filePath: string }> = ({ filePath }) => {
    const effectiveDirectory = useEffectiveDirectory();
    return <FileChipLink filePath={filePath} directory={effectiveDirectory} />;
};

const FileChipLink: React.FC<{ filePath: string; directory: string | undefined }> = ({ filePath, directory }) => {
    const mobileActions = useMobileAppActions();
    const isGitRepo = useIsGitRepo(directory || null) !== false;
    const baseName = fileBaseName(filePath);

    const handleOpen = React.useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        if (!directory) return;
        const ui = useUIStore.getState();
        const absolutePath = toAbsoluteFilePath(directory, filePath);
        const relativePath = getRelativeFilePath(absolutePath, directory);
        const status = useGitStore.getState().directories.get(directory)?.status;
        const entry = isGitRepo ? status?.files.find((candidate) => candidate.path === relativePath) : undefined;
        if (!entry) {
            ui.openContextFile(directory, absolutePath);
            mobileActions?.openFiles();
            return;
        }
        const staged = isStagedStatusFile(entry) && !isWorkingStatusFile(entry);
        if (ui.isMobile) {
            if (mobileActions) mobileActions.openChanges({ diffPath: relativePath, staged });
            else ui.openContextDiff(directory, relativePath, staged);
            return;
        }
        ui.openContextDiff(directory, relativePath, staged);
    }, [directory, filePath, isGitRepo, mobileActions]);

    if (!directory) {
        return (
            <span
                className="inline-flex min-w-0 items-center gap-1.5 text-foreground"
                title={filePath}
            >
                <FileTypeIcon filePath={filePath} className="size-4 shrink-0" />
                <span className="min-w-0 truncate">{baseName}</span>
            </span>
        );
    }

    return (
        <button
            type="button"
            data-folded-file-chip="true"
            onClick={handleOpen}
            onMouseDown={(event) => event.stopPropagation()}
            className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-xs text-foreground hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
            title={filePath}
        >
            <FileTypeIcon filePath={filePath} className="size-4 shrink-0" />
            <span className="min-w-0 truncate">{baseName}</span>
        </button>
    );
};

const ChangedFileChip: React.FC<{ filePath: string }> = ({ filePath }) => {
    const transcriptDirectory = useChatTranscriptDirectory();
    const hasSyncRuntime = React.useContext(SyncRuntimeContext) !== null;
    if (transcriptDirectory || !hasSyncRuntime) {
        return <FileChipLink filePath={filePath} directory={transcriptDirectory ?? undefined} />;
    }
    return <SyncFileChipButton filePath={filePath} />;
};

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
    const groupIcon = resolveGroupIcon(summary);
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
                'size-3.5 shrink-0 text-[var(--tools-detail)] transition-opacity',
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
                <div className="group/fold flex min-h-6 w-fit max-w-full items-center gap-2 py-0.5 typography-meta text-[var(--tools-description)] select-none">
                    <button
                        type="button"
                        data-folded-activity-trigger="true"
                        onClick={handleToggle}
                        aria-label={label}
                        aria-expanded={expanded}
                        aria-controls={contentId}
                        title={label}
                        className="inline-flex min-w-0 shrink-0 cursor-pointer items-center gap-2 rounded-xs transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                        <Icon
                            name={groupIcon}
                            className="size-4 shrink-0 text-[var(--tools-icon)] transition-colors group-hover/fold:text-foreground"
                        />
                        <span className={singleChangedFile ? 'shrink-0' : 'min-w-0 truncate'}>
                            {singleChangedFile ? t('chat.liveActivity.changed') : fileLabel}
                        </span>
                    </button>
                    {singleChangedFile ? (
                        <ChangedFileChip filePath={singleChangedFile.path} />
                    ) : (
                        <span className="hidden @[460px]:inline-flex min-w-0 items-center gap-2">
                            {inlineFiles.map((file) => (
                                <ChangedFileChip key={file.path} filePath={file.path} />
                            ))}
                            {overflowFileCount > 0 ? (
                                <span className="shrink-0 text-[var(--tools-detail)]">+{overflowFileCount}</span>
                            ) : null}
                        </span>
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
                    className="group/fold inline-flex h-auto min-h-6 w-fit max-w-full cursor-pointer items-center justify-start gap-2 rounded-md py-0.5 text-[var(--tools-description)] select-none transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                >
                    <Icon
                        name={groupIcon}
                        className="size-4 shrink-0 text-[var(--tools-icon)] transition-colors group-hover/fold:text-foreground"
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
                        contentClassName="relative ms-2 ps-4 before:pointer-events-none before:absolute before:inset-y-0 before:inset-s-0 before:border-s before:border-edge-muted"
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
