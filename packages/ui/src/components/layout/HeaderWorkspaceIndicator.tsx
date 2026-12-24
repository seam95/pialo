import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useHeaderWorkspace } from '@/hooks/useHeaderWorkspace';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { shownContextModes } from '@/lib/workspace/zones';
import { normalizeContextPanelDirectoryKey, useUIStore } from '@/stores/useUIStore';

const HeaderWorkspaceIndicatorComponent: React.FC = () => {
  const { t } = useI18n();
  const { workspaceInfo, contextDirectory } = useHeaderWorkspace();

  const directoryKey = contextDirectory ? normalizeContextPanelDirectoryKey(contextDirectory) : '';
  const openContextSurface = useUIStore((state) => state.openContextSurface);
  const filesShown = useUIStore((state) => (
    directoryKey !== ''
    && shownContextModes(state.contextPanelByDirectory[directoryKey], state.contextSurfaceZones).has('file')
  ));

  if (!workspaceInfo) {
    return null;
  }

  const isWorktree = workspaceInfo.kind === 'worktree';
  const worktreeMissing = isWorktree && workspaceInfo.worktreeStatus === 'missing';
  const badgeLabel = worktreeMissing
    ? t('header.workspace.worktreeMissing')
    : isWorktree
      ? t('header.workspace.worktreeBadge')
      : t('header.workspace.mainBadge');
  const tooltipTitle = isWorktree
    ? t('header.workspace.tooltip.worktreeTitle')
    : t('header.workspace.tooltip.mainTitle');

  const ariaLabel = worktreeMissing
    ? t('header.workspace.worktreeMissing')
    : isWorktree
      ? (workspaceInfo.branch
        ? t('header.workspace.aria.worktreeWithBranch', { branch: workspaceInfo.branch })
        : t('header.workspace.aria.worktreeWithoutBranch'))
      : (workspaceInfo.branch
        ? t('header.workspace.aria.mainWithBranch', { branch: workspaceInfo.branch })
        : t('header.workspace.aria.mainWithoutBranch'));

  const targetDirectory = contextDirectory ?? workspaceInfo.directory;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={() => openContextSurface(targetDirectory, 'file')}
          aria-label={ariaLabel}
          aria-pressed={filesShown}
          className={cn(
            'app-region-no-drag inline-flex h-6 max-w-[9.5rem] sm:max-w-[14rem] md:max-w-[18rem] shrink-0 items-center gap-1.5 rounded-md px-2 typography-meta transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            worktreeMissing
              ? 'bg-[var(--status-warning-background)] text-[var(--status-warning-text)] hover:ring-1 hover:ring-[var(--status-warning-border)]'
              : isWorktree
                ? 'bg-[var(--status-info-background)] text-[var(--status-info-text)] hover:ring-1 hover:ring-[var(--status-info-border)]'
                : cn(
                  'bg-[var(--surface-subtle)] text-muted-foreground hover:bg-[var(--interactive-hover)] hover:text-foreground',
                  filesShown && 'text-foreground',
                ),
          )}
        >
          <Icon name={worktreeMissing ? 'alert' : isWorktree ? 'worktree' : 'folder'} className="size-3.5 shrink-0" />
          <span className={cn('shrink-0', isWorktree && 'font-medium')}>{badgeLabel}</span>
          {!worktreeMissing && workspaceInfo.branch ? (
            <>
              <span aria-hidden="true" className="shrink-0 opacity-60">·</span>
              <span dir="ltr" className="min-w-0 truncate">{workspaceInfo.branch}</span>
            </>
          ) : null}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-[24rem] text-start">
        <div className="flex flex-col gap-1 py-0.5">
          <div className="flex items-center gap-1.5 font-medium text-foreground">
            <Icon name={worktreeMissing ? 'alert' : isWorktree ? 'worktree' : 'folder'} className={cn('size-3.5 shrink-0', worktreeMissing ? 'text-[var(--status-warning)]' : 'text-muted-foreground')} />
            <span>{worktreeMissing ? t('header.workspace.worktreeMissing') : tooltipTitle}</span>
          </div>
          {isWorktree && workspaceInfo.worktreeName ? (
            <div className="flex items-baseline gap-2 typography-micro">
              <span className="shrink-0 text-muted-foreground">{t('header.workspace.tooltip.worktreeNameLabel')}</span>
              <span dir="auto" className="min-w-0 break-all text-foreground">{workspaceInfo.worktreeName}</span>
            </div>
          ) : null}
          {!worktreeMissing && workspaceInfo.branch ? (
            <div className="flex items-baseline gap-2 typography-micro">
              <span className="shrink-0 text-muted-foreground">{t('header.workspace.tooltip.branchLabel')}</span>
              <span dir="ltr" className="min-w-0 break-all text-foreground">{workspaceInfo.branch}</span>
            </div>
          ) : null}
          <div className="flex items-baseline gap-2 typography-micro">
            <span className="shrink-0 text-muted-foreground">{t('header.workspace.tooltip.pathLabel')}</span>
            <span dir="ltr" className="min-w-0 break-all font-mono text-muted-foreground">{workspaceInfo.directory}</span>
          </div>
          <div className="pt-0.5 typography-micro text-muted-foreground">
            {t('header.workspace.tooltip.openFilesHint')}
          </div>
        </div>
      </TooltipContent>
    </Tooltip>
  );
};

export const HeaderWorkspaceIndicator = React.memo(HeaderWorkspaceIndicatorComponent);
