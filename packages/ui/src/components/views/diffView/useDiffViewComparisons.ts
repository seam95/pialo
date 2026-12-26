import React from 'react';
import { useCommitComparison } from '@/hooks/useCommitComparison';
import { useGitComparison, type GitComparisonSource } from '@/hooks/useGitComparison';
import { useGitStore } from '@/stores/useGitStore';
import { useGitBaseBranchStore } from '@/stores/useGitBaseBranchStore';
import { useBranchComparisonBase } from '@/hooks/useBranchComparisonBase';
import {
    branchPathRevisions, canChooseBranchBase, coerceDiffScope, isBranchScopeAvailable, isBranchScopeDefinitelyUnavailable, useRangeKeyedCache,
    useBoundedDirectoryRetry,
} from '../branchDiffScope';
import { statusToGitCode } from '../turnSnapshotDiff';
import { isDocumentVersions } from '../files/documentVersions';
import { isOfficePreviewFile } from '@/lib/toolHelpers';
import { useLastTurnDiff } from '../useLastTurnDiff';
import type { DiffCommentOrigin } from '@/lib/diffCommentOrigin';

import type { FileEntry, DiffData, DiffScope, ComparisonDiffResult, DiffViewProps } from './types';
import { EMPTY_COMPARISON_DIFF, isNewStatusFile, isStagedStatusFile, isWorkingStatusFile, createTextDiffDataFromPatch } from './diffData';
import { FULL_CONTEXT_DIFF_LINES, DEFAULT_CONTEXT_DIFF_LINES } from './diffContextLines';
import type { GitAPI, GitStatus } from '@/lib/api/types';
import type { useI18n } from '@/lib/i18n';

const BRANCH_METADATA_MAX_ATTEMPTS = 3;

interface DiffViewComparisonsOptions {
    currentSessionId: string | null;
    rootDirectory: string | undefined;
    activeDiffScope: DiffScope;
    status: GitStatus | null;
    effectiveDirectory: string | undefined;
    setActiveDiffScope: React.Dispatch<React.SetStateAction<DiffScope>>;
    fetchBranches: ReturnType<typeof useGitStore.getState>['fetchBranches'];
    git: GitAPI;
    isGitRepo: boolean | null;
    expandedFiles: Set<string>;
    t: ReturnType<typeof useI18n>['t'];
    visible: boolean;
    onDiffScopeChange: DiffViewProps['onDiffScopeChange'];
    diffScope: DiffScope | null;
    turnId?: string | null;
}

