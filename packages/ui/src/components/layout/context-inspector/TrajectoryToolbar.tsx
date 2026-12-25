import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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

  return (
    <div
      role="toolbar"
      aria-label={t('contextInspector.trajectory.toolbar.aria')}
      className="flex shrink-0 flex-nowrap items-center gap-1.5 overflow-x-auto border-b border-edge bg-[var(--surface-elevated)] px-3 py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      <Tooltip delayDuration={250}>
        <TooltipTrigger asChild>
          <Button
            variant="chip"
            size="sm"
            aria-label={durationLabel}
            aria-pressed={actualDuration}
            onClick={() => onActualDurationChange(!actualDuration)}
            className="shrink-0 gap-1 px-2 typography-micro"
          >
            <Icon name="time" className="size-3.5" />
            <span>{t('contextInspector.trajectory.toolbar.duration')}</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>{durationLabel}</TooltipContent>
      </Tooltip>

      <Tooltip delayDuration={250}>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            aria-label={turnsLabel}
            aria-pressed={allTurnsCollapsed}
            onClick={onToggleAllTurns}
            className={cn(
              'shrink-0 gap-1 px-2 typography-micro',
              allTurnsCollapsed ? 'bg-interactive-selection text-interactive-selection-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Icon name={allTurnsCollapsed ? 'expand-up-down' : 'contract-up-down'} className="size-3.5" />
            <span>{t('contextInspector.trajectory.toolbar.turns')}</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>{turnsLabel}</TooltipContent>
      </Tooltip>

      <Tooltip delayDuration={250}>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            aria-label={callsLabel}
            aria-pressed={allAssistantsCollapsed}
            onClick={onToggleAllAssistants}
            className={cn(
              'shrink-0 gap-1 px-2 typography-micro',
              allAssistantsCollapsed ? 'bg-interactive-selection text-interactive-selection-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Icon name={allAssistantsCollapsed ? 'expand-up-down' : 'contract-up-down'} className="size-3.5" />
            <span>{t('contextInspector.trajectory.toolbar.calls')}</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>{callsLabel}</TooltipContent>
      </Tooltip>

      <Tooltip delayDuration={250}>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            aria-label={subCallsLabel}
            aria-pressed={allSubCallsCollapsed}
            onClick={onToggleAllSubCalls}
            className={cn(
              'shrink-0 gap-1 px-2 typography-micro',
              allSubCallsCollapsed ? 'bg-interactive-selection text-interactive-selection-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Icon name={allSubCallsCollapsed ? 'expand-up-down' : 'contract-up-down'} className="size-3.5" />
            <span>{t('contextInspector.trajectory.toolbar.subCalls')}</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>{subCallsLabel}</TooltipContent>
      </Tooltip>

      <div className="relative ms-auto min-w-28 max-w-44 shrink-0">
        <Icon
          name="search"
          className="pointer-events-none absolute inset-s-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          inputSize="compact"
          value={searchQuery}
          onChange={(event) => onSearchQueryChange(event.target.value)}
          placeholder={t('contextInspector.trajectory.toolbar.searchPlaceholder')}
          aria-label={t('contextInspector.trajectory.toolbar.search')}
          className="ps-7 pe-6 typography-micro"
        />
        {searchQuery.length > 0 ? (
          <button
            type="button"
            aria-label={t('contextInspector.trajectory.toolbar.searchClear')}
            onClick={() => onSearchQueryChange('')}
            className="absolute inset-e-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
          >
            <Icon name="close" className="size-3" />
          </button>
        ) : null}
      </div>
    </div>
  );
};
