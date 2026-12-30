import React from 'react';
import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { TooltipLabelWithShortcut } from '@/components/ui/action-toolbar';
import { formatShortcutForDisplay, getEffectiveShortcutCombo, type ShortcutActionId } from '@/lib/shortcuts';
import type { SurfaceAccent } from '@/lib/surfaces/registry';
import { cn } from '@/lib/utils';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { useUIStore } from '@/stores/useUIStore';

type SidebarPage = {
  id: 'archive' | 'scheduledTasks' | 'usageStats';
  icon: IconName;
  accent: SurfaceAccent;
  labelKey: I18nKey;
  shortcut: ShortcutActionId | null;
  setOpen: (open: boolean) => void;
};

const SIDEBAR_PAGES: readonly SidebarPage[] = [
  { id: 'archive', icon: 'archive', accent: 'number', labelKey: 'sessions.sidebar.nav.archive', shortcut: 'open_archive', setOpen: (open) => useUIStore.getState().setArchivePageOpen(open) },
  { id: 'scheduledTasks', icon: 'calendar-schedule', accent: 'keyword', labelKey: 'sessions.sidebar.nav.scheduledTasks', shortcut: null, setOpen: (open) => useUIStore.getState().setScheduledTasksDialogOpen(open) },
  { id: 'usageStats', icon: 'bar-chart-2', accent: 'type', labelKey: 'usageStats.openAction', shortcut: null, setOpen: (open) => useUIStore.getState().setUsageStatsPageOpen(open) },
];

export function SidebarPagesNav(): React.ReactNode {
  const { t } = useI18n();
  const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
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
    <div className="shrink-0 pb-4 pt-1" data-sidebar-pages="">
      <div className="px-2">
        {SIDEBAR_PAGES.map((page) => {
          const open = page.id === openPageId;
          const label = t(page.labelKey);
          const shortcut = page.shortcut ? formatShortcutForDisplay(getEffectiveShortcutCombo(page.shortcut, shortcutOverrides), '') : '';
          const row = <button
            type="button"
            onClick={() => page.setOpen(!open)}
            aria-current={open ? 'page' : undefined}
            data-sidebar-page={page.id}
            data-accent-active={open ? 'true' : undefined}
            className={cn(
              'group my-0.5 flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-start transition-[background-color,color] duration-150 ease-out motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
              open ? 'tr-selected text-interactive-selection-foreground' : 'hover:bg-interactive-hover/60',
            )}
          >
            <span className="inline-flex flex-none items-center">
              <span aria-hidden className="w-3.5 flex-shrink-0" />
              <Icon name={page.icon} data-surface-accent={page.accent} className="tr-accent-icon h-4 w-4 shrink-0" />
            </span>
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
