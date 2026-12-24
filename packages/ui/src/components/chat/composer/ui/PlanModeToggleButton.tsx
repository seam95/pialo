import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { toast } from '@/components/ui';
import { TooltipLabelWithShortcut } from '@/components/ui/action-toolbar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useI18n } from '@/lib/i18n';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { formatShortcutForDisplay, getEffectiveShortcutCombo } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { usePlanModeStore } from '@/stores/usePlanModeStore';
import { useUIStore } from '@/stores/useUIStore';
import { shouldShowPlanModeEntry } from '@/sync/plan-mode-draft';
import { useSessionUIStore } from '@/sync/session-ui-store';

export interface PlanModeToggleButtonProps {
  triggerClassName: string;
  isMobile: boolean;
  sessionId: string | null;
  directory?: string;
  newSessionDraftOpen: boolean;
  isBtw?: boolean;
  readOnly?: boolean;
}

export const PlanModeToggleButton = React.memo(function PlanModeToggleButton({
  triggerClassName,
  isMobile,
  sessionId,
  directory,
  newSessionDraftOpen,
  isBtw = false,
  readOnly = false,
}: PlanModeToggleButtonProps) {
  const { t } = useI18n();
  const [pending, setPending] = React.useState(false);
  const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
  const pluginEnabled = useUIStore((state) => state.agentPlanModeEnabled);
  const draftId = useSessionUIStore((state) => state.newSessionDraft.draftId);
  const runtimeKey = getRuntimeKey();
  const runtimeSlice = usePlanModeStore((state) => state.byRuntime[runtimeKey]);
  const draftPlanEnabled = usePlanModeStore((state) => state.draftPlanEnabledByDraftId[draftId] === true);

  const sessionPlan = sessionId ? runtimeSlice?.bySessionId[sessionId] ?? null : null;
  const runtimeSupported = runtimeSlice?.supported ?? true;
  const status = sessionPlan?.status ?? null;
  const reviewRunning = sessionPlan?.review?.status === 'running';
  const active = sessionId ? status === 'planning' : (newSessionDraftOpen && draftPlanEnabled);

  const visible = shouldShowPlanModeEntry({
    isBtw,
    readOnly,
    runtimeSupported,
    pluginEnabled,
    status,
    reviewRunning,
  }) && Boolean(sessionId || newSessionDraftOpen);

  if (!visible) return null;

  const label = active ? t('chat.planMode.exit') : t('chat.planMode.enable');

  const handleToggle = (): void => {
    if (pending) return;
    if (!sessionId && newSessionDraftOpen) {
      usePlanModeStore.getState().setDraftPlanMode(draftId, !draftPlanEnabled);
      return;
    }
    if (!sessionId) return;
    setPending(true);
    void usePlanModeStore.getState()
      .setSessionPlanMode(sessionId, !active, directory, runtimeKey)
      .catch((error: unknown) => {
        const message = error instanceof Error && error.message.trim().length > 0
          ? error.message
          : t('chat.planMode.toggleFailed');
        toast.error(message);
      })
      .finally(() => setPending(false));
  };

  const button = (
    <button
      type="button"
      data-testid="plan-mode-toggle"
      aria-label={label}
      aria-pressed={active}
      disabled={pending}
      onClick={handleToggle}
      className={cn(
        triggerClassName,
        active
          ? 'bg-[var(--status-info-background)] text-[var(--status-info-text)] hover:bg-[var(--status-info-background)] hover:text-[var(--status-info-text)]'
          : 'tr-title-rest hover:text-foreground',
      )}
    >
      <Icon name="file-text" className={cn(isMobile ? 'size-3.5' : 'size-3.5', 'shrink-0')} />
      <span className="truncate">{t('chat.planMode.label')}</span>
    </button>
  );

  if (isMobile) return button;

  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="top" sideOffset={8}>
        <TooltipLabelWithShortcut
          label={label}
          shortcut={formatShortcutForDisplay(getEffectiveShortcutCombo('toggle_plan_mode', shortcutOverrides), '')}
        />
      </TooltipContent>
    </Tooltip>
  );
});
