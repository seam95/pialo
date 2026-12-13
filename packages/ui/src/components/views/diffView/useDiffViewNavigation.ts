import React from 'react';
import { isAbsoluteFilePath } from '@/lib/path-utils';
import type { PendingDiffScope } from '@/stores/useUIStore';
import type { DiffScope } from './types';

interface DiffViewNavigationOptions {
    visible: boolean;
    activeDiffScope: DiffScope;
    requestedDiffScope: DiffScope | null;
    pendingDiffScope: PendingDiffScope | null;
    pendingDiffFile: string | null;
    pendingDiffStaged: boolean;
    setActiveDiffScope: React.Dispatch<React.SetStateAction<DiffScope>>;
    setDisplayFile: React.Dispatch<React.SetStateAction<string | null>>;
    setDisplayFileStaged: React.Dispatch<React.SetStateAction<boolean>>;
    setPendingDiffFile: (file: string | null) => void;
    shouldPinAfterAlignRef: React.RefObject<boolean>;
    pendingScrollTargetRef: React.RefObject<string | null>;
    expandStackedFile: (path: string) => void;
    setScrollRequestNonce: React.Dispatch<React.SetStateAction<number>>;
    targetFilePath: string | null;
    resolveSectionKey?: (path: string, staged: boolean, scope: DiffScope) => string;
}

export function useDiffViewNavigation({
    visible, activeDiffScope, requestedDiffScope, pendingDiffScope, pendingDiffFile, setActiveDiffScope, setDisplayFile,
    setDisplayFileStaged, pendingDiffStaged, setPendingDiffFile, shouldPinAfterAlignRef, pendingScrollTargetRef,
    expandStackedFile, setScrollRequestNonce, targetFilePath, resolveSectionKey,
}: DiffViewNavigationOptions) {
    React.useEffect(() => {
        if (!visible || (activeDiffScope !== 'all' && !pendingDiffScope)) {
            return;
        }
        if (pendingDiffFile) {
            const targetScope: DiffScope = pendingDiffScope
                ? (pendingDiffScope === 'staged' ? 'working' : pendingDiffScope)
                : activeDiffScope;
            if (pendingDiffScope) {
                setActiveDiffScope(targetScope);
            }
            const targetStaged = pendingDiffScope === 'staged' || (!pendingDiffScope && pendingDiffStaged);
            const sectionKey = resolveSectionKey ? resolveSectionKey(pendingDiffFile, targetStaged, targetScope) : pendingDiffFile;
            setDisplayFile(pendingDiffFile);
            setDisplayFileStaged(targetStaged);
            setPendingDiffFile(null);
            shouldPinAfterAlignRef.current = true;
            pendingScrollTargetRef.current = sectionKey;
            expandStackedFile(sectionKey);
            setScrollRequestNonce((value) => value + 1);
        }
    }, [activeDiffScope, expandStackedFile, pendingDiffFile, pendingDiffScope, pendingDiffStaged, resolveSectionKey, setPendingDiffFile, visible]);

    React.useEffect(() => {
        if (activeDiffScope === 'all') {
            return;
        }
        const normalizedTarget = targetFilePath?.trim();
        if (!normalizedTarget || isAbsoluteFilePath(normalizedTarget)) {
            return;
        }
        const targetStaged = requestedDiffScope === 'staged' || activeDiffScope === 'staged';
        const sectionKey = resolveSectionKey ? resolveSectionKey(normalizedTarget, targetStaged, activeDiffScope) : normalizedTarget;
        setDisplayFile(normalizedTarget);
        setDisplayFileStaged(targetStaged);
        shouldPinAfterAlignRef.current = true;
        pendingScrollTargetRef.current = sectionKey;
        expandStackedFile(sectionKey);
        setScrollRequestNonce((value) => value + 1);
    }, [activeDiffScope, expandStackedFile, requestedDiffScope, resolveSectionKey, targetFilePath]);
}
