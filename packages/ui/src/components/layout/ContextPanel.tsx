import React from 'react';
import { FileTypeIcon } from '@/components/icons/FileTypeIcon';
import { Icon } from '@/components/icon/Icon';
import { SubagentsPanel } from '@/components/chat/subagents/SubagentsPanel';
import { parsePiSubagentTabDedupeKey } from '@/components/chat/subagents/panel';
import { useContextPanelSessionScope } from '@/hooks/useContextPanelSession';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { DockedPanelSurfaceContext } from '@/hooks/usePageColors';
import { usePiSubagentTabMetaMap } from '@/hooks/usePiSubagentTabMetaMap';
import { registerCloseTabTarget } from '@/lib/closeTabTarget';
import { isDesktopShell } from '@/lib/desktop';
import { useI18n } from '@/lib/i18n';
import { getDisambiguatingFolders } from '@/lib/path-utils';
import { formatShortcutForDisplay } from '@/lib/shortcuts';
import { CONTEXT_SURFACES } from '@/lib/surfaces/registry';
import { cn } from '@/lib/utils';
import {
  BOTTOM_TERMINAL_DEFAULT_HEIGHT,
  BOTTOM_TERMINAL_MIN_HEIGHT,
  MAIN_AREA_MIN_WIDTH,
  RIGHT_TOOLS_DEFAULT_WIDTH,
  RIGHT_TOOLS_MIN_WIDTH,
  UPPER_ROW_MIN_HEIGHT,
  type WorkspaceZone,
} from '@/lib/workspace/zones';
import { normalizeContextPanelDirectoryKey, useUIStore, type ContextPanelMode } from '@/stores/useUIStore';
import { filterContextPanelTabsForOwner, isContextPanelSummaryTab, parseSubagentSessionTabDedupeKey } from '@/stores/ui/contextTabs';
import { useChildStoreManager } from '@/sync/sync-context';
import { ChatTabIcon, PiSubagentTabIcon } from './contextPanelChatTabIcons';
import { getRelativePathLabel } from './contextPanelPaths';
import { areTitleMapsEqual, buildSessionTitleMap, EMPTY_SESSION_TITLE_MAP, getSessionIDFromDedupeKey } from './contextPanelSessionTitles';
import { getTabLabel } from './contextPanelTabLabels';
import { ContextPanelContent } from './ContextSidebarTab';
import { ContextPanelHeaderSlotProvider } from './contextPanelHeaderSlot';
import { QuickOpenFileDialog } from './QuickOpenFileDialog';
import { RightToolsHeader } from './RightToolsHeader';
import { ToolsHomeView } from './tools-home/ToolsHomeView';
import { useClosingZoneTab } from './useClosingZoneTab';
import { useGuardedTabClose } from './useGuardedTabClose';
import { useOpenUntilSettled, useOpenWhenSettled } from './useOpenUntilSettled';
import { WorkspacePaneSizer } from './WorkspacePaneSizer';
import { setZoneBody, setZoneHeaderSlot } from './zoneHosts';
import { isZoneExposed } from './zoneInteractiveContext';

const CONTEXT_TAB_LABEL_MAX_CHARS = 24;

