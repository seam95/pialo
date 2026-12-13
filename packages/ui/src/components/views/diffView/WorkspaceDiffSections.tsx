import React from 'react';
import { Button } from '@/components/ui/button';
import { ButtonTooltip } from '@/components/ui/action-toolbar';
import { Spinner } from '@/components/ui/spinner';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import { ChangesPanel } from '../git/ChangesPanel';
import { CommitSection } from '../git/CommitSection';
import type { GitWorkspaceController } from '../git/useGitWorkspaceController';
import type { GitStatus } from '@/lib/api/types';

interface WorkspaceChangesSidebarProps {
  controller: GitWorkspaceController;
  diffStats: GitStatus['diffStats'] | undefined;
  selectedPath: string | null;
  selectedGroupId: 'staged' | 'unstaged' | null;
}

export const WorkspaceChangesSidebar: React.FC<WorkspaceChangesSidebarProps> = ({
  controller,
  diffStats,
  selectedPath,
  selectedGroupId,
}) => (
  <div className="flex h-full min-h-0 flex-col">
    <div className="min-h-0 flex-1 overflow-hidden px-2 pt-1" aria-busy={controller.hasPendingIndexMutation || undefined}>
      <ChangesPanel
        groups={controller.changeGroups}
        diffStats={diffStats}
        revertingPaths={controller.revertingPaths}
        isRevertingAll={controller.isRevertingAll}
        onVisiblePathsChange={controller.setVisibleChangePaths}
        onRevertAll={controller.handleRevertAll}
        onRevertDirectory={controller.handleRevertDirectory}
        headerBackgroundClassName="bg-background"
        scrollSurface="var(--background)"
        selectedPath={selectedPath}
        selectedGroupId={selectedGroupId}
      />
    </div>
    <div className="shrink-0 border-t border-edge-muted px-3 pt-1">
      <CommitSection
        stagedCount={controller.stagedCount}
        commitMessage={controller.commitMessage}
        onCommitMessageChange={controller.setCommitMessage}
        generatedHighlights={controller.generatedHighlights}
        onInsertHighlights={controller.handleInsertHighlights}
        onGenerateMessage={() => void controller.generateCommitMessage()}
        isGeneratingMessage={controller.isGeneratingMessage}
        onCommit={() => void controller.handleCommit()}
        commitAction={controller.commitAction}
        hasPendingIndexMutation={controller.hasPendingIndexMutation}
      />
    </div>
  </div>
);

interface WorkspaceGroupHeaderProps {
  kind: 'staged' | 'unstaged';
  count: number;
  onActionAll: () => void;
  onRevertUnstaged?: () => void;
  isRevertingAll?: boolean;
}

export const WorkspaceGroupHeader: React.FC<WorkspaceGroupHeaderProps> = ({
  kind,
  count,
  onActionAll,
  onRevertUnstaged,
  isRevertingAll = false,
}) => {
  const { t } = useI18n();
  const isStaged = kind === 'staged';

  return (
    <div
      className={
        isStaged
          ? 'flex items-center gap-2 border-b border-edge-muted bg-[var(--status-success-background)]/40 px-3 py-1.5'
          : 'flex items-center gap-2 border-b border-edge-muted bg-[var(--surface-subtle)]/60 px-3 py-1.5'
      }
    >
      <span
        className={
          isStaged
            ? 'typography-ui-label font-semibold text-[var(--status-success-text)]'
            : 'typography-ui-label font-semibold text-foreground'
        }
      >
        {t(isStaged ? 'gitView.changes.stagedTitle' : 'gitView.changes.title')}
      </span>
      <span className="typography-meta text-muted-foreground">{count}</span>
      <div className="ms-auto flex items-center gap-1">
        {!isStaged && onRevertUnstaged ? (
          <ButtonTooltip sideOffset={8} label={t('contextTooltips.git.discardAll')}>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="h-6 w-6 px-0 text-muted-foreground hover:text-[var(--status-error)]"
              disabled={isRevertingAll}
              onClick={onRevertUnstaged}
              aria-label={t('gitView.changes.revertAll')}
            >
              <Icon name="arrow-go-back" className="size-3.5" />
            </Button>
          </ButtonTooltip>
        ) : null}
        <ButtonTooltip sideOffset={8} label={t(isStaged ? 'gitView.changes.unstageAllAria' : 'gitView.changes.stageAllAria')}>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-6 w-6 px-0 text-muted-foreground hover:text-foreground"
            onClick={onActionAll}
            aria-label={t(isStaged ? 'gitView.changes.unstageAllAria' : 'gitView.changes.stageAllAria')}
          >
            <Icon name={isStaged ? 'subtract' : 'add'} className="size-3.5" />
          </Button>
        </ButtonTooltip>
      </div>
    </div>
  );
};

interface WorktreeBootstrapStateProps {
  failed: boolean;
  onRetry: () => void;
}

export const WorktreeBootstrapState: React.FC<WorktreeBootstrapStateProps> = ({ failed, onRetry }) => {
  const { t } = useI18n();

  return (
    <div className="flex flex-1 flex-col items-center justify-center px-4 text-center">
      {!failed ? <Spinner className="mb-3 size-6 text-muted-foreground" /> : null}
      <p className="typography-ui-label font-semibold text-foreground">
        {failed ? t('gitView.toast.refreshRepositoryFailed') : t('gitView.empty.worktreeSetupInProgress')}
      </p>
      {!failed ? (
        <p className="typography-meta mt-1 text-muted-foreground">
          {t('gitView.empty.worktreeSetupDescription')}
        </p>
      ) : (
        <Button type="button" variant="outline" size="sm" className="mt-3" onClick={onRetry}>
          {t('gitView.empty.retryDiscovery')}
        </Button>
      )}
    </div>
  );
};
