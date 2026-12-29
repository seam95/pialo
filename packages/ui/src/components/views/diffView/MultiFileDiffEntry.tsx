import React from 'react';
import { useUIStore } from '@/stores/useUIStore';
import { useGitStore } from '@/stores/useGitStore';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { cn } from '@/lib/utils';
import { type GitSubmoduleState } from '@/lib/api/types';
import { GitPathUnavailableError } from '@/lib/api/git-path-diff';
import { toast } from '@/components/ui';
import { hasFileVersionsDiff } from '@/lib/toolHelpers';
import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';
import { useTransientFlag } from '@/hooks/useTransientFlag';
import { copyTextToClipboard } from '@/lib/clipboard';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { type ContextExpansionRequest, type DiffFindWordRequest, type DiffHunkActions, type PierreDiffViewerHandle } from '../PierreDiffViewer';
import { HunkActions, type HunkBusyState, type HunkDiffAction } from '../git/HunkActions';
import { ChangedPathLabel } from '../git/ChangedPathLabel';
import { describeChange, isConflictedStatusFile } from '../git/changeStatus';
import { FileTypeIcon } from '@/components/icons/FileTypeIcon';
import { Icon } from '@/components/icon/Icon';
import { ToolbarTooltipButton } from '@/components/ui/action-toolbar';
import { sessionEvents } from '@/lib/sessionEvents';
import { useI18n } from '@/lib/i18n';
import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import { extractHunkPatch, haveMatchingPatchVersions, getPatchHunkAnchors } from '@/lib/diff/patchFileDiff';
import { type DiffCommentOrigin } from '@/lib/diffCommentOrigin';
import { useWholeFileComment } from '@/components/comments';
import type { FileEntry, DiffContextMode, DiffData, DiffLoadFailure, ComparisonDiffResult, DiffFindReveal } from './types';
import { toAbsolutePath, createTextDiffDataFromPatch, formatDiffTotals } from './diffData';
import { InlineDiffViewer } from './InlineDiffViewer';
import { isDesktopShell } from '@/lib/desktop';
import { ZoneClosingContext } from '@/components/layout/zoneInteractiveContext';
import { NestedRepositoryChanges } from './NestedRepositoryChanges';
import { LARGE_DIFF_CHANGED_LINES, FULL_CONTEXT_DIFF_LINES, DEFAULT_CONTEXT_DIFF_LINES } from './diffContextLines';

const DIFF_REQUEST_TIMEOUT_MS = 15000;
const PATH_COPY_FEEDBACK_MS = 1400;

export interface HunkMutationEvent {
    directory: string;
    filePath: string;
    hunkIndex: number;
    action: 'stage' | 'unstage';
    hunkPatch: string;
}

interface MultiFileDiffEntryProps {
    visible?: boolean;
    directory: string;
    file: FileEntry;
    sectionKey?: string;
    layout: 'inline' | 'side-by-side';
    wrapLines: boolean;
    hideWhitespace?: boolean;
    isSelected: boolean;
    isExpanded: boolean;
    isMounted: boolean;
    onSelect: (path: string) => void;
    onExpandedChange: (path: string, expanded: boolean) => void;
    registerSectionRef: (path: string, node: HTMLDivElement | null) => void;
    showOpenInEditorAction?: boolean;
    isOpeningInEditor?: boolean;
    onOpenInEditor?: (filePath: string, diffData: DiffData | null, staged?: boolean) => void;
    staged?: boolean;
    showStagedBadge?: boolean;
    onStageFile?: (filePath: string) => void;
    onUnstageFile?: (filePath: string) => void;
    onRevertFile?: (filePath: string) => void;
    isRevertingFile?: boolean;
    loadFullFiles?: boolean;
    initialDiffData?: DiffData | null;
    comparisonDiff?: ComparisonDiffResult;
    commentOrigin?: DiffCommentOrigin;
    onRetryComparisonDiff?: () => void;
    loadFullComparisonDiff?: (filePath: string) => Promise<ComparisonDiffResult>;
    readOnlyActions?: boolean;
    hunkActionsEnabled?: boolean;
    onHunkMutated?: (event: HunkMutationEvent) => void;
    contentRevision?: number;
    registerViewerRef?: (path: string, handle: PierreDiffViewerHandle | null) => void;
    onFindWordRequest?: (path: string, request: DiffFindWordRequest) => void;
    onFullContextChange?: (path: string, full: boolean) => void;
    findReveal?: DiffFindReveal | null;
}

