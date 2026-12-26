import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { TooltipLabelWithShortcut } from '@/components/ui/action-toolbar';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { DockedPanelSurfaceContext } from '@/hooks/usePageColors';
import { useI18n } from '@/lib/i18n';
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

export const BottomTerminalDock: React.FC<{ narrowSingleView?: boolean }> = ({ narrowSingleView = false }) => {
  const { t } = useI18n();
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
  const closeTab = useTerminalStore((state) => state.closeTab);
  const setTabLabel = useTerminalStore((state) => state.setTabLabel);
  const clearTabBuffer = useTerminalStore((state) => state.clearTabBuffer);

  const [availableHeight, setAvailableHeight] = React.useState<number | null>(null);
  const [previewHeight, setPreviewHeight] = React.useState<number | null>(null);
  const [confirmTabs, setConfirmTabs] = React.useState<TerminalTab[] | null>(null);
  const [renaming, setRenaming] = React.useState<{ id: string; value: string } | null>(null);
  const panelRef = React.useRef<HTMLElement | null>(null);

  const registerBody = React.useCallback((element: HTMLDivElement | null) => {
    setZoneBody('bottom', element);
  }, []);

  React.useLayoutEffect(() => {
    const parent = panelRef.current?.parentElement;
    if (!parent || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => setAvailableHeight(parent.clientHeight > 0 ? parent.clientHeight : null);
    measure();
    const observer = new ResizeObserver((entries) => {
      const h = entries[entries.length - 1]?.contentRect.height;
      setAvailableHeight(h && h > 0 ? Math.round(h) : null);
    });
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);

  const maxSize = availableHeight !== null
    ? Math.max(BOTTOM_TERMINAL_MIN_HEIGHT, availableHeight - UPPER_ROW_MIN_HEIGHT)
    : Number.POSITIVE_INFINITY;
  const effectiveSize = clampHeight(previewHeight ?? manualSize ?? BOTTOM_TERMINAL_DEFAULT_HEIGHT, BOTTOM_TERMINAL_MIN_HEIGHT, maxSize);

  const settledOpen = useOpenWhenSettled(isOpen);
  const contentShown = useOpenUntilSettled(isOpen);
  const contentHidden = !isZoneExposed(isOpen, settledOpen, 'terminal');

  const tabs = dirState?.tabs ?? [];
  const activeTabId = dirState?.activeTabId ?? tabs[0]?.id ?? null;

  const executeCloseTabs = React.useCallback((targets: readonly TerminalTab[]) => {
    if (!terminalDirectory || targets.length === 0) return;
    const remainingCount = tabs.length - targets.length;
    for (const tab of targets) closeTab(terminalDirectory, tab.id);
    if (remainingCount <= 0 && directoryKey) {
      toggleBottomTerminal(directoryKey, { open: false });
    }
  }, [closeTab, directoryKey, tabs.length, terminalDirectory, toggleBottomTerminal]);

  const requestCloseTabs = React.useCallback((targets: readonly TerminalTab[]) => {
    if (targets.length === 0) return;
    const hasActive = targets.some((tab) => ACTIVE_TERMINAL_LIFECYCLES.has(tab.lifecycle));
    if (!hasActive) {
      executeCloseTabs(targets);
      return;
    }
    setConfirmTabs([...targets]);
  }, [executeCloseTabs]);

  const handleClearActive = () => {
    if (!terminalDirectory || !activeTabId) return;
    clearTabBuffer(terminalDirectory, activeTabId);
  };

  const handleNewTab = () => {
    if (!terminalDirectory) return;
    const id = createTab(terminalDirectory);
    setActiveTab(terminalDirectory, id);
  };

  const expandShortcut = formatShortcutForDisplay(getEffectiveShortcutCombo('toggle_context_panel_expanded', shortcutOverrides), '');

  return (
    <aside
      ref={panelRef}
      data-context-panel="true"
      data-context-zone="bottom"
      data-context-panel-open={isOpen ? 'true' : 'false'}
      data-context-panel-expanded={isExpanded ? 'true' : undefined}
      data-zone-size={isOpen ? effectiveSize : 0}
      tabIndex={-1}
      style={!isOpen ? { height: 0 } : isExpanded ? undefined : { height: `${effectiveSize}px` }}
      className={cn(
        '@container/bottom-terminal relative flex w-full shrink-0 flex-col bg-background',
        isOpen && !isExpanded && 'border-t border-edge-muted',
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
          onPreviewResize={setPreviewHeight}
          onResize={(next) => { setPreviewHeight(null); setContextZoneSize('bottom', next); }}
          onReset={() => { setPreviewHeight(null); setContextZoneSize('bottom', BOTTOM_TERMINAL_DEFAULT_HEIGHT); }}
        />
      ) : null}

      <DockedPanelSurfaceContext.Provider value>
        <header
          data-bottom-terminal-header="true"
          className={cn(
            'flex shrink-0 select-none items-center justify-between gap-2 border-b border-edge-muted px-2',
            narrowSingleView ? 'h-[43px]' : 'h-10',
          )}
        >
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
            {tabs.map((tab) => {
              const active = tab.id === activeTabId;
              const isRunning = ACTIVE_TERMINAL_LIFECYCLES.has(tab.lifecycle);
              return (
                <ContextMenu key={tab.id}>
                  <ContextMenuTrigger
                    render={(
                      <div
                        data-bottom-terminal-tab={tab.id}
                        className={cn(
                          'group/term-tab flex h-7 max-w-44 shrink-0 items-center gap-1.5 rounded-md px-2 text-[0.75rem] transition-colors',
                          active
                            ? 'bg-interactive-selection text-interactive-selection-foreground'
                            : 'text-muted-foreground hover:bg-interactive-hover/60 hover:text-foreground',
                        )}
                      />
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => { if (terminalDirectory) setActiveTab(terminalDirectory, tab.id); }}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-start"
                    >
                      <Icon name="terminal-box" className="size-3.5 shrink-0" />
                      <span className="truncate">{tab.label}</span>
                      {isRunning ? <span className="size-1.5 shrink-0 rounded-full bg-[var(--status-info)]" aria-hidden /> : null}
                    </button>
                    <button
                      type="button"
                      aria-label={t('contextPanel.tab.closeTabAria', { label: tab.label })}
                      onClick={() => requestCloseTabs([tab])}
                      className="rounded p-0.5 opacity-60 hover:bg-interactive-hover hover:opacity-100"
                    >
                      <Icon name="close" className="size-3" />
                    </button>
                  </ContextMenuTrigger>
                  <ContextMenuContent data-bottom-terminal-menu="true">
                    <ContextMenuItem onSelect={handleNewTab}>
                      <Icon name="add" className="me-2 size-4" />
                      {t('bottomTerminal.new')}
                    </ContextMenuItem>
                    <ContextMenuItem onSelect={() => setRenaming({ id: tab.id, value: tab.label })}>
                      <Icon name="edit" className="me-2 size-4" />
                      {t('terminalView.tabs.menu.rename')}
                    </ContextMenuItem>
                    <ContextMenuSeparator />
                    <ContextMenuItem onSelect={() => requestCloseTabs([tab])}>
                      <Icon name="close" className="me-2 size-4" />
                      {t('contextPanel.tab.menu.close')}
                    </ContextMenuItem>
                    <ContextMenuItem
                      disabled={tabs.length <= 1}
                      onSelect={() => requestCloseTabs(tabs.filter((other) => other.id !== tab.id))}
                    >
                      <Icon name="expand-horizontal" className="me-2 size-4" />
                      {t('bottomTerminal.closeOthers')}
                    </ContextMenuItem>
                  </ContextMenuContent>
                </ContextMenu>
              );
            })}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-bottom-terminal-new="true"
                  onClick={handleNewTab}
                  aria-label={t('bottomTerminal.new')}
                  className="h-7 w-7 shrink-0 p-0 text-muted-foreground hover:text-foreground"
                >
                  <Icon name="add" className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={6}>{t('bottomTerminal.new')}</TooltipContent>
            </Tooltip>
          </div>

          <div className="flex shrink-0 items-center gap-1">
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
                    onClick={() => { if (directoryKey) toggleContextPanelExpanded(directoryKey, 'bottom'); }}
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
                executeCloseTabs(targets);
              }}
            >
              {t('guardedClose.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={renaming !== null} onOpenChange={(open) => { if (!open) setRenaming(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('terminalView.tabs.renameDialog.title')}</DialogTitle>
          </DialogHeader>
          <Input
            autoFocus
            value={renaming?.value ?? ''}
            onChange={(event) => setRenaming((prev) => (prev ? { ...prev, value: event.target.value } : null))}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && renaming && terminalDirectory && renaming.value.trim()) {
                setTabLabel(terminalDirectory, renaming.id, renaming.value.trim());
                setRenaming(null);
              }
            }}
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRenaming(null)}>
              {t('guardedClose.cancel')}
            </Button>
            <Button
              type="button"
              onClick={() => {
                if (renaming && terminalDirectory && renaming.value.trim()) {
                  setTabLabel(terminalDirectory, renaming.id, renaming.value.trim());
                }
                setRenaming(null);
              }}
            >
              {t('terminalView.tabs.renameDialog.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </aside>
  );
};
