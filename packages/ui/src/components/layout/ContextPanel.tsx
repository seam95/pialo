import React from 'react';
import { createPortal } from 'react-dom';
import { FileTypeIcon } from '@/components/icons/FileTypeIcon';
import { Icon } from '@/components/icon/Icon';
import { PauseClock } from '@/components/ui/pause-clock';
import { parsePiSubagentTabDedupeKey } from '@/components/chat/subagents/panel';
import { useContextPanelSessionScope } from '@/hooks/useContextPanelSession';
import { useContextPanelSpring } from '@/hooks/useContextPanelSpring';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { DockedPanelSurfaceContext } from '@/hooks/usePageColors';
import { usePiSubagentTabMetaMap } from '@/hooks/usePiSubagentTabMetaMap';
import { useRightToolsHeaderCloseTarget, useRightToolsHeaderSync } from '@/hooks/useRightToolsHeaderSync';
import { registerCloseTabTarget } from '@/lib/closeTabTarget';
import { isDesktopShell } from '@/lib/desktop';
import { useI18n } from '@/lib/i18n';
import { getDisambiguatingFolders } from '@/lib/path-utils';
import { formatShortcutForDisplay } from '@/lib/shortcuts';
import { CONTEXT_SURFACES } from '@/lib/surfaces/registry';
import { cn } from '@/lib/utils';
import {
  MAIN_AREA_MIN_WIDTH,
  RIGHT_TOOLS_MIN_WIDTH,
  resolveDefaultRightToolsWidth,
} from '@/lib/workspace/zones';
import { normalizeContextPanelDirectoryKey, useUIStore, type ContextPanelMode } from '@/stores/useUIStore';
import { filterContextPanelTabsForOwner, parseSubagentSessionTabDedupeKey } from '@/stores/ui/contextTabs';
import { useChildStoreManager } from '@/sync/sync-context';
import { ChatTabIcon, PiSubagentTabIcon } from './contextPanelChatTabIcons';
import { getRelativePathLabel } from './contextPanelPaths';
import { areTitleMapsEqual, buildSessionTitleMap, EMPTY_SESSION_TITLE_MAP, getSessionIDFromDedupeKey } from './contextPanelSessionTitles';
import { getTabLabel } from './contextPanelTabLabels';
import { ContextPanelContent } from './ContextSidebarTab';
import { ContextPanelHeaderSlotProvider } from './contextPanelHeaderSlot';
import { QuickOpenFileDialog } from './QuickOpenFileDialog';
import { RightToolsHeader } from './RightToolsHeader';
import { useRightSlotStore } from './rightSlot';
import { ToolsHomeView } from './tools-home/ToolsHomeView';
import { useClosingZoneTab } from './useClosingZoneTab';
import { useGuardedTabClose } from './useGuardedTabClose';
import { useOpenUntilSettled, useOpenWhenSettled } from './useOpenUntilSettled';
import { WorkspacePaneSizer } from './WorkspacePaneSizer';
import { setZoneBody } from './zoneHosts';
import { isZoneExposed } from './zoneInteractiveContext';

const getTabIcon = (
  tab: { mode: ContextPanelMode; targetPath: string | null; dedupeKey?: string },
): React.ReactNode | undefined => {
  if (tab.mode === 'file') {
    return tab.targetPath ? <FileTypeIcon filePath={tab.targetPath} className="h-3.5 w-3.5" /> : undefined;
  }
  if (tab.mode === 'home') return <Icon name="tools" className="h-3.5 w-3.5" />;
  const surface = CONTEXT_SURFACES.find((entry) => entry.mode === tab.mode);
  if (tab.mode === 'chat' || tab.mode === 'subagents') {
    if (parsePiSubagentTabDedupeKey(tab.dedupeKey)) {
      return <PiSubagentTabIcon dedupeKey={tab.dedupeKey ?? ''} />;
    }
    const sessionId = getSessionIDFromDedupeKey(tab.dedupeKey) ?? parseSubagentSessionTabDedupeKey(tab.dedupeKey);
    return sessionId
      ? <ChatTabIcon sessionId={sessionId} />
      : <Icon name={surface?.icon ?? (tab.mode === 'subagents' ? 'ai-agent' : 'chat-4')} className="h-3.5 w-3.5" />;
  }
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

const clampSize = (value: number, min: number, max: number): number => {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(min, max), Math.max(min, Math.round(value)));
};

