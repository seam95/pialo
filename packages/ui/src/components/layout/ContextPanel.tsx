import React from 'react';
import { TooltipLabelWithShortcut } from '@/components/ui/action-toolbar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { formatShortcutForDisplay, getEffectiveShortcutCombo } from '@/lib/shortcuts';
import { FileTypeIcon } from '@/components/icons/FileTypeIcon';
import { Button } from '@/components/ui/button';
import { ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu';
import { SortableTabsStrip } from '@/components/ui/sortable-tabs-strip';
import { isBrowserClientRuntime, isDesktopShell } from '@/lib/desktop';
import { getDisambiguatingFolders } from '@/lib/path-utils';
import { getRelativePathLabel } from './contextPanelPaths';
import { useContextFileTabDrafts } from './useContextFileTabDrafts';
import { copyTextToClipboard } from '@/lib/clipboard';
import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';
import { toast } from '@/components/ui';
import { areTitleMapsEqual, buildSessionTitleMap, EMPTY_SESSION_TITLE_MAP, getSessionIDFromDedupeKey } from './contextPanelSessionTitles';
import { parsePiSubagentTabDedupeKey } from '@/components/chat/subagents/panel';
import {
  buildBtwTabDedupeKey,
  buildContextPanelTabID,
  filterContextPanelTabsForOwner,
  isContextPanelSummaryTab,
  parseBtwTabDedupeKey,
  parseSubagentSessionTabDedupeKey,
} from '@/stores/ui/contextTabs';
import { closeBtwTab } from '@/components/chat/btw/closeBtwTab';
import { BtwTabPromoteButton } from '@/components/chat/btw/BtwTabPromoteButton';
import { getModeLabel, getTabLabel } from './contextPanelTabLabels';
import { ChatTabIcon, PiSubagentTabIcon } from './contextPanelChatTabIcons';
import { usePiSubagentTabMetaMap } from '@/hooks/usePiSubagentTabMetaMap';
import { SubagentsPanel } from '@/components/chat/subagents/SubagentsPanel';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { useContextPanelSessionScope } from '@/hooks/useContextPanelSession';
import { cn, getRevealLabelKey } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { normalizeContextPanelDirectoryKey, useUIStore, type ContextPanelMode } from '@/stores/useUIStore';
import { useChildStoreManager } from '@/sync/sync-context';
import { ContextPanelContent } from './ContextSidebarTab';
import { Icon } from '@/components/icon/Icon';
import { CONTEXT_SURFACES } from '@/lib/surfaces/registry';
import {
  BOTTOM_TERMINAL_DEFAULT_HEIGHT,
  BOTTOM_TERMINAL_MIN_HEIGHT,
  MAIN_AREA_MIN_WIDTH,
  RIGHT_TOOLS_DEFAULT_WIDTH,
  RIGHT_TOOLS_MIN_WIDTH,
  UPPER_ROW_MIN_HEIGHT,
  type WorkspaceZone,
} from '@/lib/workspace/zones';
import { registerCloseTabTarget } from '@/lib/closeTabTarget';
import { useClosingZoneTab } from './useClosingZoneTab';
import { setZoneBody, setZoneHeaderSlot } from './zoneHosts';
import { useOpenUntilSettled, useOpenWhenSettled } from './useOpenUntilSettled';
import { isZoneExposed } from './zoneInteractiveContext';
import { DockedPanelSurfaceContext } from '@/hooks/usePageColors';
import { WorkspacePaneSizer } from './WorkspacePaneSizer';

const CONTEXT_TAB_LABEL_MAX_CHARS = 24;

const getTabIcon = (
  tab: { mode: ContextPanelMode; targetPath: string | null; dedupeKey?: string },
): React.ReactNode | undefined => {
  if (tab.mode === 'file') {
    return tab.targetPath ? <FileTypeIcon filePath={tab.targetPath} className="h-3.5 w-3.5" /> : undefined;
  }
  if (tab.mode === 'home') {
    return <Icon name="layout-grid" className="h-3.5 w-3.5" />;
  }
  if (tab.mode === 'tasks') {
    return <Icon name="terminal-box" className="h-3.5 w-3.5" />;
  }
  if (tab.mode === 'chat' || tab.mode === 'subagents') {
    if (tab.mode === 'subagents' && isContextPanelSummaryTab({ mode: 'subagents', dedupeKey: tab.dedupeKey ?? '' })) {
      return <Icon name="ai-agent" className="h-3.5 w-3.5" />;
    }
    if (parsePiSubagentTabDedupeKey(tab.dedupeKey)) {
      return <PiSubagentTabIcon dedupeKey={tab.dedupeKey ?? ''} />;
    }
    const sessionId = getSessionIDFromDedupeKey(tab.dedupeKey)
      ?? parseSubagentSessionTabDedupeKey(tab.dedupeKey);
    return sessionId
      ? <ChatTabIcon sessionId={sessionId} />
      : <Icon name={tab.mode === 'subagents' ? 'ai-agent' : 'chat-4'} className="h-3.5 w-3.5" />;
  }
  const surface = CONTEXT_SURFACES.find((entry) => entry.mode === tab.mode);
  return surface ? <Icon name={surface.icon} className="h-3.5 w-3.5" /> : undefined;
};

const useSessionTitleMap = (sessionIDs: readonly string[]): ReadonlyMap<string, string> => {
  const childStores = useChildStoreManager();
  const snapshotRef = React.useRef<ReadonlyMap<string, string>>(EMPTY_SESSION_TITLE_MAP);
  const sessionIDsRef = React.useRef<readonly string[]>(sessionIDs);
  sessionIDsRef.current = sessionIDs;
  const wanted = sessionIDs.length > 0;

  return React.useSyncExternalStore(
    React.useCallback(
      (notify: () => void) => (wanted ? childStores.subscribeAllSelected((state) => state.session, notify) : () => undefined),
      [childStores, wanted],
    ),
    React.useCallback(() => {
      const liveStates = Array.from(childStores.children.values(), (store) => store.getState());
      const next = buildSessionTitleMap(liveStates, sessionIDsRef.current);
      if (areTitleMapsEqual(snapshotRef.current, next)) return snapshotRef.current;
      snapshotRef.current = next;
      return next;
    }, [childStores]),
    () => EMPTY_SESSION_TITLE_MAP,
  );
};

const truncateTabLabel = (value: string, maxChars: number): string => (
  value.length <= maxChars ? value : `${value.slice(0, maxChars - 3)}...`
);

const clampSize = (value: number, min: number, max: number): number => {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(min, max), Math.max(min, Math.round(value)));
};

