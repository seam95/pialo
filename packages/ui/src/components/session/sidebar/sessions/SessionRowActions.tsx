import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { toast } from '@/components/ui';
import { DropdownMenu, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { HoverTooltip } from '@/components/ui/row-tooltip';
import { useI18n } from '@/lib/i18n';
import type { Session } from '@/lib/pi/model';
import { formatShortcutForDisplay, getEffectiveShortcutCombo } from '@/lib/shortcuts';
import { toggleSessionPin } from '@/sync/session-pins';
import { cn } from '@/lib/utils';
import { useUIStore } from '@/stores/useUIStore';
import { QuickSessionAction } from './QuickSessionAction';
import { handleRowActionMouseDown, handleRowActionPointerDown } from './sessionRowActionEvents';
import type { resolveSessionRowActionLayout } from './sessionRowLayout';

type SessionRowActionsProps = {
  layout: ReturnType<typeof resolveSessionRowActionLayout>;
  session: Session;
  sessionTitle: string;
  archivedBucket: boolean;
  isCurrentSession: boolean;
  isTimelineRow: boolean;
  isOneLineTimelineRow: boolean;
  alwaysShowActions: boolean;
  setOpenSidebarMenuKey: (key: string | null) => void;
  handleDeleteSession: (session: Session, source?: { archivedBucket?: boolean; hardDelete?: boolean; skipConfirm?: boolean }) => void;
  isMenuOpen: boolean;
  isSessionMenuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  onMenuOpenChangeComplete: (open: boolean) => void;
  menuContent: React.ReactNode;
  quickPin: { pinned: boolean; directory: string } | null;
};

// external: https://base-ui.com/react/components/menu Trigger handlers record the opening event so a clicked menu stays open on pointer leave.
const handleMenuTriggerClick = (event: React.MouseEvent<HTMLButtonElement>) => {
  event.stopPropagation();
};

const handleMenuTriggerPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
  event.stopPropagation();
};

const handleMenuTriggerMouseDown = (event: React.MouseEvent<HTMLButtonElement>) => {
  event.stopPropagation();
};

export function SessionRowActions({
  layout,
  session,
  sessionTitle: _sessionTitle,
  archivedBucket,
  isCurrentSession,
  isTimelineRow,
  isOneLineTimelineRow,
  alwaysShowActions,
  setOpenSidebarMenuKey,
  handleDeleteSession,
  isMenuOpen,
  isSessionMenuOpen,
  onMenuOpenChange,
  onMenuOpenChangeComplete,
  menuContent,
  quickPin,
}: SessionRowActionsProps): React.ReactNode {
  const { t } = useI18n();
  const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
  const archiveShortcut = formatShortcutForDisplay(getEffectiveShortcutCombo('archive_current_session', shortcutOverrides), '');
  const {
    revealOnHoverClass,
    showQuickArchiveAction,
    actionButtonSizeClass,
    actionIconSizeClass,
  } = layout;
  const handleQuickArchiveClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setOpenSidebarMenuKey(null);
    handleDeleteSession(session, { archivedBucket });
  };

  const handleQuickDeleteClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setOpenSidebarMenuKey(null);
    handleDeleteSession(session, { archivedBucket, hardDelete: true, skipConfirm: true });
  };

  const handleQuickPinClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!quickPin) return;
    const failedKey = quickPin.pinned ? 'sessions.sidebar.session.pin.unpinFailed' : 'sessions.sidebar.session.pin.pinFailed';
    void toggleSessionPin({ directory: quickPin.directory, sessionId: session.id })
      .catch(() => toast.error(t(failedKey)));
  };

  return (
    <div className={cn(
      'absolute inset-e-1 z-10 flex items-center gap-2',
      isTimelineRow && !isOneLineTimelineRow ? 'top-1.5 h-5' : 'top-1/2 -translate-y-1/2',
      isSessionMenuOpen
        ? 'opacity-100'
        : alwaysShowActions
          ? 'opacity-100'
          : cn('opacity-0', revealOnHoverClass),
    )}>
      {quickPin ? (
        <HoverTooltip side="top" sideOffset={6} label={quickPin.pinned ? t('sessions.sidebar.session.menu.unpin') : t('sessions.sidebar.session.menu.pin')}>
          <button
            type="button"
            aria-pressed={quickPin.pinned}
            aria-label={quickPin.pinned ? t('sessions.sidebar.session.menu.unpin') : t('sessions.sidebar.session.menu.pin')}
            className={cn(
              'inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              quickPin.pinned && 'text-primary hover:text-primary',
              actionButtonSizeClass,
            )}
            onPointerDown={handleRowActionPointerDown}
            onMouseDown={handleRowActionMouseDown}
            onClick={handleQuickPinClick}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <Icon name={quickPin.pinned ? 'unpin' : 'pushpin'} className={actionIconSizeClass} />
          </button>
        </HoverTooltip>
      ) : null}
      {showQuickArchiveAction ? (
        <QuickSessionAction
          archiveLabel={t('sessions.sidebar.bulkActions.archive')}
          shortcut={isCurrentSession ? archiveShortcut : undefined}
          deleteLabel={t('sessions.sidebar.bulkActions.delete')}
          buttonSizeClass={actionButtonSizeClass}
          iconSizeClass={actionIconSizeClass}
          onPointerDown={handleRowActionPointerDown}
          onMouseDown={handleRowActionMouseDown}
          onArchive={handleQuickArchiveClick}
          onDelete={handleQuickDeleteClick}
        />
      ) : null}
      <DropdownMenu open={isMenuOpen} onOpenChange={onMenuOpenChange} onOpenChangeComplete={onMenuOpenChangeComplete}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className={cn(
              'inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              !alwaysShowActions
                ? cn('pointer-fine:hidden', isSessionMenuOpen
                    ? 'h-4 w-4 opacity-100'
                    : cn('h-4 w-4 opacity-0', revealOnHoverClass))
                : 'h-6 w-6 opacity-100',
            )}
            aria-label={t('sessions.sidebar.session.menu.label')}
            onPointerDown={handleMenuTriggerPointerDown}
            onMouseDown={handleMenuTriggerMouseDown}
            onClick={handleMenuTriggerClick}
            onKeyDown={(event) => event.stopPropagation()}
          >
             <Icon name="more-2" className={actionIconSizeClass} />
          </button>
        </DropdownMenuTrigger>
        {menuContent}
      </DropdownMenu>
    </div>
  );
}