export const MultiFileDiffEntry = React.memo<MultiFileDiffEntryProps>(({
    visible = true,
    directory,
    file,
    sectionKey,
    layout,
    wrapLines,
    hideWhitespace = false,
    isSelected,
    isExpanded,
    isMounted,
    onSelect,
    onExpandedChange,
    registerSectionRef,
    showOpenInEditorAction = false,
    isOpeningInEditor = false,
    onOpenInEditor,
    staged = false,
    showStagedBadge = false,
    onStageFile,
    onUnstageFile,
    onRevertFile,
    isRevertingFile = false,
    loadFullFiles: loadAllFullFiles = false,
    initialDiffData = null,
    comparisonDiff: rangeComparisonDiff,
    commentOrigin,
    onRetryComparisonDiff,
    loadFullComparisonDiff,
    readOnlyActions = false,
    hunkActionsEnabled = false,
    onHunkMutated,
    contentRevision = 0,
    registerViewerRef,
    onFindWordRequest,
    onFullContextChange,
    findReveal = null,
}) => {
    const { t } = useI18n();
    const { git } = useRuntimeAPIs();
    const wholeFileComment = useWholeFileComment({ fileLabel: file.path, origin: rangeComparisonDiff ? commentOrigin : undefined });
    const cachedDiff = useGitStore(
        React.useCallback((state) => {
            return state.directories.get(directory)?.diffCache.get(file.path) ?? null;
        }, [directory, file.path])
    );
    const setDiff = useGitStore((state) => state.setDiff);
    const fetchStatus = useGitStore((state) => state.fetchStatus);
    const setDiffFileLayout = useUIStore((state) => state.setDiffFileLayout);

    const [diffRetryNonce, setDiffRetryNonce] = React.useState(0);
    const [localDiffLoadFailure, setDiffLoadFailure] = React.useState<DiffLoadFailure | null>(null);
    const [isFetching, setIsLoading] = React.useState(false);
    const [fullComparisonDiff, setFullComparisonDiff] = React.useState<{ source: ComparisonDiffResult; result: ComparisonDiffResult } | null>(null);
    const comparisonDiff = fullComparisonDiff !== null && fullComparisonDiff.source === rangeComparisonDiff ? fullComparisonDiff.result : rangeComparisonDiff;
    const canLoadFullFile = Boolean(directory) && !initialDiffData && (!rangeComparisonDiff || Boolean(loadFullComparisonDiff));

    const diffLoadFailure = React.useMemo<DiffLoadFailure | null>(() => {
        if (!comparisonDiff) return localDiffLoadFailure;
        return comparisonDiff.status === 'error' ? { kind: 'error', message: comparisonDiff.message } : null;
    }, [comparisonDiff, localDiffLoadFailure]);
    const isLoading = comparisonDiff ? comparisonDiff.status === 'loading' : isFetching;
    const [hunkAction, setHunkAction] = React.useState<HunkBusyState>(null);
    const mutationInFlight = React.useRef(false);
    const [canonicalPatch, setCanonicalPatch] = React.useState<{ scope: string; patch: string; submodule: GitSubmoduleState | null } | null>(null);
    const [forceRenderLarge, setForceRenderLarge] = React.useState(false);
    const zoneClosing = React.useContext(ZoneClosingContext);
    const [localDiffData, setLocalDiffData] = React.useState<DiffData | null>(null);
    const [stagedDiffData, setStagedDiffData] = React.useState<DiffData | null>(null);
    const [contextExpansion, setContextExpansion] = React.useState<ContextExpansionRequest | null>(null);
    const loadFullFiles = loadAllFullFiles || contextExpansion !== null;
    React.useEffect(() => {
        if (!loadFullFiles || !onFullContextChange) return;
        onFullContextChange(file.path, true);
        return () => onFullContextChange(file.path, false);
    }, [file.path, loadFullFiles, onFullContextChange]);
    React.useEffect(() => {
        if (findReveal?.key === file.path) setForceRenderLarge(true);
    }, [file.path, findReveal]);
    React.useEffect(() => {
        if (!contextExpansion || !loadFullComparisonDiff || !rangeComparisonDiff || rangeComparisonDiff.status !== 'ready') return;
        if (fullComparisonDiff?.source === rangeComparisonDiff) return;
        let cancelled = false;
        void loadFullComparisonDiff(file.path).then((result) => {
            if (cancelled) return;
            if (result.status === 'error') {
                toast.error(result.message);
                setContextExpansion(null);
                return;
            }
            setFullComparisonDiff({ source: rangeComparisonDiff, result });
        });
        return () => {
            cancelled = true;
        };
    }, [contextExpansion, file.path, fullComparisonDiff, loadFullComparisonDiff, rangeComparisonDiff]);
    const lastDiffRequestRef = React.useRef<string | null>(null);
    const sectionRef = React.useRef<HTMLDivElement | null>(null);

    const descriptor = React.useMemo(() => describeChange(file), [file]);
    const renderSideBySide = layout === 'side-by-side';
    const desiredContextMode: DiffContextMode = loadFullFiles ? 'full' : 'patch';
    const fileStatusKey = `${file.index}:${file.working_dir}:${file.previousPath ?? ''}:${file.insertions}:${file.deletions}`;
    const hunkEligible = hunkActionsEnabled && !readOnlyActions && !initialDiffData && !comparisonDiff && !hasFileVersionsDiff(file.path)
        && !isConflictedStatusFile(file);
    const patchScope = JSON.stringify([getRuntimeKey(), directory, file.path, staged, fileStatusKey, diffRetryNonce, contentRevision]);
    const actionPatch = canonicalPatch?.scope === patchScope ? canonicalPatch.patch : null;
    const actionSubmodule = canonicalPatch?.scope === patchScope ? canonicalPatch.submodule : null;

    const diffData = React.useMemo<DiffData | null>(() => {
        if (comparisonDiff) return comparisonDiff.status === 'ready' ? comparisonDiff.data : null;
        if (initialDiffData) return initialDiffData;
        if (staged) return stagedDiffData;
        if (localDiffData) return localDiffData;
        if (!cachedDiff) return null;
        return { original: cachedDiff.original, modified: cachedDiff.modified, isBinary: cachedDiff.isBinary, submodule: cachedDiff.submodule, contextMode: 'full' };
    }, [comparisonDiff, cachedDiff, initialDiffData, localDiffData, staged, stagedDiffData]);

    const diffDataMatchesContextMode = diffData?.contextMode === desiredContextMode;
    const renameOnlyDiff = Boolean(
        diffData && file.previousPath && !diffData.isBinary && !diffData.submodule
        && diffData.fileDiff?.hunks.length === 0
    );

    const resolvedSectionKey = sectionKey ?? file.path;

    const setSectionRef = React.useCallback((node: HTMLDivElement | null) => {
        sectionRef.current = node;
        registerSectionRef(resolvedSectionKey, node);
    }, [registerSectionRef, resolvedSectionKey]);

    const setViewerRef = React.useCallback((handle: PierreDiffViewerHandle | null) => {
        registerViewerRef?.(resolvedSectionKey, handle);
    }, [registerViewerRef, resolvedSectionKey]);

    const handleFindWordRequest = React.useCallback((request: DiffFindWordRequest) => {
        onFindWordRequest?.(resolvedSectionKey, request);
    }, [onFindWordRequest, resolvedSectionKey]);

    const handleOpenChange = React.useCallback((open: boolean) => {
        onExpandedChange(resolvedSectionKey, open);
    }, [onExpandedChange, resolvedSectionKey]);

    const handleSelect = React.useCallback(() => {
        onSelect(resolvedSectionKey);
    }, [onSelect, resolvedSectionKey]);

    const appliedStagedRef = React.useRef(staged);
    React.useEffect(() => {
        if (appliedStagedRef.current === staged) return;
        appliedStagedRef.current = staged;
        if (!staged) {
            setLocalDiffData(null);
        } else {
            setStagedDiffData(null);
        }

        setDiffLoadFailure(null);
        lastDiffRequestRef.current = null;
    }, [staged]);

    const diffVersion = `${contentRevision}:${fileStatusKey}`;
    const [loadedVersion, setLoadedVersion] = React.useState(diffVersion);
    const isDiffCurrent = loadedVersion === diffVersion;
    React.useEffect(() => {
        if (isDiffCurrent) return;
        setDiffLoadFailure(null);
        lastDiffRequestRef.current = null;
    }, [isDiffCurrent]);

    React.useEffect(() => {
        if (!visible || !isExpanded || !isMounted) return;
        if (localDiffLoadFailure) return;
        if (!directory || comparisonDiff || initialDiffData || (diffData && diffDataMatchesContextMode && isDiffCurrent && (!hunkEligible || actionPatch !== null))) {
            lastDiffRequestRef.current = null;
            setIsLoading(false);
            return;
        }

        const requestKey = `${directory}::${file.path}::${staged ? 'staged' : 'unstaged'}::${fileStatusKey}::${desiredContextMode}::${diffRetryNonce}::${contentRevision}`;
        if (lastDiffRequestRef.current === requestKey) {
            return;
        }
        lastDiffRequestRef.current = requestKey;
        setDiffLoadFailure(null);
        setIsLoading(true);

        let cancelled = false;
        const runtimeKey = getRuntimeKey();
        const contextLines = loadFullFiles ? FULL_CONTEXT_DIFF_LINES : DEFAULT_CONTEXT_DIFF_LINES;
        const displayRequest = !git.getGitFileDiff || !git.getGitDiff
            ? Promise.reject(new Error(t('diffView.unavailable.missingTitle')))
            : hasFileVersionsDiff(file.path)
                ? git.getGitFileDiff(directory, { path: file.path, staged, previousPath: file.previousPath })
                : !loadFullFiles && actionPatch !== null
                    ? Promise.resolve({ diff: actionPatch, submodule: actionSubmodule })
            : git.getGitDiff(directory, { path: file.path, staged, contextLines, previousPath: file.previousPath });
        const canonicalRequest = hunkEligible && loadFullFiles && actionPatch === null && git.getGitDiff
            ? git.getGitDiff(directory, { path: file.path, staged, contextLines: DEFAULT_CONTEXT_DIFF_LINES, previousPath: file.previousPath }).then((response) => response.diff)
            : Promise.resolve(actionPatch);
        const fetchPromise = Promise.all([displayRequest, canonicalRequest]);
        const timeoutMs = DIFF_REQUEST_TIMEOUT_MS;
        let timeout: ReturnType<typeof setTimeout> | undefined;
        const timeoutPromise = new Promise<never>((_, reject) => {
            timeout = setTimeout(() => reject(new Error(`Timed out after ${timeoutMs}ms`)), timeoutMs);
        });

        void Promise.race([fetchPromise, timeoutPromise])
            .then(([response, normalPatch]) => {
                if (cancelled || runtimeKey !== getRuntimeKey()) return;

                const patch = 'diff' in response && !loadFullFiles ? response.diff : normalPatch;
                if (hunkEligible && loadFullFiles && patch !== null && /^@@\s/m.test(patch)
                    && ('diff' in response && response.diff !== patch && !haveMatchingPatchVersions(response.diff, patch))) {
                    setCanonicalPatch(null);
                    throw new Error(t('diffView.hunk.unavailable'));
                }
                if (hunkEligible && patch !== null) setCanonicalPatch({ scope: patchScope, patch, submodule: response.submodule });

                if ('diff' in response) {
                    const nextDiff = { ...createTextDiffDataFromPatch(file.path, response.diff, desiredContextMode), submodule: response.submodule };
                    if (staged) {
                        setStagedDiffData(nextDiff);
                    } else {
                        setLocalDiffData(nextDiff);
                    }
                } else {
                    const nextDiff = {
                        original: response.original ?? '',
                        modified: response.modified ?? '',
                        isBinary: response.isBinary,
                        submodule: response.submodule,
                        contextMode: 'full' as const,
                    };
                    if (staged) {
                        setStagedDiffData(nextDiff);
                    } else {
                        setDiff(directory, file.path, nextDiff, runtimeKey);
                        setLocalDiffData(nextDiff);
                    }
                }
                setLoadedVersion(diffVersion);
                setIsLoading(false);
            })
            .catch((error) => {
                if (cancelled || runtimeKey !== getRuntimeKey()) return;
                setIsLoading(false);
                if (error instanceof GitPathUnavailableError) {
                    setDiffLoadFailure({ kind: 'unavailable', reason: error.reason });
                    if (error.reason === 'path_not_found') void fetchStatus(directory, git, { force: true, silent: true });
                    return;
                }
                setDiffLoadFailure({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
            }).finally(() => clearTimeout(timeout));

        return () => {
            cancelled = true;
            clearTimeout(timeout);
            if (lastDiffRequestRef.current === requestKey) {
                lastDiffRequestRef.current = null;
            }
        };
    }, [actionPatch, actionSubmodule, contentRevision, diffVersion, hunkEligible, isDiffCurrent, patchScope, comparisonDiff, desiredContextMode, diffData, diffDataMatchesContextMode, diffRetryNonce, directory, fetchStatus, file.path, file.previousPath, fileStatusKey, git, initialDiffData, isExpanded, isMounted, loadFullFiles, localDiffLoadFailure, setDiff, staged, t, visible]);

    const handleToggle = React.useCallback(() => {
        handleOpenChange(!isExpanded);
        handleSelect();
    }, [handleOpenChange, handleSelect, isExpanded]);

    const invalidatePatch = React.useCallback(() => {
        setDiffLoadFailure(null);
        setCanonicalPatch(null);
        setLocalDiffData(null);
        setStagedDiffData(null);
        lastDiffRequestRef.current = null;
        setDiffRetryNonce((nonce) => nonce + 1);
    }, []);

    const discardConfirm = useConfirmDialog();
    const { confirm: confirmDiscard } = discardConfirm;
    const handleHunkAction = React.useCallback(async (hunkIndex: number, action: HunkDiffAction) => {
        if (!directory || !hunkEligible || isLoading || diffLoadFailure || mutationInFlight.current || hunkAction !== null) {
            return;
        }

        const hunkPatch = actionPatch ? extractHunkPatch(actionPatch, hunkIndex) : null;
        if (!hunkPatch) {
            toast.error(t('diffView.hunk.unavailable'));
            return;
        }

        if ((staged && action !== 'unstage') || (!staged && action === 'unstage')) return;
        if (action === 'discard' && !await confirmDiscard({
            title: t('diffView.hunk.discardDialogTitle'),
            message: t('diffView.hunk.discardDescription', { path: file.path }),
            action: t('diffView.hunk.discard'),
            destructive: true,
        })) return;
        if (mutationInFlight.current) return;
        mutationInFlight.current = true;
        const runtimeKey = getRuntimeKey();
        setHunkAction({ index: hunkIndex, action });
        try {
            const hunkMutation = action === 'stage'
                ? git.stageGitHunk
                : action === 'unstage'
                    ? git.unstageGitHunk
                    : git.revertGitHunk;
            if (!hunkMutation) {
                toast.error(t('diffView.hunk.unsupported'));
                return;
            }
            await hunkMutation(directory, file.path, hunkPatch);
            if (runtimeKey !== getRuntimeKey()) return;
            if (action === 'stage' || action === 'unstage') {
                onHunkMutated?.({ directory, filePath: file.path, hunkIndex, action, hunkPatch });
            }
            invalidatePatch();
            sessionEvents.requestGitRefresh({ directory, paths: [file.path] });
            await fetchStatus(directory, git);
        } catch (error) {
            if (runtimeKey !== getRuntimeKey()) return;
            invalidatePatch();
            toast.error(error instanceof Error && error.message ? error.message : t('diffView.hunk.unavailable'));
        } finally {
            mutationInFlight.current = false;
            setHunkAction((current) => (current?.index === hunkIndex && current.action === action ? null : current));
        }
    }, [actionPatch, confirmDiscard, hunkEligible, isLoading, diffLoadFailure, directory, fetchStatus, file.path, git, hunkAction, invalidatePatch, onHunkMutated, staged, t]);

    const hunkAnchors = React.useMemo(() => hunkEligible && actionPatch !== null ? getPatchHunkAnchors(actionPatch) : [], [actionPatch, hunkEligible]);
    const renderHunkActions = React.useCallback((index: number, revealed: boolean) => {
        const anchor = hunkAnchors.find((item) => item.index === index);
        return (
            <HunkActions
                index={index}
                totalHunks={hunkAnchors.length}
                additions={anchor?.additions}
                deletions={anchor?.deletions}
                revealed={revealed}
                staged={staged}
                busyHunk={hunkAction}
                disabled={isLoading || Boolean(diffLoadFailure)}
                onAction={handleHunkAction}
            />
        );
    }, [diffLoadFailure, handleHunkAction, hunkAction, hunkAnchors, isLoading, staged]);
    const diffHunkActions = React.useMemo<DiffHunkActions | undefined>(() => hunkAnchors.length > 0
        ? { anchors: hunkAnchors, render: renderHunkActions } : undefined, [hunkAnchors, renderHunkActions]);

    const [pathCopied, triggerPathCopied] = useTransientFlag(PATH_COPY_FEEDBACK_MS);
    const handleCopyPath = React.useCallback((event: React.MouseEvent) => {
        event.stopPropagation();
        void copyTextToClipboard(file.path).then((result) => {
            if (result.ok) triggerPathCopied();
        });
    }, [file.path, triggerPathCopied]);

    const handleRequestRevertFile = React.useCallback(async (event?: React.MouseEvent) => {
        event?.stopPropagation();
        if (!onRevertFile || isRevertingFile) return;
        const confirmed = await confirmDiscard({
            title: t('gitView.changes.revertFileDialogTitle'),
            message: t('gitView.changes.revertFileDescription', { path: file.path }),
            action: t('gitView.changes.revertFileConfirm'),
            destructive: true,
        });
        if (confirmed) onRevertFile(file.path);
    }, [confirmDiscard, file.path, isRevertingFile, onRevertFile, t]);

    const fileActions = (
        <div className="flex shrink-0 items-center gap-0.5">
            {staged && onUnstageFile ? (
                <ToolbarTooltipButton
                    label={t('contextTooltips.git.unstageFile')}
                    icon="subtract"
                    onClick={(event) => {
                        event.stopPropagation();
                        onUnstageFile(file.path);
                    }}
                />
            ) : null}
            {!staged && onStageFile ? (
                <ToolbarTooltipButton
                    label={t('contextTooltips.git.stageFile')}
                    icon="add"
                    onClick={(event) => {
                        event.stopPropagation();
                        onStageFile(file.path);
                    }}
                />
            ) : null}
            {showOpenInEditorAction && onOpenInEditor ? (
                <ToolbarTooltipButton
                    label={t('diffView.actions.openFileInEditorAtChange')}
                    icon={isOpeningInEditor ? 'loader-4' : 'edit'}
                    iconClassName={isOpeningInEditor ? 'animate-spin' : undefined}
                    onClick={(event) => {
                        event.stopPropagation();
                        onOpenInEditor(file.path, diffData, staged);
                    }}
                    disabled={isOpeningInEditor}
                />
            ) : null}
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <button
                        type="button"
                        onClick={(event) => event.stopPropagation()}
                        aria-label={t('diffView.entry.moreActions')}
                        className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-interactive-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                        <Icon name="more" className="size-3.5" />
                    </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-48" onClick={(event) => event.stopPropagation()}>
                    <DropdownMenuItem className="flex items-center gap-2" onSelect={() => {
                        void copyTextToClipboard(file.path).then((result) => {
                            if (result.ok) triggerPathCopied();
                        });
                    }}>
                        <Icon name="file-copy" className="size-4" />
                        <span>{t('diffView.entry.copyPath')}</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem className="flex items-center gap-2" onSelect={() => wholeFileComment.toggle()}>
                        <Icon name="chat-1" className="size-4" />
                        <span>{t('inlineComment.actions.commentOnFile')}</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                        className="flex items-center gap-2"
                        onSelect={() => {
                            const nextLayout: 'inline' | 'side-by-side' = renderSideBySide ? 'inline' : 'side-by-side';
                            setDiffFileLayout(file.path, nextLayout);
                        }}
                    >
                        <Icon name={renderSideBySide ? 'file-list-2' : 'layout-column'} className="size-4" />
                        <span>{t(renderSideBySide ? 'diffView.layout.unified' : 'diffView.layout.sideBySide')}</span>
                    </DropdownMenuItem>
                    {!staged && onRevertFile ? (
                        <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                                disabled={isRevertingFile}
                                className="flex items-center gap-2 text-[var(--status-error)] focus:text-[var(--status-error)]"
                                onSelect={() => { void handleRequestRevertFile(); }}
                            >
                                <Icon name={isRevertingFile ? 'loader-4' : 'arrow-go-back'} className={cn('size-4', isRevertingFile && 'animate-spin')} />
                                <span>{t('gitView.changes.revertFileTooltip')}</span>
                            </DropdownMenuItem>
                        </>
                    ) : null}
                </DropdownMenuContent>
            </DropdownMenu>
        </div>
    );

    return (
        <div ref={setSectionRef} className="scroll-mt-9">
            <div className="sticky top-0 z-30 border-b border-edge-muted bg-[var(--surface-elevated)]">
                <div
                    role="button"
                    tabIndex={0}
                    onClick={handleToggle}
                    onKeyDown={(event) => {
                        if (event.target !== event.currentTarget) return;
                        if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            handleToggle();
                        }
                    }}
                    className={cn(
                        'cursor-pointer',
                        'group/header relative isolate flex min-h-9 w-full min-w-0 items-center gap-2 px-3 py-1.5',
                        'bg-transparent',
                        'text-muted-foreground hover:text-foreground',
                        isSelected ? 'bg-[var(--interactive-selection)]/35' : null
                    )}
                >
                    <div className="absolute inset-0 -z-10 pointer-events-none group-hover/header:bg-[var(--interactive-hover)]/50" />
                    <div className="relative flex min-w-0 flex-1 items-center gap-2">
                        <span className="flex size-5 shrink-0 items-center justify-center opacity-70 group-hover/header:opacity-100">
                            {isExpanded ? (
                                <Icon name="arrow-down-s" className="size-4" />
                            ) : (
                                <Icon name="arrow-right-s" className="size-4" />
                            )}
                        </span>
                        <span
                            className="typography-micro font-semibold leading-none w-4 shrink-0 text-center uppercase"
                            style={{ color: descriptor.color }}
                            title={t(descriptor.descriptionKey)}
                            aria-label={t(descriptor.descriptionKey)}
                        >
                            {descriptor.code}
                        </span>
                        <FileTypeIcon filePath={file.path} className="size-3.5 flex-shrink-0 align-middle" />
                        <button
                            type="button"
                            onClick={handleCopyPath}
                            aria-label={pathCopied ? t('diffView.entry.copiedPath') : t('diffView.entry.copyPath')}
                            title={t('diffView.entry.copyPath')}
                            className="group/path flex min-w-0 max-w-full items-center gap-1.5 rounded-sm text-start outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                        >
                            <ChangedPathLabel
                                path={file.path}
                                from={file.previousPath}
                                className="min-w-0 typography-ui-label"
                            />
                            <span className={cn(
                                'relative shrink-0 items-center justify-center',
                                pathCopied
                                    ? 'inline-flex size-3.5'
                                    : 'hidden size-3.5 group-hover/path:inline-flex group-focus-visible/path:inline-flex',
                            )}>
                                <Icon
                                    name="file-copy"
                                    className={cn(
                                        'size-3.5 text-muted-foreground transition-[opacity,transform] duration-200 ease-out',
                                        pathCopied ? 'scale-50 opacity-0' : 'scale-100 opacity-100',
                                    )}
                                />
                                <Icon
                                    name="check"
                                    className={cn(
                                        'absolute size-3.5 text-[var(--status-success)] transition-[opacity,transform] duration-200 ease-out',
                                        pathCopied ? 'scale-100 opacity-100' : 'scale-50 opacity-0',
                                    )}
                                />
                            </span>
                            <span role="status" className="sr-only">{pathCopied ? t('diffView.entry.copiedPath') : ''}</span>
                        </button>
                        {showStagedBadge && staged ? (
                            <span className="shrink-0 rounded-full bg-[var(--status-success-background)] px-1.5 py-0.5 typography-micro font-medium text-[var(--status-success-text)]">
                                {t('diffView.entry.stagedBadge')}
                            </span>
                        ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                        {formatDiffTotals(file.insertions, file.deletions)}
                        {fileActions}
                    </div>
                </div>
                {wholeFileComment.editor}
            </div>
            {wholeFileComment.cards}
            {isExpanded && (
                <div className="relative bg-background overflow-clip">
                    {!isMounted && !diffLoadFailure ? (
                        <div className="h-40 border border-edge-muted bg-background/40" />
                    ) : null}
                    {diffLoadFailure?.kind === 'unavailable' && diffLoadFailure.reason === 'nested_repository' ? (
                        <NestedRepositoryChanges
                            directory={toAbsolutePath(directory, file.path)}
                            revision={contentRevision}
                            renderSideBySide={renderSideBySide}
                            wrapLines={wrapLines}
                            hideWhitespace={hideWhitespace}
                            findKeyPrefix={file.path}
                            registerViewerRef={registerViewerRef}
                            onFindWordRequest={onFindWordRequest}
                            findReveal={findReveal}
                        />
                    ) : null}
                    {diffLoadFailure?.kind === 'unavailable' && diffLoadFailure.reason !== 'nested_repository' ? (
                        <div className="flex flex-col items-center gap-2 px-4 py-8 text-sm text-muted-foreground">
                            <div className="typography-ui-label font-semibold text-foreground">
                                {diffLoadFailure.reason === 'untracked_directory'
                                    ? t('diffView.unavailable.untrackedDirectoryTitle')
                                    : t('diffView.unavailable.missingTitle')}
                            </div>
                            <div className="typography-meta text-muted-foreground max-w-[32rem] text-center">
                                {diffLoadFailure.reason === 'untracked_directory'
                                    ? t('diffView.unavailable.untrackedDirectoryDescription')
                                    : t('diffView.unavailable.missingDescription')}
                            </div>
                            {diffLoadFailure.reason === 'path_not_found' ? (
                                <button
                                    type="button"
                                    className="typography-ui-label text-primary hover:underline"
                                    onClick={invalidatePatch}
                                >
                                    {t('diffView.actions.retry')}
                                </button>
                            ) : null}
                        </div>
                    ) : null}
                    {diffLoadFailure?.kind === 'error' ? (
                        <div className="flex flex-col items-center gap-2 px-4 py-8 text-sm text-muted-foreground">
                            <div className="typography-ui-label font-semibold text-foreground">
                                {t('diffView.state.failedToLoadDiff')}
                            </div>
                            <div className="typography-meta text-muted-foreground max-w-[32rem] text-center">
                                {diffLoadFailure.message}
                            </div>
                            <button
                                type="button"
                                className="typography-ui-label text-primary hover:underline"
                                onClick={() => comparisonDiff ? onRetryComparisonDiff?.() : invalidatePatch()}
                            >
                                {t('diffView.actions.retry')}
                            </button>
                        </div>
                    ) : null}
                    {isMounted && isLoading && !diffData && !diffLoadFailure ? (
                        <div className="flex items-center justify-center gap-2 px-4 py-8 text-sm text-muted-foreground">
                            <Icon name="loader-4" className="size-4 animate-spin" />
                            {t('diffView.state.loadingDiff')}
                        </div>
                    ) : null}
                    {isMounted && diffData && !forceRenderLarge && (file.insertions + file.deletions) > LARGE_DIFF_CHANGED_LINES ? (
                        <div className="flex flex-col items-center gap-2 px-4 py-8 text-sm text-muted-foreground">
                            <div className="typography-ui-label font-semibold text-foreground">
                                {t('diffView.state.largeDiff', { count: file.insertions + file.deletions })}
                            </div>
                            <div className="typography-meta text-muted-foreground">
                                {t('diffView.state.largeDiffDescription')}
                            </div>
                            <button
                                type="button"
                                className="typography-ui-label text-primary hover:underline"
                                onClick={() => setForceRenderLarge(true)}
                            >
                                {t('diffView.actions.renderAnyway')}
                            </button>
                        </div>
                    ) : null}
                    {isMounted && renameOnlyDiff ? (
                        <div className="px-4 py-3 typography-meta text-muted-foreground">
                            {t('diffView.change.renamedFrom', { from: file.previousPath ?? '' })}
                        </div>
                    ) : null}
                    {isMounted && diffData && !renameOnlyDiff && (forceRenderLarge || (file.insertions + file.deletions) <= LARGE_DIFF_CHANGED_LINES) ? (
                        <>
                            <InlineDiffViewer
                                filePath={file.path}
                                diff={diffData}
                                commentOrigin={rangeComparisonDiff ? commentOrigin : undefined}
                                staged={staged}
                                renderSideBySide={renderSideBySide}
                                wrapLines={wrapLines}
                                hideWhitespace={hideWhitespace}
                                suspended={isDesktopShell() ? !visible && !zoneClosing : undefined}
                                hunkActions={diffHunkActions}
                                onExpandContextRequest={canLoadFullFile ? setContextExpansion : undefined}
                                pendingContextExpansion={contextExpansion}
                                contextLoading={contextExpansion !== null && diffData.contextMode !== 'full' && !diffLoadFailure}
                                viewerRef={setViewerRef}
                                onFindWordRequest={handleFindWordRequest}
                            />
                        </>
                    ) : null}
                </div>
            )}
            {discardConfirm.dialog}
        </div>
    );
});
