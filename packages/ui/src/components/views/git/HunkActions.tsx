import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { DiffCount } from '@/components/ui/diff-count';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export type HunkDiffAction = 'stage' | 'unstage' | 'discard';

export type HunkBusyState = {
  index: number;
  action: HunkDiffAction;
} | null;

interface HunkActionsProps {
  index: number;
  totalHunks?: number;
  additions?: number;
  deletions?: number;
  revealed: boolean;
  staged: boolean;
  busyHunk: HunkBusyState;
  disabled: boolean;
  onAction: (hunkIndex: number, action: HunkDiffAction) => void;
}

export const HunkActions = React.memo<HunkActionsProps>(function HunkActions({
  index, totalHunks, additions, deletions, revealed, staged, busyHunk, disabled, onAction,
}) {
  const { t } = useI18n();
  const actions: HunkDiffAction[] = staged ? ['unstage'] : ['discard', 'stage'];
  const showMeta = (totalHunks !== undefined && totalHunks > 1) || (additions ?? 0) > 0 || (deletions ?? 0) > 0;
  return (
    <div
      className="pointer-events-none absolute inset-e-3 z-20"
      style={{ top: 'var(--tr-hunk-action-offset, 0.25rem)' }}
      data-hunk-actions={index}
    >
      <div className={cn(
        'pointer-events-auto transition-opacity',
        revealed || busyHunk?.index === index
          ? 'opacity-100'
          : 'opacity-0 hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100',
      )}>
      <div className="tr-raised flex items-center gap-1 rounded-md bg-[var(--surface-elevated)] px-1.5 py-0.5 focus-within:ring-1 focus-within:ring-ring">
        {showMeta ? (
          <span className="flex items-center gap-1.5 pe-1 typography-micro tabular-nums text-muted-foreground">
            {totalHunks !== undefined && totalHunks > 1 ? <span>{`${index + 1}/${totalHunks}`}</span> : null}
            {(additions ?? 0) > 0 || (deletions ?? 0) > 0 ? (
              <DiffCount added={additions ?? 0} removed={deletions ?? 0} hideZero className="typography-micro" />
            ) : null}
          </span>
        ) : null}
        {actions.map((action) => {
          const label = t(action === 'stage' ? 'diffView.hunk.stageTitle'
            : action === 'unstage' ? 'diffView.hunk.unstageTitle' : 'diffView.hunk.discardTitle', { index: index + 1 });
          const shortLabel = t(action === 'stage' ? 'diffView.hunk.stage'
            : action === 'unstage' ? 'diffView.hunk.unstage' : 'diffView.hunk.discard');
          const tooltip = t(action === 'stage' ? 'contextTooltips.diff.hunkStage'
            : action === 'unstage' ? 'contextTooltips.diff.hunkUnstage' : 'contextTooltips.diff.hunkDiscard');
          const busy = busyHunk?.index === index && busyHunk.action === action;
          return (
            <Tooltip key={action}>
              <TooltipTrigger asChild>
                <span className="inline-flex">
                  <Button
                    variant={action === 'stage' ? 'outline' : 'ghost'}
                    size="xs"
                    className={cn(
                      'rounded-sm px-1.5',
                      action === 'discard' && 'text-[var(--status-error)] hover:text-[var(--status-error)]',
                      action === 'stage' && 'text-[var(--status-success)] hover:text-[var(--status-success)]',
                      action === 'unstage' && 'text-muted-foreground hover:text-foreground',
                    )}
                    disabled={disabled || busyHunk !== null}
                    aria-label={label}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation();
                      onAction(index, action);
                    }}
                  >
                    <Icon name={busy ? 'loader-4' : action === 'stage' ? 'add' : 'arrow-go-back'}
                      className={cn('size-3', busy && 'animate-spin')} />
                    <span>{shortLabel}</span>
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent sideOffset={6}>{tooltip}</TooltipContent>
            </Tooltip>
          );
        })}
      </div>
      </div>
    </div>
  );
});
