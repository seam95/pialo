import React from 'react';

import { TerminalView } from '@/components/views/TerminalView';
import { lazyWithChunkRecovery } from '@/lib/chunkLoadRecovery';
import { ChatView } from '@/components/views/ChatView';
import { Icon } from '@/components/icon/Icon';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { useContextPanelSessionScope } from '@/hooks/useContextPanelSession';
import { filterContextPanelTabsForOwner } from '@/stores/ui/contextTabs';
import { resolveVisibleZoneActiveTab } from '@/stores/ui/contextPanelSession';
import { isRightToLeft, useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { subscribePialoEvents } from '@/lib/pialoEvents';
import {
  getZoneView,
  zoneOfMode,
  type ContextZone,
} from '@/lib/workspace/zones';
import { useFilesViewTabsStore } from '@/stores/useFilesViewTabsStore';
import { clampContextEditorTreeWidth, normalizeContextPanelDirectoryKey, useUIStore, type PendingDiffScope } from '@/stores/useUIStore';
import { markSessionViewed } from '@/sync/notification-store';
import { setExternallyViewedSession } from '@/sync/sync-context';
import { ContextPanelHeaderSlotProvider } from './contextPanelHeaderSlot';
import { getSessionIDFromDedupeKey } from './contextPanelSessionTitles';
import { parsePiSubagentTabDedupeKey } from '@/components/chat/subagents/panel';
import { PiSubagentChatPane } from '@/components/chat/subagents/PiSubagentChatPane';
import { isContextPanelSummaryTab, parseBtwTabDedupeKey, parseSubagentSessionTabDedupeKey } from '@/stores/ui/contextTabs';
import { BtwTabView } from '@/components/chat/btw/BtwTabView';
import { MovablePane } from './MovablePane';
import { SidebarFilesTree } from './SidebarFilesTree';
import { startZoneDragGesture } from './zoneDrag';
import { ZoneSurfaceDragContext } from './zoneSurfaceDragContext';
import { useZoneHostsStore } from './zoneHosts';
import { useRightSlotStore } from './rightSlot';
import { useOpenUntilSettled, useOpenWhenSettled } from './useOpenUntilSettled';
import { useClosingZoneTab } from './useClosingZoneTab';
import { isZoneExposed, ZoneInteractiveContext } from './zoneInteractiveContext';
import { PauseClock } from '@/components/ui/pause-clock';
import { DockedPanelSurfaceContext } from '@/hooks/usePageColors';

const DiffView = lazyWithChunkRecovery(() => import('@/components/views/DiffView').then((m) => ({ default: m.DiffView })));
const FilesView = lazyWithChunkRecovery(() => import('@/components/views/FilesView').then((m) => ({ default: m.FilesView })));

const EditorTreeColumn: React.FC<{ visible: boolean; active: boolean; fill?: boolean; side: 'left' | 'right' }> = ({ visible, active, fill = false, side }) => {
  const { t } = useI18n();
  const width = useUIStore((state) => state.contextEditorTreeWidth);
  const setWidth = useUIStore((state) => state.setContextEditorTreeWidth);
  const [isResizing, setIsResizing] = React.useState(false);
  const startXRef = React.useRef(0);
  const startWidthRef = React.useRef(width);
  const liveWidthRef = React.useRef<number | null>(null);
  const pointerIDRef = React.useRef<number | null>(null);
  const columnRef = React.useRef<HTMLDivElement | null>(null);

  const applyLiveTreeWidth = React.useCallback((nextWidth: number) => {
    const column = columnRef.current;
    if (!column) {
      return;
    }
    column.style.width = `${nextWidth}px`;
    column.style.setProperty('--tr-editor-tree-width', `${nextWidth}px`);
  }, []);

  const handlePointerDown = (event: React.PointerEvent) => {
    if (!visible) {
      return;
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    pointerIDRef.current = event.pointerId;
    setIsResizing(true);
    startXRef.current = event.clientX;
    startWidthRef.current = width;
    liveWidthRef.current = width;
    event.preventDefault();
  };

  const handlePointerMove = (event: React.PointerEvent) => {
    if (!isResizing || pointerIDRef.current !== event.pointerId) {
      return;
    }
    const towardEditor = side === 'left' ? event.clientX - startXRef.current : startXRef.current - event.clientX;
    const delta = isRightToLeft(event.currentTarget) ? -towardEditor : towardEditor;
    const nextWidth = clampContextEditorTreeWidth(startWidthRef.current + delta);
    if (liveWidthRef.current === nextWidth) {
      return;
    }
    liveWidthRef.current = nextWidth;
    applyLiveTreeWidth(nextWidth);
  };

  const handlePointerEnd = (event: React.PointerEvent) => {
    if (pointerIDRef.current !== event.pointerId) {
      return;
    }
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    const finalWidth = clampContextEditorTreeWidth(liveWidthRef.current ?? width);
    pointerIDRef.current = null;
    liveWidthRef.current = null;
    setIsResizing(false);
    setWidth(finalWidth);
  };

  const appliedWidth = visible ? width : 0;

  return (
    <div
      ref={columnRef}
      className={cn(
        'relative h-full flex-shrink-0 overflow-hidden bg-background will-change-[width] motion-reduce:transition-none',
        fill && (side === 'left' ? 'me-auto' : 'ms-auto'),
      )}
      style={{
        width: `${isResizing ? (liveWidthRef.current ?? appliedWidth) : appliedWidth}px`,
        maxWidth: fill ? '100%' : undefined,
        ['--tr-editor-tree-width' as string]: `${isResizing ? (liveWidthRef.current ?? width) : width}px`,
        overflowX: 'clip',
        transitionProperty: isResizing ? 'none' : 'width',
        transitionDuration: '200ms',
        transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
      }}
      aria-hidden={!visible}
    >
      {visible && !fill && (
        <div aria-hidden="true" className={cn('pointer-events-none absolute inset-y-0 z-20 w-px bg-border', side === 'left' ? 'inset-e-0' : 'inset-s-0')} />
      )}
      {visible && !fill && (
        <div
          className={cn(
            'absolute top-0 z-20 h-full w-[3px] cursor-col-resize transition-colors hover:bg-[var(--interactive-border)]/80',
            side === 'left' ? 'inset-e-0' : 'inset-s-0',
            isResizing && 'bg-[var(--interactive-border)]'
          )}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          role="separator"
          aria-orientation="vertical"
          aria-label={t('contextPanel.actions.resizePanelAria')}
        />
      )}
      <div
        className={cn(
          'relative z-10 h-full shrink-0 transition-opacity duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
          isResizing && 'pointer-events-none',
          !visible && 'pointer-events-none select-none opacity-0'
        )}
        style={{ width: 'var(--tr-editor-tree-width)', maxWidth: fill ? '100%' : undefined }}
        aria-hidden={!visible}
      >
        <SidebarFilesTree visible={visible && active} />
      </div>
    </div>
  );
};

const ZonePane: React.FC<{
  zone: ContextZone;
  isOpen: boolean;
  interactive: boolean;
  hidden: boolean;
  className?: string;
  children: React.ReactNode;
}> = ({ zone, isOpen, interactive, hidden, className, children }) => {
  return (
    <MovablePane zone={zone}>
      <div className={className}>
        <DockedPanelSurfaceContext.Provider value>
          <ZoneInteractiveContext.Provider value={interactive}>
            <PauseClock paused={!isOpen || hidden}>{children}</PauseClock>
          </ZoneInteractiveContext.Provider>
        </DockedPanelSurfaceContext.Provider>
      </div>
    </MovablePane>
  );
};

export const ContextSurfacePanes: React.FC = () => {
  const { t } = useI18n();
  const effectiveDirectory = useEffectiveDirectory() ?? '';
  const directoryKey = React.useMemo(
    () => (effectiveDirectory ? normalizeContextPanelDirectoryKey(effectiveDirectory) : ''),
    [effectiveDirectory],
  );
  const panelState = useUIStore((state) => (directoryKey ? state.contextPanelByDirectory[directoryKey] : undefined));
  const contentDirectory = effectiveDirectory;
  const placement = useUIStore((state) => state.contextSurfaceZones);
  const { ownerKey, ownerSessionId } = useContextPanelSessionScope();
  const closeContextPanelTab = useUIStore((state) => state.closeContextPanelTab);
  const closeContextFile = useUIStore((state) => state.closeContextFile);
  const openContextPanelTab = useUIStore((state) => state.openContextPanelTab);
  const openContextFile = useUIStore((state) => state.openContextFile);
  const contextEditorTreeVisible = useUIStore((state) => state.contextEditorTreeVisible);
  const contextEditorVisible = useUIStore((state) => state.contextEditorVisible);
  const setSelectedFilePath = useFilesViewTabsStore((state) => state.setSelectedPath);
  const headerSlots = useZoneHostsStore((state) => state.headerSlot);

  const tabs = React.useMemo(() => panelState?.tabs ?? [], [panelState?.tabs]);
  const visibleTabs = React.useMemo(
    () => filterContextPanelTabsForOwner(tabs, ownerSessionId, ownerKey),
    [ownerKey, ownerSessionId, tabs],
  );

  const chatCovered = useRightSlotStore((state) => state.chatCovered);

  const storedZones = React.useMemo(() => {
    const viewOf = (zone: ContextZone) => {
      const activeTab = panelState ? resolveVisibleZoneActiveTab(panelState, placement, zone, ownerSessionId, ownerKey) : null;
      const covered = zone === 'bottom' && chatCovered;
      return { activeTab, isOpen: Boolean(panelState && getZoneView(panelState, zone).isOpen && activeTab) && !covered };
    };
    return { left: viewOf('left'), right: viewOf('right'), bottom: viewOf('bottom') };
  }, [chatCovered, ownerKey, ownerSessionId, panelState, placement]);
  const zones = {
    left: { ...storedZones.left, activeTab: useClosingZoneTab(storedZones.left.activeTab, storedZones.left.isOpen) },
    right: { ...storedZones.right, activeTab: useClosingZoneTab(storedZones.right.activeTab, storedZones.right.isOpen) },
    bottom: { ...storedZones.bottom, activeTab: useClosingZoneTab(storedZones.bottom.activeTab, storedZones.bottom.isOpen) },
  };

  const settledShown = {
    left: useOpenUntilSettled(zones.left.isOpen),
    right: useOpenUntilSettled(zones.right.isOpen),
    bottom: useOpenUntilSettled(zones.bottom.isOpen),
  };
  const contentHidden = (zone: ContextZone): boolean => !settledShown[zone];
  const settledOpen = {
    left: useOpenWhenSettled(zones.left.isOpen),
    right: useOpenWhenSettled(zones.right.isOpen),
    bottom: useOpenWhenSettled(zones.bottom.isOpen),
  };
  const interactive = {
    left: isZoneExposed(zones.left.isOpen, settledOpen.left, zones.left.activeTab?.mode),
    right: isZoneExposed(zones.right.isOpen, settledOpen.right, zones.right.activeTab?.mode),
    bottom: isZoneExposed(zones.bottom.isOpen, settledOpen.bottom, zones.bottom.activeTab?.mode),
  };

  const zoneFor = (mode: Parameters<typeof zoneOfMode>[1]) => {
    const zone = zoneOfMode(placement, mode);
    return { zone, ...zones[zone] };
  };
  const fileZone = zoneFor('file');
  const chatZone = zoneFor('chat');
  const diffZone = zoneFor('diff');
  const terminalZone = zoneFor('terminal');
  const subagentsZone = zoneFor('subagents');

  React.useEffect(() => subscribePialoEvents((event) => {
    if (event.type !== 'file-open-request') return;
    const directory = event.directory ?? effectiveDirectory;
    if (!directory) return;
    openContextFile(directory, event.path);
  }), [effectiveDirectory, openContextFile]);

  const fileActiveTab = storedZones[fileZone.zone].activeTab;
  React.useEffect(() => {
    if (!contentDirectory || fileActiveTab?.mode !== 'file' || !fileActiveTab.targetPath) {
      return;
    }
    setSelectedFilePath(normalizeContextPanelDirectoryKey(contentDirectory), fileActiveTab.targetPath, { allowOutsideRoot: true });
  }, [contentDirectory, fileActiveTab, setSelectedFilePath]);

  const hasOpenEditorFile = React.useMemo(
    () => visibleTabs.some((tab) => tab.mode === 'file' && tab.targetPath),
    [visibleTabs],
  );
  const hasFileTabs = React.useMemo(() => visibleTabs.some((tab) => tab.mode === 'file'), [visibleTabs]);
  const showsEditor = hasOpenEditorFile && (contextEditorVisible || !contextEditorTreeVisible);
  const isFileTabActive = fileZone.activeTab?.mode === 'file';

  const handleCloseEditorFile = React.useCallback((filePath: string) => {
    if (directoryKey) closeContextFile(directoryKey, filePath);
  }, [closeContextFile, directoryKey]);

  const subagentsActiveTab = subagentsZone.isOpen
    && subagentsZone.activeTab?.mode === 'subagents'
    && !isContextPanelSummaryTab(subagentsZone.activeTab)
    ? subagentsZone.activeTab
    : null;
  const subagentsPiRef = subagentsActiveTab ? parsePiSubagentTabDedupeKey(subagentsActiveTab.dedupeKey) : null;
  const subagentsSessionId = subagentsActiveTab ? parseSubagentSessionTabDedupeKey(subagentsActiveTab.dedupeKey) : null;
  const subagentsDirectory = subagentsActiveTab?.targetDirectory ?? directoryKey ?? null;

  const chatActiveTab = chatZone.isOpen && chatZone.activeTab?.mode === 'chat' ? chatZone.activeTab : null;
  const activeChatSessionID = chatActiveTab ? getSessionIDFromDedupeKey(chatActiveTab.dedupeKey) : null;
  const activePiSubagentRef = chatActiveTab ? parsePiSubagentTabDedupeKey(chatActiveTab.dedupeKey) : null;
  const activeBtwParentId = chatActiveTab ? parseBtwTabDedupeKey(chatActiveTab.dedupeKey) : null;
  const activeChatDirectory = React.useMemo(() => {
    const own = chatActiveTab?.targetDirectory ? normalizeContextPanelDirectoryKey(chatActiveTab.targetDirectory) : '';
    return own || directoryKey || null;
  }, [chatActiveTab?.targetDirectory, directoryKey]);
  const activeChatPinnedSession = React.useMemo(
    () => (activeChatSessionID ? { sessionId: activeChatSessionID, directory: activeChatDirectory } : null),
    [activeChatSessionID, activeChatDirectory],
  );

  React.useEffect(() => {
    if (!activeChatDirectory || !activeChatSessionID || typeof window === 'undefined') {
      return;
    }

    const markActiveChatViewed = () => {
      if (document.visibilityState === 'hidden' || !document.hasFocus()) {
        setExternallyViewedSession(activeChatDirectory, activeChatSessionID, false);
        return;
      }

      markSessionViewed(activeChatSessionID);
      setExternallyViewedSession(activeChatDirectory, activeChatSessionID, true);
    };

    markActiveChatViewed();
    const interval = window.setInterval(markActiveChatViewed, 10_000);
    window.addEventListener('focus', markActiveChatViewed);
    window.addEventListener('blur', markActiveChatViewed);
    document.addEventListener('visibilitychange', markActiveChatViewed);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', markActiveChatViewed);
      window.removeEventListener('blur', markActiveChatViewed);
      document.removeEventListener('visibilitychange', markActiveChatViewed);
      setExternallyViewedSession(activeChatDirectory, activeChatSessionID, false);
    };
  }, [activeChatDirectory, activeChatSessionID]);

  const diffActiveTab = diffZone.activeTab;
  const handleDiffScopeChange = React.useCallback((nextScope: PendingDiffScope) => {
    if (!directoryKey || diffActiveTab?.mode !== 'diff') {
      return;
    }

    openContextPanelTab(directoryKey, {
      mode: 'diff',
      targetPath: diffActiveTab.targetPath,
      targetDirectory: diffActiveTab.targetDirectory,
      stagedDiff: nextScope === 'staged',
      diffScope: nextScope,
    });
  }, [diffActiveTab, directoryKey, openContextPanelTab]);

  const diffTabs = React.useMemo(() => visibleTabs.filter((tab) => tab.mode === 'diff'), [visibleTabs]);
  const terminalTab = React.useMemo(
    () => visibleTabs.find((tab) => tab.mode === 'terminal') ?? null,
    [visibleTabs],
  );

  const terminalZoneOfPlacement = terminalZone.zone;
  const terminalDragOut = React.useCallback((isOutside: (point: { x: number; y: number }) => boolean) => {
    const gesture = startZoneDragGesture({ mode: 'terminal', label: t('layout.mainTab.terminal'), from: terminalZoneOfPlacement }, isOutside);
    return { finish: () => gesture.finish(directoryKey), cancel: gesture.cancel };
  }, [directoryKey, t, terminalZoneOfPlacement]);

  const headerSlotFor = (zone: ContextZone, active: boolean): HTMLElement | null => (active ? headerSlots[zone] : null);

  return (
    <>
      {hasFileTabs ? (
        <ZonePane
          zone={fileZone.zone}
          interactive={interactive[fileZone.zone]}
          isOpen={fileZone.isOpen}
          hidden={contentHidden(fileZone.zone)}
          className={cn('absolute inset-0 flex', isFileTabActive ? 'flex' : 'hidden')}
        >
          {hasOpenEditorFile || !contextEditorTreeVisible ? (
            <div className={cn('h-full min-w-0 flex-1', hasOpenEditorFile && !showsEditor && 'hidden')}>
              {hasOpenEditorFile ? (
                <React.Suspense fallback={null}><FilesView mode="editor-only" visible={!contentHidden(fileZone.zone) && isFileTabActive && showsEditor} onCloseFile={handleCloseEditorFile} /></React.Suspense>
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                  <Icon name="file-code" className="h-12 w-12 text-muted-foreground/50" />
                  <div className="typography-ui-header text-foreground">{t('contextPanel.editorEmpty.title')}</div>
                  <div className="max-w-sm typography-micro text-muted-foreground">{t('contextPanel.editorEmpty.description')}</div>
                </div>
              )}
            </div>
          ) : null}
          <EditorTreeColumn visible={contextEditorTreeVisible} active={fileZone.isOpen && isFileTabActive} fill={!showsEditor} side="right" />
        </ZonePane>
      ) : null}
      {subagentsActiveTab && subagentsPiRef ? (
        <ZonePane key={subagentsActiveTab.id} zone={subagentsZone.zone} interactive={interactive[subagentsZone.zone]} isOpen={subagentsZone.isOpen} hidden={contentHidden(subagentsZone.zone)} className="absolute inset-0 bg-background">
          <section
            aria-label={subagentsActiveTab.sessionTitleFallback ?? subagentsActiveTab.label ?? t('contextPanel.mode.subagents')}
            className="h-full"
          >
            <PiSubagentChatPane
              parentSessionId={subagentsPiRef.sessionId}
              childSessionId={subagentsPiRef.childSessionId}
              directory={subagentsDirectory}
            />
          </section>
        </ZonePane>
      ) : null}
      {subagentsActiveTab && subagentsSessionId ? (
        <ZonePane key={subagentsActiveTab.id} zone={subagentsZone.zone} interactive={interactive[subagentsZone.zone]} isOpen={subagentsZone.isOpen} hidden={contentHidden(subagentsZone.zone)} className="absolute inset-0 bg-background">
          <section
            aria-label={subagentsActiveTab.sessionTitleFallback ?? subagentsActiveTab.label ?? t('contextPanel.mode.subagents')}
            className="h-full"
          >
            <ChatView
              pinnedSession={{ sessionId: subagentsSessionId, directory: subagentsDirectory }}
              readOnly
            />
          </section>
        </ZonePane>
      ) : null}
      {chatActiveTab && activeBtwParentId && activeChatDirectory ? (
        <ZonePane key={chatActiveTab.id} zone={chatZone.zone} interactive={interactive[chatZone.zone]} isOpen={chatZone.isOpen} hidden={contentHidden(chatZone.zone)} className="absolute inset-0 bg-background">
          <section aria-label="btw" className="h-full">
            <BtwTabView parentSessionId={activeBtwParentId} directory={activeChatDirectory} />
          </section>
        </ZonePane>
      ) : null}
      {chatActiveTab && activeChatSessionID && activeChatPinnedSession ? (
        <ZonePane key={chatActiveTab.id} zone={chatZone.zone} interactive={interactive[chatZone.zone]} isOpen={chatZone.isOpen} hidden={contentHidden(chatZone.zone)} className="absolute inset-0 bg-background">
          <section
            aria-label={t('contextPanel.iframe.sessionChatTitle', { sessionID: activeChatSessionID })}
            className="h-full"
          >
            <ChatView
              pinnedSession={activeChatPinnedSession}
              readOnly={chatActiveTab.readOnly}
            />
          </section>
        </ZonePane>
      ) : null}
      {chatActiveTab && activePiSubagentRef ? (
        <ZonePane key={chatActiveTab.id} zone={chatZone.zone} interactive={interactive[chatZone.zone]} isOpen={chatZone.isOpen} hidden={contentHidden(chatZone.zone)} className="absolute inset-0 bg-background">
          <section
            aria-label={chatActiveTab.sessionTitleFallback ?? chatActiveTab.label ?? t('contextPanel.mode.chat')}
            className="h-full"
          >
            <PiSubagentChatPane
              parentSessionId={activePiSubagentRef.sessionId}
              childSessionId={activePiSubagentRef.childSessionId}
              directory={activeChatDirectory}
            />
          </section>
        </ZonePane>
      ) : null}
      {diffTabs.map((tab) => {
        const active = diffZone.activeTab?.id === tab.id;
        return (
          <ZonePane
            key={tab.id}
            zone={diffZone.zone}
            interactive={interactive[diffZone.zone]}
            isOpen={diffZone.isOpen}
            hidden={contentHidden(diffZone.zone)}
            className={cn('absolute inset-0', !active && 'hidden')}
          >
            <React.Suspense fallback={null}>
              <ContextPanelHeaderSlotProvider value={headerSlotFor(diffZone.zone, active)}>
                <DiffView
                  directory={tab.targetDirectory ?? effectiveDirectory}
                  visible={diffZone.isOpen && active}
                  hideStackedFileSidebar
                  stackedDefaultCollapsedAll
                  pinSelectedFileHeaderToTopOnNavigate
                  showOpenInEditorAction
                  diffScope={tab.diffScope ?? (tab.stagedDiff ? 'staged' : null)}
                  onDiffScopeChange={handleDiffScopeChange}
                  targetFilePath={tab.targetPath}
                  flushContent
                />
              </ContextPanelHeaderSlotProvider>
            </React.Suspense>
          </ZonePane>
        );
      })}
      {terminalTab ? (
        <ZonePane
          zone={terminalZone.zone}
          interactive={interactive[terminalZone.zone]}
          isOpen={terminalZone.isOpen}
          hidden={contentHidden(terminalZone.zone)}
          className={cn('absolute inset-0', terminalZone.activeTab?.mode === 'terminal' ? 'block' : 'hidden')}
        >
          <ContextPanelHeaderSlotProvider value={headerSlotFor(terminalZone.zone, terminalZone.activeTab?.mode === 'terminal')}>
            <ZoneSurfaceDragContext.Provider value={terminalDragOut}>
              <TerminalView
                visible={terminalZone.isOpen && terminalZone.activeTab?.mode === 'terminal'}
                directory={terminalTab.targetDirectory}
                onLastTabClosed={() => { if (directoryKey) closeContextPanelTab(directoryKey, terminalTab.id); }}
              />
            </ZoneSurfaceDragContext.Provider>
          </ContextPanelHeaderSlotProvider>
        </ZonePane>
      ) : null}
    </>
  );
};
