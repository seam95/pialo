import React from 'react';
import { createPortal } from 'react-dom';
import { TerminalView } from '@/components/views/TerminalView';
import { TasksSurfaceView } from '@/components/views/tasks/TasksSurfaceView';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { lazyWithChunkRecovery } from '@/lib/chunkLoadRecovery';
import { loadDiffView, loadFilesView } from './contextSurfaceLoaders';
import { ChatView } from '@/components/views/ChatView';
import { Icon } from '@/components/icon/Icon';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { useContextPanelSessionScope } from '@/hooks/useContextPanelSession';
import { filterContextPanelTabsForOwner, isContextPanelSummaryTab, parseBtwTabDedupeKey, parseSubagentSessionTabDedupeKey } from '@/stores/ui/contextTabs';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { subscribePialoEvents } from '@/lib/pialoEvents';
import { useFilesViewTabsStore } from '@/stores/useFilesViewTabsStore';
import { normalizeContextPanelDirectoryKey, useUIStore, type PendingDiffScope } from '@/stores/useUIStore';
import { markSessionViewed } from '@/sync/notification-store';
import { setExternallyViewedSession } from '@/sync/sync-context';
import { ContextPanelHeaderSlotProvider } from './contextPanelHeaderSlot';
import { getSessionIDFromDedupeKey } from './contextPanelSessionTitles';
import { parsePiSubagentTabDedupeKey } from '@/components/chat/subagents/panel';
import { PiSubagentChatPane } from '@/components/chat/subagents/PiSubagentChatPane';
import { BtwTabView } from '@/components/chat/btw/BtwTabView';
import { EditorTreeColumn } from './EditorTreeColumn';
import { useZoneHostsStore } from './zoneHosts';
import { useRightSlotStore } from './rightSlot';
import { useOpenUntilSettled, useOpenWhenSettled } from './useOpenUntilSettled';
import { isZoneExposed, ZoneClosingContext, ZoneInteractiveContext } from './zoneInteractiveContext';
import { PauseClock } from '@/components/ui/pause-clock';
import { DockedPanelSurfaceContext } from '@/hooks/usePageColors';

const DiffView = lazyWithChunkRecovery(loadDiffView);
const FilesView = lazyWithChunkRecovery(loadFilesView);

