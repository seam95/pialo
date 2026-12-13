import React from 'react';
import { type GitPathDiffBatchEntry } from '@/lib/api/types';
import { GitPathUnavailableError } from '@/lib/api/git-path-diff';
import { hasFileVersionsDiff } from '@/lib/toolHelpers';
import { type FileDiffMetadata } from '@pierre/diffs';
import { type DiffFindMatch } from '@/lib/diff/diffFind';
import { resolveFindDiff, useDiffFind, type DiffFindLayout, type DiffFindNestedSources, type DiffFindSource } from '../diffFind/useDiffFind';
import { useDiffFindSurface } from '../diffFind/useDiffFindSurface';
import { createFindDiffBatchReader } from '../diffFind/findDiffBatch';
import type { FileEntry, DiffFindReveal, DiffScope, DiffData, ComparisonDiffResult } from './types';
import {
    isStagedStatusFile, isWorkingStatusFile, toAbsolutePath, createTextDiffDataFromPatch, diffDataToFileDiff,
    findPayloadRevision, isFindRevealFor, toNestedFileEntries,
} from './diffData';
import { FULL_CONTEXT_DIFF_LINES, DEFAULT_CONTEXT_DIFF_LINES } from './diffContextLines';
import type { GitAPI } from '@/lib/api/types';

export interface WorkspaceDiffEntry {
    file: FileEntry;
    staged: boolean;
    sectionKey: string;
}

interface DiffViewFindOptions {
    effectiveDirectory: string | undefined;
    git: GitAPI;
    diffHideWhitespace: boolean;
    activeDiffScope: DiffScope;
    workingTreeRevision: number;
    fileDiffRefreshNonce: Map<string, number>;
    displayFile: string | null;
    displayFileStaged: boolean;
    setDisplayFile: React.Dispatch<React.SetStateAction<string | null>>;
    setDisplayFileStaged: React.Dispatch<React.SetStateAction<boolean>>;
    expandStackedFile: (path: string) => void;
    diffRootRef: React.RefObject<HTMLDivElement | null>;
    lastTurnDiffData: Map<string, DiffData>;
    comparisonDiffData: ReadonlyMap<string, ComparisonDiffResult>;
    loadFullComparisonDiff: ((path: string) => Promise<ComparisonDiffResult>) | undefined;
    fetchComparisonDiffEntry: (path: string, fullContext?: boolean) => Promise<ComparisonDiffResult>;
    changedFiles: FileEntry[];
    workspaceEntries?: readonly WorkspaceDiffEntry[];
    getLayoutForFile: (file: FileEntry) => 'inline' | 'side-by-side';
    getFileStaged: (path: string) => boolean;
    scrollToFile: (path: string) => boolean;
    isTreeMode: boolean;
    visible: boolean;
}

