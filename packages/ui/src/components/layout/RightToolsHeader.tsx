import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SortableTabsStrip, type SortableTabsStripItem } from '@/components/ui/sortable-tabs-strip';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { TooltipLabelWithShortcut } from '@/components/ui/action-toolbar';
import { toast } from '@/components/ui';
import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';
import { copyTextToClipboard } from '@/lib/clipboard';
import { isBrowserClientRuntime } from '@/lib/desktop';
import { useI18n } from '@/lib/i18n';
import { formatShortcutForDisplay, getEffectiveShortcutCombo } from '@/lib/shortcuts';
import { getRevealLabelKey } from '@/lib/utils';
import { useUIStore } from '@/stores/useUIStore';
import type { ContextPanelTab } from '@/stores/ui/types';
import { getRelativePathLabel } from './contextPanelPaths';

type RightToolsHeaderProps = {
  directoryKey: string;
  effectiveDirectory: string;
  tabItems: SortableTabsStripItem[];
  visibleTabs: readonly ContextPanelTab[];
  activeTabId: string | null;
  isExpanded: boolean;
  narrowSingleView: boolean;
  onSelectTab: (tabId: string) => void;
  onCloseTabs: (tabIds: readonly string[]) => void;
  onReorderTabs: (activeId: string, overId: string) => void;
  onPinTab: (tabId: string) => void;
  onOpenToolsHome: () => void;
  onToggleExpanded: () => void;
  onCollapse: () => void;
};

