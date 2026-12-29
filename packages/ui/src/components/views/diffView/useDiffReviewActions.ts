import React from 'react';
import { toast } from '@/components/ui';
import { useScopedKeydown } from '@/hooks/useScopedKeydown';
import type { GitAPI } from '@/lib/api/types';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { sessionEvents } from '@/lib/sessionEvents';
import type { useI18n } from '@/lib/i18n';
import type { HunkMutationEvent } from './MultiFileDiffEntry';
import type { TurnDiffSummaryItem } from './TurnDiffEvidenceBanner';
import type { FileEntry } from './types';

const HUNK_UNDO_WINDOW_MS = 5000;

type HunkUndoGit = Pick<GitAPI, 'stageGitHunk' | 'unstageGitHunk'>;

interface DiffReviewActionsInput {
  diffRootRef: React.RefObject<HTMLDivElement | null>;
  activeDiffScope: string;
  lastTurnDiffs: ReadonlyArray<{ file?: string; additions?: number; deletions?: number }>;
  git: HunkUndoGit;
  refreshStatus: (directory: string) => Promise<void>;
  setWorkingTreeRevision: React.Dispatch<React.SetStateAction<number>>;
  setFileDiffRefreshNonce: React.Dispatch<React.SetStateAction<Map<string, number>>>;
  workspaceModeActive: boolean;
  isGitRepo: boolean | null;
  isTreeMode: boolean;
  workspaceDiffEntries?: ReadonlyArray<{ file: FileEntry; staged: boolean; sectionKey: string }>;
  selectedWorkspaceEntry: { file: FileEntry; staged: boolean; sectionKey: string } | null;
  handleSelectWorkspaceChange: (path: string, staged: boolean) => void;
  changedFiles: readonly FileEntry[];
  treeSelectedFile: FileEntry | null;
  displayFile: string | null;
  handleSelectFileAndScroll: (path: string) => void;
  t: ReturnType<typeof useI18n>['t'];
}

