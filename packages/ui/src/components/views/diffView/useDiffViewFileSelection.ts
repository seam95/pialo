import React from 'react';
import { buildDiffTreeRows } from '../diffFileTree';
import { useKeybinds } from '@/hooks/useKeybind';
import type { FileEntry } from './types';

interface DiffViewFileSelectionOptions {
    isTreeMode: boolean;
    changedFiles: FileEntry[];
    workspaceNavigationEntries?: ReadonlyArray<{ path: string; staged: boolean; sectionKey: string }>;
    onSelectWorkspaceEntry?: (path: string, staged: boolean) => void;
    activeWorkspaceSelection?: { path: string; staged: boolean } | null;
    displayFile: string | null;
    expandedFiles: Set<string>;
    expandStackedFile: (path: string) => void;
    cancelPendingScrollAlignment: () => void;
    setDisplayFile: React.Dispatch<React.SetStateAction<string | null>>;
    setDisplayFileStaged: React.Dispatch<React.SetStateAction<boolean>>;
    diffScrollRef: React.RefObject<HTMLElement | null>;
    shouldPinAfterAlignRef: React.RefObject<boolean>;
    pendingScrollTargetRef: React.RefObject<string | null>;
    setScrollRequestNonce: React.Dispatch<React.SetStateAction<number>>;
    scrollToFile: (path: string) => boolean;
    visible: boolean;
    forcedStaged: boolean | null;
    displayFileStaged: boolean;
}

export function useDiffViewFileSelection({
    isTreeMode, changedFiles, workspaceNavigationEntries, onSelectWorkspaceEntry, activeWorkspaceSelection,
    displayFile, expandedFiles, expandStackedFile, cancelPendingScrollAlignment,
    setDisplayFile, setDisplayFileStaged, diffScrollRef, shouldPinAfterAlignRef, pendingScrollTargetRef,
    setScrollRequestNonce, scrollToFile, visible, forcedStaged, displayFileStaged,
}: DiffViewFileSelectionOptions) {
    const getFileStaged = React.useCallback((path: string) => {
        if (forcedStaged !== null) {
            return forcedStaged;
        }
        return displayFileStaged && path === displayFile;
    }, [displayFile, displayFileStaged, forcedStaged]);
    const handleSelectFile = React.useCallback((value: string) => {
        void value;
    }, []);
    const treeFileOrder = React.useMemo(
        () => (isTreeMode
            ? buildDiffTreeRows(changedFiles, new Set()).flatMap((row) => (row.kind === 'file' ? [row.file] : []))
            : []),
        [changedFiles, isTreeMode],
    );
    const navigationFiles = isTreeMode ? treeFileOrder : changedFiles;
    const treeSelectedFile = isTreeMode
        ? (treeFileOrder.find((file) => file.path === displayFile) ?? treeFileOrder[0] ?? null)
        : null;
    const treeSelectedPath = treeSelectedFile?.path ?? null;
    React.useEffect(() => {
        if (treeSelectedPath && !expandedFiles.has(treeSelectedPath)) {
            expandStackedFile(treeSelectedPath);
        }
    }, [expandStackedFile, expandedFiles, treeSelectedPath]);

    const handleSelectFileAndScroll = React.useCallback((value: string) => {
        cancelPendingScrollAlignment();
        if (isTreeMode) {
            setDisplayFile(value);
            setDisplayFileStaged(false);
            expandStackedFile(value);
            diffScrollRef.current?.scrollTo({ top: 0 });
            return;
        }
        setDisplayFile(value);
        setDisplayFileStaged(false);
        shouldPinAfterAlignRef.current = true;
        pendingScrollTargetRef.current = value;
        expandStackedFile(value);
        setScrollRequestNonce((nonce) => nonce + 1);
        scrollToFile(value);
    }, [cancelPendingScrollAlignment, expandStackedFile, isTreeMode, scrollToFile]);

    const stepChangedFile = (event: KeyboardEvent, delta: -1 | 1): boolean | void => {
        if (!visible) return false;
        const target = event.target;
        if (target instanceof HTMLElement && (
            target.isContentEditable
            || target.tagName === 'INPUT'
            || target.tagName === 'TEXTAREA'
            || target.closest('[role="dialog"]')
        )) {
            return false;
        }
        if (workspaceNavigationEntries && onSelectWorkspaceEntry) {
            if (workspaceNavigationEntries.length === 0) return;
            const currentPath = activeWorkspaceSelection?.path ?? displayFile;
            const currentStaged = activeWorkspaceSelection?.staged ?? displayFileStaged;
            const index = currentPath
                ? workspaceNavigationEntries.findIndex((entry) => entry.path === currentPath && entry.staged === currentStaged)
                : -1;
            const nextIndex = index === -1
                ? (delta > 0 ? 0 : workspaceNavigationEntries.length - 1)
                : index + delta;
            const next = workspaceNavigationEntries[nextIndex];
            if (!next) return;
            onSelectWorkspaceEntry(next.path, next.staged);
            return;
        }
        if (navigationFiles.length === 0) return;
        const currentPath = isTreeMode ? treeSelectedFile?.path : displayFile;
        const index = currentPath ? navigationFiles.findIndex((file) => file.path === currentPath) : -1;
        const nextIndex = index === -1
            ? (delta > 0 ? 0 : navigationFiles.length - 1)
            : index + delta;
        const next = navigationFiles[nextIndex];
        if (!next) return;
        handleSelectFileAndScroll(next.path);
    };
    useKeybinds({
        diff_next_file: (event) => stepChangedFile(event, 1),
        diff_previous_file: (event) => stepChangedFile(event, -1),
    });

    return { treeSelectedFile, handleSelectFileAndScroll, getFileStaged, handleSelectFile };
}