export const RightToolsHeader: React.FC<RightToolsHeaderProps> = ({
  directoryKey,
  effectiveDirectory,
  tabItems,
  visibleTabs,
  activeTabId,
  isExpanded,
  narrowSingleView,
  onSelectTab,
  onCloseTabs,
  onReorderTabs,
  onPinTab,
  onOpenToolsHome,
  onToggleExpanded,
  onCollapse,
}) => {
  const { t, direction } = useI18n();
  const { files, runtime } = useRuntimeAPIs();
  const isRtl = direction === 'rtl';
  const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
  const restoreClosedRightTab = useUIStore((state) => state.restoreClosedRightTab);
  const closedCount = useUIStore((state) => (directoryKey ? (state.closedRightTabsByDirectory[directoryKey]?.length ?? 0) : 0));
  const setHelpDialogOpen = useUIStore((state) => state.setHelpDialogOpen);

  const renderTabContextMenu = React.useCallback(
    (args: { id: string; index: number; allIds: string[]; close: () => void }): React.ReactNode => {
      if (!directoryKey) return null;
      const { id, index, allIds } = args;
      const targetTab = visibleTabs.find((tab) => tab.id === id);
      const filePath = targetTab?.mode === 'file' ? targetTab.targetPath : undefined;
      const copyPath = (value: string, relative: boolean) => {
        void copyTextToClipboard(value).then((result) => {
          if (result.ok) {
            toast.success(t(relative ? 'filesView.toast.relativePathCopied' : 'sidebarFilesTree.toast.pathCopied'));
          } else {
            toast.error(t('sidebarFilesTree.toast.copyFailed'));
          }
        });
      };
      const before = allIds.slice(0, index);
      const after = allIds.slice(index + 1);
      const closeOthers = () => onCloseTabs(allIds.filter((tabId) => tabId !== id));
      const closeToLeft = () => onCloseTabs(isRtl ? after : before);
      const closeToRight = () => onCloseTabs(isRtl ? before : after);
      const closeAll = () => onCloseTabs(allIds);
      const hasOthers = allIds.length > 1;
      const nothingToLeft = isRtl ? index === allIds.length - 1 : index === 0;
      const nothingToRight = isRtl ? index === 0 : index === allIds.length - 1;
      return (
        <>
          {filePath ? (
            <>
              <ContextMenuItem onClick={() => copyPath(filePath, false)}>
                <Icon name="link" className="me-2 size-4" /> {t('sidebarFilesTree.menu.copyPath')}
              </ContextMenuItem>
              <ContextMenuItem onClick={() => copyPath(getRelativePathLabel(filePath, effectiveDirectory), true)}>
                <Icon name="file-copy-2" className="me-2 size-4" /> {t('filesView.tree.menu.copyRelativePath')}
              </ContextMenuItem>
              {files.revealPath && !isBrowserClientRuntime(runtime.platform) ? (
                <ContextMenuItem onClick={() => {
                  void files.revealPath?.(filePath).catch(() => toast.error(t('sidebarFilesTree.toast.revealFailed')));
                }}>
                  <Icon name="folder-received" className="me-2 size-4" /> {t(getRevealLabelKey())}
                </ContextMenuItem>
              ) : null}
              <ContextMenuSeparator />
            </>
          ) : null}
          <ContextMenuItem onClick={() => onCloseTabs([id])}>
            <Icon name="close" className="me-2 size-4" />
            {t('contextPanel.tab.menu.close')}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onClick={closeOthers} disabled={!hasOthers}>
            <Icon name="expand-horizontal" className="me-2 size-4" />
            {t('contextPanel.tab.menu.closeOthers')}
          </ContextMenuItem>
          <ContextMenuItem onClick={closeToLeft} disabled={nothingToLeft}>
            <Icon name="expand-left" className="me-2 size-4" />
            {t('contextPanel.tab.menu.closeToLeft')}
          </ContextMenuItem>
          <ContextMenuItem onClick={closeToRight} disabled={nothingToRight}>
            <Icon name="expand-right" className="me-2 size-4" />
            {t('contextPanel.tab.menu.closeToRight')}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onClick={closeAll} disabled={allIds.length === 0}>
            <Icon name="close-circle" className="me-2 size-4" />
            {t('contextPanel.tab.menu.closeAll')}
          </ContextMenuItem>
        </>
      );
    },
    [directoryKey, effectiveDirectory, files, isRtl, onCloseTabs, runtime.platform, t, visibleTabs],
  );

  const openHomeShortcut = formatShortcutForDisplay(getEffectiveShortcutCombo('open_tools_home', shortcutOverrides), '');
  const expandShortcut = formatShortcutForDisplay(getEffectiveShortcutCombo('toggle_context_panel_expanded', shortcutOverrides), '');
  const restoreShortcut = formatShortcutForDisplay(getEffectiveShortcutCombo('restore_closed_panel_tab', shortcutOverrides), '');

  return (
    <div
      data-right-tools-header="true"
      className="@container/right-tools-header group/panel-header flex h-full min-w-0 flex-1 select-none items-center justify-between gap-1.5"
    >
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <SortableTabsStrip
          items={tabItems}
          activeId={activeTabId}
          onSelect={onSelectTab}
          onClose={(tabID) => onCloseTabs([tabID])}
          onReorder={onReorderTabs}
          onDoubleClickTab={onPinTab}
          layoutMode="scrollable"
          scrollWithWheel
          variant="active-pill"
          intrinsicWidth
          showInactiveDividers
          elevatedActivePill
          fadeOverflowLabel
          pillSize="form"
          activePillInsetClassName="gap-0.5 py-0.5 px-px"
          activePillButtonClassName="min-w-[88px] max-w-[168px] justify-start rounded-md px-2.5 typography-ui-label"
          activePillIndicatorClassName="rounded-md bg-[var(--surface-elevated)] shadow-[var(--tr-elevation-raised)]"
          className="app-region-no-drag h-7 min-w-0 max-w-[calc(100%-2rem)]"
          tabContextMenu={renderTabContextMenu}
        />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-tools-home-add="true"
              onClick={onOpenToolsHome}
              aria-label={t('toolsHome.menu.newTool')}
              className="app-region-no-drag h-7 w-7 shrink-0 rounded-md p-0 text-muted-foreground hover:text-foreground"
            >
              <Icon name="add" className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            <TooltipLabelWithShortcut label={t('toolsHome.menu.newTool')} shortcut={openHomeShortcut} />
          </TooltipContent>
        </Tooltip>
      </div>

      <div className="app-region-no-drag flex shrink-0 items-center gap-0.5">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-right-tools-more="true"
              aria-label={t('diffView.actions.moreActions')}
              className="h-7 w-7 p-0"
            >
              <Icon name="more" className="h-3.5 w-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-56">
            <DropdownMenuLabel>{t('toolsHome.menu.allTabs')}</DropdownMenuLabel>
            {tabItems.map((item) => (
              <DropdownMenuItem key={item.id} onSelect={() => onSelectTab(item.id)}>
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === activeTabId ? <Icon name="check" className="ms-auto size-3.5 shrink-0" /> : null}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onOpenToolsHome}>
              <Icon name="tools" className="me-2 size-4" />
              <span className="flex-1">{t('toolsHome.menu.newTool')}</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={closedCount === 0}
              onSelect={() => { if (directoryKey) restoreClosedRightTab(directoryKey); }}
            >
              <Icon name="history" className="me-2 size-4" />
              <span className="flex-1">{t('toolsHome.menu.restoreClosed')}</span>
              {restoreShortcut ? <span className="ms-2 typography-micro text-muted-foreground">{restoreShortcut}</span> : null}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setHelpDialogOpen(true)}>
              <Icon name="keyboard" className="me-2 size-4" />
              <span className="flex-1">{t('toolsHome.menu.shortcuts')}</span>
            </DropdownMenuItem>
            {!narrowSingleView ? (
              <DropdownMenuItem onSelect={onToggleExpanded}>
                <Icon name={isExpanded ? 'fullscreen-exit' : 'fullscreen'} className="me-2 size-4" />
                <span className="flex-1">{isExpanded ? t('contextPanel.actions.collapsePanel') : t('contextPanel.actions.expandPanel')}</span>
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onCollapse}>
              <Icon name="close" className="me-2 size-4" />
              <span className="flex-1">{t('contextPanel.actions.closePanel')}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        {!narrowSingleView ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-right-tools-expand="true"
                onClick={onToggleExpanded}
                className="hidden h-7 w-7 p-0 @[420px]/right-tools-header:inline-flex"
                aria-label={isExpanded ? t('contextPanel.actions.collapsePanel') : t('contextPanel.actions.expandPanel')}
              >
                {isExpanded ? <Icon name="fullscreen-exit" className="h-3.5 w-3.5" /> : <Icon name="fullscreen" className="h-3.5 w-3.5" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              <TooltipLabelWithShortcut
                label={isExpanded ? t('contextPanel.actions.collapsePanel') : t('contextPanel.actions.expandPanel')}
                shortcut={expandShortcut}
              />
            </TooltipContent>
          </Tooltip>
        ) : null}

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-right-tools-collapse="true"
              onClick={onCollapse}
              className="h-7 w-7 p-0"
              aria-label={t('contextPanel.actions.closePanel')}
            >
              <Icon name="close" className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>{t('contextPanel.actions.closePanel')}</TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
};
