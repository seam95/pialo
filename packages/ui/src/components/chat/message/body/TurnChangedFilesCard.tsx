import React from 'react';
import type { TurnChangedFile } from '../../lib/turns/types';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import { FileTypeIcon } from '@/components/icons/FileTypeIcon';
import { DiffCount } from '@/components/ui/diff-count';
import { useI18n } from '@/lib/i18n';
import { useUIStore } from '@/stores/useUIStore';
import { useGitStore, useIsGitRepo } from '@/stores/useGitStore';
import { getRelativeFilePath, toAbsoluteFilePath } from '@/lib/path-utils';
import { useMobileAppActions } from '@/apps/mobileAppContext';
import { isStagedStatusFile, isWorkingStatusFile } from '@/components/views/diffView/diffData';

const splitFilePath = (file: string) => {
    const normalized = file.replace(/\\/g, '/');
    const separator = normalized.lastIndexOf('/');
    if (separator <= 0) return { name: normalized, directory: '' };
    return { name: normalized.slice(separator + 1), directory: `${normalized.slice(0, separator)}/` };
};

const sumLineCounts = (files: TurnChangedFile[]): { added: number; removed: number; known: boolean } => (
    files.reduce<{ added: number; removed: number; known: boolean }>((total, file) => ({
        added: total.added + (file.additions ?? 0),
        removed: total.removed + (file.deletions ?? 0),
        known: total.known && file.additions !== undefined && file.deletions !== undefined,
    }), { added: 0, removed: 0, known: true })
);

const repoRelativePath = (directory: string, file: string): string => (
    getRelativeFilePath(toAbsoluteFilePath(directory, file), directory) || file
);

export const TurnChangedFilesCard = React.memo(({ files, directory, turnId = null }: { files?: TurnChangedFile[]; directory: string | undefined; turnId?: string | null }) => {
    const { t } = useI18n();
    const mobileActions = useMobileAppActions();
    const isGitRepo = useIsGitRepo(directory || null) !== false;
    const canOpen = Boolean(directory);
    const [expanded, setExpanded] = React.useState(false);
    const contentId = React.useId();

    const totals = React.useMemo(() => sumLineCounts(files ?? []), [files]);

    const statusEntryOf = React.useCallback((relativePath: string) => {
        if (!directory) return undefined;
        const status = useGitStore.getState().directories.get(directory)?.status;
        return status?.files.find((candidate) => candidate.path === relativePath);
    }, [directory]);

    const openFile = React.useCallback((file: TurnChangedFile) => {
        if (!directory) return;
        const ui = useUIStore.getState();
        const absolutePath = toAbsoluteFilePath(directory, file.file);
        const relativePath = getRelativeFilePath(absolutePath, directory);
        const entry = isGitRepo ? statusEntryOf(relativePath) : undefined;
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
    }, [directory, isGitRepo, mobileActions, statusEntryOf]);

    const openChanges = React.useCallback(() => {
        if (!directory) return;
        const ui = useUIStore.getState();
        if (ui.isMobile && mobileActions) {
            mobileActions.openChanges({});
            return;
        }
        ui.openContextPanelTab(directory, { mode: 'diff', diffScope: 'turn', turnId: turnId ?? null });
    }, [directory, mobileActions, turnId]);

    if (!files || files.length === 0) return null;

    const summary = files.length === 1
        ? t('chat.changedFiles.summarySingle')
        : t('chat.changedFiles.summaryPlural', { count: files.length });

    return (
        <div className="tr-tile w-full rounded-lg" data-turn-changed-files="">
            <div className="flex items-center gap-1.5 ps-1 pe-1.5 py-1">
                <button
                    type="button"
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-sm px-1 py-1 text-start outline-none hover:bg-interactive-hover focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)]"
                    aria-expanded={expanded}
                    aria-controls={contentId}
                    onClick={() => setExpanded((value) => !value)}
                >
                    <Icon
                        name={expanded ? 'arrow-down-s' : 'arrow-right-s'}
                        className="size-3.5 shrink-0 text-muted-foreground"
                    />
                    <span className="truncate text-xs text-foreground">{summary}</span>
                    {totals.known ? (
                        <DiffCount added={totals.added} removed={totals.removed} className="typography-meta" />
                    ) : null}
                </button>
                {canOpen && (!mobileActions || isGitRepo) ? (
                    <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        aria-label={t('chat.changedFiles.actions.openChanges')}
                        onClick={openChanges}
                    >
                        {t('chat.changedFiles.actions.open')}
                    </Button>
                ) : null}
            </div>
            {expanded ? (
                <div id={contentId} className="border-t border-edge-muted px-1.5 py-1">
                    {files.map((file) => {
                        const relativePath = directory ? repoRelativePath(directory, file.file) : file.file;
                        const { name, directory: parentDirectory } = splitFilePath(relativePath);
                        return (
                            <button
                                key={file.file}
                                type="button"
                                className="flex w-full min-w-0 items-center gap-2 rounded-sm px-1 py-1 text-start outline-none enabled:cursor-pointer enabled:hover:bg-interactive-hover enabled:focus-visible:ring-2 enabled:focus-visible:ring-[var(--interactive-focus-ring)]"
                                title={relativePath}
                                aria-label={t('chat.changedFiles.actions.openFileTitle', { path: relativePath })}
                                disabled={!canOpen}
                                onClick={() => openFile(file)}
                            >
                                <FileTypeIcon filePath={file.file} className="size-3.5 shrink-0" />
                                <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
                                    <span dir="auto" className="truncate text-xs text-foreground">{name}</span>
                                    {parentDirectory ? (
                                        <span dir="ltr" className="tr-ui-start-align truncate typography-meta text-muted-foreground">{parentDirectory}</span>
                                    ) : null}
                                </span>
                                {file.additions !== undefined && file.deletions !== undefined ? (
                                    <DiffCount added={file.additions} removed={file.deletions} className="typography-meta" />
                                ) : null}
                            </button>
                        );
                    })}
                </div>
            ) : null}
        </div>
    );
});

TurnChangedFilesCard.displayName = 'TurnChangedFilesCard';
