import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SortableTabsStrip, type SortableTabsStripItem } from '@/components/ui/sortable-tabs-strip';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { TooltipLabelWithShortcut } from '@/components/ui/action-toolbar';
import { toast } from '@/components/ui';
import { TerminalTabRenameDialog } from '@/components/terminal/TerminalTabRenameDialog';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { DockedPanelSurfaceContext } from '@/hooks/usePageColors';
import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';
import { registerCloseTabTarget } from '@/lib/closeTabTarget';
import { useI18n } from '@/lib/i18n';
import { prefersReducedMotion } from '@/lib/layoutAnimation';
import { formatShortcutForDisplay, getEffectiveShortcutCombo } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import {
  BOTTOM_TERMINAL_DEFAULT_HEIGHT,
  BOTTOM_TERMINAL_MIN_HEIGHT,
  UPPER_ROW_MIN_HEIGHT,
} from '@/lib/workspace/zones';
import { normalizeContextPanelDirectoryKey, useUIStore } from '@/stores/useUIStore';
import { useTerminalStore, type TerminalTab } from '@/stores/useTerminalStore';
import { useOpenUntilSettled, useOpenWhenSettled } from './useOpenUntilSettled';
import { WorkspacePaneSizer } from './WorkspacePaneSizer';
import { setZoneBody } from './zoneHosts';
import { isZoneExposed } from './zoneInteractiveContext';

const ACTIVE_TERMINAL_LIFECYCLES = new Set(['starting', 'running', 'stopping']);

const clampHeight = (value: number, min: number, max: number): number => {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(min, max), Math.max(min, Math.round(value)));
};

const shortDirLabel = (dir: string): string => {
  const parts = dir.replace(/\\/g, '/').split('/').filter(Boolean);
  return parts.length <= 2 ? dir : `…/${parts.slice(-2).join('/')}`;
};

