import * as React from 'react';

import { Icon } from '@/components/icon/Icon';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useUIStore } from '@/stores/useUIStore';

export const HeaderWorkStatusToggle: React.FC<{ className: string }> = ({ className }) => {
  const { t } = useI18n();
  const workStatusPanelEnabled = useUIStore((state) => state.workStatusPanelEnabled);
  const setWorkStatusPanelEnabled = useUIStore((state) => state.setWorkStatusPanelEnabled);
  const workStatusPanelFits = useUIStore((state) => state.workStatusPanelFits);
  const workStatusOverlayOpen = useUIStore((state) => state.workStatusOverlayOpen);
  const setWorkStatusOverlayOpen = useUIStore((state) => state.setWorkStatusOverlayOpen);

  const workStatusPanelShownInline = workStatusPanelEnabled && workStatusPanelFits;
  const workStatusOverlayActive = workStatusPanelEnabled && !workStatusPanelFits && workStatusOverlayOpen;
  const workStatusToggleActive = workStatusPanelShownInline || workStatusOverlayActive;
  const handleWorkStatusToggle = React.useCallback(() => {
    if (!workStatusPanelFits) {
      if (!workStatusPanelEnabled) {
        setWorkStatusPanelEnabled(true);
        setWorkStatusOverlayOpen(true);
        return;
      }
      setWorkStatusOverlayOpen(!workStatusOverlayOpen);
      return;
    }
    setWorkStatusPanelEnabled(!workStatusPanelEnabled);
  }, [
    setWorkStatusOverlayOpen,
    setWorkStatusPanelEnabled,
    workStatusOverlayOpen,
    workStatusPanelEnabled,
    workStatusPanelFits,
  ]);

  const tooltipLabel = !workStatusPanelFits
    ? (workStatusOverlayActive
      ? t('header.workStatusPanel.hide')
      : t('header.workStatusPanel.showOverlay'))
    : workStatusPanelEnabled
      ? t('header.workStatusPanel.hide')
      : t('header.workStatusPanel.show');

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-work-status-toggle="true"
          aria-pressed={workStatusToggleActive}
          aria-label={t('header.workStatusPanel.toggleAria')}
          onClick={handleWorkStatusToggle}
          className={cn(
            className,
            workStatusToggleActive && 'tr-selected text-interactive-selection-foreground hover:text-interactive-selection-foreground',
          )}
        >
          <Icon name="panel-card" className="h-4 w-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {tooltipLabel}
      </TooltipContent>
    </Tooltip>
  );
};
