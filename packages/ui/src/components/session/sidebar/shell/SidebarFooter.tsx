import React from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Icon } from "@/components/icon/Icon";
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { useDesktopRemoteHostActive } from '@/hooks/useDesktopRemoteHostActive';
import { DesktopInstanceMenu } from '@/components/desktop/DesktopInstanceMenu';
import { TooltipLabelWithShortcut } from '@/components/ui/action-toolbar';
import { formatShortcutForDisplay, getEffectiveShortcutCombo } from '@/lib/shortcuts';
import { useUIStore } from '@/stores/useUIStore';
import { useUpdateStore } from '@/stores/useUpdateStore';
import { updateProgressPercent } from '@/components/ui/updateProgress';
import { useShallow } from 'zustand/react/shallow';
import { Spinner } from '@/components/ui/spinner';

type Props = {
  onOpenSettings: () => void;
  onOpenUpdate: () => void;
  showUpdateButton?: boolean;
};

const footerButtonClassName = 'inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-interactive-hover/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function UpdateIndicator({ label, open }: { label: string; open: () => void }) {
  const { t } = useI18n();
  const state = useUpdateStore(useShallow((s) => ({
    downloading: s.downloading,
    downloaded: s.downloaded,
    installing: s.installing,
    progress: s.progress,
    error: s.error,
  })));
  const percent = state.downloading && state.progress?.total ? updateProgressPercent(state.progress) : null;
  const fraction = percent !== null ? percent / 100 : 0;
  const failed = Boolean(state.error);
  const hint = state.installing
    ? t('updateDialog.status.restarting')
    : state.downloading
      ? t('updateDialog.status.downloading')
      : failed
        ? t('updateDialog.error.updateFailed')
        : state.downloaded
          ? t('updateDialog.ready')
          : label;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={open}
          aria-label={percent !== null ? `${hint} ${percent}%` : hint}
          className={cn(
            footerButtonClassName,
            'w-auto min-w-6 shrink-0 gap-1 px-1 typography-meta tabular-nums',
            failed
              ? 'text-[var(--status-error)] hover:bg-[var(--status-error-background)] hover:text-[var(--status-error)]'
              : state.downloaded
                ? 'text-[var(--status-success)] hover:bg-[var(--status-success-background)] hover:text-[var(--status-success)]'
                : 'text-[var(--status-info)] hover:bg-[var(--status-info-background)] hover:text-[var(--status-info)]',
          )}
        >
          {state.installing || (state.downloading && percent === null) ? (
            <Spinner className="size-4" />
          ) : percent !== null ? (
            <>
              <svg className="size-4 -rotate-90" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <circle cx="8" cy="8" r="6" opacity=".22" />
                <circle cx="8" cy="8" r="6" pathLength="1" strokeDasharray={`${fraction} 1`} />
              </svg>
              <span>{percent}%</span>
            </>
          ) : (
            <Icon name={failed ? 'alert' : state.downloaded ? 'check' : 'download'} className="size-4" />
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}><p>{hint}</p></TooltipContent>
    </Tooltip>
  );
}

export function SidebarFooter({
  onOpenSettings,
  onOpenUpdate,
  showUpdateButton = true,
}: Props): React.ReactNode {
  const { t } = useI18n();
  const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
  const isDesktopRemote = useDesktopRemoteHostActive();

  const updateLabel = isDesktopRemote ? t('sessions.sidebar.footer.actions.updateApp') : t('sessions.sidebar.footer.actions.update');

  return (
    <div className="flex shrink-0 items-center justify-start gap-1 px-2.5 py-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" onClick={onOpenSettings} className={footerButtonClassName} aria-label={t('sessions.sidebar.footer.actions.settings')}>
              <Icon name="settings-3" className="h-4 w-4" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}><TooltipLabelWithShortcut label={t('sessions.sidebar.footer.actions.settings')} shortcut={formatShortcutForDisplay(getEffectiveShortcutCombo('open_settings', shortcutOverrides), '')} /></TooltipContent>
        </Tooltip>
      {showUpdateButton ? <UpdateIndicator label={updateLabel} open={onOpenUpdate} /> : null}
        <DesktopInstanceMenu className="ms-auto inline-flex h-6 min-w-0 max-w-[12rem] items-center gap-1.5 rounded-md px-2 text-muted-foreground hover:bg-interactive-hover/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
    </div>
  );
}