export function useDiffViewFind({
    effectiveDirectory, git, diffHideWhitespace, getFileStaged, activeDiffScope, lastTurnDiffData, comparisonDiffData,
    loadFullComparisonDiff, fetchComparisonDiffEntry, getLayoutForFile, changedFiles, workspaceEntries, workingTreeRevision,
    fileDiffRefreshNonce, isTreeMode, displayFile, displayFileStaged, setDisplayFile, setDisplayFileStaged, expandStackedFile, scrollToFile,
    visible, diffRootRef,
}: DiffViewFindOptions) {
    const [findFullContextFiles, setFindFullContextFiles] = React.useState<ReadonlySet<string>>(() => new Set());
    const handleFullContextChange = React.useCallback((path: string, full: boolean) => {
        setFindFullContextFiles((previous) => {
            if (previous.has(path) === full) return previous;
            const next = new Set(previous);
            if (full) next.add(path);
            else next.delete(path);
            return next;
        });
    }, []);

    const readNestedRepositoryForFind = React.useCallback(async (
        rowPath: string,
        layout: DiffFindLayout,
        revision: string,
    ): Promise<DiffFindNestedSources | null> => {
        if (!effectiveDirectory) return null;
        const nestedDirectory = toAbsolutePath(effectiveDirectory, rowPath);
        const status = await git.getGitStatus(nestedDirectory, { fresh: true });
        return {
            nestedSources: toNestedFileEntries(status).map((nestedFile) => ({
                filePath: `${rowPath}${nestedFile.path}`,
                layout,
                revision,
                load: async () => {
                    if (hasFileVersionsDiff(nestedFile.path)) return null;
                    if (!git.getGitDiff) return null;
                    const staged = isStagedStatusFile(nestedFile) && !isWorkingStatusFile(nestedFile);
                    const response = await git.getGitDiff(nestedDirectory, { path: nestedFile.path, staged, contextLines: DEFAULT_CONTEXT_DIFF_LINES, previousPath: nestedFile.previousPath });
                    const data = { ...createTextDiffDataFromPatch(nestedFile.path, response.diff, 'patch'), submodule: response.submodule };
                    return resolveFindDiff(diffDataToFileDiff(nestedFile.path, data), diffHideWhitespace);
                },
            })),
        };
    }, [diffHideWhitespace, effectiveDirectory, git]);

    const [readFindDiffBatch] = React.useState(createFindDiffBatchReader);
    const diffFindEntriesRef = React.useRef<readonly { filePath: string; staged: boolean; revision: string }[]>([]);
    const readBatchedDiffForFind = React.useCallback((
        directory: string,
        filePath: string,
        revision: string,
        staged: boolean,
        fullContext: boolean,
    ): Promise<GitPathDiffBatchEntry | null> => {
        if (!git.getGitDiffs) return Promise.resolve(null);
        const peers = diffFindEntriesRef.current
            .filter((entry) => !hasFileVersionsDiff(entry.filePath)
                && entry.staged === staged
                && findFullContextFiles.has(entry.filePath) === fullContext)
            .map((entry) => ({ filePath: entry.filePath, revision: entry.revision }));
        return readFindDiffBatch({
            directory,
            filePath,
            revision,
            staged,
            contextLines: fullContext ? FULL_CONTEXT_DIFF_LINES : DEFAULT_CONTEXT_DIFF_LINES,
            peers,
            getGitDiffs: (target, options) => git.getGitDiffs?.(target, options) ?? Promise.resolve([]),
        });
    }, [findFullContextFiles, git, readFindDiffBatch]);

    const loadFileDiffForFind = React.useCallback(async (
        file: FileEntry,
        revision: string,
        stagedOverride?: boolean,
    ): Promise<FileDiffMetadata | DiffFindNestedSources | null> => {
        const filePath = file.path;
        const fullContext = findFullContextFiles.has(filePath);
        if (activeDiffScope === 'turn') {
            const data = lastTurnDiffData.get(filePath);
            return resolveFindDiff(data ? diffDataToFileDiff(filePath, data) : null, diffHideWhitespace);
        }
        if (activeDiffScope === 'branch' || activeDiffScope === 'commit') {
            const entry = comparisonDiffData.get(filePath);
            if (!fullContext && entry?.status === 'ready') {
                return resolveFindDiff(diffDataToFileDiff(filePath, entry.data), diffHideWhitespace);
            }
            if (!fullContext && entry?.status === 'loading') return null;
            const result = fullContext && loadFullComparisonDiff
                ? await loadFullComparisonDiff(filePath)
                : await fetchComparisonDiffEntry(filePath);
            if (result.status !== 'ready') throw new Error(result.status === 'error' ? result.message : 'Diff not loaded');
            return resolveFindDiff(diffDataToFileDiff(filePath, result.data), diffHideWhitespace);
        }
        if (!effectiveDirectory || hasFileVersionsDiff(filePath)) return null;
        if (!git.getGitDiff) return null;
        const getGitDiff = git.getGitDiff;
        const staged = stagedOverride ?? getFileStaged(filePath);
        const contextLines = fullContext ? FULL_CONTEXT_DIFF_LINES : DEFAULT_CONTEXT_DIFF_LINES;
        const previousPath = file.previousPath;
        let response: Awaited<ReturnType<typeof getGitDiff>>;
        try {
            const batched = previousPath ? null : await readBatchedDiffForFind(effectiveDirectory, filePath, revision, staged, fullContext);
            if (batched && !batched.ok && batched.reason) throw new GitPathUnavailableError(batched.error, batched.reason);
            response = batched?.ok
                ? batched.diff
                : await getGitDiff(effectiveDirectory, { path: filePath, staged, contextLines, previousPath });
        } catch (error) {
            if (!(error instanceof GitPathUnavailableError)) throw error;
            if (error.reason === 'nested_repository') return readNestedRepositoryForFind(filePath, getLayoutForFile(file), revision);
            return null;
        }
        const next = { ...createTextDiffDataFromPatch(filePath, response.diff, fullContext ? 'full' : 'patch'), submodule: response.submodule };
        return resolveFindDiff(diffDataToFileDiff(filePath, next), diffHideWhitespace);
    }, [activeDiffScope, comparisonDiffData, diffHideWhitespace, effectiveDirectory, fetchComparisonDiffEntry, findFullContextFiles, getFileStaged, getLayoutForFile, git, lastTurnDiffData, loadFullComparisonDiff, readBatchedDiffForFind, readNestedRepositoryForFind]);

    const loadFileDiffForFindRef = React.useRef(loadFileDiffForFind);
    loadFileDiffForFindRef.current = loadFileDiffForFind;

    const findRangeEntries = activeDiffScope === 'branch' || activeDiffScope === 'commit'
        ? comparisonDiffData
        : null;
    const findTurnEntries = activeDiffScope === 'turn' ? lastTurnDiffData : null;
    const findUsesLocalRead = activeDiffScope === 'all' || activeDiffScope === 'working' || activeDiffScope === 'staged';
    const resolvedEntries = React.useMemo<readonly WorkspaceDiffEntry[]>(() => {
        if (workspaceEntries) return workspaceEntries;
        return changedFiles.map((file) => ({
            file,
            staged: getFileStaged(file.path),
            sectionKey: file.path,
        }));
    }, [changedFiles, getFileStaged, workspaceEntries]);

    const { diffFindSources, diffFindEntries } = React.useMemo(() => {
        const sources: DiffFindSource[] = [];
        const entries: Array<{ filePath: string; staged: boolean; revision: string }> = [];
        for (const entry of resolvedEntries) {
            const { file, staged, sectionKey } = entry;
            const rangeEntry = findRangeEntries?.get(file.path);
            const content = findRangeEntries
                ? `${rangeEntry?.status ?? 'absent'}:${findPayloadRevision(rangeEntry)}`
                : findTurnEntries
                    ? findPayloadRevision(findTurnEntries.get(file.path))
                    : findUsesLocalRead
                        ? `${staged ? 'staged' : 'unstaged'}:${workingTreeRevision + (fileDiffRefreshNonce.get(file.path) ?? 0)}`
                        : 'local';
            const revision = `${diffHideWhitespace ? 'hide' : 'show'}|${findFullContextFiles.has(file.path) ? 'full' : 'patch'}|${content}`;
            entries.push({ filePath: file.path, staged, revision });
            sources.push({
                filePath: sectionKey,
                layout: getLayoutForFile(file),
                revision,
                load: () => loadFileDiffForFindRef.current(file, revision, staged),
            });
        }
        return { diffFindSources: sources, diffFindEntries: entries };
    }, [diffHideWhitespace, fileDiffRefreshNonce, findFullContextFiles, findRangeEntries, findTurnEntries, findUsesLocalRead, getLayoutForFile, resolvedEntries, workingTreeRevision]);

    diffFindEntriesRef.current = diffFindEntries;
    const diffFind = useDiffFind({ sources: diffFindSources });

    const [findReveal, setFindReveal] = React.useState<DiffFindReveal | null>(null);
    const resolvedEntriesRef = React.useRef(resolvedEntries);
    resolvedEntriesRef.current = resolvedEntries;
    const revealFindMatch = React.useCallback((match: DiffFindMatch) => {
        const matchedEntry = resolvedEntriesRef.current.find((entry) => isFindRevealFor(entry.sectionKey, match.filePath));
        const revealSectionKey = matchedEntry?.sectionKey ?? match.filePath;
        const targetPath = matchedEntry?.file.path ?? match.filePath;
        const targetStaged = matchedEntry?.staged ?? (activeDiffScope === 'staged');
        setFindReveal((previous) => ({ key: match.filePath, nonce: (previous?.nonce ?? 0) + 1 }));
        if (isTreeMode && (targetPath !== displayFile || targetStaged !== displayFileStaged)) {
            setDisplayFile(targetPath);
            setDisplayFileStaged(targetStaged);
        }
        expandStackedFile(revealSectionKey);
        scrollToFile(revealSectionKey);
    }, [activeDiffScope, displayFile, displayFileStaged, expandStackedFile, isTreeMode, scrollToFile]);

    const { registerViewer: registerViewerRef, openOnWord: handleFindWordRequest, focusNonce: findFocusNonce } = useDiffFindSurface({
        find: diffFind,
        visible,
        rootRef: diffRootRef,
        reveal: revealFindMatch,
    });

    return { handleFullContextChange, diffFind, findReveal, registerViewerRef, handleFindWordRequest, findFocusNonce };
}