export const ContextPanel: React.FC<{ zone?: WorkspaceZone; narrowSingleView?: boolean }> = ({
  zone = 'right',
  narrowSingleView = false,
}) => {
  const isVertical = zone === 'bottom';
  const { t, direction } = useI18n();
  const { files, runtime } = useRuntimeAPIs();
  const isRtl = direction === 'rtl';
  const effectiveDirectory = useEffectiveDirectory() ?? '';
  const directoryKey = React.useMemo(
    () => (effectiveDirectory ? normalizeContextPanelDirectoryKey(effectiveDirectory) : ''),
    [effectiveDirectory],
  );
  const { ownerKey, ownerSessionId } = useContextPanelSessionScope();

  const panelState = useUIStore((state) => (directoryKey ? state.contextPanelByDirectory[directoryKey] : undefined));
  const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
  const closeContextZone = useUIStore((state) => state.closeContextZone);
  const toggleBottomTerminal = useUIStore((state) => state.toggleBottomTerminal);
  const pinContextPanelTab = useUIStore((state) => state.pinContextPanelTab);
  const toggleContextPanelExpanded = useUIStore((state) => state.toggleContextPanelExpanded);
  const setContextZoneSize = useUIStore((state) => state.setContextZoneSize);
  const setActiveContextPanelTab = useUIStore((state) => state.setActiveContextPanelTab);
  const reorderContextPanelTabs = useUIStore((state) => state.reorderContextPanelTabs);
  const contextEditorTreeVisible = useUIStore((state) => state.contextEditorTreeVisible);
  const toggleContextEditorTree = useUIStore((state) => state.toggleContextEditorTree);
  const contextEditorVisible = useUIStore((state) => state.contextEditorVisible);
  const toggleContextEditor = useUIStore((state) => state.toggleContextEditor);
  const manualSize = useUIStore((state) => state.contextZoneSizes[zone]);

  const registerHeaderSlot = React.useCallback((element: HTMLDivElement | null) => {
    setZoneHeaderSlot(zone, element);
  }, [zone]);
  const registerBody = React.useCallback((element: HTMLDivElement | null) => {
    setZoneBody(zone, element);
  }, [zone]);

  const tabs = React.useMemo(() => panelState?.tabs ?? [], [panelState?.tabs]);
  const visibleTabs = React.useMemo(
    () => filterContextPanelTabsForOwner(tabs, ownerSessionId, ownerKey).filter((tab) => tab.mode !== 'terminal'),
    [ownerKey, ownerSessionId, tabs],
  );

  const storedRightActiveTab = React.useMemo(() => {
    if (isVertical || !panelState?.activeTabId) return null;
    return visibleTabs.find((tab) => tab.id === panelState.activeTabId) ?? visibleTabs.at(-1) ?? null;
  }, [isVertical, panelState?.activeTabId, visibleTabs]);

  const isOpen = isVertical
    ? Boolean(panelState?.bottomTerminal?.isOpen)
    : Boolean(panelState?.isOpen && storedRightActiveTab);
  const activeTab = useClosingZoneTab(storedRightActiveTab, !isVertical && isOpen);
  const isExpanded = useUIStore((state) => isOpen && !narrowSingleView && state.expandedContextZone === zone);

  const defaultSize = isVertical ? BOTTOM_TERMINAL_DEFAULT_HEIGHT : RIGHT_TOOLS_DEFAULT_WIDTH;
  const minSize = isVertical ? BOTTOM_TERMINAL_MIN_HEIGHT : RIGHT_TOOLS_MIN_WIDTH;
  const reserveOther = isVertical ? UPPER_ROW_MIN_HEIGHT : MAIN_AREA_MIN_WIDTH;

  const panelRef = React.useRef<HTMLElement | null>(null);
  const focusSinkRef = React.useRef<HTMLDivElement | null>(null);
  const [availableSize, setAvailableSize] = React.useState<number | null>(null);
  const [previewSize, setPreviewSize] = React.useState<number | null>(null);
  const wasOpenRef = React.useRef(false);

  React.useLayoutEffect(() => {
    const parent = panelRef.current?.parentElement;
    if (!parent || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => {
      const value = isVertical ? parent.clientHeight : parent.clientWidth;
      setAvailableSize(value > 0 ? value : null);
    };
    measure();
    const observer = new ResizeObserver((entries) => {
      const rect = entries[entries.length - 1]?.contentRect;
      const value = isVertical ? rect?.height : rect?.width;
      setAvailableSize(value && value > 0 ? Math.round(value) : null);
    });
    observer.observe(parent);
    return () => observer.disconnect();
  }, [isVertical]);

  React.useEffect(() => {
    if (!isOpen || wasOpenRef.current) {
      wasOpenRef.current = isOpen;
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      focusSinkRef.current?.focus({ preventScroll: true });
    });
    wasOpenRef.current = true;
    return () => window.cancelAnimationFrame(frame);
  }, [isOpen]);

  const maxSize = availableSize !== null ? Math.max(minSize, availableSize - reserveOther) : Number.POSITIVE_INFINITY;
  const effectiveSize = clampSize(previewSize ?? manualSize ?? defaultSize, minSize, maxSize);

  const handleClose = React.useCallback(() => {
    if (!directoryKey) return;
    if (isVertical) toggleBottomTerminal(directoryKey, { open: false });
    else closeContextZone(directoryKey, 'right');
  }, [closeContextZone, directoryKey, isVertical, toggleBottomTerminal]);

  const handleToggleExpanded = React.useCallback(() => {
    if (!directoryKey || narrowSingleView) return;
    toggleContextPanelExpanded(directoryKey, zone);
  }, [directoryKey, narrowSingleView, toggleContextPanelExpanded, zone]);

  const handleResizeCommit = React.useCallback((next: number) => {
    setPreviewSize(null);
    setContextZoneSize(zone, next);
  }, [setContextZoneSize, zone]);

  const handleResetSize = React.useCallback(() => {
    setPreviewSize(null);
    setContextZoneSize(zone, defaultSize);
  }, [defaultSize, setContextZoneSize, zone]);

  const showsChatTabs = !isVertical && isOpen && (activeTab?.mode === 'chat' || activeTab?.mode === 'subagents');
  const chatSessionIDs = React.useMemo(() => {
    const ids: string[] = [];
    if (!showsChatTabs) return ids;
    for (const tab of visibleTabs) {
      if (tab.mode !== 'chat' && tab.mode !== 'subagents') continue;
      const sessionID = getSessionIDFromDedupeKey(tab.dedupeKey) ?? parseSubagentSessionTabDedupeKey(tab.dedupeKey);
      if (sessionID && !ids.includes(sessionID)) ids.push(sessionID);
    }
    return ids;
  }, [showsChatTabs, visibleTabs]);
  const sessionTitleById = useSessionTitleMap(chatSessionIDs);
  const piSubagentMetaByKey = usePiSubagentTabMetaMap(visibleTabs, showsChatTabs);

  const hasOpenEditorFile = React.useMemo(
    () => visibleTabs.some((tab) => tab.mode === 'file' && tab.targetPath),
    [visibleTabs],
  );
  const showsEditor = hasOpenEditorFile && (contextEditorVisible || !contextEditorTreeVisible);
  const isFileTabActive = !isVertical && activeTab?.mode === 'file';
  const activeTabId = activeTab?.id;
  const activeBtwParentSessionId = !isVertical && activeTab?.mode === 'chat' ? parseBtwTabDedupeKey(activeTab.dedupeKey) : null;
  const { closeTabsKeepingDrafts, unsavedMark } = useContextFileTabDrafts(directoryKey, visibleTabs);

  const tabItems = React.useMemo(() => {
    const fileFolders = getDisambiguatingFolders(visibleTabs
      .filter((tab) => tab.mode === 'file')
      .map((tab) => getRelativePathLabel(tab.targetPath, effectiveDirectory)));
    return visibleTabs.map((tab) => {
      const rawLabel = getTabLabel(tab, sessionTitleById, piSubagentMetaByKey, t);
      const label = truncateTabLabel(rawLabel, CONTEXT_TAB_LABEL_MAX_CHARS);
      const tabPathLabel = getRelativePathLabel(tab.targetPath, effectiveDirectory);
      return {
        id: tab.id,
        label,
        labelFolder: tab.mode === 'file' ? fileFolders.get(tabPathLabel) : undefined,
        icon: getTabIcon(tab),
        title: tabPathLabel ? `${rawLabel}: ${tabPathLabel}` : rawLabel,
        closeLabel: t('contextPanel.tab.closeTabAria', { label }),
        closeShortcut: tab.id === activeTabId && !isContextPanelSummaryTab(tab) && isDesktopShell()
          ? formatShortcutForDisplay('mod+w', '')
          : undefined,
        closable: !isContextPanelSummaryTab(tab),
        preview: tab.preview,
        accessory: unsavedMark(tab),
      };
    });
  }, [activeTabId, effectiveDirectory, piSubagentMetaByKey, sessionTitleById, t, unsavedMark, visibleTabs]);

  const closeTabsById = React.useCallback((ids: readonly string[]) => {
    if (!directoryKey || ids.length === 0) return;
    const btwParentIds = ids
      .map((id) => visibleTabs.find((tab) => tab.id === id))
      .map((tab) => (tab ? parseBtwTabDedupeKey(tab.dedupeKey) : null))
      .filter((id): id is string => id !== null);
    for (const parentSessionId of btwParentIds) {
      void closeBtwTab(directoryKey, parentSessionId);
    }
    const otherIds = ids.filter((id) => !btwParentIds.some((parentSessionId) => (
      id === buildContextPanelTabID('chat', buildBtwTabDedupeKey(parentSessionId))
    )));
    if (otherIds.length > 0) closeTabsKeepingDrafts(otherIds);
  }, [closeTabsKeepingDrafts, directoryKey, visibleTabs]);

  const editorClosesTab = isFileTabActive && Boolean(activeTab?.targetPath) && showsEditor;
  const shortcutClosableTabId = !isVertical && isOpen && activeTab && !editorClosesTab ? activeTab.id : null;
  React.useEffect(() => {
    if (!directoryKey || !shortcutClosableTabId) return undefined;
    return registerCloseTabTarget(() => closeTabsById([shortcutClosableTabId]), panelRef);
  }, [closeTabsById, directoryKey, shortcutClosableTabId]);

  const renderTabContextMenu = React.useCallback(
    (args: { id: string; index: number; allIds: string[]; close: () => void }): React.ReactNode => {
      if (!directoryKey) return null;
      const { id, index, allIds } = args;
      const filePath = visibleTabs.find((tab) => tab.id === id && tab.mode === 'file')?.targetPath;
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
      const closeOthers = () => closeTabsById(allIds.filter((tabId) => tabId !== id));
      const closeToLeft = () => closeTabsById(isRtl ? after : before);
      const closeToRight = () => closeTabsById(isRtl ? before : after);
      const closeAll = () => closeTabsById(allIds);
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
          <ContextMenuItem onClick={() => closeTabsById([id])}>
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
          <ContextMenuItem onClick={closeAll} disabled={!hasOthers}>
            <Icon name="close-circle" className="me-2 size-4" />
            {t('contextPanel.tab.menu.closeAll')}
          </ContextMenuItem>
        </>
      );
    },
    [closeTabsById, directoryKey, effectiveDirectory, files, isRtl, runtime.platform, t, visibleTabs],
  );

  const settledOpen = useOpenWhenSettled(isOpen);
  const contentShown = useOpenUntilSettled(isOpen);
  const contentHidden = !isZoneExposed(isOpen, settledOpen, isVertical ? 'terminal' : activeTab?.mode);

  const header = (
    <header className="group/panel-header flex h-10 shrink-0 select-none items-stretch border-b border-edge-muted">
      {isVertical ? (
        <div ref={registerHeaderSlot} className="flex min-w-0 flex-1 items-stretch empty:hidden" />
      ) : (
        <SortableTabsStrip
          items={tabItems}
          activeId={activeTab?.id ?? null}
          onSelect={(tabID) => {
            if (directoryKey) setActiveContextPanelTab(directoryKey, tabID);
          }}
          onClose={(tabID) => closeTabsById([tabID])}
          onReorder={(activeTabID, overTabID) => {
            if (directoryKey) reorderContextPanelTabs(directoryKey, activeTabID, overTabID);
          }}
          onDoubleClickTab={(tabID) => {
            if (directoryKey) pinContextPanelTab(directoryKey, tabID);
          }}
          layoutMode="scrollable"
          scrollWithWheel
          variant="default"
          tabContextMenu={renderTabContextMenu}
        />
      )}
      <div className="flex h-10 shrink-0 items-center gap-1 self-start px-1.5">
        {isFileTabActive ? (['left', 'right'] as const).map((side) => {
          const isTree = side === 'right';
          if (!isTree && !hasOpenEditorFile) return null;
          const label = isTree ? t('contextRail.editorTree.toggle') : t('contextRail.editor.toggle');
          const shown = isTree ? contextEditorTreeVisible : showsEditor;
          const tooltip = isTree
            ? t(shown ? 'contextTooltips.panel.hideFileTree' : 'contextTooltips.panel.showFileTree')
            : t(shown ? 'contextTooltips.panel.hideFileEditor' : 'contextTooltips.panel.showFileEditor');
          return (
            <Tooltip key={side}>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={isTree ? toggleContextEditorTree : toggleContextEditor}
                  className="h-7 w-7 p-0"
                  aria-label={label}
                  aria-pressed={shown}
                >
                  <Icon name={side === 'left' ? 'layout-left' : 'layout-right'} className="h-3.5 w-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>{tooltip}</TooltipContent>
            </Tooltip>
          );
        }) : null}
        {activeBtwParentSessionId ? (
          <BtwTabPromoteButton parentSessionId={activeBtwParentSessionId} directory={directoryKey} />
        ) : null}
        {!narrowSingleView ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleToggleExpanded}
                className="h-7 w-7 p-0"
                aria-label={isExpanded ? t('contextPanel.actions.collapsePanel') : t('contextPanel.actions.expandPanel')}
              >
                {isExpanded ? <Icon name="fullscreen-exit" className="h-3.5 w-3.5" /> : <Icon name="fullscreen" className="h-3.5 w-3.5" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              <TooltipLabelWithShortcut
                label={isExpanded ? t('contextPanel.actions.collapsePanel') : t('contextPanel.actions.expandPanel')}
                shortcut={formatShortcutForDisplay(getEffectiveShortcutCombo('toggle_context_panel_expanded', shortcutOverrides), '')}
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
              onClick={handleClose}
              className="h-7 w-7 p-0"
              aria-label={t('contextPanel.actions.closePanel')}
            >
              <Icon name="close" className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>{t('contextPanel.actions.closePanel')}</TooltipContent>
        </Tooltip>
      </div>
    </header>
  );

  const panelStyle: React.CSSProperties | undefined = !isOpen
    ? (isVertical ? { height: 0 } : { width: 0 })
    : isExpanded
      ? undefined
      : !isVertical && narrowSingleView
        ? undefined
        : isVertical
          ? { height: `${effectiveSize}px` }
          : { width: `${effectiveSize}px` };

  const activeContextContent = !isVertical && activeTab?.mode === 'context' ? <ContextPanelContent /> : null;

  return (
    <aside
      ref={panelRef}
      data-context-panel="true"
      data-context-zone={zone}
      data-right-slot={zone === 'right' ? '' : undefined}
      data-context-panel-open={isOpen ? 'true' : 'false'}
      data-context-panel-expanded={isExpanded ? 'true' : undefined}
      data-zone-size={isOpen ? effectiveSize : 0}
      tabIndex={-1}
      style={panelStyle}
      className={cn(
        'flex min-h-0 flex-col bg-background',
        isVertical
          ? cn('relative w-full shrink-0', isOpen && 'border-t border-edge-muted', isExpanded && 'absolute inset-0 z-30 h-full')
          : cn(
            'relative h-full shrink-0',
            isOpen && !narrowSingleView && !isExpanded && 'border-s border-edge-muted',
            isOpen && (narrowSingleView || isExpanded) && 'absolute inset-0 z-30 w-full',
          ),
        !isOpen && 'overflow-hidden pointer-events-none select-none opacity-0',
      )}
      inert={!isOpen || contentHidden || undefined}
    >
      <div ref={focusSinkRef} tabIndex={-1} className="absolute size-0 overflow-hidden outline-none" />
      {isOpen && !isExpanded && (!narrowSingleView || isVertical) ? (
        <WorkspacePaneSizer
          zone={zone}
          currentSize={effectiveSize}
          minSize={minSize}
          maxSize={maxSize}
          defaultSize={defaultSize}
          onPreviewResize={setPreviewSize}
          onResize={handleResizeCommit}
          onReset={handleResetSize}
        />
      ) : null}
      <DockedPanelSurfaceContext.Provider value>
        {header}
        <div
          ref={registerBody}
          className={cn(
            'relative min-h-0 flex-1 overflow-hidden',
            !isVertical && '@container/tools-content',
          )}
        >
          {activeTab && isContextPanelSummaryTab(activeTab)
            ? (contentShown ? <SubagentsPanel directory={effectiveDirectory || null} /> : null)
            : activeContextContent}
        </div>
      </DockedPanelSurfaceContext.Provider>
    </aside>
  );
};
