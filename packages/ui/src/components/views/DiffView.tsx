import React from 'react';
import type { DiffViewProps, DiffScope, FileEntry } from './diffView/types';
import { useUIStore } from '@/stores/useUIStore';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { useNestedGitDirectory } from '@/hooks/useNestedGitDirectory';
import { useGitStore, useGitStatus, useIsGitRepo, useGitLoadingStatus } from '@/stores/useGitStore';
import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';
import { useDeviceInfo } from '@/lib/device';
import { findDiffScrollAnchor, type DiffScrollAnchor } from './diffScrollAnchor';
import { useI18n } from '@/lib/i18n';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useDiffViewComparisons } from './diffView/useDiffViewComparisons';
import { TurnDiffEvidenceBanner } from './diffView/TurnDiffEvidenceBanner';
import { useDiffViewStackedViewport } from './diffView/useDiffViewStackedViewport';
import { useDiffViewRefresh } from './diffView/useDiffViewRefresh';
import { useDiffViewNavigation } from './diffView/useDiffViewNavigation';
import { useDiffViewTurnNavigation } from './diffView/useDiffViewTurnNavigation';
import { useDiffViewScrollAlignment } from './diffView/useDiffViewScrollAlignment';
import { useDiffViewTreeLayout } from './diffView/useDiffViewTreeLayout';
import { useDiffViewStackedEntries } from './diffView/useDiffViewStackedEntries';
import { useDiffViewFileSelection } from './diffView/useDiffViewFileSelection';
import { useDiffViewFind, type WorkspaceDiffEntry } from './diffView/useDiffViewFind';
import { useDiffViewEditor } from './diffView/useDiffViewEditor';
import { DiffViewToolbar, type DiffToolbarRepositoryMenu } from './diffView/DiffViewToolbar';
import { MultiFileDiffEntry } from './diffView/MultiFileDiffEntry';
import { useDiffReviewActions } from './diffView/useDiffReviewActions';
import { DiffReviewShortcutBar } from './diffView/DiffReviewShortcutBar';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { normalizePath } from '@/lib/pathNormalization';
import { cn } from '@/lib/utils';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { DiffFindBar } from './diffFind/DiffFindBar';
import { EMPTY_COMPARISON_DIFF, isFindRevealFor } from './diffView/diffData';
import { FileList, FileTree } from './diffView/DiffFileNavigation';
import { GitRepositoryUnreadableState } from './git/GitRepositoryUnreadableState';
import { NestedRepoResolutionStates } from './git/NestedRepoResolutionStates';
import { GitEmptyState } from './git/GitEmptyState';
import { InProgressOperationBanner } from './git/InProgressOperationBanner';
import { CompactCommitBar } from './git/CompactCommitBar';
import { BranchSelector } from './git/BranchSelector';
import { WorktreeBranchDisplay } from './git/WorktreeBranchDisplay';
import { GitWorkspaceDialogs } from './git/GitWorkspaceDialogs';
import { useGitWorkspaceController } from './git/useGitWorkspaceController';
import { WorkspaceChangesSidebar, WorkspaceGroupHeader, WorktreeBootstrapState } from './diffView/WorkspaceDiffSections';
import { branchRefLabel } from './git/baseBranch';
import { Button } from '@/components/ui/button';
import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import { Icon } from '@/components/icon/Icon';
import { ChangeScopeSelector } from './ChangeScopeSelector';
import { CommitComparisonSelector } from './git/CommitComparisonSelector';
import { NestedRepoPicker } from './git/NestedRepoPicker';
import { BranchComparisonSelector } from './git/BranchComparisonSelector';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

export { MultiFileDiffEntry } from './diffView/MultiFileDiffEntry';

const SPLIT_LAYOUT_MIN_WIDTH = 560;
const SEGMENTED_SCOPE_MIN_WIDTH = 680;
const STAGED_SECTION_PREFIX = 'staged\u0000';
const stagedSectionKey = (path: string): string => `${STAGED_SECTION_PREFIX}${path}`;

