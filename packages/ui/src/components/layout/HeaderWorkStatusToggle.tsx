import * as React from 'react';

import { Icon } from '@/components/icon/Icon';
import { TooltipLabelWithShortcut } from '@/components/ui/action-toolbar';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useWorkStatusToggle } from '@/components/chat/work-status/useWorkStatusToggle';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export const HeaderWorkStatusToggle: React.FC<{ className: string }> = ({ className }) => {
  const { t } = useI18n();
  const workStatus = useWorkStatusToggle(true);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-work-status-toggle="true"
          aria-pressed={workStatus.active}
          aria-label={t('header.workStatusPanel.toggleAria')}
          onClick={workStatus.toggle}
          className={cn(
            className,
            workStatus.active && 'tr-selected text-interactive-selection-foreground hover:text-interactive-selection-foreground',
          )}
        >
          <Icon name="panel-card" className="h-4 w-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        <TooltipLabelWithShortcut label={workStatus.label} shortcut={workStatus.shortcut} />
      </TooltipContent>
    </Tooltip>
  );
};
