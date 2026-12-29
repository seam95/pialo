import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { DiffCount } from '@/components/ui/diff-count';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { ChangedPathLabel } from '../git/ChangedPathLabel';

export interface TurnDiffSummaryItem {
  path: string;
  additions: number;
  deletions: number;
}

export const TurnDiffEvidenceBanner: React.FC<{
  unverifiedFiles: readonly string[];
  empty: boolean;
  isGitRepo: boolean;
  summaryItems?: readonly TurnDiffSummaryItem[];
  onSelectFile?: (path: string) => void;
  onSwitchToWorking?: () => void;
}> = ({ unverifiedFiles, empty, isGitRepo, summaryItems = [], onSelectFile, onSwitchToWorking }) => {
  const { t } = useI18n();
  const [expanded, setExpanded] = React.useState(false);
  const hasWarning = empty || unverifiedFiles.length > 0;
  const hasSummary = summaryItems.length > 0;

  if (!hasWarning && !hasSummary) return null;

  const totalAdded = summaryItems.reduce((sum, item) => sum + item.additions, 0);
  const totalDeleted = summaryItems.reduce((sum, item) => sum + item.deletions, 0);
  const maxChanged = Math.max(1, ...summaryItems.map((item) => item.additions + item.deletions));

  return (
    <div className="shrink-0">
      {hasWarning ? (
        <div
          data-turn-diff-evidence-banner="true"
          className="flex flex-wrap items-center gap-2 border-b border-edge-muted px-3 py-2 typography-meta"
          style={{ backgroundColor: 'var(--status-warning-background)', color: 'var(--status-warning-text)' }}
        >
          <Icon name="alert" className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1">
            {unverifiedFiles.length > 0
              ? t('turnDiff.banner.unverified', { files: unverifiedFiles.join(', ') })
              : t('turnDiff.banner.empty')}
          </span>
          {isGitRepo && onSwitchToWorking ? (
            <Button type="button" variant="outline" size="xs" onClick={onSwitchToWorking}>
              {t('turnDiff.banner.switchToWorking')}
            </Button>
          ) : null}
        </div>
      ) : null}
      {hasSummary ? (
        <div className="border-b border-edge-muted bg-background">
          <button
            type="button"
            onClick={() => setExpanded((previous) => !previous)}
            aria-expanded={expanded}
            aria-label={t('turnDiff.summary.toggleExpand')}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-start hover:bg-interactive-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Icon
              name="arrow-right-s"
              className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', expanded && 'rotate-90 rtl:-rotate-90')}
            />
            <span className="typography-micro font-medium text-foreground">
              {summaryItems.length === 1
                ? t('turnDiff.summary.filesSingle', { count: summaryItems.length })
                : t('turnDiff.summary.filesPlural', { count: summaryItems.length })}
            </span>
            <DiffCount added={totalAdded} removed={totalDeleted} hideZero className="typography-micro" />
          </button>
          {expanded ? (
            <ul className="flex max-h-40 flex-col overflow-y-auto px-3 pb-2">
              {summaryItems.map((item) => {
                const addRatio = Math.round((item.additions / maxChanged) * 100);
                const delRatio = Math.round((item.deletions / maxChanged) * 100);
                return (
                  <li key={item.path}>
                    <button
                      type="button"
                      onClick={() => onSelectFile?.(item.path)}
                      className="flex w-full items-center gap-2 rounded-sm px-1.5 py-1 text-start hover:bg-interactive-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <ChangedPathLabel path={item.path} className="min-w-0 flex-1 typography-meta" />
                      <span dir="ltr" aria-hidden className="tr-tile-inset flex h-1.5 w-14 shrink-0 overflow-hidden rounded-full">
                        {item.additions > 0 ? (
                          <span className="h-full bg-[var(--status-success)]" style={{ width: `${Math.max(addRatio, 6)}%` }} />
                        ) : null}
                        {item.deletions > 0 ? (
                          <span className="h-full bg-[var(--status-error)]" style={{ width: `${Math.max(delRatio, 6)}%` }} />
                        ) : null}
                      </span>
                      <DiffCount added={item.additions} removed={item.deletions} hideZero className="min-w-12 justify-end typography-micro" />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