export const ContextPanel: React.FC<{ narrowSingleView?: boolean; hiddenByBottomExpand?: boolean }> = ({
  narrowSingleView = false,
  hiddenByBottomExpand = false,
}) => {
  const { t } = useI18n();
  const effectiveDirectory = useEffectiveDirectory() ?? '';
  const directoryKey = React.useMemo(
    () => (effectiveDirectory ? normalizeContextPanelDirectoryKey(effectiveDirectory) : ''),
    [effectiveDirectory],
  );
  const { ownerKey, ownerSessionId } = useContextPanelSessionScope();

  const panelState = useUIStore((state) => (directoryKey ? state.contextPanelByDirectory[directoryKey] : undefined));
  const closeContextZone = useUIStore((state) => state.closeContextZone);
  const pinContextPanelTab = useUIStore((state) => state.pinContextPanelTab);
  const toggleContextPanelExpanded = useUIStore((state) => state.toggleContextPanelExpanded);
  const setContextZoneSize = useUIStore((state) => state.setContextZoneSize);
  const resetContextZoneSize = useUIStore((state) => state.resetContextZoneSize);
  const setActiveContextPanelTab = useUIStore((state) => state.setActiveContextPanelTab);
  const reorderContextPanelTabs = useUIStore((state) => state.reorderContextPanelTabs);
  const openToolsHome = useUIStore((state) => state.openToolsHome);
  const contextEditorTreeVisible = useUIStore((state) => state.contextEditorTreeVisible);
  const contextEditorVisible = useUIStore((state) => state.contextEditorVisible);
  const manualSize = useUIStore((state) => state.contextZoneSizes.right);

  const registerBody = React.useCallback((element: HTMLDivElement | null) => {
    setZoneBody('right', element);
  }, []);

  const tabs = React.useMemo(() => panelState?.tabs ?? [], [panelState?.tabs]);
  const visibleTabs = React.useMemo(
    () => filterContextPanelTabsForOwner(tabs, ownerSessionId, ownerKey).filter((tab) => tab.mode !== 'terminal'),
    [ownerKey, ownerSessionId, tabs],
  );
  const storedRightActiveTab = React.useMemo(() => {
    if (!panelState?.activeTabId) return null;
    return visibleTabs.find((tab) => tab.id === panelState.activeTabId) ?? visibleTabs.at(-1) ?? null;
  }, [panelState?.activeTabId, visibleTabs]);

  const isOpen = Boolean(panelState?.isOpen && storedRightActiveTab);
  const activeTab = useClosingZoneTab(storedRightActiveTab, isOpen);
  const isExpanded = useUIStore((state) => isOpen && !narrowSingleView && state.expandedContextZone === 'right');

  const minSize = RIGHT_TOOLS_MIN_WIDTH;
  const reserveOther = MAIN_AREA_MIN_WIDTH;

  const panelRef = React.useRef<HTMLElement | null>(null);
  const cardRef = React.useRef<HTMLDivElement | null>(null);
  const focusSinkRef = React.useRef<HTMLDivElement | null>(null);
  const [availableSize, setAvailableSize] = React.useState<number | null>(null);
  const [previewSize, setPreviewSize] = React.useState<number | null>(null);
  const [draggingSizer, setDraggingSizer] = React.useState(false);
  const wasOpenRef = React.useRef(false);
  const defaultSize = resolveDefaultRightToolsWidth(availableSize);

  React.useLayoutEffect(() => {
    const parent = panelRef.current?.parentElement;
    if (!parent || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => {
      const value = parent.clientWidth;
      setAvailableSize(value > 0 ? value : null);
    };
    measure();
    const observer = new ResizeObserver((entries) => {
      const rect = entries[entries.length - 1]?.contentRect;
      const value = rect?.width;
      setAvailableSize(value && value > 0 ? Math.round(value) : null);
    });
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);

  React.useEffect(() => {
    if (!isOpen || wasOpenRef.current) {
      wasOpenRef.current = isOpen;
      return;
    }
    const frame = window.requestAnimationFrame(() => focusSinkRef.current?.focus({ preventScroll: true }));
    wasOpenRef.current = true;
    return () => window.cancelAnimationFrame(frame);
  }, [isOpen]);

  if (!isOpen && previewSize !== null) {
    setPreviewSize(null);
  }

  const maxSize = availableSize !== null ? Math.max(minSize, availableSize - reserveOther) : Number.POSITIVE_INFINITY;
  const activePreviewSize = isOpen ? previewSize : null;
  const effectiveSize = clampSize(activePreviewSize ?? manualSize ?? defaultSize, minSize, maxSize);
  const toolsHeaderVisible = isOpen && !hiddenByBottomExpand;
  const rightToolsHeaderHost = useRightSlotStore((state) => state.rightToolsHeaderHost);
  const syncHeaderWidthWithSpring = toolsHeaderVisible && !isExpanded && !narrowSingleView && !draggingSizer;
  useRightToolsHeaderSync(
    toolsHeaderVisible,
    toolsHeaderVisible && !isExpanded && !narrowSingleView ? effectiveSize : null,
  );

  const handleSpringFrameSize = React.useCallback((size: number, settled: boolean, open: boolean) => {
    if (!syncHeaderWidthWithSpring || !open) {
      return;
    }
    const targetPx = settled ? effectiveSize : size;
    document.documentElement.style.setProperty('--tr-right-tools-width', `${targetPx}px`);
  }, [effectiveSize, syncHeaderWidthWithSpring]);

  useContextPanelSpring({
    panelRef,
    cardRef,
    targetSize: isOpen ? effectiveSize : 0,
    cardSize: effectiveSize,
    slotSize: !isOpen ? '0px' : (isExpanded || narrowSingleView ? '' : `${effectiveSize}px`),
    sizeVariable: '--tr-right-zone-size',
    cardOffsetPx: 0,
    isOpen,
    isVertical: false,
    isResizing: draggingSizer,
    skipAnimation: isExpanded || narrowSingleView || hiddenByBottomExpand,
    onFrameSize: handleSpringFrameSize,
  });

  const handlePreviewResize = React.useCallback((next: number) => {
    setPreviewSize(next);
    if (isExpanded || narrowSingleView) return;
    const panel = panelRef.current;
    if (!panel) return;
    panel.style.width = `${next}px`;
    panel.style.setProperty('--tr-right-zone-size', `${next}px`);
  }, [isExpanded, narrowSingleView]);

  const handleSizerDragChange = React.useCallback((dragging: boolean) => {
    setDraggingSizer(dragging);
    if (!dragging) {
      setPreviewSize(null);
    }
  }, []);

  const handleClose = React.useCallback(() => {
    setPreviewSize(null);
    if (!directoryKey) return;
    closeContextZone(directoryKey, 'right');
  }, [closeContextZone, directoryKey]);

  const handleToggleExpanded = React.useCallback(() => {
    if (!directoryKey || narrowSingleView) return;
    toggleContextPanelExpanded(directoryKey, 'right');
  }, [directoryKey, narrowSingleView, toggleContextPanelExpanded]);

  const showsChatTabs = isOpen && (activeTab?.mode === 'chat' || activeTab?.mode === 'subagents');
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
      const tabPathLabel = getRelativePathLabel(tab.targetPath, effectiveDirectory);
      return {
        id: tab.id,
        label: rawLabel,
        labelFolder: tab.mode === 'file' ? fileFolders.get(tabPathLabel) : undefined,
        icon: getTabIcon(tab),
        title: tabPathLabel ? `${rawLabel}: ${tabPathLabel}` : rawLabel,
        closeLabel: t('contextPanel.tab.closeTabAria', { label: rawLabel }),
        closeShortcut: tab.id === activeTab?.id && isDesktopShell()
          ? formatShortcutForDisplay('mod+w', '')
          : undefined,
        preview: tab.preview,
        accessory: unsavedMark(tab),
      };
    });
    return { tabItems: items, tabLabels: labels };
  }, [activeTab?.id, effectiveDirectory, piSubagentMetaByKey, sessionTitleById, t, unsavedMark, visibleTabs]);

  const hasOpenEditorFile = React.useMemo(() => visibleTabs.some((tab) => tab.mode === 'file' && tab.targetPath), [visibleTabs]);
  const showsEditor = hasOpenEditorFile && (contextEditorVisible || !contextEditorTreeVisible);
  const editorClosesTab = activeTab?.mode === 'file' && Boolean(activeTab?.targetPath) && showsEditor;
  const shortcutClosableTabId = isOpen && activeTab && !editorClosesTab ? activeTab.id : null;

  React.useEffect(() => {
    if (!directoryKey || !shortcutClosableTabId) return undefined;
    return registerCloseTabTarget(() => requestCloseTabs([shortcutClosableTabId]), panelRef);
  }, [directoryKey, requestCloseTabs, shortcutClosableTabId]);

  useRightToolsHeaderCloseTarget(
    rightToolsHeaderHost,
    toolsHeaderVisible ? shortcutClosableTabId : null,
    requestCloseTabs,
  );

  const settledOpen = useOpenWhenSettled(isOpen);
  const visualOpen = useOpenUntilSettled(isOpen);
  const contentHidden = !isZoneExposed(isOpen, settledOpen, activeTab?.mode);

  const [contextOpened, setContextOpened] = React.useState(false);
  if (isOpen && activeTab?.mode === 'context' && !contextOpened) {
    setContextOpened(true);
  }

  return (
    <aside
      ref={panelRef}
      data-context-panel="true"
      data-context-zone="right"
      data-right-slot=""
      data-context-panel-open={isOpen ? 'true' : 'false'}
      data-context-panel-expanded={isExpanded ? 'true' : undefined}
      data-zone-size={isOpen ? effectiveSize : 0}
      tabIndex={-1}
      className={cn(
        'relative flex h-full min-h-0 shrink-0 flex-col bg-background',
        visualOpen && !isExpanded && !narrowSingleView && 'border-s border-edge-muted',
        isOpen && (narrowSingleView || isExpanded) && 'absolute inset-0 z-30 w-full',
        (!isOpen || hiddenByBottomExpand) && 'pointer-events-none select-none',
        (!visualOpen || hiddenByBottomExpand) && 'overflow-hidden opacity-0',
        hiddenByBottomExpand && 'invisible',
      )}
      inert={!isOpen || hiddenByBottomExpand || undefined}
    >
      <div ref={focusSinkRef} tabIndex={-1} className="absolute size-0 overflow-hidden outline-none" />
      {isOpen && !isExpanded && !narrowSingleView ? (
        <WorkspacePaneSizer
          zone="right"
          currentSize={effectiveSize}
          minSize={minSize}
          maxSize={maxSize}
          defaultSize={defaultSize}
          onDragChange={handleSizerDragChange}
          onPreviewResize={handlePreviewResize}
          onResize={(next) => { setPreviewSize(null); setContextZoneSize('right', next); }}
          onReset={() => { setPreviewSize(null); resetContextZoneSize('right'); }}
          onCollapse={handleClose}
          collapseLabel={t('contextPanel.actions.closePanel')}
        />
      ) : null}
      <DockedPanelSurfaceContext.Provider value>
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <div
            ref={cardRef}
            data-context-panel-card="true"
            inert={contentHidden || undefined}
            style={isExpanded || narrowSingleView ? undefined : { width: 'var(--tr-right-zone-size, 100%)' }}
            className={cn(
              'relative flex min-h-0 shrink-0 flex-col overflow-hidden',
              (isExpanded || narrowSingleView) && 'flex-1 w-full',
            )}
          >
          {toolsHeaderVisible && rightToolsHeaderHost
            ? createPortal(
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
              />,
              rightToolsHeaderHost,
            )
            : null}
          <div
            ref={registerBody}
            className="relative min-h-0 flex-1 overflow-hidden @container/tools-content"
          >
            {activeTab?.mode === 'home' ? (
              <PauseClock paused={!isOpen || hiddenByBottomExpand}>
                <ToolsHomeView
                  directoryKey={directoryKey}
                  effectiveDirectory={effectiveDirectory}
                  visible={isOpen && activeTab.mode === 'home'}
                  openTabs={visibleTabs}
                  tabLabels={tabLabels}
                />
              </PauseClock>
            ) : null}
            {contextOpened ? (
              <div className={cn('absolute inset-0', activeTab?.mode === 'context' ? 'block' : 'hidden')}>
                <ContextPanelHeaderSlotProvider value={null}>
                  <ContextPanelContent />
                </ContextPanelHeaderSlotProvider>
              </div>
            ) : null}
          </div>
          </div>
        </div>
      </DockedPanelSurfaceContext.Provider>
      {closeGuardDialog}
      <QuickOpenFileDialog directory={effectiveDirectory} />
    </aside>
  );
};