export function useDiffReviewActions({
  diffRootRef,
  activeDiffScope,
  lastTurnDiffs,
  git,
  refreshStatus,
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
}: DiffReviewActionsInput) {
  const lastHunkUndoRef = React.useRef<{ event: HunkMutationEvent; runtimeKey: string; expiresAt: number } | null>(null);
  const hunkUndoRunningRef = React.useRef(false);
  const focusedHunkIndexRef = React.useRef(-1);

  const performHunkUndo = React.useCallback(async () => {
    const pending = lastHunkUndoRef.current;
    if (!pending || hunkUndoRunningRef.current) return;
    if (Date.now() > pending.expiresAt || pending.runtimeKey !== getRuntimeKey()) {
      lastHunkUndoRef.current = null;
      toast.info(t('diffView.hunk.undoExpired'));
      return;
    }
    lastHunkUndoRef.current = null;
    hunkUndoRunningRef.current = true;
    const { directory, filePath, action, hunkPatch } = pending.event;
    const inverse = action === 'stage' ? git.unstageGitHunk : git.stageGitHunk;
    if (!inverse) {
      hunkUndoRunningRef.current = false;
      toast.error(t('diffView.hunk.unsupported'));
      return;
    }
    try {
      await inverse(directory, filePath, hunkPatch);
      if (pending.runtimeKey !== getRuntimeKey()) return;
      setWorkingTreeRevision((revision) => revision + 1);
      setFileDiffRefreshNonce((previous) => {
        const next = new Map(previous);
        next.set(filePath, (next.get(filePath) ?? 0) + 1);
        return next;
      });
      sessionEvents.requestGitRefresh({ directory, paths: [filePath] });
      await refreshStatus(directory);
      toast.success(t('diffView.hunk.undoneToast'));
    } catch (error) {
      if (pending.runtimeKey !== getRuntimeKey()) return;
      setWorkingTreeRevision((revision) => revision + 1);
      void refreshStatus(directory);
      toast.error(error instanceof Error && error.message ? error.message : t('diffView.hunk.unavailable'));
    } finally {
      hunkUndoRunningRef.current = false;
    }
  }, [git, refreshStatus, setFileDiffRefreshNonce, setWorkingTreeRevision, t]);

  const handleHunkMutated = React.useCallback((event: HunkMutationEvent) => {
    lastHunkUndoRef.current = {
      event,
      runtimeKey: getRuntimeKey(),
      expiresAt: Date.now() + HUNK_UNDO_WINDOW_MS,
    };
    const label = t(
      event.action === 'stage' ? 'diffView.hunk.stagedToast' : 'diffView.hunk.unstagedToast',
      { index: event.hunkIndex + 1 },
    );
    toast.success(label, {
      duration: HUNK_UNDO_WINDOW_MS,
      action: {
        label: t('diffView.hunk.undo'),
        onClick: () => { void performHunkUndo(); },
      },
    });
  }, [performHunkUndo, t]);

  const turnSummaryItems = React.useMemo<TurnDiffSummaryItem[]>(() => (
    activeDiffScope === 'turn'
      ? lastTurnDiffs
        .flatMap((diff) => (diff.file ? [{
          path: diff.file,
          additions: diff.additions ?? 0,
          deletions: diff.deletions ?? 0,
        }] : []))
        .sort((a, b) => a.path.localeCompare(b.path))
      : []
  ), [activeDiffScope, lastTurnDiffs]);

  const handleKeyDown = React.useCallback((event: KeyboardEvent, root: HTMLElement) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target?.closest('input, textarea, select, [contenteditable="true"], [role="menu"], [role="dialog"]')) return;
    const key = event.key.toLowerCase();
    if (key === 'z' && lastHunkUndoRef.current) {
      event.preventDefault();
      void performHunkUndo();
      return;
    }
    if (key === 'j' || key === 'k') {
      const anchors = Array.from(root.querySelectorAll<HTMLElement>('[data-hunk-actions]'));
      if (anchors.length === 0) return;
      event.preventDefault();
      const step = key === 'j' ? 1 : -1;
      const current = focusedHunkIndexRef.current;
      const next = current < 0
        ? (step > 0 ? 0 : anchors.length - 1)
        : (current + step + anchors.length) % anchors.length;
      focusedHunkIndexRef.current = next;
      const anchor = anchors[next];
      anchor.scrollIntoView?.({ block: 'center' });
      anchor.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
      return;
    }
    if (key === '[' || key === ']') {
      const step = key === ']' ? 1 : -1;
      if (workspaceModeActive && isGitRepo === true && isTreeMode) {
        const entries = workspaceDiffEntries ?? [];
        if (entries.length === 0) return;
        event.preventDefault();
        const currentIndex = selectedWorkspaceEntry
          ? entries.findIndex((entry) => entry.sectionKey === selectedWorkspaceEntry.sectionKey)
          : -1;
        const nextIndex = currentIndex < 0
          ? (step > 0 ? 0 : entries.length - 1)
          : (currentIndex + step + entries.length) % entries.length;
        const nextEntry = entries[nextIndex];
        if (nextEntry) {
          focusedHunkIndexRef.current = -1;
          handleSelectWorkspaceChange(nextEntry.file.path, nextEntry.staged);
        }
        return;
      }
      if (changedFiles.length === 0) return;
      event.preventDefault();
      const currentPath = isTreeMode ? treeSelectedFile?.path : displayFile;
      const currentIndex = currentPath ? changedFiles.findIndex((file) => file.path === currentPath) : -1;
      const nextIndex = currentIndex < 0
        ? (step > 0 ? 0 : changedFiles.length - 1)
        : (currentIndex + step + changedFiles.length) % changedFiles.length;
      const nextFile = changedFiles[nextIndex];
      if (nextFile) {
        focusedHunkIndexRef.current = -1;
        handleSelectFileAndScroll(nextFile.path);
      }
    }
  }, [
    changedFiles, displayFile, handleSelectFileAndScroll, handleSelectWorkspaceChange,
    isGitRepo, isTreeMode, performHunkUndo, selectedWorkspaceEntry, treeSelectedFile,
    workspaceDiffEntries, workspaceModeActive,
  ]);

  useScopedKeydown(diffRootRef, handleKeyDown);

  return { handleHunkMutated, turnSummaryItems };
}
