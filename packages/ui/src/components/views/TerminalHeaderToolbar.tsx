import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { ContextPanelHeaderToolbar } from '@/components/layout/contextPanelHeaderSlot';
import { Button } from '@/components/ui/button';
import { ButtonTooltip } from '@/components/ui/action-toolbar';
import { SortableTabsStrip, type SortableTabsStripItem } from '@/components/ui/sortable-tabs-strip';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

type TerminalHeaderToolbarProps = {
  inPanelHeader: boolean;
  hideTabsStrip: boolean;
  isTouchTerminal: boolean;
  items: SortableTabsStripItem[];
  activeTabId: string | null;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onReorderTab: (tabId: string, overTabId: string) => void;
  tabContextMenu: React.ComponentProps<typeof SortableTabsStrip>['tabContextMenu'];
  onTabDragOut: React.ComponentProps<typeof SortableTabsStrip>['onTabDragOut'];
  onCreateTab: () => void;
  onRestart: () => void;
  isRestarting: boolean;
  isActionTab: boolean;
  onAttachSelection: () => void;
  onCopySelection: () => void;
  showPaste: boolean;
  onPasteClipboard: () => void;
};

export const TerminalHeaderToolbar: React.FC<TerminalHeaderToolbarProps> = ({
  inPanelHeader,
  hideTabsStrip,
  isTouchTerminal,
  items,
  activeTabId,
  onSelectTab,
  onCloseTab,
  onReorderTab,
  tabContextMenu,
  onTabDragOut,
  onCreateTab,
  onRestart,
  isRestarting,
  isActionTab,
  onAttachSelection,
  onCopySelection,
  showPaste,
  onPasteClipboard,
}) => {
  const { t } = useI18n();

  return (
    <ContextPanelHeaderToolbar>
      <div
        className={cn(
          'app-region-no-drag flex min-w-0 items-center gap-2 text-xs',
          inPanelHeader
            ? (hideTabsStrip ? 'shrink-0 pe-1' : 'flex-1 pe-1')
            : cn(
                'sticky top-0 z-20 shrink-0 bg-[var(--surface-background)]',
                isTouchTerminal ? 'px-4 py-1.5' : 'ps-4 pe-2.5 py-1',
              ),
        )}
      >
        {!(hideTabsStrip && inPanelHeader) ? (
          <>
            <div className={cn('min-w-0 flex-1', inPanelHeader ? 'self-stretch' : isTouchTerminal ? 'h-8' : 'h-7')}>
              <SortableTabsStrip
                items={items}
                activeId={activeTabId}
                onSelect={onSelectTab}
                onClose={onCloseTab}
                onReorder={onReorderTab}
                tabContextMenu={tabContextMenu}
                onTabDragOut={onTabDragOut}
                layoutMode="scrollable"
                variant="default"
                className="h-full bg-transparent"
              />
            </div>

            <ButtonTooltip label={t('contextTooltips.terminalBrowser.terminal.newTab')} side="bottom" className="shrink-0">
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className={cn('shrink-0', isTouchTerminal ? 'h-8 w-8 p-0' : 'h-7 w-7 p-0')}
                onClick={onCreateTab}
                aria-label={t('contextTooltips.terminalBrowser.terminal.newTab')}
              >
                <Icon name="add" className={`${isTouchTerminal ? 'h-[18px] w-[18px]' : 'h-4 w-4'}`} />
              </Button>
            </ButtonTooltip>
          </>
        ) : null}

        <div className="flex shrink-0 items-center gap-1 overflow-visible">
          <ButtonTooltip label={t('terminalView.actions.restart')} side="bottom">
            <Button type="button" size="xs" variant="ghost" className="h-7 w-7 p-0" onClick={onRestart} disabled={isRestarting || isActionTab} aria-label={t('terminalView.actions.restart')}>
              <Icon name="restart" className="h-4 w-4" />
            </Button>
          </ButtonTooltip>
          <ButtonTooltip label={t('terminalView.actions.attachSelection')} side="bottom">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="h-7 w-7 p-0"
              onClick={onAttachSelection}
              aria-label={t('terminalView.actions.attachSelection')}
            >
              <Icon name="attachment-2" className="h-4 w-4" />
            </Button>
          </ButtonTooltip>
          <ButtonTooltip label={t('terminalView.actions.copySelection')} side="bottom">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="h-7 w-7 p-0"
              onClick={onCopySelection}
              aria-label={t('terminalView.actions.copySelection')}
            >
              <Icon name="file-copy" className="h-4 w-4" />
            </Button>
          </ButtonTooltip>
          {showPaste ? (
            <ButtonTooltip label={t('terminalView.actions.paste')} side="bottom">
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="h-7 w-7 p-0"
                onClick={onPasteClipboard}
                aria-label={t('terminalView.actions.paste')}
              >
                <Icon name="clipboard" className="h-4 w-4" />
              </Button>
            </ButtonTooltip>
          ) : null}
        </div>
      </div>
    </ContextPanelHeaderToolbar>
  );
};
