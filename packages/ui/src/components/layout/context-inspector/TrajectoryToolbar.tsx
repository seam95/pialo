import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

type Props = {
  actualDuration: boolean;
  onActualDurationChange: (actualDuration: boolean) => void;
  allTurnsCollapsed: boolean;
  onToggleAllTurns: () => void;
  allAssistantsCollapsed: boolean;
  onToggleAllAssistants: () => void;
  allSubCallsCollapsed: boolean;
  onToggleAllSubCalls: () => void;
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
};

export const TrajectoryToolbar: React.FC<Props> = ({
  actualDuration,
  onActualDurationChange,
  allTurnsCollapsed,
  onToggleAllTurns,
  allAssistantsCollapsed,
  onToggleAllAssistants,
  allSubCallsCollapsed,
  onToggleAllSubCalls,
  searchQuery,
  onSearchQueryChange,
}) => {
  const { t } = useI18n();

  const durationLabel = actualDuration
    ? t('contextInspector.trajectory.toolbar.useEqualWidth')
    : t('contextInspector.trajectory.toolbar.useActualDuration');
  const turnsLabel = allTurnsCollapsed
    ? t('contextInspector.trajectory.toolbar.expandTurns')
    : t('contextInspector.trajectory.toolbar.collapseTurns');
  const callsLabel = allAssistantsCollapsed
    ? t('contextInspector.trajectory.toolbar.expandCalls')
    : t('contextInspector.trajectory.toolbar.collapseCalls');
  const subCallsLabel = allSubCallsCollapsed
    ? t('contextInspector.trajectory.toolbar.expandSubCalls')
    : t('contextInspector.trajectory.toolbar.collapseSubCalls');

  const actionClass = (pressed: boolean) => cn(
    'inline-flex h-5 shrink-0 items-center gap-1 rounded-sm px-1.5 text-[12px] leading-none transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-primary',
    pressed
      ? 'bg-interactive-hover text-foreground'
      : 'text-muted-foreground hover:bg-interactive-hover hover:text-foreground',
  );

  return (
    <div
      role="toolbar"
      aria-label={t('contextInspector.trajectory.toolbar.aria')}
      className="flex min-h-[28px] shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-edge bg-[var(--surface-elevated)] px-1.5 py-1"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-0.5">
        <Tooltip delayDuration={250}>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={durationLabel}
              aria-pressed={actualDuration}
              onClick={() => onActualDurationChange(!actualDuration)}
              className={actionClass(actualDuration)}
            >
              <Icon name="time" className="size-3 shrink-0" />
              <span>{t('contextInspector.trajectory.toolbar.duration')}</span>
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>{durationLabel}</TooltipContent>
        </Tooltip>

        <Tooltip delayDuration={250}>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={turnsLabel}
              aria-pressed={allTurnsCollapsed}
              onClick={onToggleAllTurns}
              className={actionClass(allTurnsCollapsed)}
            >
              <span aria-hidden className="font-mono text-[13px] leading-none">
                {allTurnsCollapsed ? '⊞' : '⊟'}
              </span>
              <span>{t('contextInspector.trajectory.toolbar.turns')}</span>
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>{turnsLabel}</TooltipContent>
        </Tooltip>

        <Tooltip delayDuration={250}>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={callsLabel}
              aria-pressed={allAssistantsCollapsed}
              onClick={onToggleAllAssistants}
              className={actionClass(allAssistantsCollapsed)}
            >
              <span aria-hidden className="font-mono text-[13px] leading-none">
                {allAssistantsCollapsed ? '⊞' : '⊟'}
              </span>
              <span>{t('contextInspector.trajectory.toolbar.calls')}</span>
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>{callsLabel}</TooltipContent>
        </Tooltip>

        <Tooltip delayDuration={250}>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={subCallsLabel}
              aria-pressed={allSubCallsCollapsed}
              onClick={onToggleAllSubCalls}
              className={actionClass(allSubCallsCollapsed)}
            >
              <span aria-hidden className="font-mono text-[13px] leading-none">
                {allSubCallsCollapsed ? '⊞' : '⊟'}
              </span>
              <span>{t('contextInspector.trajectory.toolbar.subCalls')}</span>
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>{subCallsLabel}</TooltipContent>
        </Tooltip>
      </div>

      <div className="ms-auto flex h-[22px] min-w-[84px] max-w-[164px] flex-[0_1_164px] items-center gap-1 rounded-sm border border-edge bg-[var(--surface-subtle)] px-1.5 text-muted-foreground transition-colors hover:border-edge-strong focus-within:border-primary focus-within:bg-[var(--surface-elevated)]">
        <Icon name="search" className="size-[11px] shrink-0" />
        <input
          type="search"
          value={searchQuery}
          onChange={(event) => onSearchQueryChange(event.currentTarget.value)}
          placeholder={t('contextInspector.trajectory.toolbar.searchPlaceholder')}
          aria-label={t('contextInspector.trajectory.toolbar.search')}
          className="w-full min-w-0 border-0 bg-transparent p-0 text-[12px] leading-none text-foreground outline-none placeholder:text-muted-foreground/80"
        />
        {searchQuery.length > 0 ? (
          <button
            type="button"
            aria-label={t('contextInspector.trajectory.toolbar.searchClear')}
            onClick={() => onSearchQueryChange('')}
            className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground"
          >
            <Icon name="close" className="size-3" />
          </button>
        ) : null}
      </div>
    </div>
  );
};
