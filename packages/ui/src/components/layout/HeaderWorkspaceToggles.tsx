import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { TooltipLabelWithShortcut } from '@/components/ui/action-toolbar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useWorkStatusToggle } from '@/components/chat/work-status/useWorkStatusToggle';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { useI18n } from '@/lib/i18n';
import { formatShortcutForDisplay, getEffectiveShortcutCombo } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { normalizeContextPanelDirectoryKey, useUIStore } from '@/stores/useUIStore';

type HeaderWorkspaceTogglesProps = {
  buttonClassName: string;
  showWorkStatus?: boolean;
};

export const HeaderWorkspaceToggles: React.FC<HeaderWorkspaceTogglesProps> = ({
  buttonClassName,
  showWorkStatus = true,
}) => {
  const { t } = useI18n();
  const effectiveDirectory = useEffectiveDirectory() ?? '';
  const directoryKey = React.useMemo(
    () => (effectiveDirectory ? normalizeContextPanelDirectoryKey(effectiveDirectory) : ''),
    [effectiveDirectory],
  );
  const workStatus = useWorkStatusToggle(showWorkStatus);
  const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
  const toggleBottomTerminal = useUIStore((state) => state.toggleBottomTerminal);
  const toggleRightToolsPanel = useUIStore((state) => state.toggleRightToolsPanel);
  const terminalOpen = useUIStore((state) => Boolean(directoryKey && state.contextPanelByDirectory[directoryKey]?.bottomTerminal?.isOpen));
  const toolsOpen = useUIStore((state) => Boolean(directoryKey && state.contextPanelByDirectory[directoryKey]?.isOpen));

  const terminalShortcut = formatShortcutForDisplay(getEffectiveShortcutCombo('toggle_terminal', shortcutOverrides), '');
  const toolsShortcut = formatShortcutForDisplay(getEffectiveShortcutCombo('toggle_tools_panel', shortcutOverrides), '');

  return (
    <div className="flex shrink-0 items-center gap-1" data-header-workspace-toggles="true">
      {showWorkStatus ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              data-work-status-toggle="true"
              aria-pressed={workStatus.active}
              aria-label={t('header.workStatusPanel.toggleAria')}
              onClick={workStatus.toggle}
              className={cn(
                buttonClassName,
                'w-auto gap-1.5 px-2 typography-meta',
                workStatus.active && 'tr-selected text-interactive-selection-foreground hover:text-interactive-selection-foreground',
              )}
            >
              <Icon name="panel-card" className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{t('header.workspaceToggles.workStatus')}</span>
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <TooltipLabelWithShortcut label={workStatus.label} shortcut={workStatus.shortcut} />
          </TooltipContent>
        </Tooltip>
      ) : null}

      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            data-terminal-toggle="true"
            aria-pressed={terminalOpen}
            aria-label={t('header.workspaceToggles.terminal')}
            onClick={() => { if (directoryKey) toggleBottomTerminal(directoryKey); }}
            className={cn(
              buttonClassName,
              terminalOpen && 'tr-selected text-interactive-selection-foreground hover:text-interactive-selection-foreground',
            )}
          >
            <Icon name="terminal-box" className="h-4 w-4 shrink-0" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          <TooltipLabelWithShortcut label={t('header.workspaceToggles.terminal')} shortcut={terminalShortcut} />
        </TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            data-tools-toggle="true"
            aria-pressed={toolsOpen}
            aria-label={t('header.workspaceToggles.tools')}
            onClick={() => { if (directoryKey) toggleRightToolsPanel(directoryKey); }}
            className={cn(
              buttonClassName,
              'w-auto gap-1.5 px-2 typography-meta',
              toolsOpen && 'tr-selected text-interactive-selection-foreground hover:text-interactive-selection-foreground',
            )}
          >
            <Icon name="layout-right" className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{t('header.workspaceToggles.tools')}</span>
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          <TooltipLabelWithShortcut label={t('header.workspaceToggles.tools')} shortcut={toolsShortcut} />
        </TooltipContent>
      </Tooltip>
    </div>
  );
};
