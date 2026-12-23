import React from 'react';
import { useMobileAppActions } from '@/apps/mobileAppContext';
import { Icon } from '@/components/icon/Icon';
import { isStagedStatusFile, isWorkingStatusFile } from '@/components/views/diffView/diffData';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { getRelativeFilePath, toAbsoluteFilePath } from '@/lib/path-utils';
import { useGitStore, useIsGitRepo } from '@/stores/useGitStore';
import { useUIStore } from '@/stores/useUIStore';
import { SyncRuntimeContext } from '@/sync/sync-runtime-context';
import { useChatTranscriptDirectory } from '../chatColumnSession';
import { fileBaseName } from './activitySummaryLabel';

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
                className="inline-flex min-w-0 items-center gap-1.5 text-[var(--tools-description)]"
                title={filePath}
            >
                <Icon name="file-text" className="size-3 shrink-0 text-[var(--tools-detail)]" />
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
            className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-xs text-[var(--tools-description)] hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
            title={filePath}
        >
            <Icon name="file-text" className="size-3 shrink-0 text-[var(--tools-detail)]" />
            <span className="min-w-0 truncate">{baseName}</span>
        </button>
    );
};

const SyncFileChipButton: React.FC<{ filePath: string }> = ({ filePath }) => {
    const effectiveDirectory = useEffectiveDirectory();
    return <FileChipLink filePath={filePath} directory={effectiveDirectory} />;
};

export const ChangedFileChip: React.FC<{ filePath: string }> = ({ filePath }) => {
    const transcriptDirectory = useChatTranscriptDirectory();
    const hasSyncRuntime = React.useContext(SyncRuntimeContext) !== null;
    if (transcriptDirectory || !hasSyncRuntime) {
        return <FileChipLink filePath={filePath} directory={transcriptDirectory ?? undefined} />;
    }
    return <SyncFileChipButton filePath={filePath} />;
};