const getTabIcon = (
  tab: { mode: ContextPanelMode; targetPath: string | null; dedupeKey?: string },
): React.ReactNode | undefined => {
  if (tab.mode === 'file') {
    return tab.targetPath ? <FileTypeIcon filePath={tab.targetPath} className="h-3.5 w-3.5" /> : undefined;
  }
  if (tab.mode === 'home') return <Icon name="tools" className="h-3.5 w-3.5" />;
  if (tab.mode === 'tasks') return <Icon name="terminal-box" className="h-3.5 w-3.5" />;
  if (tab.mode === 'chat' || tab.mode === 'subagents') {
    if (tab.mode === 'subagents' && isContextPanelSummaryTab({ mode: 'subagents', dedupeKey: tab.dedupeKey ?? '' })) {
      return <Icon name="ai-agent" className="h-3.5 w-3.5" />;
    }
    if (parsePiSubagentTabDedupeKey(tab.dedupeKey)) {
      return <PiSubagentTabIcon dedupeKey={tab.dedupeKey ?? ''} />;
    }
    const sessionId = getSessionIDFromDedupeKey(tab.dedupeKey) ?? parseSubagentSessionTabDedupeKey(tab.dedupeKey);
    return sessionId ? <ChatTabIcon sessionId={sessionId} /> : <Icon name={tab.mode === 'subagents' ? 'ai-agent' : 'chat-4'} className="h-3.5 w-3.5" />;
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
  const { t } = useI18n();
  const effectiveDirectory = useEffectiveDirectory() ?? '';
  const directoryKey = React.useMemo(
    () => (effectiveDirectory ? normalizeContextPanelDirectoryKey(effectiveDirectory) : ''),
    [effectiveDirectory],
  );
  const { ownerKey, ownerSessionId } = useContextPanelSessionScope();

  const panelState = useUIStore((state) => (directoryKey ? state.contextPanelByDirectory[directoryKey] : undefined));
  const closeContextZone = useUIStore((state) => state.closeContextZone);
  const toggleBottomTerminal = useUIStore((state) => state.toggleBottomTerminal);
  const pinContextPanelTab = useUIStore((state) => state.pinContextPanelTab);
  const toggleContextPanelExpanded = useUIStore((state) => state.toggleContextPanelExpanded);
  const setContextZoneSize = useUIStore((state) => state.setContextZoneSize);
  const setActiveContextPanelTab = useUIStore((state) => state.setActiveContextPanelTab);
  const reorderContextPanelTabs = useUIStore((state) => state.reorderContextPanelTabs);
  const openToolsHome = useUIStore((state) => state.openToolsHome);
  const contextEditorTreeVisible = useUIStore((state) => state.contextEditorTreeVisible);
  const contextEditorVisible = useUIStore((state) => state.contextEditorVisible);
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

  const isOpen = isVertical ? Boolean(panelState?.bottomTerminal?.isOpen) : Boolean(panelState?.isOpen && storedRightActiveTab);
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
    const frame = window.requestAnimationFrame(() => focusSinkRef.current?.focus({ preventScroll: true }));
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
  const { requestCloseTabs, unsavedMark, dialog: closeGuardDialog } = useGuardedTabClose(directoryKey, visibleTabs);

  const { tabItems, tabLabels } = React.useMemo(() => {
    const fileFolders = getDisambiguatingFolders(visibleTabs
      .filter((tab) => tab.mode === 'file')
      .map((tab) => getRelativePathLabel(tab.targetPath, effectiveDirectory)));
    const labels = new Map<string, string>();
    const items = visibleTabs.map((tab) => {
      const rawLabel = tab.mode === 'home' ? t('toolsHome.title') : getTabLabel(tab, sessionTitleById, piSubagentMetaByKey, t);
      labels.set(tab.id, rawLabel);
      const label = truncateTabLabel(rawLabel, CONTEXT_TAB_LABEL_MAX_CHARS);
      const tabPathLabel = getRelativePathLabel(tab.targetPath, effectiveDirectory);
      return {
        id: tab.id,
        label,
        labelFolder: tab.mode === 'file' ? fileFolders.get(tabPathLabel) : undefined,
        icon: getTabIcon(tab),
        title: tabPathLabel ? `${rawLabel}: ${tabPathLabel}` : rawLabel,
        closeLabel: t('contextPanel.tab.closeTabAria', { label }),
        closeShortcut: tab.id === activeTab?.id && !isContextPanelSummaryTab(tab) && isDesktopShell()
          ? formatShortcutForDisplay('mod+w', '')
          : undefined,
        closable: !isContextPanelSummaryTab(tab),
        preview: tab.preview,
        accessory: unsavedMark(tab),
      };
    });
    return { tabItems: items, tabLabels: labels };
  }, [activeTab?.id, effectiveDirectory, piSubagentMetaByKey, sessionTitleById, t, unsavedMark, visibleTabs]);

  const hasOpenEditorFile = React.useMemo(() => visibleTabs.some((tab) => tab.mode === 'file' && tab.targetPath), [visibleTabs]);
  const showsEditor = hasOpenEditorFile && (contextEditorVisible || !contextEditorTreeVisible);
  const editorClosesTab = !isVertical && activeTab?.mode === 'file' && Boolean(activeTab?.targetPath) && showsEditor;
  const shortcutClosableTabId = !isVertical && isOpen && activeTab && !editorClosesTab ? activeTab.id : null;

  React.useEffect(() => {
    if (!directoryKey || !shortcutClosableTabId) return undefined;
    return registerCloseTabTarget(() => requestCloseTabs([shortcutClosableTabId]), panelRef);
  }, [directoryKey, requestCloseTabs, shortcutClosableTabId]);

  const settledOpen = useOpenWhenSettled(isOpen);
  const contentShown = useOpenUntilSettled(isOpen);
  const contentHidden = !isZoneExposed(isOpen, settledOpen, isVertical ? 'terminal' : activeTab?.mode);

  const [contextOpened, setContextOpened] = React.useState(false);
  if (!isVertical && isOpen && activeTab?.mode === 'context' && !contextOpened) {
    setContextOpened(true);
  }

  const panelStyle: React.CSSProperties | undefined = !isOpen
    ? (isVertical ? { height: 0 } : { width: 0 })
    : isExpanded
      ? undefined
      : !isVertical && narrowSingleView
        ? undefined
        : isVertical
          ? { height: `${effectiveSize}px` }
          : { width: `${effectiveSize}px` };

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
          onResize={(next) => { setPreviewSize(null); setContextZoneSize(zone, next); }}
          onReset={() => { setPreviewSize(null); setContextZoneSize(zone, defaultSize); }}
        />
      ) : null}
      <DockedPanelSurfaceContext.Provider value>
        {isVertical ? (
          <header className="group/panel-header flex h-10 shrink-0 select-none items-stretch border-b border-edge-muted">
            <div ref={registerHeaderSlot} className="flex min-w-0 flex-1 items-stretch empty:hidden" />
          </header>
        ) : (
          <RightToolsHeader
            directoryKey={directoryKey}
            effectiveDirectory={effectiveDirectory}
            tabItems={tabItems}
            visibleTabs={visibleTabs}
            activeTabId={activeTab?.id ?? null}
            isExpanded={isExpanded}
            narrowSingleView={narrowSingleView}
            onSelectTab={(tabID) => { if (directoryKey) setActiveContextPanelTab(directoryKey, tabID); }}
            onCloseTabs={requestCloseTabs}
            onReorderTabs={(activeId, overId) => { if (directoryKey) reorderContextPanelTabs(directoryKey, activeId, overId); }}
            onPinTab={(tabID) => { if (directoryKey) pinContextPanelTab(directoryKey, tabID); }}
            onOpenToolsHome={() => { if (directoryKey) openToolsHome(directoryKey); }}
            onToggleExpanded={handleToggleExpanded}
            onCollapse={handleClose}
          />
        )}
        <div
          ref={registerBody}
          className={cn(
            'relative min-h-0 flex-1 overflow-hidden',
            !isVertical && '@container/tools-content',
          )}
        >
          {!isVertical && activeTab?.mode === 'home' ? (
            <ToolsHomeView
              directoryKey={directoryKey}
              effectiveDirectory={effectiveDirectory}
              visible={isOpen && activeTab.mode === 'home'}
              openTabs={visibleTabs}
              tabLabels={tabLabels}
            />
          ) : null}
          {!isVertical && activeTab && isContextPanelSummaryTab(activeTab) && contentShown ? (
            <SubagentsPanel directory={effectiveDirectory || null} />
          ) : null}
          {!isVertical && contextOpened ? (
            <div className={cn('absolute inset-0', activeTab?.mode === 'context' ? 'block' : 'hidden')}>
              <ContextPanelHeaderSlotProvider value={null}>
                <ContextPanelContent />
              </ContextPanelHeaderSlotProvider>
            </div>
          ) : null}
        </div>
      </DockedPanelSurfaceContext.Provider>
      {!isVertical ? (
        <>
          {closeGuardDialog}
          <QuickOpenFileDialog directory={effectiveDirectory} />
        </>
      ) : null}
    </aside>
  );
};