const PortalPane = React.memo(function PortalPane({
  host,
  isOpen,
  interactive,
  hidden,
  active = true,
  className,
  children,
}: {
  host: HTMLElement | null;
  isOpen: boolean;
  interactive: boolean;
  hidden: boolean;
  active?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  if (!host) return null;
  return createPortal(
    <div className={className}>
      <DockedPanelSurfaceContext.Provider value>
        <ZoneInteractiveContext.Provider value={interactive}>
          <ZoneClosingContext.Provider value={active && !isOpen && !hidden}>
            <PauseClock paused={!isOpen || hidden}>{children}</PauseClock>
          </ZoneClosingContext.Provider>
        </ZoneInteractiveContext.Provider>
      </DockedPanelSurfaceContext.Provider>
    </div>,
    host,
  );
});

export const ContextSurfacePanes: React.FC = () => {
  const { t } = useI18n();
  const effectiveDirectory = useEffectiveDirectory() ?? '';
  const directoryKey = React.useMemo(
    () => (effectiveDirectory ? normalizeContextPanelDirectoryKey(effectiveDirectory) : ''),
    [effectiveDirectory],
  );
  const panelState = useUIStore((state) => (directoryKey ? state.contextPanelByDirectory[directoryKey] : undefined));
  const { ownerKey, ownerSessionId } = useContextPanelSessionScope();
  const toggleBottomTerminal = useUIStore((state) => state.toggleBottomTerminal);
  const closeContextFile = useUIStore((state) => state.closeContextFile);
  const openContextPanelTab = useUIStore((state) => state.openContextPanelTab);
  const openContextFile = useUIStore((state) => state.openContextFile);
  const contextEditorTreeVisible = useUIStore((state) => state.contextEditorTreeVisible);
  const contextEditorVisible = useUIStore((state) => state.contextEditorVisible);
  const setSelectedFilePath = useFilesViewTabsStore((state) => state.setSelectedPath);
  const bodyHosts = useZoneHostsStore((state) => state.body);
  const headerSlots = useZoneHostsStore((state) => state.headerSlot);
  const chatCovered = useRightSlotStore((state) => state.chatCovered);

  const visibleTabs = React.useMemo(
    () => filterContextPanelTabsForOwner(panelState?.tabs ?? [], ownerSessionId, ownerKey).filter((tab) => tab.mode !== 'terminal'),
    [ownerKey, ownerSessionId, panelState?.tabs],
  );

  const rightActiveTab = React.useMemo(() => {
    if (!panelState?.activeTabId) return null;
    return visibleTabs.find((tab) => tab.id === panelState.activeTabId) ?? visibleTabs.at(-1) ?? null;
  }, [panelState?.activeTabId, visibleTabs]);
  const rightOpen = Boolean(panelState?.isOpen && rightActiveTab);
  const bottomTerminal = panelState?.bottomTerminal;
  const bottomOpen = Boolean(bottomTerminal?.isOpen) && !chatCovered;

  const [opened, setOpened] = React.useState({ right: rightOpen, bottom: bottomOpen });
  if ((rightOpen && !opened.right) || (bottomOpen && !opened.bottom)) {
    setOpened({ right: opened.right || rightOpen, bottom: opened.bottom || bottomOpen });
  }

  const rightSettledShown = useOpenUntilSettled(rightOpen);
  const bottomSettledShown = useOpenUntilSettled(bottomOpen);
  const rightSettledOpen = useOpenWhenSettled(rightOpen);
  const bottomSettledOpen = useOpenWhenSettled(bottomOpen);
  const rightInteractive = isZoneExposed(rightOpen, rightSettledOpen, rightActiveTab?.mode);
  const bottomInteractive = isZoneExposed(bottomOpen, bottomSettledOpen, 'terminal');

  React.useEffect(() => subscribePialoEvents((event) => {
    if (event.type !== 'file-open-request') return;
    const directory = event.directory ?? effectiveDirectory;
    if (!directory) return;
    openContextFile(directory, event.path);
  }), [effectiveDirectory, openContextFile]);

  React.useEffect(() => {
    if (!effectiveDirectory || rightActiveTab?.mode !== 'file' || !rightActiveTab.targetPath) return;
    setSelectedFilePath(normalizeContextPanelDirectoryKey(effectiveDirectory), rightActiveTab.targetPath, { allowOutsideRoot: true });
  }, [effectiveDirectory, rightActiveTab, setSelectedFilePath]);

  const hasOpenEditorFile = React.useMemo(() => visibleTabs.some((tab) => tab.mode === 'file' && tab.targetPath), [visibleTabs]);
  const hasFileTabs = React.useMemo(() => visibleTabs.some((tab) => tab.mode === 'file'), [visibleTabs]);
  const showsEditor = hasOpenEditorFile && (contextEditorVisible || !contextEditorTreeVisible);
  const isFileTabActive = rightOpen && rightActiveTab?.mode === 'file';

  const handleCloseEditorFile = React.useCallback((filePath: string) => {
    if (directoryKey) closeContextFile(directoryKey, filePath);
  }, [closeContextFile, directoryKey]);

  const subagentsActiveTab = rightOpen
    && rightActiveTab?.mode === 'subagents'
    && !isContextPanelSummaryTab(rightActiveTab)
    ? rightActiveTab
    : null;
  const subagentsPiRef = subagentsActiveTab ? parsePiSubagentTabDedupeKey(subagentsActiveTab.dedupeKey) : null;
  const subagentsSessionId = subagentsActiveTab ? parseSubagentSessionTabDedupeKey(subagentsActiveTab.dedupeKey) : null;
  const subagentsDirectory = subagentsActiveTab?.targetDirectory ?? directoryKey ?? null;

  const chatActiveTab = rightOpen && rightActiveTab?.mode === 'chat' ? rightActiveTab : null;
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
    if (!activeChatDirectory || !activeChatSessionID || typeof window === 'undefined') return undefined;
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

  const diffTabs = React.useMemo(() => visibleTabs.filter((tab) => tab.mode === 'diff'), [visibleTabs]);
  const tasksTabs = React.useMemo(() => visibleTabs.filter((tab) => tab.mode === 'tasks'), [visibleTabs]);
  const currentSessionId = useSessionUIStore((state) => state.currentSessionId);
  const diffActiveTab = rightActiveTab?.mode === 'diff' ? rightActiveTab : null;
  const handleDiffScopeChange = React.useCallback((nextScope: PendingDiffScope) => {
    if (!directoryKey || diffActiveTab?.mode !== 'diff') return;
    openContextPanelTab(directoryKey, {
      mode: 'diff',
      targetPath: diffActiveTab.targetPath,
      targetDirectory: diffActiveTab.targetDirectory,
      stagedDiff: nextScope === 'staged',
      diffScope: nextScope,
      turnId: nextScope === 'turn' ? diffActiveTab.turnId ?? null : null,
    });
  }, [diffActiveTab, directoryKey, openContextPanelTab]);

  return (
    <>
      {hasFileTabs && opened.right ? (
        <PortalPane
          host={bodyHosts.right}
          interactive={rightInteractive}
          isOpen={rightOpen}
          hidden={!rightSettledShown || !isFileTabActive}
          className={cn('absolute inset-0 flex', isFileTabActive ? 'flex' : 'hidden')}
        >
          <ContextPanelHeaderSlotProvider value={null}>
            {hasOpenEditorFile || !contextEditorTreeVisible ? (
              <div className={cn('h-full min-w-0 flex-1', hasOpenEditorFile && !showsEditor && 'hidden')}>
                {hasOpenEditorFile ? (
                  <React.Suspense fallback={null}>
                    <FilesView
                      mode="editor-only"
                      visible={rightSettledShown && isFileTabActive && showsEditor}
                      onCloseFile={handleCloseEditorFile}
                    />
                  </React.Suspense>
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                    <Icon name="file-code" className="h-12 w-12 text-muted-foreground/50" />
                    <div className="typography-ui-header text-foreground">{t('contextPanel.editorEmpty.title')}</div>
                    <div className="max-w-sm typography-micro text-muted-foreground">{t('contextPanel.editorEmpty.description')}</div>
                  </div>
                )}
              </div>
            ) : null}
            <EditorTreeColumn visible={contextEditorTreeVisible} active={isFileTabActive} fill={!showsEditor} side="right" />
          </ContextPanelHeaderSlotProvider>
        </PortalPane>
      ) : null}
      {subagentsActiveTab && subagentsPiRef ? (
        <PortalPane key={subagentsActiveTab.id} host={bodyHosts.right} interactive={rightInteractive} isOpen={rightOpen} hidden={!rightSettledShown} className="absolute inset-0 bg-background">
          <section aria-label={subagentsActiveTab.sessionTitleFallback ?? subagentsActiveTab.label ?? t('contextPanel.mode.subagents')} className="h-full">
            <PiSubagentChatPane parentSessionId={subagentsPiRef.sessionId} childSessionId={subagentsPiRef.childSessionId} directory={subagentsDirectory} />
          </section>
        </PortalPane>
      ) : null}
      {subagentsActiveTab && subagentsSessionId ? (
        <PortalPane key={subagentsActiveTab.id} host={bodyHosts.right} interactive={rightInteractive} isOpen={rightOpen} hidden={!rightSettledShown} className="absolute inset-0 bg-background">
          <section aria-label={subagentsActiveTab.sessionTitleFallback ?? subagentsActiveTab.label ?? t('contextPanel.mode.subagents')} className="h-full">
            <ChatView pinnedSession={{ sessionId: subagentsSessionId, directory: subagentsDirectory }} readOnly />
          </section>
        </PortalPane>
      ) : null}
      {chatActiveTab && activeBtwParentId && activeChatDirectory ? (
        <PortalPane key={chatActiveTab.id} host={bodyHosts.right} interactive={rightInteractive} isOpen={rightOpen} hidden={!rightSettledShown} className="absolute inset-0 bg-background">
          <section aria-label="btw" className="h-full">
            <BtwTabView parentSessionId={activeBtwParentId} directory={activeChatDirectory} />
          </section>
        </PortalPane>
      ) : null}
      {chatActiveTab && activeChatSessionID && activeChatPinnedSession ? (
        <PortalPane key={chatActiveTab.id} host={bodyHosts.right} interactive={rightInteractive} isOpen={rightOpen} hidden={!rightSettledShown} className="absolute inset-0 bg-background">
          <section aria-label={t('contextPanel.iframe.sessionChatTitle', { sessionID: activeChatSessionID })} className="h-full">
            <ChatView pinnedSession={activeChatPinnedSession} readOnly={chatActiveTab.readOnly} />
          </section>
        </PortalPane>
      ) : null}
      {chatActiveTab && activePiSubagentRef ? (
        <PortalPane key={chatActiveTab.id} host={bodyHosts.right} interactive={rightInteractive} isOpen={rightOpen} hidden={!rightSettledShown} className="absolute inset-0 bg-background">
          <section aria-label={chatActiveTab.sessionTitleFallback ?? chatActiveTab.label ?? t('contextPanel.mode.chat')} className="h-full">
            <PiSubagentChatPane parentSessionId={activePiSubagentRef.sessionId} childSessionId={activePiSubagentRef.childSessionId} directory={activeChatDirectory} />
          </section>
        </PortalPane>
      ) : null}
      {opened.right ? diffTabs.map((tab) => {
        const active = rightOpen && rightActiveTab?.id === tab.id;
        return (
          <PortalPane
            key={tab.id}
            host={bodyHosts.right}
            active={active}
            interactive={rightInteractive}
            isOpen={rightOpen}
            hidden={!rightSettledShown || !active}
            className={cn('absolute inset-0', !active && 'hidden')}
          >
            <React.Suspense fallback={null}>
              <ContextPanelHeaderSlotProvider value={null}>
                <DiffView
                  directory={tab.targetDirectory}
                  visible={active}
                  hideStackedFileSidebar
                  stackedDefaultCollapsedAll
                  pinSelectedFileHeaderToTopOnNavigate
                  showOpenInEditorAction
                  diffScope={tab.diffScope ?? (tab.stagedDiff ? 'staged' : null)}
                  turnId={tab.turnId ?? null}
                  onDiffScopeChange={handleDiffScopeChange}
                  targetFilePath={tab.targetPath}
                  flushContent
                />
              </ContextPanelHeaderSlotProvider>
            </React.Suspense>
          </PortalPane>
        );
      }) : null}
      {opened.right ? tasksTabs.map((tab) => {
        const active = rightOpen && rightActiveTab?.id === tab.id;
        const commandId = tab.dedupeKey.startsWith('task:') ? tab.dedupeKey.slice('task:'.length) : null;
        return (
          <PortalPane
            key={tab.id}
            host={bodyHosts.right}
            active={active}
            interactive={rightInteractive}
            isOpen={rightOpen}
            hidden={!rightSettledShown || !active}
            className={cn('absolute inset-0', !active && 'hidden')}
          >
            <TasksSurfaceView
              sessionId={currentSessionId}
              directory={directoryKey || null}
              commandId={commandId}
              visible={active}
            />
          </PortalPane>
        );
      }) : null}
      {opened.bottom ? (
        <PortalPane
          host={bodyHosts.bottom}
          interactive={bottomInteractive}
          isOpen={bottomOpen}
          hidden={!bottomSettledShown}
          className={cn('absolute inset-0', bottomOpen ? 'block' : 'hidden')}
        >
          <ContextPanelHeaderSlotProvider value={bottomOpen ? headerSlots.bottom : null}>
            <TerminalView
              visible={bottomOpen}
              directory={bottomTerminal?.targetDirectory ?? null}
              hideHeaderToolbar
              onLastTabClosed={() => {
                if (directoryKey) toggleBottomTerminal(directoryKey, { open: false });
              }}
            />
          </ContextPanelHeaderSlotProvider>
        </PortalPane>
      ) : null}
    </>
  );
};
