import React from 'react';
import { Icon } from '@/components/icon/Icon';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useWorkStatusToggle } from '@/components/chat/work-status/useWorkStatusToggle';
import { OpenInAppMenuItems } from '@/components/desktop/OpenInAppButton';
import { useOpenInApp } from '@/components/desktop/useOpenInApp';
import { useWaitingBlink } from '@/hooks/useDurationTicker';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { useProjectActionsContext } from '@/hooks/useProjectActionsContext';
import { useI18n } from '@/lib/i18n';
import { resolveProjectActionIconName } from '@/lib/projectActions';
import { formatShortcutForDisplay, getEffectiveShortcutCombo } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { normalizeContextPanelDirectoryKey, useUIStore } from '@/stores/useUIStore';
import { ProjectActionMenuItems } from './HeaderProjectControls';
import { useObserveProjectActionRuns, useProjectActions } from './projectActionsRunnerContext';
import { ProjectActionRunIndicator } from './ProjectActionRunIndicator';
import type { ProjectActionRunStatus } from './useProjectActionsRunner';

const HeaderOverflowRunDot: React.FC<{ status: ProjectActionRunStatus }> = ({ status }) => {
  const blink = useWaitingBlink(true);
  return (
    <span
      data-header-overflow-run-dot={status}
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute top-0.5 inset-e-0.5 size-1.5 rounded-full',
        status === 'stopping' ? 'bg-[var(--status-warning)]' : 'bg-[var(--status-info)]',
        blink,
      )}
    />
  );
};

export const HeaderOverflowMenu: React.FC<{ buttonClassName: string }> = ({ buttonClassName }) => {
  const { t } = useI18n();
  const effectiveDirectory = useEffectiveDirectory() ?? '';
  const directoryKey = React.useMemo(
    () => (effectiveDirectory ? normalizeContextPanelDirectoryKey(effectiveDirectory) : ''),
    [effectiveDirectory],
  );
  const workStatus = useWorkStatusToggle(true);
  const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
  const setCommandPaletteOpen = useUIStore((state) => state.setCommandPaletteOpen);
  const toggleBottomTerminal = useUIStore((state) => state.toggleBottomTerminal);
  const terminalOpen = useUIStore((state) => Boolean(directoryKey && state.contextPanelByDirectory[directoryKey]?.bottomTerminal?.isOpen));

  const projectActionsContext = useProjectActionsContext();
  const openInApp = useOpenInApp(projectActionsContext?.directory ?? '');
  const runner = useProjectActions();
  useObserveProjectActionRuns(Boolean(runner?.available));

  const shownAction = runner?.available ? runner.shown : null;
  const shownRun = shownAction && runner ? runner.runOf(shownAction) : null;
  const activeRuns = runner?.available
    ? runner.actions.map((entry) => runner.runOf(entry)).filter((run) => run !== null)
    : [];
  const activeRun = activeRuns.find((run) => run.status === 'stopping') ?? activeRuns[0] ?? null;

  const searchShortcut = formatShortcutForDisplay(getEffectiveShortcutCombo('open_command_palette', shortcutOverrides), '');
  const terminalShortcut = formatShortcutForDisplay(getEffectiveShortcutCombo('toggle_terminal', shortcutOverrides), '');
  const allActionsShortcut = formatShortcutForDisplay(getEffectiveShortcutCombo('open_project_actions', shortcutOverrides), '');
  const projectActionLabel = shownAction
    ? (shownRun
      ? t('projectActions.actions.stopNamedAria', { name: shownAction.name })
      : t('projectActions.actions.runNamedAria', { name: shownAction.name }))
    : null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-header-overflow-toggle="true"
          aria-label={t('diffView.actions.moreActions')}
          className={cn(buttonClassName, 'relative')}
        >
          <Icon name="more" className="h-4 w-4 shrink-0" />
          {activeRun ? <HeaderOverflowRunDot status={activeRun.status} /> : null}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuItem onSelect={() => setCommandPaletteOpen(true)}>
          <Icon name="search" className="size-4 shrink-0" />
          <span className="truncate">{t('search.omni.result.openSearch')}</span>
          {searchShortcut ? <span className="ms-auto ps-4 typography-micro text-muted-foreground">{searchShortcut}</span> : null}
        </DropdownMenuItem>
        <DropdownMenuItem data-work-status-toggle="true" onSelect={workStatus.toggle}>
          <Icon name="panel-card" className="size-4 shrink-0" />
          <span className="truncate">{workStatus.label}</span>
          {workStatus.shortcut ? <span className="ms-auto ps-4 typography-micro text-muted-foreground">{workStatus.shortcut}</span> : null}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => { if (directoryKey) toggleBottomTerminal(directoryKey); }}>
          <Icon name="terminal-box" className="size-4 shrink-0" />
          <span className="truncate">{t('header.workspaceToggles.terminal')}</span>
          <span className="ms-auto flex items-center gap-2 ps-4">
            {terminalOpen ? <Icon name="check" className="size-3.5 shrink-0 text-primary" /> : null}
            {terminalShortcut ? <span className="typography-micro text-muted-foreground">{terminalShortcut}</span> : null}
          </span>
        </DropdownMenuItem>

        {openInApp.visible ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={openInApp.openSelected}>
              <Icon name={openInApp.selectedApp.icon} className="size-4 shrink-0" />
              <span className="truncate">{t('openInApp.actions.openInAria', { app: openInApp.selectedApp.label })}</span>
            </DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Icon name="external-link" className="size-4 shrink-0" />
                <span className="truncate">{t('openInApp.actions.chooseApp')}</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-56 max-h-[70vh] overflow-y-auto">
                <OpenInAppMenuItems {...openInApp.menuProps} Item={DropdownMenuItem} Separator={DropdownMenuSeparator} />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </>
        ) : null}

        {runner && shownAction && projectActionLabel ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={runner.isLoading || shownRun?.status === 'stopping'}
              onSelect={() => runner.toggle(shownAction)}
            >
              {shownRun
                ? <ProjectActionRunIndicator run={shownRun} large />
                : <Icon name={resolveProjectActionIconName(shownAction)} className="size-4 shrink-0" />}
              <span className="truncate">{projectActionLabel}</span>
            </DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Icon name="play" className="size-4 shrink-0" />
                <span className="truncate">{t('projectActions.header.allActions')}</span>
                {allActionsShortcut ? <span className="ms-2 typography-micro text-muted-foreground">{allActionsShortcut}</span> : null}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-60 max-h-[70vh] overflow-y-auto">
                <ProjectActionMenuItems Item={DropdownMenuItem} Separator={DropdownMenuSeparator} runner={runner} />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
