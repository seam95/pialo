import React from 'react';
import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { TooltipLabelWithShortcut } from '@/components/ui/action-toolbar';
import { formatShortcutForDisplay, getEffectiveShortcutCombo, type ShortcutActionId } from '@/lib/shortcuts';
import { useWorkStatusToggle } from '@/components/chat/work-status/useWorkStatusToggle';
import { useBackgroundShellsStore } from '@/sync/background-shells';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { cn } from '@/lib/utils';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { useUIStore } from '@/stores/useUIStore';

type SidebarPage = {
  id: 'archive' | 'scheduledTasks' | 'usageStats';
  icon: IconName;
  labelKey: I18nKey;
  shortcut: ShortcutActionId | null;
  setOpen: (open: boolean) => void;
};

const SIDEBAR_PAGES: readonly SidebarPage[] = [
  { id: 'archive', icon: 'archive', labelKey: 'sessions.sidebar.nav.archive', shortcut: 'open_archive', setOpen: (open) => useUIStore.getState().setArchivePageOpen(open) },
  { id: 'scheduledTasks', icon: 'calendar-schedule', labelKey: 'sessions.sidebar.nav.scheduledTasks', shortcut: null, setOpen: (open) => useUIStore.getState().setScheduledTasksDialogOpen(open) },
  { id: 'usageStats', icon: 'bar-chart-2', labelKey: 'usageStats.openAction', shortcut: null, setOpen: (open) => useUIStore.getState().setUsageStatsPageOpen(open) },
];

const useSessionTreeHasRunningTasks = (): boolean => {
  const currentSessionId = useSessionUIStore((state) => state.currentSessionId);
  const shellSessionIds = useBackgroundShellsStore((state) => state.sessionIds);
  const entityById = useGlobalSessionsStore((state) => state.entityById);
  return React.useMemo(() => {
    if (!currentSessionId || shellSessionIds.size === 0) return false;
    const queue = [currentSessionId];
    const visited = new Set<string>([currentSessionId]);
    while (queue.length > 0) {
      const id = queue.shift()!;
      if (shellSessionIds.has(id)) return true;
      for (const session of entityById.values()) {
        if (session.parentID !== id || session.kind === 'subsession' || visited.has(session.id)) continue;
        visited.add(session.id);
        queue.push(session.id);
      }
    }
    return false;
  }, [currentSessionId, entityById, shellSessionIds]);
};

export function SidebarPagesNav(): React.ReactNode {
  const { t } = useI18n();
  const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
  const workStatus = useWorkStatusToggle(true);
  const hasRunningTasks = useSessionTreeHasRunningTasks();
  const openPageId = useUIStore((state) => (
    state.isArchivePageOpen
      ? 'archive'
      : state.isScheduledTasksDialogOpen
        ? 'scheduledTasks'
        : state.isUsageStatsPageOpen
          ? 'usageStats'
          : null
  ));
  return (
    <div className="shrink-0 pb-1" data-sidebar-pages="">
      <div className="px-2.5">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={workStatus.toggle}
              aria-pressed={workStatus.active}
              data-sidebar-page="workStatus"
              className={cn(
                'my-0.5 flex w-full cursor-pointer items-center gap-1.5 rounded-md py-[5px] ps-1.5 pe-2.5 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50',
                workStatus.active ? 'tr-selected text-interactive-selection-foreground' : 'hover:bg-interactive-hover/60',
              )}
            >
              <Icon name="panel-card" className={cn('h-4 w-4 shrink-0', workStatus.active ? undefined : 'text-muted-foreground')} />
              <span className="min-w-0 flex-1 truncate typography-ui-label">{t('header.workspaceToggles.workStatus')}</span>
              {hasRunningTasks ? (
                <span aria-hidden="true" data-sidebar-running-dot="true" className="size-1.5 shrink-0 rounded-full bg-[var(--status-info)]" />
              ) : null}
            </button>
          </TooltipTrigger>
          <TooltipContent side="top">
            <TooltipLabelWithShortcut label={workStatus.label} shortcut={workStatus.shortcut} />
          </TooltipContent>
        </Tooltip>
        {SIDEBAR_PAGES.map((page) => {
          const open = page.id === openPageId;
          const label = t(page.labelKey);
          const shortcut = page.shortcut ? formatShortcutForDisplay(getEffectiveShortcutCombo(page.shortcut, shortcutOverrides), '') : '';
          const row = <button
            type="button"
            onClick={() => page.setOpen(!open)}
            aria-current={open ? 'page' : undefined}
            data-sidebar-page={page.id}
            className={cn(
              'my-0.5 flex w-full cursor-pointer items-center gap-1.5 rounded-md py-[5px] ps-1.5 pe-2.5 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50',
              open ? 'tr-selected text-interactive-selection-foreground' : 'hover:bg-interactive-hover/60',
            )}
          >
            <Icon name={page.icon} className={cn('h-4 w-4 shrink-0', open ? undefined : 'text-muted-foreground')} />
            <span className="min-w-0 truncate typography-ui-label">{label}</span>
          </button>;
          if (!shortcut) return <React.Fragment key={page.id}>{row}</React.Fragment>;
          return <Tooltip key={page.id}>
            <TooltipTrigger asChild>{row}</TooltipTrigger>
            <TooltipContent side="top"><TooltipLabelWithShortcut label={label} shortcut={shortcut} /></TooltipContent>
          </Tooltip>;
        })}
      </div>
    </div>
  );
}