export const BottomTerminalDock: React.FC<{
  narrowSingleView?: boolean;
  availableHeight?: number | null;
}> = ({ narrowSingleView = false, availableHeight = null }) => {
  const { t } = useI18n();
  const { terminal } = useRuntimeAPIs();
  const effectiveDirectory = useEffectiveDirectory() ?? '';
  const directoryKey = React.useMemo(
    () => (effectiveDirectory ? normalizeContextPanelDirectoryKey(effectiveDirectory) : ''),
    [effectiveDirectory],
  );
  const panelState = useUIStore((state) => (directoryKey ? state.contextPanelByDirectory[directoryKey] : undefined));
  const bottomTerminal = panelState?.bottomTerminal;
  const terminalDirectory = bottomTerminal?.targetDirectory || effectiveDirectory;
  const isOpen = Boolean(bottomTerminal?.isOpen);
  const isExpanded = useUIStore((state) => isOpen && !narrowSingleView && state.expandedContextZone === 'bottom');
  const manualSize = useUIStore((state) => state.contextZoneSizes.bottom);
  const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
  const terminalShell = useUIStore((state) => state.terminalShell);
  const toggleBottomTerminal = useUIStore((state) => state.toggleBottomTerminal);
  const toggleContextPanelExpanded = useUIStore((state) => state.toggleContextPanelExpanded);
  const setContextZoneSize = useUIStore((state) => state.setContextZoneSize);

  const dirState = useTerminalStore((state) => (terminalDirectory ? state.getDirectoryState(terminalDirectory) : undefined));
  const createTab = useTerminalStore((state) => state.createTab);
  const setActiveTab = useTerminalStore((state) => state.setActiveTab);
  const moveTab = useTerminalStore((state) => state.moveTab);
  const closeTab = useTerminalStore((state) => state.closeTab);
  const setTabLabel = useTerminalStore((state) => state.setTabLabel);
  const clearTabBuffer = useTerminalStore((state) => state.clearTabBuffer);

  const [previewHeight, setPreviewHeight] = React.useState<number | null>(null);
  const [draggingSizer, setDraggingSizer] = React.useState(false);
  const [snapHeightAnimating, setSnapHeightAnimating] = React.useState(false);
  const [confirmTabs, setConfirmTabs] = React.useState<TerminalTab[] | null>(null);
  const [renamingTabId, setRenamingTabId] = React.useState<string | null>(null);
  const panelRef = React.useRef<HTMLElement | null>(null);

  const clearSnapHeightAnimation = React.useCallback(() => {
    setSnapHeightAnimating(false);
  }, []);

  const triggerSnapHeightAnimation = React.useCallback(() => {
    if (prefersReducedMotion()) return;
    setSnapHeightAnimating(true);
  }, []);

  const handleSizerDragChange = React.useCallback((dragging: boolean) => {
    setDraggingSizer(dragging);
    if (dragging) {
      clearSnapHeightAnimation();
    } else {
      setPreviewHeight(null);
    }
  }, [clearSnapHeightAnimation]);

  const handleCollapse = React.useCallback(() => {
    setPreviewHeight(null);
    clearSnapHeightAnimation();
    if (directoryKey) toggleBottomTerminal(directoryKey, { open: false });
  }, [clearSnapHeightAnimation, directoryKey, toggleBottomTerminal]);

  if (!isOpen && previewHeight !== null) {
    setPreviewHeight(null);
  }
  if ((!isOpen || isExpanded) && snapHeightAnimating) {
    setSnapHeightAnimating(false);
  }

  const registerBody = React.useCallback((element: HTMLDivElement | null) => {
    setZoneBody('bottom', element);
  }, []);

  const maxSize = availableHeight !== null
    ? Math.max(BOTTOM_TERMINAL_MIN_HEIGHT, availableHeight - UPPER_ROW_MIN_HEIGHT)
    : Number.POSITIVE_INFINITY;
  const activePreviewHeight = isOpen ? previewHeight : null;
  const effectiveSize = clampHeight(activePreviewHeight ?? manualSize ?? BOTTOM_TERMINAL_DEFAULT_HEIGHT, BOTTOM_TERMINAL_MIN_HEIGHT, maxSize);

  const settledOpen = useOpenWhenSettled(isOpen);
  const contentShown = useOpenUntilSettled(isOpen);
  const contentHidden = !isZoneExposed(isOpen, settledOpen, 'terminal');

  const tabs = React.useMemo(() => dirState?.tabs ?? [], [dirState?.tabs]);
  const activeTabId = dirState?.activeTabId ?? tabs[0]?.id ?? null;

  const executeCloseTabs = React.useCallback(async (targets: readonly TerminalTab[]) => {
    if (!terminalDirectory || targets.length === 0) return;
    let shouldCollapse = false;
    for (const tab of targets) {
      if (tab.terminalSessionId) {
        if (tab.lifecycle === 'exited') {
          void terminal.close(tab.terminalSessionId, terminalDirectory).catch(() => undefined);
        } else {
          try {
            await terminal.close(tab.terminalSessionId, terminalDirectory);
          } catch (error) {
            toast.error(error instanceof Error && error.message ? error.message : t('terminalView.error.sessionEnded'));
            continue;
          }
        }
      }
      const currentTabs = useTerminalStore.getState().getDirectoryState(terminalDirectory)?.tabs ?? [];
      if (currentTabs.length === 1 && currentTabs[0]?.id === tab.id) {
        shouldCollapse = true;
      }
      closeTab(terminalDirectory, tab.id);
    }
    if (shouldCollapse && directoryKey) {
      toggleBottomTerminal(directoryKey, { open: false });
    }
  }, [closeTab, directoryKey, t, terminal, terminalDirectory, toggleBottomTerminal]);

  const requestCloseTabs = React.useCallback((targets: readonly TerminalTab[]) => {
    if (targets.length === 0) return;
    const hasActive = targets.some((tab) => ACTIVE_TERMINAL_LIFECYCLES.has(tab.lifecycle));
    if (!hasActive) {
      void executeCloseTabs(targets);
      return;
    }
    setConfirmTabs([...targets]);
  }, [executeCloseTabs]);

  const activeTab = isOpen && activeTabId ? tabs.find((tab) => tab.id === activeTabId) : undefined;
  const attachPanel = React.useCallback((node: HTMLElement | null) => {
    panelRef.current = node;
    if (!node || !activeTab) return undefined;
    return registerCloseTabTarget(() => requestCloseTabs([activeTab]), { current: node });
  }, [activeTab, requestCloseTabs]);

  const handleClearActive = () => {
    if (!terminalDirectory || !activeTabId) return;
    clearTabBuffer(terminalDirectory, activeTabId);
  };

  const handleNewTab = React.useCallback(() => {
    if (!terminalDirectory) return;
    const id = createTab(terminalDirectory);
    setActiveTab(terminalDirectory, id);
  }, [createTab, setActiveTab, terminalDirectory]);

  const tabItems = React.useMemo<SortableTabsStripItem[]>(() => tabs.map((tab) => {
    const isRunning = ACTIVE_TERMINAL_LIFECYCLES.has(tab.lifecycle);
    return {
      id: tab.id,
      label: tab.label,
      icon: <Icon name="terminal-box" className="size-3.5 shrink-0" />,
      title: tab.label,
      closable: true,
      closeLabel: t('contextPanel.tab.closeTabAria', { label: tab.label }),
      accessory: isRunning ? <span className="ms-1 size-1.5 shrink-0 rounded-full bg-[var(--status-info)]" aria-hidden /> : undefined,
    };
  }), [t, tabs]);

  const renderTabContextMenu = React.useCallback(
    ({ id }: { id: string; index: number; allIds: string[]; close: () => void }): React.ReactNode => {
      const targetTab = tabs.find((tab) => tab.id === id);
      if (!targetTab) return null;
      return (
        <>
          <ContextMenuItem onSelect={handleNewTab}>
            <Icon name="add" className="me-2 size-4" />
            {t('bottomTerminal.new')}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => setRenamingTabId(targetTab.id)}>
            <Icon name="edit" className="me-2 size-4" />
            {t('terminalView.tabs.menu.rename')}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => requestCloseTabs([targetTab])}>
            <Icon name="close" className="me-2 size-4" />
            {t('contextPanel.tab.menu.close')}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={tabs.length <= 1}
            onSelect={() => requestCloseTabs(tabs.filter((other) => other.id !== targetTab.id))}
          >
            <Icon name="expand-horizontal" className="me-2 size-4" />
            {t('bottomTerminal.closeOthers')}
          </ContextMenuItem>
        </>
      );
    },
    [handleNewTab, requestCloseTabs, t, tabs],
  );

  const renamingTab = renamingTabId ? tabs.find((tab) => tab.id === renamingTabId) : undefined;
  const expandShortcut = formatShortcutForDisplay(getEffectiveShortcutCombo('toggle_context_panel_expanded', shortcutOverrides), '');

  return (
    <aside
      ref={attachPanel}
      data-context-panel="true"
      data-context-zone="bottom"
      data-context-panel-open={isOpen ? 'true' : 'false'}
      data-context-panel-expanded={isExpanded ? 'true' : undefined}
      data-zone-size={isOpen ? effectiveSize : 0}
      tabIndex={-1}
      style={!isOpen ? { height: 0 } : isExpanded ? undefined : { height: `${effectiveSize}px` }}
      onTransitionEnd={(event) => {
        if (event.target === event.currentTarget && event.propertyName === 'height') {
          setSnapHeightAnimating(false);
        }
      }}
      className={cn(
        '@container/bottom-terminal relative flex w-full shrink-0 flex-col bg-background',
        isOpen && !isExpanded && 'border-t border-edge-muted',
        snapHeightAnimating && isOpen && !isExpanded && !draggingSizer && 'workspace-pane-snap-height',
        isExpanded && 'absolute inset-0 z-30 h-full',
        !isOpen && 'overflow-hidden pointer-events-none select-none opacity-0',
      )}
      inert={!isOpen || contentHidden || undefined}
    >
      {isOpen && !isExpanded ? (
        <WorkspacePaneSizer
          zone="bottom"
          currentSize={effectiveSize}
          minSize={BOTTOM_TERMINAL_MIN_HEIGHT}
          maxSize={maxSize}
          defaultSize={BOTTOM_TERMINAL_DEFAULT_HEIGHT}
          onDragChange={handleSizerDragChange}
          onPreviewResize={setPreviewHeight}
          onResize={(next, source) => {
            setPreviewHeight(null);
            if (source === 'keyboard' && next !== effectiveSize) {
              triggerSnapHeightAnimation();
            }
            setContextZoneSize('bottom', next);
          }}
          onReset={() => {
            setPreviewHeight(null);
            const resetHeight = clampHeight(BOTTOM_TERMINAL_DEFAULT_HEIGHT, BOTTOM_TERMINAL_MIN_HEIGHT, maxSize);
            if (effectiveSize !== resetHeight) {
              triggerSnapHeightAnimation();
            }
            setContextZoneSize('bottom', BOTTOM_TERMINAL_DEFAULT_HEIGHT);
          }}
          onCollapse={handleCollapse}
          collapseLabel={t('bottomTerminal.collapse')}
        />
      ) : null}

      <DockedPanelSurfaceContext.Provider value>
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          <header
            data-bottom-terminal-header="true"
            className={cn(
              'flex shrink-0 select-none items-center justify-between gap-1.5 border-b border-[color-mix(in_srgb,var(--tr-edge-muted)_70%,transparent)] px-1.5',
              narrowSingleView ? 'h-[43px]' : 'h-10',
            )}
          >
            <div className="flex min-w-0 flex-1 items-center gap-1">
              <SortableTabsStrip
                items={tabItems}
                activeId={activeTabId}
                onSelect={(tabId) => { if (terminalDirectory) setActiveTab(terminalDirectory, tabId); }}
                onClose={(tabId) => {
                  const tab = tabs.find((entry) => entry.id === tabId);
                  if (tab) requestCloseTabs([tab]);
                }}
                onReorder={(activeId, overId) => { if (terminalDirectory) moveTab(terminalDirectory, activeId, overId); }}
                layoutMode="scrollable"
                scrollWithWheel
                variant="active-pill"
                intrinsicWidth
                showInactiveDividers
                pillSize="form"
                activePillButtonClassName="px-2.5 typography-meta"
                className="h-7 min-w-0 max-w-[calc(100%-2rem)]"
                tabContextMenu={renderTabContextMenu}
              />
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-bottom-terminal-new="true"
                    onClick={handleNewTab}
                    aria-label={t('bottomTerminal.new')}
                    className="h-7 w-7 shrink-0 rounded-md p-0 text-muted-foreground hover:text-foreground"
                  >
                    <Icon name="add" className="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top" sideOffset={6}>{t('bottomTerminal.new')}</TooltipContent>
              </Tooltip>
            </div>

            <div className="flex shrink-0 items-center gap-0.5">
            <span
              data-bottom-terminal-summary="true"
              className="hidden items-center gap-1.5 px-1.5 typography-micro text-muted-foreground @[570px]/bottom-terminal:flex"
            >
              <span>{terminalShell}</span>
              {terminalDirectory ? <span dir="ltr" className="max-w-44 truncate">{shortDirLabel(terminalDirectory)}</span> : null}
            </span>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-bottom-terminal-clear="true"
                  disabled={!activeTabId}
                  onClick={handleClearActive}
                  aria-label={t('bottomTerminal.clear')}
                  className="h-7 w-7 p-0"
                >
                  <Icon name="delete-bin" className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={6}>{t('bottomTerminal.clear')}</TooltipContent>
            </Tooltip>
            {!narrowSingleView ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      clearSnapHeightAnimation();
                      if (directoryKey) toggleContextPanelExpanded(directoryKey, 'bottom');
                    }}
                    aria-label={isExpanded ? t('bottomTerminal.restore') : t('bottomTerminal.maximize')}
                    className="h-7 w-7 p-0"
                  >
                    <Icon name={isExpanded ? 'fullscreen-exit' : 'fullscreen'} className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top" sideOffset={6}>
                  <TooltipLabelWithShortcut
                    label={isExpanded ? t('bottomTerminal.restore') : t('bottomTerminal.maximize')}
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
                  data-bottom-terminal-collapse="true"
                  onClick={() => { if (directoryKey) toggleBottomTerminal(directoryKey, { open: false }); }}
                  aria-label={t('bottomTerminal.collapse')}
                  className="h-7 w-7 p-0"
                >
                  <Icon name="close" className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={6}>{t('bottomTerminal.collapse')}</TooltipContent>
            </Tooltip>
          </div>
        </header>

        <div ref={registerBody} className="relative min-h-0 flex-1 overflow-hidden">
          {!contentShown ? null : undefined}
        </div>
        </div>
      </DockedPanelSurfaceContext.Provider>

      <Dialog open={confirmTabs !== null} onOpenChange={(open) => { if (!open) setConfirmTabs(null); }}>
        <DialogContent className="max-w-md" data-terminal-close-dialog="true">
          <DialogHeader>
            <DialogTitle>{t('bottomTerminal.closeConfirmTitle')}</DialogTitle>
            <DialogDescription>
              {t('bottomTerminal.closeConfirmDescription', { name: confirmTabs?.map((tab) => tab.label).join(', ') ?? '' })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirmTabs(null)}>
              {t('guardedClose.cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                const targets = confirmTabs ?? [];
                setConfirmTabs(null);
                void executeCloseTabs(targets);
              }}
            >
              {t('guardedClose.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <TerminalTabRenameDialog
        currentLabel={renamingTab?.label ?? null}
        onRename={(label) => {
          if (renamingTabId && terminalDirectory) setTabLabel(terminalDirectory, renamingTabId, label);
        }}
        onClose={() => setRenamingTabId(null)}
      />
    </aside>
  );
};