export function useDiffViewComparisons({
    currentSessionId, rootDirectory, visible, activeDiffScope, status, effectiveDirectory, setActiveDiffScope,
    onDiffScopeChange, fetchBranches, git, isGitRepo, diffScope, turnId = null, expandedFiles, t,
}: DiffViewComparisonsOptions) {
    const {
        diffs: lastTurnDiffs,
        unverifiedFiles: turnUnverifiedFiles,
        count: turnFileCount,
        loaded: turnDiffLoaded,
        settled: turnDiffSettled,
        error: turnDiffError,
        retry: retryTurnDiff,
    } = useLastTurnDiff(currentSessionId, rootDirectory ?? undefined, { enabled: visible, live: activeDiffScope === 'turn', turnId });

    const lastTurnDiffData = React.useMemo(() => {
        const map = new Map<string, DiffData>();
        for (const diff of lastTurnDiffs) {
            if (!diff.file) continue;
            if (typeof diff.patch === 'string') {
                map.set(diff.file, createTextDiffDataFromPatch(diff.file, diff.patch, 'patch'));
                continue;
            }
            map.set(diff.file, {
                original: diff.before ?? '',
                modified: diff.after ?? '',
                contextMode: 'full',
            });
        }
        return map;
    }, [lastTurnDiffs]);

    const workspaceFileCount = status?.files?.length ?? 0;

    const workingFileCount = React.useMemo(() => {
        if (!status?.files) return 0;
        return status.files.filter(isWorkingStatusFile).length;
    }, [status]);

    const stagedFileCount = React.useMemo(() => {
        if (!status?.files) return 0;
        return status.files.filter(isStagedStatusFile).length;
    }, [status]);

    const currentBranch = status?.current ?? null;
    const commitComparison = useCommitComparison(effectiveDirectory ?? null, currentBranch, visible && activeDiffScope === 'commit');
    const selectedCommitHash = commitComparison.selectedCommit?.hash ?? null;
    const branches = useGitStore((state) => (effectiveDirectory ? state.directories.get(effectiveDirectory)?.branches ?? null : null));
    const isLoadingBranches = useGitStore((state) => (effectiveDirectory ? state.directories.get(effectiveDirectory)?.isLoadingBranches ?? false : false));

    const startBranchMetadataFetch = React.useCallback(() => {
        if (effectiveDirectory) {
            void fetchBranches(effectiveDirectory, git);
        }
    }, [effectiveDirectory, fetchBranches, git]);
    const branchMetadataExhausted = useBoundedDirectoryRetry(
        effectiveDirectory ?? null,
        visible && isGitRepo !== false,
        isLoadingBranches,
        Boolean(branches),
        startBranchMetadataFetch,
        BRANCH_METADATA_MAX_ATTEMPTS
    );

    const setBaseOverride = useGitBaseBranchStore((state) => state.setOverride);
    const clearBaseOverride = useGitBaseBranchStore((state) => state.clearOverride);
    const remoteNames = React.useMemo(() => {
        const all = branches?.all ?? [];
        return new Set(all
            .filter((name) => name.startsWith('remotes/'))
            .map((name) => name.slice('remotes/'.length).split('/')[0]));
    }, [branches]);
    const { base: qualifiedBranchBase, source: branchBaseSource, resolved: isBranchBaseResolved, revision: branchRevision } = useBranchComparisonBase(
        effectiveDirectory ?? null,
        currentBranch,
        visible && isGitRepo !== false,
        { branches, remoteNames, primaryRemote: null },
    );
    const canChooseBase = canChooseBranchBase(activeDiffScope, currentBranch, qualifiedBranchBase, branches?.all);
    const showBranchOption = isBranchScopeAvailable(currentBranch, qualifiedBranchBase) || canChooseBase;
    const isBranchStatusResolved = status !== null;
    const branchScopeDefinitelyUnavailable = isGitRepo === false
        || branchMetadataExhausted
        || isBranchScopeDefinitelyUnavailable(
            currentBranch,
            qualifiedBranchBase,
            isBranchStatusResolved,
            isBranchBaseResolved && !canChooseBase
        );
    const [comparisonRetryRevision, setComparisonRetryRevision] = React.useState(0);

    React.useEffect(() => {
        const coercedScope = coerceDiffScope(activeDiffScope, !branchScopeDefinitelyUnavailable);
        if (coercedScope !== activeDiffScope) {
            setActiveDiffScope(coercedScope);
            if (coercedScope === 'working' && diffScope !== null) {
                onDiffScopeChange?.('working');
            }
        }
    }, [activeDiffScope, branchScopeDefinitelyUnavailable, diffScope, onDiffScopeChange, setActiveDiffScope]);

    const comparisonSource = React.useMemo<GitComparisonSource | null>(() => {
        if (activeDiffScope === 'commit' && selectedCommitHash) return { kind: 'commit', hash: selectedCommitHash };
        if (activeDiffScope === 'branch' && qualifiedBranchBase && currentBranch) {
            return { kind: 'branch', baseRef: qualifiedBranchBase, headRef: currentBranch };
        }
        return null;
    }, [activeDiffScope, qualifiedBranchBase, currentBranch, selectedCommitHash]);
    const commentOrigin = React.useMemo<DiffCommentOrigin | undefined>(() => {
        if (!comparisonSource) return undefined;
        return comparisonSource.kind === 'commit'
            ? { kind: 'commit', hash: comparisonSource.hash }
            : { kind: 'branch', baseRef: comparisonSource.baseRef, headRef: comparisonSource.headRef };
    }, [comparisonSource]);
    const comparison = useGitComparison(effectiveDirectory ?? null, comparisonSource, visible, activeDiffScope === 'branch' ? branchRevision : '');
    const { fetchDiff: loadComparisonDiff, fetchVersions: loadComparisonVersions } = comparison;
    const commitFiles = activeDiffScope === 'commit' ? comparison.files : null;
    const commitFilesError = activeDiffScope === 'commit' ? comparison.error : null;
    const branchFiles = activeDiffScope === 'branch' ? comparison.files : null;
    const branchFilesError = activeDiffScope === 'branch' ? comparison.error : null;

    const comparisonRangeKey = comparison.files ? comparison.key : null;
    const comparisonPathsKey = React.useMemo(
        () => (activeDiffScope === 'branch' || activeDiffScope === 'commit' ? Array.from(expandedFiles).sort().join('\0') : ''),
        [activeDiffScope, expandedFiles]
    );

    const fetchComparisonDiffEntry = React.useCallback(
        async (filePath: string, fullContext = false): Promise<ComparisonDiffResult> => {
            try {
                if (isOfficePreviewFile(filePath)) {
                    const versions = await loadComparisonVersions(filePath);
                    return {
                        status: 'ready',
                        data: isDocumentVersions(versions.original, versions.modified)
                            ? { ...versions, contextMode: 'full' }
                            : { original: '', modified: '', isBinary: true, contextMode: 'full' },
                    };
                }
                const response = await loadComparisonDiff(filePath, fullContext ? FULL_CONTEXT_DIFF_LINES : DEFAULT_CONTEXT_DIFF_LINES);
                return { status: 'ready', data: createTextDiffDataFromPatch(filePath, response.diff, fullContext ? 'full' : 'patch') };
            } catch (error) {
                return { status: 'error', message: error instanceof Error ? error.message : t('diffView.state.failedToLoadDiff') };
            }
        },
        [loadComparisonDiff, loadComparisonVersions, t]
    );

    const loadFullComparisonDiff = React.useMemo(
        () => activeDiffScope === 'branch' || activeDiffScope === 'commit'
            ? (filePath: string) => fetchComparisonDiffEntry(filePath, true)
            : undefined,
        [activeDiffScope, fetchComparisonDiffEntry]
    );

    const branchDiffRevisions = React.useMemo(
        () => activeDiffScope === 'branch' ? branchPathRevisions(branchFiles, branchRevision) : undefined,
        [activeDiffScope, branchFiles, branchRevision]
    );
    const comparisonDiffData = useRangeKeyedCache<ComparisonDiffResult>(
        comparisonRangeKey,
        visible ? comparisonPathsKey : '',
        comparisonRangeKey ? fetchComparisonDiffEntry : null,
        EMPTY_COMPARISON_DIFF,
        JSON.stringify([0, comparisonRetryRevision]),
        branchDiffRevisions
    );

    const branchFileCount = branchFiles?.length ?? null;

    const stagedFileEntries: FileEntry[] = React.useMemo(() => {
        if (!status?.files) return [];
        const diffStats = status.diffStats;
        return status.files
            .filter(isStagedStatusFile)
            .map((file) => {
                const stats = diffStats?.staged?.[file.path];
                return {
                    ...file,
                    insertions: stats?.insertions ?? 0,
                    deletions: stats?.deletions ?? 0,
                    isNew: isNewStatusFile(file),
                };
            })
            .sort((a, b) => a.path.localeCompare(b.path));
    }, [status]);

    const unstagedFileEntries: FileEntry[] = React.useMemo(() => {
        if (!status?.files) return [];
        const diffStats = status.diffStats;
        return status.files
            .filter(isWorkingStatusFile)
            .map((file) => {
                const stats = diffStats?.working?.[file.path];
                return {
                    ...file,
                    insertions: stats?.insertions ?? 0,
                    deletions: stats?.deletions ?? 0,
                    isNew: isNewStatusFile(file),
                };
            })
            .sort((a, b) => a.path.localeCompare(b.path));
    }, [status]);

    const changedFiles: FileEntry[] = React.useMemo(() => {
        if (activeDiffScope === 'commit') {
            return (comparison.files ?? []).map((file) => ({
                path: file.path, index: '', working_dir: file.status, previousPath: file.previousPath,
                insertions: file.insertions, deletions: file.deletions, isNew: file.status === 'A',
            }));
        }
        if (activeDiffScope === 'branch') {
            return (branchFiles ?? [])
                .map((file) => ({
                    path: file.path,
                    index: '',
                    working_dir: file.status,
                    previousPath: file.previousPath,
                    insertions: 0,
                    deletions: 0,
                    isNew: file.status === 'A',
                }))
                .sort((a, b) => a.path.localeCompare(b.path));
        }

        if (activeDiffScope === 'turn') {
            return lastTurnDiffs
                .map((diff) => ({
                    path: diff.file ?? '',
                    index: '',
                    working_dir: statusToGitCode(diff.status),
                    insertions: diff.additions ?? 0,
                    deletions: diff.deletions ?? 0,
                    isNew: diff.status === 'added',
                }))
                .filter((file) => file.path)
                .sort((a, b) => a.path.localeCompare(b.path));
        }

        if (!status?.files) return [];
        const diffStats = status.diffStats;

        return status.files
            .map((file) => {
                const staged = diffStats?.staged?.[file.path];
                const working = diffStats?.working?.[file.path];
                return {
                    ...file,
                    insertions: (staged?.insertions ?? 0) + (working?.insertions ?? 0),
                    deletions: (staged?.deletions ?? 0) + (working?.deletions ?? 0),
                    isNew: isNewStatusFile(file),
                };
            })
            .sort((a, b) => a.path.localeCompare(b.path));
    }, [activeDiffScope, branchFiles, comparison.files, lastTurnDiffs, status]);

    const changedFilePathsKey = React.useMemo(
        () => changedFiles.map((file) => file.path).join('\0'),
        [changedFiles],
    );

    return {
        lastTurnDiffs, turnUnverifiedFiles, turnFileCount, turnDiffLoaded, turnDiffSettled, turnDiffError, retryTurnDiff, lastTurnDiffData,
        workspaceFileCount, workingFileCount, stagedFileCount, stagedFileEntries, unstagedFileEntries,
        currentBranch, commitComparison, selectedCommitHash, branches,
        setBaseOverride, clearBaseOverride, qualifiedBranchBase, branchBaseSource, isBranchBaseResolved,
        showBranchOption, setComparisonRetryRevision, commentOrigin, comparison, commitFiles, commitFilesError,
        branchFiles, branchFilesError, fetchComparisonDiffEntry, loadFullComparisonDiff, comparisonDiffData,
        branchFileCount, changedFiles, changedFilePathsKey,
    };
}
