import React from 'react';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import { ButtonTooltip } from '@/components/ui/action-toolbar';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useI18n } from '@/lib/i18n';
import type { CommitFileEntry, GitAPI, GitLogResponse } from '@/lib/api/types';
import { cn } from '@/lib/utils';
import { HistorySection } from './HistorySection';
import { GitGraphFilterBar } from './GitGraphFilterBar';
import { hasAnyGraphFilter, hasContentFilter } from './gitGraphFilter';
import { useGitGraphLog } from '@/hooks/useGitGraphLog';

export type GitLogDialogMode = 'history' | 'graph';

interface GitLogDialogProps {
  mode: GitLogDialogMode | null;
  onOpenChange: (open: boolean) => void;
  directory: string | undefined;
  git: GitAPI;
  log: GitLogResponse | null;
  isLogLoading: boolean;
  logMaxCount: number;
  onLogMaxCountChange: (count: number) => void;
  onRefreshHistory: () => void;
  expandedCommitHashes: Set<string>;
  onToggleCommit: (hash: string) => void;
  commitFilesMap: Map<string, CommitFileEntry[]>;
  loadingCommitHashes: Set<string>;
  onCopyHash: (hash: string) => void;
  localBranches: string[];
  remoteBranches: string[];
  branchDivider: {
    insertBeforeIndex: number;
    branchName: string;
    direction: 'up' | 'down';
  } | null;
  onConflict?: (result: { conflict: boolean; conflictFiles?: string[]; operation: 'cherry-pick' | 'revert' | 'merge' | 'rebase' }) => void;
  onActionSuccess?: () => void;
}

export const GitLogDialog: React.FC<GitLogDialogProps> = ({
  mode,
  onOpenChange,
  directory,
  git,
  log,
  isLogLoading,
  logMaxCount,
  onLogMaxCountChange,
  onRefreshHistory,
  expandedCommitHashes,
  onToggleCommit,
  commitFilesMap,
  loadingCommitHashes,
  onCopyHash,
  localBranches,
  remoteBranches,
  branchDivider,
  onConflict,
  onActionSuccess,
}) => {
  const { t } = useI18n();
  const isGraphMode = mode === 'graph';
  const graph = useGitGraphLog({ active: isGraphMode, directory, git });

  const graphAuthors = React.useMemo(() => {
    const names = new Set<string>();
    for (const entry of graph.log?.all ?? []) {
      if (entry.author_name) names.add(entry.author_name);
    }
    return [...names].sort((left, right) => left.localeCompare(right));
  }, [graph.log]);

  const refresh = () => {
    if (isGraphMode) {
      graph.refresh();
      return;
    }
    onRefreshHistory();
  };

  return (
    <Dialog open={mode !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl h-[90vh] max-h-[90vh] flex flex-col overflow-hidden">
        <DialogHeader>
          <div className="flex items-center justify-between gap-2">
            <DialogTitle>
              {isGraphMode ? t('gitView.graph.title') : t('gitView.history.title')}
            </DialogTitle>
            <ButtonTooltip label={t('contextTooltips.git.reloadCommits')} side="bottom" className="shrink-0">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="me-6 h-7 w-7 shrink-0 p-0"
                onClick={refresh}
                disabled={isGraphMode ? graph.loading : isLogLoading}
                aria-label={t('gitView.history.refresh')}
              >
                <Icon
                  name="refresh"
                  className={cn('size-4', (isGraphMode ? graph.loading : isLogLoading) && 'animate-spin')}
                />
              </Button>
            </ButtonTooltip>
          </div>
          <DialogDescription>
            {t('gitView.history.dialogDescription')}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 flex flex-col" key={directory}>
          {isGraphMode ? (
            <GitGraphFilterBar
              filter={graph.filter}
              onChange={graph.updateFilter}
              onReset={graph.clearFilters}
              searchReset={graph.reset}
              localBranches={localBranches}
              remoteBranches={remoteBranches}
              authors={graphAuthors}
              inputRef={graph.searchInputRef}
            />
          ) : null}
          <div className="flex-1 min-h-0">
            <HistorySection
              mode={isGraphMode ? 'graph' : 'history'}
              log={isGraphMode ? graph.log : log}
              isLogLoading={isGraphMode ? graph.loading : isLogLoading}
              logMaxCount={logMaxCount}
              onLogMaxCountChange={onLogMaxCountChange}
              onLoadMore={graph.loadMore}
              expandedCommitHashes={expandedCommitHashes}
              onToggleCommit={onToggleCommit}
              commitFilesMap={commitFilesMap}
              loadingCommitHashes={loadingCommitHashes}
              onCopyHash={onCopyHash}
              directory={directory}
              showHeader={false}
              contentMaxHeightClassName="h-full max-h-none"
              branchDivider={isGraphMode ? null : branchDivider}
              onConflict={isGraphMode ? onConflict : undefined}
              onActionSuccess={isGraphMode ? onActionSuccess : undefined}
              showGraphLanes={!hasContentFilter(graph.filter)}
              highlightQuery={graph.filter.query}
              highlightAuthor={graph.filter.author}
              isFiltered={hasAnyGraphFilter(graph.filter)}
              errorMessage={graph.error}
              onRetry={isGraphMode ? graph.retry : undefined}
              onClearFilters={isGraphMode ? graph.clearFilters : undefined}
            />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
