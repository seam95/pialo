import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import { formatShortcutForDisplay, getEffectiveShortcutCombo } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { useUIStore } from '@/stores/useUIStore';

export function SidebarSearchTrigger(): React.ReactNode {
  const { t } = useI18n();
  const setCommandPaletteOpen = useUIStore((state) => state.setCommandPaletteOpen);
  const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
  const shortcut = formatShortcutForDisplay(getEffectiveShortcutCombo('open_command_palette', shortcutOverrides), '');
  return (
    <div className="shrink-0 px-2 pb-2 pt-1">
      <button
        type="button"
        onClick={() => setCommandPaletteOpen(true)}
        aria-label={t('sessions.sidebar.header.actions.searchSessions')}
        className={cn(
          'flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 text-start tr-raised tr-field',
          'transition-[background-color,color] duration-150 ease-out motion-reduce:transition-none',
          'hover:bg-interactive-hover/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        )}
      >
        <Icon name="search" className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate typography-micro text-muted-foreground">{t('sessions.sidebar.header.search.placeholder')}</span>
        {shortcut ? (
          <kbd className="inline-flex h-5 flex-shrink-0 items-center rounded border border-edge-muted px-1.5 typography-micro leading-none text-muted-foreground">
            {shortcut}
          </kbd>
        ) : null}
      </button>
    </div>
  );
}