export const DiffView: React.FC<DiffViewProps> = ({
    visible = true,
    hideStackedFileSidebar = false,
    stackedDefaultCollapsedAll = false,
    pinSelectedFileHeaderToTopOnNavigate = false,
    showOpenInEditorAction = false,
    diffScope = 'all',
    turnId = null,
    onDiffScopeChange,
    targetFilePath = null,
    flushContent = false,
    directory: targetDirectory = null,
}) => {
    const { t } = useI18n();
    const { git, files } = useRuntimeAPIs();
    const panelDirectory = useEffectiveDirectory();
    const foreign = Boolean(targetDirectory && normalizePath(targetDirectory) !== normalizePath(panelDirectory));
    const rootDirectory = targetDirectory ?? panelDirectory;
    const runtimeKey = useGitStore((state) => state.runtimeKey);
    const {
        gitDirectory: nestedGitDirectory, rootIsGitRepo, nestedRepos, repositoryOptions, repositoriesKnown,
        unreadable,
    } = useNestedGitDirectory(rootDirectory ?? null, { enabled: visible, recheckOnOpen: true });
    const effectiveDirectory = nestedGitDirectory ?? rootDirectory;
    const { screenWidth, isMobile } = useDeviceInfo();
    const isGitRepo = useIsGitRepo(effectiveDirectory ?? null);
    const status = useGitStatus(effectiveDirectory ?? null);
    const isLoadingStatus = useGitLoadingStatus(effectiveDirectory ?? null);
    const setActiveDirectory = useGitStore((state) => state.setActiveDirectory);
    const ensureStatus = useGitStore((state) => state.ensureStatus);
    const selectNestedRepo = useGitStore((state) => state.selectNestedRepo);
    const fetchStatus = useGitStore((state) => state.fetchStatus);
    const fetchBranches = useGitStore((state) => state.fetchBranches);
    const clearDiffCache = useGitStore((state) => state.clearDiffCache);
    const setDiff = useGitStore((state) => state.setDiff);
    const [displayFile, setDisplayFile] = React.useState<string | null>(null);
    const [displayFileStaged, setDisplayFileStaged] = React.useState(false);
    const [pinnedStackedTarget, setPinnedStackedTarget] = React.useState<string | null>(null);
    const [expandedFiles, setExpandedFiles] = React.useState<Set<string>>(() => new Set());
    const [mountedStackedFiles, setMountedStackedFiles] = React.useState<Set<string>>(() => new Set());
    const [scrollRequestNonce, setScrollRequestNonce] = React.useState(0);
    const [commitCollapseNonce, setCommitCollapseNonce] = React.useState(0);
    const [fileDiffRefreshNonce, setFileDiffRefreshNonce] = React.useState<Map<string, number>>(() => new Map());
    const [workingTreeRevision, setWorkingTreeRevision] = React.useState(0);
    const [activeDiffScope, setActiveDiffScope] = React.useState<DiffScope>(
        diffScope === null || diffScope === 'staged' ? 'working' : diffScope ?? 'working'
    );
    React.useEffect(() => {
        if (diffScope === 'staged') {
            setActiveDiffScope('working');
            setDisplayFileStaged(true);
            return;
        }
        if (diffScope !== null) setActiveDiffScope(diffScope);
    }, [diffScope]);

    const pendingDiffFile = useUIStore((state) => state.pendingDiffFile);
    const pendingDiffStaged = useUIStore((state) => state.pendingDiffStaged);
    const pendingDiffScope = useUIStore((state) => state.pendingDiffScope);
    const setPendingDiffFile = useUIStore((state) => state.setPendingDiffFile);
    const pendingTurnDiffFile = useUIStore((state) => state.pendingTurnDiffFile);
    const setPendingTurnDiffFile = useUIStore((state) => state.setPendingTurnDiffFile);
    const diffLayoutPreference = useUIStore((state) => state.diffLayoutPreference);
    const diffFileLayout = useUIStore((state) => state.diffFileLayout);
    const setDiffLayoutForAllFiles = useUIStore((state) => state.setDiffLayoutForAllFiles);
    const diffWrapLinesStore = useUIStore((state) => state.diffWrapLines);
    const setDiffWrapLines = useUIStore((state) => state.setDiffWrapLines);
    const diffHideWhitespace = useUIStore((state) => state.diffHideWhitespace);
    const setDiffHideWhitespace = useUIStore((state) => state.setDiffHideWhitespace);
    const diffFileListMode = useUIStore((state) => state.diffFileListMode);
    const setDiffFileListMode = useUIStore((state) => state.setDiffFileListMode);
    const openContextFileAtLine = useUIStore((state) => state.openContextFileAtLine);
    const panelSessionId = useSessionUIStore((state) => state.currentSessionId);
    const currentSessionId = foreign ? null : panelSessionId;
    const diffWrapLines = diffWrapLinesStore;
    const isWorkspaceScope = activeDiffScope === 'working' || activeDiffScope === 'staged' || activeDiffScope === 'all';
    const workspaceModeActive = isWorkspaceScope && !foreign;
    const forcedStaged = activeDiffScope === 'staged' ? true : null;
    const activeDiffStaged = forcedStaged ?? displayFileStaged;
    const isMobileLayout = isMobile || screenWidth <= 768;
    const diffScrollRef = React.useRef<HTMLElement | null>(null);
    const diffRootRef = React.useRef<HTMLDivElement | null>(null);
    const [containerFitsSplit, setContainerFitsSplit] = React.useState(() => screenWidth >= 900);
    const [containerFitsSegmentedScope, setContainerFitsSegmentedScope] = React.useState(() => screenWidth >= 960);

    React.useLayoutEffect(() => {
        const element = diffRootRef.current;
        if (!element) return;
        const syncWidth = (width: number) => {
            if (width <= 0) return;
            const fits = width >= SPLIT_LAYOUT_MIN_WIDTH;
            const fitsSegmented = width >= SEGMENTED_SCOPE_MIN_WIDTH;
            setContainerFitsSplit((previous) => (previous === fits ? previous : fits));
            setContainerFitsSegmentedScope((previous) => (previous === fitsSegmented ? previous : fitsSegmented));
        };
        syncWidth(element.clientWidth);
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver((entries) => {
            const width = entries[entries.length - 1]?.contentRect.width ?? element.clientWidth;
            syncWidth(width);
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    const canUseSplitLayout = !isMobileLayout && containerFitsSplit;
    const canUseSegmentedScope = !isMobileLayout && containerFitsSegmentedScope;
    const isTreeMode = diffFileListMode === 'tree' && canUseSplitLayout;
    const showFileSidebar = !hideStackedFileSidebar && !isMobileLayout && screenWidth >= 1024;
    const fileSectionRefs = React.useRef(new Map<string, HTMLDivElement | null>());
    const pendingScrollTargetRef = React.useRef<string | null>(null);
    const pendingScrollFrameRef = React.useRef<number | null>(null);
    const shouldPinAfterAlignRef = React.useRef(false);
    const lastScrollAnchorRef = React.useRef<DiffScrollAnchor | null>(null);
    const pendingScrollAnchorRestoreRef = React.useRef<DiffScrollAnchor | null>(null);

    const captureScrollAnchor = React.useCallback((): DiffScrollAnchor | null => {
        const scrollRoot = diffScrollRef.current;
        if (!scrollRoot) return null;
        const rootTop = scrollRoot.getBoundingClientRect().top;
        const sections: Array<{ path: string; top: number }> = [];
        for (const [path, node] of fileSectionRefs.current) {
            if (node) sections.push({ path, top: node.getBoundingClientRect().top });
        }
        return findDiffScrollAnchor(rootTop, sections);
    }, []);

    const cancelPendingScrollAlignment = React.useCallback(() => {
        pendingScrollTargetRef.current = null;
        shouldPinAfterAlignRef.current = false;
        setPinnedStackedTarget(null);
        if (pendingScrollFrameRef.current !== null) {
            window.cancelAnimationFrame(pendingScrollFrameRef.current);
            pendingScrollFrameRef.current = null;
        }
    }, []);

    const expandStackedFile = React.useCallback((path: string) => {
        setExpandedFiles((previous) => {
            if (previous.has(path)) return previous;
            const next = new Set(previous);
            next.add(path);
            return next;
        });
    }, []);

    const {
        lastTurnDiffs, turnUnverifiedFiles, turnFileCount, turnDiffLoaded, turnDiffSettled, turnDiffError, retryTurnDiff, lastTurnDiffData,
        workspaceFileCount, workingFileCount, stagedFileCount, stagedFileEntries, unstagedFileEntries,
        currentBranch, commitComparison, selectedCommitHash, branches,
        setBaseOverride, clearBaseOverride, qualifiedBranchBase, branchBaseSource, isBranchBaseResolved,
        showBranchOption, setComparisonRetryRevision, commentOrigin, comparison, commitFiles, commitFilesError,
        branchFiles, branchFilesError, fetchComparisonDiffEntry, loadFullComparisonDiff, comparisonDiffData,
        branchFileCount, changedFiles, changedFilePathsKey,
    } = useDiffViewComparisons({
        currentSessionId, rootDirectory: rootDirectory ?? undefined, visible, activeDiffScope, status,
        effectiveDirectory: effectiveDirectory ?? undefined, setActiveDiffScope, onDiffScopeChange,
        fetchBranches, git, isGitRepo, diffScope, turnId, expandedFiles, t,
    });

    const isWorkspaceGroupedStacked = workspaceModeActive && isGitRepo === true && !isTreeMode;
    const workspaceDiffEntries = React.useMemo<readonly WorkspaceDiffEntry[] | undefined>(() => {
        if (!workspaceModeActive || isGitRepo !== true) return undefined;
        return [
            ...stagedFileEntries.map((file) => ({
                file,
                staged: true,
                sectionKey: stagedSectionKey(file.path),
            })),
            ...unstagedFileEntries.map((file) => ({
                file,
                staged: false,
                sectionKey: file.path,
            })),
        ];
    }, [isGitRepo, stagedFileEntries, unstagedFileEntries, workspaceModeActive]);

    const workspaceNavigationEntries = React.useMemo(
        () => workspaceDiffEntries?.map((entry) => ({
            path: entry.file.path,
            staged: entry.staged,
            sectionKey: entry.sectionKey,
        })),
        [workspaceDiffEntries],
    );

    const stackedSectionKeys = React.useMemo(() => {
        if (!isWorkspaceGroupedStacked || !workspaceDiffEntries) return undefined;
        return workspaceDiffEntries.map((entry) => entry.sectionKey);
    }, [isWorkspaceGroupedStacked, workspaceDiffEntries]);

    const resolveSectionKey = React.useCallback((path: string, staged: boolean, scope: DiffScope = activeDiffScope) => {
        const scopeIsWorkspace = (scope === 'working' || scope === 'staged' || scope === 'all') && !foreign;
        return scopeIsWorkspace && staged ? stagedSectionKey(path) : path;
    }, [activeDiffScope, foreign]);

    const {
        registerSectionRef, handleStackedEntryExpandedChange, handleExpandOrCollapseAll, getLayoutForFile,
        currentLayoutForAllFiles,
    } = useDiffViewStackedViewport({
        changedFilePathsKey, sectionKeys: stackedSectionKeys, effectiveDirectory: effectiveDirectory ?? undefined,
        activeDiffScope, stackedDefaultCollapsedAll, setExpandedFiles, setMountedStackedFiles,
        visible, diffScrollRef, fileSectionRefs, expandedFiles, lastScrollAnchorRef, changedFiles,
        diffFileLayout, diffLayoutPreference, screenWidth, cancelPendingScrollAlignment,
    });

    useDiffViewRefresh({
        visible, effectiveDirectory: effectiveDirectory ?? undefined, setActiveDirectory, ensureStatus, git, runtimeKey,
        pendingScrollAnchorRestoreRef, captureScrollAnchor, lastScrollAnchorRef, clearDiffCache, setFileDiffRefreshNonce,
        setWorkingTreeRevision, fetchStatus, diffScrollRef, fileSectionRefs, fileDiffRefreshNonce,
    });

    useDiffViewNavigation({
        visible, activeDiffScope, requestedDiffScope: diffScope, pendingDiffScope, pendingDiffFile, setActiveDiffScope, setDisplayFile,
        setDisplayFileStaged, pendingDiffStaged, setPendingDiffFile, shouldPinAfterAlignRef, pendingScrollTargetRef,
        expandStackedFile, setScrollRequestNonce, targetFilePath, resolveSectionKey,
    });

    useDiffViewTurnNavigation({
        visible, activeDiffScope, setActiveDiffScope, setDisplayFile, setDisplayFileStaged,
        shouldPinAfterAlignRef, pendingScrollTargetRef, expandStackedFile, setScrollRequestNonce,
        pendingTurnDiffFile, diffScope, currentSessionId, setPendingTurnDiffFile, turnDiffSettled,
        rootDirectory: rootDirectory ?? undefined, lastTurnDiffs, onDiffScopeChange,
        effectiveDirectory: effectiveDirectory ?? undefined, repositoriesKnown, rootIsGitRepo, repositoryOptions,
        selectNestedRepo, fetchStatus, git, changedFiles,
    });

    React.useEffect(() => {
        if (!displayFile) return;
        const stillExists = changedFiles.some((file) => file.path === displayFile);
        if (!stillExists) {
            setDisplayFile(null);
            setDisplayFileStaged(false);
        }
    }, [changedFiles, displayFile]);

    const { scrollToFile } = useDiffViewScrollAlignment({
        fileSectionRefs, diffScrollRef, pendingScrollTargetRef, visible, shouldPinAfterAlignRef,
        setPinnedStackedTarget, pendingScrollFrameRef, pinSelectedFileHeaderToTopOnNavigate, scrollRequestNonce,
    });

    const handleSelectWorkspaceChange = React.useCallback((path: string, staged: boolean) => {
        cancelPendingScrollAlignment();
        setDisplayFile(path);
        setDisplayFileStaged(staged);
        const sectionKey = resolveSectionKey(path, staged);
        expandStackedFile(sectionKey);
        if (isTreeMode) {
            diffScrollRef.current?.scrollTo({ top: 0 });
            return;
        }
        shouldPinAfterAlignRef.current = true;
        pendingScrollTargetRef.current = sectionKey;
        setScrollRequestNonce((nonce) => nonce + 1);
        scrollToFile(sectionKey);
    }, [cancelPendingScrollAlignment, expandStackedFile, isTreeMode, resolveSectionKey, scrollToFile]);

    const handleCommitted = React.useCallback(() => {
        setCommitCollapseNonce((nonce) => nonce + 1);
    }, []);

    const gitController = useGitWorkspaceController({
        rootDirectory: rootDirectory ?? undefined,
        gitDirectory: effectiveDirectory ?? null,
        isGitRepo,
        status,
        active: visible && workspaceModeActive,
        onSelectChangeDiff: handleSelectWorkspaceChange,
        onCommitted: handleCommitted,
    });

    const selectedWorkspaceEntry = React.useMemo<{ file: FileEntry; staged: boolean; sectionKey: string } | null>(() => {
        if (!workspaceModeActive || !isTreeMode) return null;
        if (displayFile) {
            const primary = displayFileStaged ? stagedFileEntries : unstagedFileEntries;
            const primaryMatch = primary.find((file) => file.path === displayFile);
            if (primaryMatch) {
                return {
                    file: primaryMatch,
                    staged: displayFileStaged,
                    sectionKey: displayFileStaged ? stagedSectionKey(primaryMatch.path) : primaryMatch.path,
                };
            }
            const fallbackStaged = !displayFileStaged;
            const fallback = fallbackStaged ? stagedFileEntries : unstagedFileEntries;
            const fallbackMatch = fallback.find((file) => file.path === displayFile);
            if (fallbackMatch) {
                return {
                    file: fallbackMatch,
                    staged: fallbackStaged,
                    sectionKey: fallbackStaged ? stagedSectionKey(fallbackMatch.path) : fallbackMatch.path,
                };
            }
        }
        if (stagedFileEntries.length > 0) {
            return {
                file: stagedFileEntries[0],
                staged: true,
                sectionKey: stagedSectionKey(stagedFileEntries[0].path),
            };
        }
        if (unstagedFileEntries.length > 0) {
            return {
                file: unstagedFileEntries[0],
                staged: false,
                sectionKey: unstagedFileEntries[0].path,
            };
        }
        return null;
    }, [displayFile, displayFileStaged, isTreeMode, stagedFileEntries, unstagedFileEntries, workspaceModeActive]);

    React.useEffect(() => {
        if (!selectedWorkspaceEntry || !displayFile) return;
        if (selectedWorkspaceEntry.file.path === displayFile && selectedWorkspaceEntry.staged !== displayFileStaged) {
            setDisplayFileStaged(selectedWorkspaceEntry.staged);
        }
    }, [displayFile, displayFileStaged, selectedWorkspaceEntry]);

    const { stackedEntryCount, stackedEntriesPending } = useDiffViewStackedEntries({
        isTreeMode, effectiveDirectory: effectiveDirectory ?? undefined, activeDiffScope, changedFiles, scrollRequestNonce,
    });

    const {
        fileTreeLayoutRef, draggingFileTree, fileTreeWidth,
        handleFileTreeResizeStart, handleFileTreeResizeKey,
    } = useDiffViewTreeLayout();

    const {
        treeSelectedFile, handleSelectFileAndScroll, getFileStaged: baseGetFileStaged, handleSelectFile,
    } = useDiffViewFileSelection({
        isTreeMode, changedFiles, workspaceNavigationEntries,
        onSelectWorkspaceEntry: workspaceModeActive && isGitRepo === true ? handleSelectWorkspaceChange : undefined,
        activeWorkspaceSelection: selectedWorkspaceEntry
            ? { path: selectedWorkspaceEntry.file.path, staged: selectedWorkspaceEntry.staged }
            : null,
        displayFile, expandedFiles, expandStackedFile,
        cancelPendingScrollAlignment, setDisplayFile, setDisplayFileStaged, diffScrollRef, shouldPinAfterAlignRef,
        pendingScrollTargetRef, setScrollRequestNonce, scrollToFile, visible, forcedStaged, displayFileStaged,
    });

    const stagedOnlyPathSet = React.useMemo(() => {
        const unstagedSet = new Set(unstagedFileEntries.map((file) => file.path));
        return new Set(stagedFileEntries.filter((file) => !unstagedSet.has(file.path)).map((file) => file.path));
    }, [stagedFileEntries, unstagedFileEntries]);

    const getFileStaged = React.useCallback((path: string) => {
        if (selectedWorkspaceEntry && selectedWorkspaceEntry.file.path === path) {
            return selectedWorkspaceEntry.staged;
        }
        if (isWorkspaceScope && stagedOnlyPathSet.has(path)) {
            return true;
        }
        return baseGetFileStaged(path);
    }, [baseGetFileStaged, isWorkspaceScope, selectedWorkspaceEntry, stagedOnlyPathSet]);

    const {
        handleFullContextChange, diffFind, findReveal, registerViewerRef, handleFindWordRequest,
        findFocusNonce,
    } = useDiffViewFind({
        effectiveDirectory: effectiveDirectory ?? undefined, git, diffHideWhitespace, getFileStaged, activeDiffScope,
        lastTurnDiffData, comparisonDiffData, loadFullComparisonDiff, fetchComparisonDiffEntry, getLayoutForFile,
        changedFiles, workspaceEntries: workspaceDiffEntries, workingTreeRevision, fileDiffRefreshNonce, isTreeMode,
        displayFile, displayFileStaged, setDisplayFile, setDisplayFileStaged, expandStackedFile, scrollToFile, visible, diffRootRef,
    });

    const {
        handleHeaderLayoutChange, openingEditorFilePath, handleOpenInEditor,
        handleRetryComparisonDiff,
    } = useDiffViewEditor({
        setDiffLayoutForAllFiles, rootDirectory: rootDirectory ?? undefined,
        effectiveDirectory: effectiveDirectory ?? undefined, git, activeDiffStaged, setDiff, files,
        openContextFileAtLine, setComparisonRetryRevision,
    });

    const revertAllConfirm = useConfirmDialog();
    const handleConfirmRevertUnstaged = React.useCallback(async () => {
        const unstagedPaths = unstagedFileEntries.map((file) => file.path);
        if (unstagedPaths.length === 0) return;
        const confirmed = await revertAllConfirm.confirm({
            title: t('gitView.changes.revertAllDialogTitle'),
            message: unstagedPaths.length === 1
                ? t('gitView.changes.revertAllDescriptionSingle', { count: unstagedPaths.length })
                : t('gitView.changes.revertAllDescriptionPlural', { count: unstagedPaths.length }),
            action: t('gitView.changes.revertAll'),
            destructive: true,
        });
        if (confirmed) {
            await gitController.handleRevertDirectory(unstagedPaths);
        }
    }, [gitController, revertAllConfirm, t, unstagedFileEntries]);

    const handleStageFile = React.useCallback((filePath: string) => {
        gitController.moveChangePaths([filePath], 'stage');
    }, [gitController]);

    const handleUnstageFile = React.useCallback((filePath: string) => {
        gitController.moveChangePaths([filePath], 'unstage');
    }, [gitController]);

    const { handleHunkMutated, turnSummaryItems } = useDiffReviewActions({
        diffRootRef,
        activeDiffScope,
        lastTurnDiffs,
        git,
        refreshStatus: async (directory) => { await fetchStatus(directory, git); },
        setWorkingTreeRevision,
        setFileDiffRefreshNonce,
        workspaceModeActive,
        isGitRepo,
        isTreeMode,
        workspaceDiffEntries,
        selectedWorkspaceEntry,
        handleSelectWorkspaceChange,
        changedFiles,
        treeSelectedFile,
        displayFile,
        handleSelectFileAndScroll,
        t,
    });

    const repositoryMenu = React.useMemo<DiffToolbarRepositoryMenu | undefined>(() => {
        if (!workspaceModeActive || isGitRepo !== true || !status || gitController.shouldHideGitState) return undefined;
        return {
            onOpenHistory: () => gitController.dialogs.setGitLogDialogMode('history'),
            onOpenGraph: () => gitController.dialogs.setGitLogDialogMode('graph'),
            onOpenStashes: gitController.openStashes,
            onOpenUpdateBranch: gitController.canShowBranchWorkflows && !gitController.transfers.active
                ? () => gitController.dialogs.setIsUpdateBranchDialogOpen(true)
                : undefined,
            onOpenReintegrateCommits: gitController.integrateCommitsProps
                ? () => gitController.dialogs.setIsIntegrateCommitsDialogOpen(true)
                : undefined,
            activeIdentityProfile: gitController.activeIdentityProfile,
            availableIdentities: gitController.availableIdentities,
            onSelectIdentity: gitController.handleApplyIdentity,
            isApplyingIdentity: gitController.isSettingIdentity,
            identityApplicability: gitController.identityApplicabilityOf,
        };
    }, [gitController, isGitRepo, status, workspaceModeActive]);

    const renderStackedDiffView = () => {
        if (!effectiveDirectory) return null;
        const canMutateWorkspaceFiles = workspaceModeActive && isGitRepo === true;

        const renderEntry = (file: FileEntry, options?: { isSingleFile?: boolean; stagedOverride?: boolean; sectionKey?: string }) => {
            const isSingleFile = options?.isSingleFile ?? false;
            const entryStaged = options?.stagedOverride ?? getFileStaged(file.path);
            const entrySectionKey = options?.sectionKey ?? file.path;
            const isExpanded = isSingleFile || expandedFiles.has(entrySectionKey);
            return (
                <MultiFileDiffEntry
                    visible={visible && isExpanded}
                    key={`${getRuntimeKey()}:${effectiveDirectory}:${entryStaged ? 'staged' : 'working'}:${file.path}`}
                    directory={effectiveDirectory}
                    file={file}
                    sectionKey={entrySectionKey}
                    layout={getLayoutForFile(file)}
                    wrapLines={diffWrapLines}
                    hideWhitespace={diffHideWhitespace}
                    isSelected={false}
                    isExpanded={isExpanded}
                    isMounted={isSingleFile || mountedStackedFiles.has(entrySectionKey) || entrySectionKey === pinnedStackedTarget}
                    onSelect={handleSelectFile}
                    onExpandedChange={handleStackedEntryExpandedChange}
                    registerSectionRef={registerSectionRef}
                    registerViewerRef={registerViewerRef}
                    onFindWordRequest={handleFindWordRequest}
                    onFullContextChange={handleFullContextChange}
                    findReveal={findReveal && isFindRevealFor(entrySectionKey, findReveal.key) ? findReveal : null}
                    showOpenInEditorAction={showOpenInEditorAction && activeDiffScope !== 'turn' && !foreign}
                    isOpeningInEditor={openingEditorFilePath === file.path}
                    onOpenInEditor={handleOpenInEditor}
                    staged={entryStaged}
                    showStagedBadge={isSingleFile && canMutateWorkspaceFiles}
                    onStageFile={canMutateWorkspaceFiles && !entryStaged ? handleStageFile : undefined}
                    onUnstageFile={canMutateWorkspaceFiles && entryStaged ? handleUnstageFile : undefined}
                    onRevertFile={canMutateWorkspaceFiles && !entryStaged ? gitController.handleRevertFile : undefined}
                    isRevertingFile={gitController.revertingPaths.has(file.path) || gitController.isRevertingAll}
                    readOnlyActions={activeDiffScope === 'branch' || activeDiffScope === 'commit'}
                    hunkActionsEnabled={isWorkspaceScope}
                    onHunkMutated={handleHunkMutated}
                    contentRevision={workingTreeRevision + (fileDiffRefreshNonce.get(file.path) ?? 0)}
                    comparisonDiff={activeDiffScope === 'branch' || activeDiffScope === 'commit'
                        ? comparisonDiffData.get(file.path) ?? EMPTY_COMPARISON_DIFF
                        : undefined}
                    commentOrigin={commentOrigin}
                    onRetryComparisonDiff={handleRetryComparisonDiff}
                    loadFullComparisonDiff={loadFullComparisonDiff}
                    initialDiffData={activeDiffScope === 'turn' ? lastTurnDiffData.get(file.path) ?? null : null}
                />
            );
        };

        const renderGroupedWorkspaceStack = () => {
            const visibleStaged = stackedEntriesPending
                ? stagedFileEntries.slice(0, stackedEntryCount)
                : stagedFileEntries;
            const remainingBudget = stackedEntriesPending
                ? Math.max(0, stackedEntryCount - visibleStaged.length)
                : unstagedFileEntries.length;
            const visibleUnstaged = stackedEntriesPending
                ? unstagedFileEntries.slice(0, remainingBudget)
                : unstagedFileEntries;
            return (
                <>
                    {stagedFileEntries.length > 0 ? (
                        <>
                            <WorkspaceGroupHeader
                                kind="staged"
                                count={stagedFileEntries.length}
                                onActionAll={() => gitController.moveChangePaths(stagedFileEntries.map((file) => file.path), 'unstage')}
                            />
                            {visibleStaged.map((file) => renderEntry(file, {
                                stagedOverride: true,
                                sectionKey: stagedSectionKey(file.path),
                            }))}
                        </>
                    ) : null}
                    {unstagedFileEntries.length > 0 && (!stackedEntriesPending || remainingBudget > 0) ? (
                        <>
                            <WorkspaceGroupHeader
                                kind="unstaged"
                                count={unstagedFileEntries.length}
                                onActionAll={() => gitController.moveChangePaths(unstagedFileEntries.map((file) => file.path), 'stage')}
                                onRevertUnstaged={() => void handleConfirmRevertUnstaged()}
                                isRevertingAll={gitController.isRevertingAll}
                            />
                            {visibleUnstaged.map((file) => renderEntry(file, {
                                stagedOverride: false,
                                sectionKey: file.path,
                            }))}
                        </>
                    ) : null}
                </>
            );
        };

        return (
            <div ref={fileTreeLayoutRef} className={cn('flex min-w-0 flex-1 min-h-0 h-full', flushContent ? 'gap-0' : 'gap-3 px-3 pb-3 pt-2')}>
                {isTreeMode && (
                    <>
                        <section className="flex max-w-[50%] flex-shrink-0 flex-col min-h-0 @max-[559px]/diff-view:hidden" style={{ width: `${fileTreeWidth}px` }}>
                            {workspaceModeActive && isGitRepo === true ? (
                                <WorkspaceChangesSidebar
                                    controller={gitController}
                                    diffStats={status?.diffStats}
                                    selectedPath={selectedWorkspaceEntry?.file.path ?? null}
                                    selectedGroupId={selectedWorkspaceEntry ? (selectedWorkspaceEntry.staged ? 'staged' : 'unstaged') : null}
                                />
                            ) : (
                                <FileTree changedFiles={changedFiles} selectedFile={treeSelectedFile?.path ?? null} onSelectFile={handleSelectFileAndScroll} />
                            )}
                        </section>
                        <div
                            role="separator"
                            aria-orientation="vertical"
                            aria-label={t('diffView.fileTree.resize')}
                            tabIndex={0}
                            onPointerDown={handleFileTreeResizeStart}
                            onKeyDown={handleFileTreeResizeKey}
                            className={cn(
                                'relative w-px shrink-0 cursor-col-resize bg-[var(--interactive-border)]/40 @max-[559px]/diff-view:hidden',
                                'before:absolute before:inset-y-0 before:-inset-s-1 before:-inset-e-1 before:content-[\'\']',
                                'hover:bg-interactive-selection focus-visible:bg-interactive-selection focus-visible:outline-none',
                                draggingFileTree && 'bg-interactive-selection'
                            )}
                        />
                    </>
                )}
                {showFileSidebar && !isTreeMode && (
                    <section
                        className={cn(
                            'hidden lg:flex w-72 flex-col overflow-hidden',
                            flushContent ? 'border-e border-edge-muted bg-background' : 'tr-tile rounded-lg',
                        )}
                    >
                        <div className="flex items-center justify-between px-3 py-1.5 border-b border-edge-muted">
                            <span className="typography-ui-header font-semibold text-foreground">{t('diffView.section.files')}</span>
                            <span className="typography-meta text-muted-foreground">{changedFiles.length}</span>
                        </div>
                        <FileList changedFiles={changedFiles} selectedFile={displayFile} onSelectFile={handleSelectFileAndScroll} />
                    </section>
                )}
                <div className="relative flex flex-1 flex-col min-w-0 min-h-0 h-full">
                    {diffFind.isOpen && (
                        <DiffFindBar
                            query={diffFind.query}
                            onQueryChange={diffFind.setQuery}
                            total={diffFind.matches.length}
                            currentIndex={diffFind.currentIndex}
                            isSearching={diffFind.isSearching}
                            failedCount={diffFind.failedCount}
                            onNext={diffFind.next}
                            onPrevious={diffFind.previous}
                            onClose={diffFind.close}
                            focusNonce={findFocusNonce}
                        />
                    )}
                    <ScrollableOverlay
                        ref={diffScrollRef}
                        outerClassName="min-h-0 flex-1"
                        className="[overflow-anchor:none]"
                        disableHorizontal
                        observeMutations={false}
                        preventOverscroll
                        data-diff-virtual-root
                    >
                        <div className="flex flex-col [overflow-anchor:none] pb-16" data-diff-virtual-content>
                            {isTreeMode
                                ? (workspaceModeActive && isGitRepo === true
                                    ? selectedWorkspaceEntry && renderEntry(selectedWorkspaceEntry.file, {
                                        isSingleFile: true,
                                        stagedOverride: selectedWorkspaceEntry.staged,
                                        sectionKey: selectedWorkspaceEntry.sectionKey,
                                    })
                                    : treeSelectedFile && renderEntry(treeSelectedFile, { isSingleFile: true }))
                                : isWorkspaceGroupedStacked
                                    ? renderGroupedWorkspaceStack()
                                    : (stackedEntriesPending ? changedFiles.slice(0, stackedEntryCount) : changedFiles).map((file) => renderEntry(file))}
                        </div>
                    </ScrollableOverlay>
                    {isWorkspaceGroupedStacked ? (
                        <CompactCommitBar
                            stagedCount={gitController.stagedCount}
                            commitMessage={gitController.commitMessage}
                            onCommitMessageChange={gitController.setCommitMessage}
                            generatedHighlights={gitController.generatedHighlights}
                            onInsertHighlights={gitController.handleInsertHighlights}
                            onGenerateMessage={() => void gitController.generateCommitMessage()}
                            isGeneratingMessage={gitController.isGeneratingMessage}
                            onCommit={() => void gitController.handleCommit()}
                            commitAction={gitController.commitAction}
                            hasPendingIndexMutation={gitController.hasPendingIndexMutation}
                            collapseNonce={commitCollapseNonce}
                        />
                    ) : null}
                </div>
            </div>
        );
    };

    const renderContent = () => {
        if (!effectiveDirectory) {
            return <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">{t('diffView.state.selectSessionDirectory')}</div>;
        }
        if (workspaceModeActive && gitController.shouldHideGitState) {
            return (
                <WorktreeBootstrapState
                    failed={gitController.postBootstrapRefreshFailed}
                    onRetry={gitController.retryPostBootstrapRefresh}
                />
            );
        }
        if (activeDiffScope !== 'turn' && unreadable) {
            return <GitRepositoryUnreadableState directory={unreadable.directory} message={unreadable.message} />;
        }
        if (activeDiffScope !== 'turn' && (isLoadingStatus || isGitRepo === null || (isGitRepo === true && !status))) {
            return <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
                <Icon name="loader-4" className="size-4 animate-spin" />{t('diffView.state.loadingRepositoryStatus')}
            </div>;
        }
        if (activeDiffScope !== 'turn' && isGitRepo === false) {
            if (workspaceModeActive && rootDirectory) {
                return (
                    <NestedRepoResolutionStates
                        root={rootDirectory}
                        rootIsGitRepo={rootIsGitRepo}
                        resolvedIsGitRepo={isGitRepo}
                        nestedRepos={nestedRepos}
                        onRetryDiscovery={gitController.retryNestedRepoDiscovery}
                        emptyStateFooter={
                            gitController.repairActions.includes('open-without-worktree-features') ? (
                                <p className="typography-meta mt-2 text-muted-foreground">
                                    {t('gitView.empty.worktreeFeaturesUnavailable')}
                                </p>
                            ) : undefined
                        }
                    />
                );
            }
            return <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">{t('diffView.state.notGitRepository')}</div>;
        }
        if (activeDiffScope === 'commit') {
            if (commitFilesError) {
                return <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                    <p className="typography-meta text-muted-foreground">{commitFilesError}</p>
                    <Button variant="outline" size="sm" onClick={() => void comparison.refresh()}>{t('diffView.actions.retry')}</Button>
                </div>;
            }
            if (!selectedCommitHash && !commitComparison.loading) {
                return <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
                    {commitComparison.error ?? t('commitComparison.noCommits')}
                </div>;
            }
            if (!commitFiles) {
                return <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
                    <Icon name="loader-4" className="size-4 animate-spin" />{t('diffView.state.loadingDiff')}
                </div>;
            }
        }
        if (activeDiffScope === 'branch') {
            if (!isBranchBaseResolved || (status === null && !qualifiedBranchBase)) {
                return <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
                    <Icon name="loader-4" className="size-4 animate-spin" />{t('diffView.branch.resolvingBase')}
                </div>;
            }
            if (!qualifiedBranchBase) {
                return <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                    <Icon name="git-branch" className="size-6 text-muted-foreground" />
                    <div className="typography-ui-label font-semibold text-foreground">{t('diffView.branch.noBaseTitle')}</div>
                    <div className="max-w-sm typography-micro text-muted-foreground">{t('gitView.pr.toast.baseBranchRequired')}</div>
                </div>;
            }
            if (branchFilesError) {
                return <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                    <div className="typography-ui-label font-semibold text-foreground">{t('diffView.branch.loadError')}</div>
                    <div className="max-w-sm typography-micro text-muted-foreground">{branchFilesError}</div>
                    <Button variant="outline" size="sm" onClick={() => void comparison.refresh()}>{t('diffView.actions.retry')}</Button>
                </div>;
            }
            if (branchFiles === null) {
                return <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
                    <Icon name="loader-4" className="size-4 animate-spin" />{t('diffView.branch.loadingFiles')}
                </div>;
            }
        }
        if (activeDiffScope === 'turn' && turnDiffError) {
            return <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 text-sm text-muted-foreground">
                <div className="typography-ui-label font-semibold text-foreground">{t('diffView.state.failedToLoadDiff')}</div>
                <div className="typography-meta max-w-[32rem] text-center">{turnDiffError}</div>
                <button type="button" className="typography-ui-label text-primary hover:underline" onClick={retryTurnDiff}>{t('diffView.actions.retry')}</button>
            </div>;
        }
        if (activeDiffScope === 'turn' && (!turnDiffLoaded || pendingTurnDiffFile) && currentSessionId) {
            return <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
                <Icon name="loader-4" className="size-4 animate-spin" />{t('diffView.state.loadingChanges')}
            </div>;
        }
        if (changedFiles.length === 0) {
            if (workspaceModeActive && isGitRepo === true) {
                return (
                    <div className="flex flex-1 items-center justify-center px-4">
                        <GitEmptyState key={gitController.openingCount} onOpenStashes={gitController.openStashes} />
                    </div>
                );
            }
            return <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
                {activeDiffScope === 'turn' ? t('diffView.state.noLastTurnChanges')
                    : activeDiffScope === 'commit' ? t('commitComparison.emptyDiff')
                    : activeDiffScope === 'branch' && qualifiedBranchBase ? t('diffView.branch.empty', { base: branchRefLabel(qualifiedBranchBase) })
                    : t('diffView.state.cleanWorkingTree')}
            </div>;
        }
        return renderStackedDiffView();
    };

    const showWorkspaceHeaderControls = workspaceModeActive && isGitRepo === true && Boolean(status) && !gitController.shouldHideGitState;
    const showInProgressBanner = showWorkspaceHeaderControls && Boolean(
        rootDirectory && (
            status?.mergeInProgress?.head
            || status?.rebaseInProgress?.headName
            || status?.rebaseInProgress?.onto
        )
    );

    return (
        <div
            ref={diffRootRef}
            data-find-surface=""
            className="@container/diff-view flex h-full flex-col overflow-hidden bg-background"
        >
            <DiffViewToolbar
                hasFiles={changedFiles.length > 0}
                isMobileLayout={isMobileLayout}
                showSidebarToggle={canUseSplitLayout}
                diffFileListMode={diffFileListMode}
                setDiffFileListMode={setDiffFileListMode}
                diffWrapLines={diffWrapLines}
                setDiffWrapLines={setDiffWrapLines}
                diffWrapLinesStore={diffWrapLinesStore}
                diffHideWhitespace={diffHideWhitespace}
                setDiffHideWhitespace={setDiffHideWhitespace}
                currentLayoutForAllFiles={currentLayoutForAllFiles}
                handleHeaderLayoutChange={handleHeaderLayoutChange}
                repositoryMenu={repositoryMenu}
            >
                {repositoryOptions ? (
                    <NestedRepoPicker
                        repositories={repositoryOptions}
                        selectedRepository={nestedGitDirectory ?? null}
                        onSelectRepository={(repository) => {
                            if (rootDirectory) selectNestedRepo(rootDirectory, repository);
                        }}
                        repositoryRoot={rootDirectory ?? undefined}
                    />
                ) : null}
                {!isMobile && !foreign && (
                    activeDiffScope !== 'all' ? (
                        <ChangeScopeSelector
                            scope={activeDiffScope}
                            workingCount={workingFileCount}
                            stagedCount={stagedFileCount}
                            workspaceCount={workspaceFileCount}
                            turnCount={turnFileCount}
                            branchCount={branchFileCount}
                            commitCount={activeDiffScope === 'commit' ? commitFiles?.length ?? null : null}
                            showCommitOption
                            showBranchOption={showBranchOption}
                            layout={canUseSegmentedScope ? 'segmented' : 'dropdown'}
                            onScopeChange={(scope) => {
                                setActiveDiffScope(scope);
                                onDiffScopeChange?.(scope);
                            }}
                        />
                    ) : (
                        <div className="flex items-center gap-1 rounded-md px-2 py-1 text-muted-foreground shrink-0">
                            <span className="typography-ui-label font-semibold text-foreground">
                                {isLoadingStatus && !status
                                    ? t('diffView.state.loadingChanges')
                                    : (changedFiles.length === 1
                                        ? t('diffView.summary.changedFilesSingle', { count: changedFiles.length })
                                        : t('diffView.summary.changedFilesPlural', { count: changedFiles.length }))}
                            </span>
                        </div>
                    )
                )}
                {showWorkspaceHeaderControls && status ? (
                    <div data-git-header-pickers="" className="flex min-w-0 items-center gap-1">
                        {gitController.worktreeMetadata && !isMobile ? (
                            <WorktreeBranchDisplay
                                currentBranch={status.current}
                                onRename={gitController.handleRenameBranch}
                            />
                        ) : (
                            <BranchSelector
                                directory={effectiveDirectory ?? ''}
                                currentBranch={status.current}
                                localBranches={gitController.localBranches}
                                remoteBranches={gitController.remoteBranches}
                                branchInfo={gitController.branches?.branches}
                                currentBranchAhead={status.ahead}
                                onCheckout={gitController.handleCheckoutBranch}
                                onCreate={gitController.handleCreateBranch}
                                switchBlockedNotice={(status.files?.length ?? 0) > 0 ? t('gitView.branch.switchBlockedNotice') : null}
                            />
                        )}
                    </div>
                ) : null}
                {activeDiffScope === 'branch' && (
                    <BranchComparisonSelector
                        key={JSON.stringify([effectiveDirectory, currentBranch])}
                        branches={branches?.all ?? []}
                        defaultBranches={branches?.defaultBranches}
                        primaryRemote={status?.tracking?.split('/')[0]}
                        currentBranch={currentBranch}
                        base={qualifiedBranchBase}
                        automatic={branchBaseSource !== 'chosen'}
                        onSelect={(base) => {
                            if (effectiveDirectory && currentBranch) setBaseOverride(effectiveDirectory, currentBranch, base);
                        }}
                        onSelectAutomatic={() => {
                            if (effectiveDirectory && currentBranch) clearBaseOverride(effectiveDirectory, currentBranch);
                        }}
                    />
                )}
                {activeDiffScope === 'commit' && (
                    <CommitComparisonSelector
                        key={JSON.stringify([effectiveDirectory, currentBranch])}
                        commits={commitComparison.commits}
                        selectedHash={selectedCommitHash}
                        loading={commitComparison.loading}
                        error={commitComparison.error}
                        onSelect={commitComparison.select}
                        onRefresh={() => void commitComparison.refresh()}
                    />
                )}
                <div className="ms-auto flex shrink-0 items-center gap-1">
                    {showWorkspaceHeaderControls ? gitController.transfers.controls : null}
                    {!isTreeMode && changedFiles.length > 0 && (
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={handleExpandOrCollapseAll}
                                    aria-label={expandedFiles.size > 0 ? t('diffView.actions.collapseAll') : t('diffView.actions.expandAll')}
                                    className="h-7 w-7 flex-shrink-0 p-0 text-muted-foreground hover:text-foreground"
                                >
                                    <Icon name="expand-up-down" className="size-4" />
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent side="bottom" sideOffset={6}>
                                {expandedFiles.size > 0 ? t('contextTooltips.diff.collapseAll') : t('contextTooltips.diff.expandAll')}
                            </TooltipContent>
                        </Tooltip>
                    )}
                </div>
            </DiffViewToolbar>
            {showWorkspaceHeaderControls ? gitController.transfers.feedback : null}
            {showInProgressBanner && status ? (
                <InProgressOperationBanner
                    mergeInProgress={status.mergeInProgress}
                    rebaseInProgress={status.rebaseInProgress}
                    onContinue={gitController.handleContinueOperation}
                    onAbort={gitController.handleAbortOperation}
                    onResolveWithAI={gitController.handleResolveWithAIFromBanner}
                    conflictCount={gitController.conflictCount}
                    isLoading={gitController.isLoading}
                />
            ) : null}
            {activeDiffScope === 'turn' ? (
                <TurnDiffEvidenceBanner
                    unverifiedFiles={turnUnverifiedFiles}
                    empty={turnDiffLoaded && changedFiles.length === 0}
                    isGitRepo={isGitRepo === true}
                    summaryItems={turnSummaryItems}
                    onSelectFile={handleSelectFileAndScroll}
                    onSwitchToWorking={isGitRepo === true ? () => {
                        setActiveDiffScope('working');
                        onDiffScopeChange?.('working');
                    } : undefined}
                />
            ) : null}
            {renderContent()}
            {changedFiles.length > 0 && canUseSplitLayout ? <DiffReviewShortcutBar /> : null}
            {!foreign && effectiveDirectory ? <GitWorkspaceDialogs controller={gitController} /> : null}
            {revertAllConfirm.dialog}
        </div>
    );
};
