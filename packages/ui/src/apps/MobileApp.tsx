import React from 'react';

import { AboutSettings } from '@/components/sections/pialo/AboutSettings';
import { ArchiveSessionsView } from '@/components/views/ArchiveView';
import { UsageStatsView } from '@/components/views/usage/UsageStatsView';
import { MobileAppUpdateToast } from '@/components/update/MobileAppUpdateToast';
import { PialoLogo } from '@/components/ui/PialoLogo';
import { AppStartupOverlay } from '@/components/ui/AppStartupOverlay';
import { ChatView } from '@/components/views/ChatView';
import { SettingsView } from '@/components/views/SettingsView';
import { AppLinkConfirmDialog } from '@/components/chat/AppLinkConfirmDialog';
import { GlobalQuestionDialogs } from '@/components/layout/GlobalQuestionDialogs';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { RuntimeAPIProvider } from '@/contexts/RuntimeAPIProvider';
import { registerRuntimeAPIs } from '@/contexts/runtimeAPIRegistry';
import { TooltipProvider } from '@/components/ui/tooltip';
import { MobileToaster } from './MobileToaster';
import { usePushVisibilityBeacon } from '@/hooks/usePushVisibilityBeacon';
import { useWebNotificationStream } from '@/hooks/useWebNotificationStream';
import { useKeepScreenAwake } from '@/hooks/useKeepScreenAwake';
import { useRouter } from '@/hooks/useRouter';
import { useTerminalSessionKeepalive } from '@/hooks/useTerminalSessionKeepalive';
import { useUpdatePolling } from '@/hooks/useUpdatePolling';
import { useWindowTitle } from '@/hooks/useWindowTitle';
import { piClient } from '@/lib/pi/client';
import type { RuntimeAPIs } from '@/lib/api/types';
import { readTabletLayout, useOrientation, useTabletLayout } from '@/lib/device';
import { useHardwareKeyboard } from '@/lib/hardwareKeyboard';
import { useI18n } from '@/lib/i18n';
import { subscribePialoEvents } from '@/lib/pialoEvents';
import { subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useAuthoritativeSessionCleanup } from '@/components/session/sidebar/list/useAuthoritativeSessionCleanup';
import { cn } from '@/lib/utils';
import { useConfigStore } from '@/stores/useConfigStore';
import { useDirectoryStore } from '@/stores/useDirectoryStore';
import { useUIStore } from '@/stores/useUIStore';
import { useChatWidthAttribute } from '@/hooks/useChatWidthAttribute';
import { closeTopmostBackLayer } from '@/lib/mobileBackLayers';
import { useUpdateStore } from '@/stores/useUpdateStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { openSessionFromToast } from '@/sync/session-navigation';
import { SyncProvider } from '@/sync/sync-context';
import { toast } from '@/components/ui';

import { SyncAppEffects } from './AppEffects';
import { MobileHeader } from './MobileHeader';
import { MobileSessionsSheet } from './MobileSessionsSheet';
import { MobileFullscreenSurface } from './MobileFullscreenSurface';
import { fileNameOf, sessionLineage } from './mobileFileRequest';
import { connectMobileSettingsNavigation } from './mobileSettingsNavigation';
import { ScheduledTasksView, type ScheduledTasksLeaveReason } from '@/components/session/ScheduledTasksDialog';
import { MobileWorkspaceDrawer } from './MobileWorkspaceDrawer';
import type { MobileChangesCommitRequest } from './mobileChangesCommitRequest';
import { shownMobileWorkspaceTabs, type MobileWorkspaceTab } from '@/lib/mobileWorkspaceTabs';
import { DedicatedMobileAppProvider, type MobileAppActions } from './mobileAppContext';
import { reconnectAppForTransportSwitch, resetAppForRuntimeEndpointChange } from './runtimeEndpointReset';
import { useAppFontEffects } from './useAppFontEffects';
import { useFontsReady } from './useFontsReady';
import { useEdgeSwipe } from './useEdgeSwipe';
import { useMobileChatInsets } from '@/lib/mobileChatInsets';
import { useMobileWebBackButton } from './useMobileWebBackButton';
import { IpadSidebarResizeHandle } from './IpadSidebarResizeHandle';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import {
  IPAD_LEFT_SIDEBAR_WIDTH,
  IPAD_RIGHT_SIDEBAR_WIDTH,
  IPAD_WORKSPACE_SIDEBAR_MAX_WIDTH,
  useIpadPanelSlide,
  useIpadSidebarResize,
} from './ipadSidebarResize';

const MOBILE_SETTINGS_PAGES = [
  'general',
  'appearance',
  'chat',
  'projects',
  'behavior',
  'agents',
  'commands',
  'mcp',
  'plugins',
  'skills.installed',
  'skills.catalog',
  'providers',
  'web-search',
  'voice',
  'about',
] as const;

type MobileAppProps = {
  apis: RuntimeAPIs;
};

type MobileSurface = 'archive' | 'scheduled' | 'usageStats' | 'settings' | 'update';

const MobileShell: React.FC = () => {
  const { t, direction } = useI18n();
  useTerminalSessionKeepalive();
  const [sessionsSheetOpen, setSessionsSheetOpen] = React.useState(false);
  const [activeSurface, setActiveSurface] = React.useState<MobileSurface | null>(null);
  const [workspaceOpen, setWorkspaceOpen] = React.useState(false);
  const [workspaceTab, setWorkspaceTab] = React.useState<MobileWorkspaceTab>(() => {
    const { mobileWorkspaceTabOrder, mobileWorkspaceHiddenTabs } = useUIStore.getState();
    return shownMobileWorkspaceTabs(mobileWorkspaceTabOrder, mobileWorkspaceHiddenTabs)[0];
  });
  const openWorkspace = React.useCallback(() => {
    const { mobileWorkspaceTabOrder, mobileWorkspaceHiddenTabs } = useUIStore.getState();
    const shown = shownMobileWorkspaceTabs(mobileWorkspaceTabOrder, mobileWorkspaceHiddenTabs);
    setWorkspaceTab((current) => (shown.some((id) => id === current) ? current : shown[0]));
    setWorkspaceOpen(true);
  }, []);

  const [settingsInitialMobileStage, setSettingsInitialMobileStage] = React.useState<'nav' | 'page-content'>('nav');
  const [changesRequest, setChangesRequest] = React.useState<
    | { diff: { path: string; staged: boolean; scope?: 'turn' } }
    | { commit: MobileChangesCommitRequest }
    | null
  >(null);
  const pendingChangesDiff = changesRequest && 'diff' in changesRequest ? changesRequest.diff : null;
  const pendingChangesCommit = changesRequest && 'commit' in changesRequest ? changesRequest.commit : null;
  const updateAvailable = useUpdateStore((state) => state.available);
  const updateRuntimeType = useUpdateStore((state) => state.runtimeType);

  const closeSurface = React.useCallback(() => {
    setActiveSurface(null);
  }, []);

  const openSurface = React.useCallback((surface: MobileSurface) => {
    setActiveSurface(surface);
  }, []);

  const closeWorkspace = React.useCallback(() => {
    setWorkspaceOpen(false);
  }, []);

  const openSettingsSurface = React.useCallback((stage: 'nav' | 'page-content') => {
    setSettingsInitialMobileStage(stage);
    openSurface('settings');
  }, [openSurface]);

  React.useEffect(() => connectMobileSettingsNavigation(MOBILE_SETTINGS_PAGES, openSettingsSurface), [openSettingsSurface]);

  const { enabled: isTabletLayout, roomyForPanels, roomyForOnePanel } = useTabletLayout();
  const persistentSidebar = roomyForPanels || roomyForOnePanel;
  const orientation = useOrientation();
  const isPortrait = orientation === 'portrait';
  const hasHardwareKeyboard = useHardwareKeyboard();
  const [sidebarOpen, setSidebarOpen] = React.useState(() => {
    const layout = readTabletLayout();
    return layout.roomyForPanels || layout.roomyForOnePanel;
  });

  const toggleSidebar = React.useCallback(() => {
    setSidebarOpen((current: boolean) => !current);
  }, []);

  const wasTabletLayoutRef = React.useRef(isTabletLayout);
  React.useEffect(() => {
    if (!isTabletLayout) setSidebarOpen(false);
    else if (!wasTabletLayoutRef.current && !workspaceOpen) setSidebarOpen(true);
    wasTabletLayoutRef.current = isTabletLayout;
  }, [isTabletLayout, workspaceOpen]);

  const openFilesSurface = React.useCallback(() => {
    setChangesRequest(null);
    setWorkspaceTab('files');
    setWorkspaceOpen(true);
  }, []);

  React.useEffect(() => subscribePialoEvents((event) => {
    if (event.type !== 'file-open-request') return;
    const directory = event.directory ?? useDirectoryStore.getState().currentDirectory;
    if (!directory) return;
    const showFile = () => {
      useUIStore.getState().openContextFile(directory, event.path);
      openFilesSurface();
    };
    const { sessionId } = event;
    if (!sessionId) {
      showFile();
      return;
    }
    const readSession = async (id: string) => useGlobalSessionsStore.getState().entityById.get(id)
      ?? await piClient.getSession(id).catch(() => null);
    void sessionLineage(sessionId, readSession).then((lineage) => {
      const isViewed = () => {
        const { currentSessionId } = useSessionUIStore.getState();
        return currentSessionId === sessionId || lineage.some((session) => session.id === currentSessionId);
      };
      if (isViewed()) {
        showFile();
        return;
      }
      const title = lineage[0]?.title;
      toast.info(fileNameOf(event.path), {
        id: `file-open-${sessionId}:${event.path}`,
        description: title
          ? t('chat.fileOpenRequest.toast.description', { session: title })
          : t('chat.fileOpenRequest.toast.descriptionUntitled'),
        action: {
          label: t('chat.fileOpenRequest.toast.openSession'),
          onClick: () => {
            openSessionFromToast(sessionId, directory);
            closeSurface();
            setSessionsSheetOpen(false);
            if (isViewed()) showFile();
          },
        },
      });
    });
  }), [closeSurface, openFilesSurface, t]);

  const openChangesSurface = React.useCallback((diff: { path: string; staged: boolean; scope?: 'turn' } | null = null) => {
    setChangesRequest(diff ? { diff } : null);
    setWorkspaceTab('changes');
    setWorkspaceOpen(true);
  }, []);

  const leftResize = useIpadSidebarResize('left', 'pialo.ipad.leftSidebarWidth', IPAD_LEFT_SIDEBAR_WIDTH);
  const rightResize = useIpadSidebarResize(
    'right',
    'pialo.ipad.rightSidebarWidth',
    IPAD_RIGHT_SIDEBAR_WIDTH,
    IPAD_WORKSPACE_SIDEBAR_MAX_WIDTH,
  );
  const workspaceAsPanel = roomyForPanels || roomyForOnePanel;

  const displacedPanelRef = React.useRef<'sidebar' | 'workspace' | null>(null);
  const previousPanelsRef = React.useRef({ sidebarOpen, workspaceOpen });
  React.useLayoutEffect(() => {
    const previous = previousPanelsRef.current;
    previousPanelsRef.current = { sidebarOpen, workspaceOpen };
    if (!roomyForOnePanel) {
      const displaced = displacedPanelRef.current;
      displacedPanelRef.current = null;
      if (roomyForPanels && displaced === 'sidebar') setSidebarOpen(true);
      else if (roomyForPanels && displaced === 'workspace') setWorkspaceOpen(true);
      return;
    }
    const sidebarOpened = sidebarOpen && !previous.sidebarOpen;
    const workspaceOpened = workspaceOpen && !previous.workspaceOpen;
    if (sidebarOpen && workspaceOpen) {
      if (sidebarOpened && !workspaceOpened) {
        displacedPanelRef.current = 'workspace';
        setWorkspaceOpen(false);
      } else {
        displacedPanelRef.current = 'sidebar';
        setSidebarOpen(false);
      }
      return;
    }
    if (!workspaceOpen && previous.workspaceOpen && displacedPanelRef.current === 'sidebar') {
      displacedPanelRef.current = null;
      setSidebarOpen(true);
    } else if (!sidebarOpen && previous.sidebarOpen && displacedPanelRef.current === 'workspace') {
      displacedPanelRef.current = null;
      setWorkspaceOpen(true);
    }
  }, [roomyForOnePanel, roomyForPanels, sidebarOpen, workspaceOpen]);
  const leftSlide = useIpadPanelSlide(isTabletLayout && sidebarOpen);
  const workspaceSlide = useIpadPanelSlide(workspaceAsPanel && workspaceOpen);
  const workspaceDisplaced = roomyForOnePanel && sidebarOpen;
  const sidebarDisplaced = roomyForOnePanel && workspaceOpen;
  const workspacePanelWidth = workspaceAsPanel && workspaceSlide.placed && !workspaceDisplaced ? rightResize.width : 0;
  const sidebarWidth = isTabletLayout && leftSlide.placed && !sidebarDisplaced ? leftResize.width : 0;
  const offStart = direction === 'rtl' ? '100%' : '-100%';
  const offEnd = direction === 'rtl' ? '-100%' : '100%';

  React.useEffect(() => {
    useMobileChatInsets.setState({ left: sidebarWidth, right: workspacePanelWidth });
    return () => useMobileChatInsets.setState({ left: 0, right: 0 });
  }, [sidebarWidth, workspacePanelWidth]);

  useChatWidthAttribute();

  React.useEffect(() => {
    if (typeof document === 'undefined') return;
    const keep = isTabletLayout && (isPortrait || hasHardwareKeyboard);
    const root = document.documentElement;
    root.classList.toggle('tr-keep-draft-starters', keep);
    return () => root.classList.remove('tr-keep-draft-starters');
  }, [hasHardwareKeyboard, isTabletLayout, isPortrait]);

  const mobileActions = React.useMemo<MobileAppActions>(
    () => ({
      openChanges: ({ diffPath, staged, scope } = {}) => {
        openChangesSurface(diffPath ? { path: diffPath, staged: staged === true, scope } : null);
      },
      openFiles: () => openFilesSurface(),
    }),
    [openChangesSurface, openFilesSurface],
  );

  const chatMainRef = React.useRef<HTMLElement>(null);
  const openSessionsFromEdge = () => {
    if (isTabletLayout) setSidebarOpen(true);
    else setSessionsSheetOpen(true);
  };
  const openWorkspaceFromEdge = () => openWorkspace();
  useEdgeSwipe(chatMainRef, {
    onLeftEdgeSwipe: direction === 'rtl' ? openWorkspaceFromEdge : openSessionsFromEdge,
    onRightEdgeSwipe: direction === 'rtl' ? openSessionsFromEdge : openWorkspaceFromEdge,
  });

  const settingsBackRef = React.useRef<(() => boolean) | null>(null);
  const registerSettingsBackHandler = React.useCallback((handler: (() => boolean) | null) => {
    settingsBackRef.current = handler;
  }, []);

  const handleNativeBack = React.useCallback(() => {
    if (closeTopmostBackLayer()) {
      return true;
    }
    if (activeSurface === 'settings' && settingsBackRef.current?.()) {
      return true;
    }
    if (activeSurface) {
      closeSurface();
      return true;
    }
    if (workspaceOpen) {
      closeWorkspace();
      return true;
    }
    if (sessionsSheetOpen) {
      setSessionsSheetOpen(false);
      return true;
    }
    return false;
  }, [activeSurface, closeSurface, closeWorkspace, sessionsSheetOpen, workspaceOpen]);

  useMobileWebBackButton(handleNativeBack, Boolean(activeSurface || workspaceOpen || sessionsSheetOpen));

  const showUpdateItem = updateAvailable
    && (updateRuntimeType === 'desktop' || updateRuntimeType === 'web');

  const surfaceVariant = isTabletLayout ? 'dialog' as const : 'fullscreen' as const;

  const sessionsFooter = React.useMemo(
    () => ({
      onOpenSettings: () => openSettingsSurface('nav'),
      onOpenScheduled: () => openSurface('scheduled'),
      onOpenArchive: () => openSurface('archive'),
      onOpenUsageStats: () => openSurface('usageStats'),
      onOpenUpdate: showUpdateItem ? () => openSurface('update') : undefined,
    }),
    [openSettingsSurface, openSurface, showUpdateItem],
  );

  const leaveScheduledTasks = React.useCallback((reason: ScheduledTasksLeaveReason) => {
    closeSurface();
    setSessionsSheetOpen(false);
    if (reason === 'file') openFilesSurface();
  }, [closeSurface, openFilesSurface]);

  const leaveArchive = React.useCallback(() => {
    closeSurface();
    setSessionsSheetOpen(false);
    if (isTabletLayout && !persistentSidebar) setSidebarOpen(false);
  }, [closeSurface, isTabletLayout, persistentSidebar]);

  return (
    <DedicatedMobileAppProvider actions={mobileActions}>
      <div
        className="tr-mobile-app-shell main-content-safe-area tr-side-safe-area flex h-[100dvh] flex-row bg-background text-foreground"
        data-page-scroll-lock="true"
      >
        {isTabletLayout ? (
          <aside
            ref={leftResize.asideRef}
            className={cn(
              'tr-ipad-sidebar relative flex h-full shrink-0 flex-col overflow-hidden',
            )}
            style={{
              width: sidebarWidth,
              minWidth: sidebarWidth,
              maxWidth: sidebarWidth,
              ['--tr-ipad-sidebar-width' as string]: `${leftResize.width}px`,
              overflowX: 'clip',
            }}
            aria-hidden={!sidebarOpen}
            data-page-scroll-lock="true"
          >
            <div
              className={cn(
                'flex h-full shrink-0 flex-col border-e border-edge bg-background transition-[translate] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
                leftResize.isResizing && 'pointer-events-none',
                !sidebarOpen && 'pointer-events-none select-none',
              )}
              style={{ width: 'var(--tr-ipad-sidebar-width)', overflowX: 'hidden', paddingTop: 'var(--tr-safe-area-top, 0px)', translate: leftSlide.inPlace ? undefined : offStart }}
            >
              <ErrorBoundary>
                <MobileSessionsSheet
                  open={leftSlide.placed}
                  variant="sidebar"
                  onOpenChange={(value) => {
                    if (!value && !persistentSidebar) setSidebarOpen(false);
                  }}
                  footer={sessionsFooter}
                />
              </ErrorBoundary>
            </div>
            {sidebarOpen ? (
              <IpadSidebarResizeHandle
                side="left"
                isResizing={leftResize.isResizing}
                ariaLabel={t('sidebar.resize.leftPanelAria')}
                handleProps={leftResize.handleProps}
              />
            ) : null}
          </aside>
        ) : null}

        <div className="flex h-full min-w-0 flex-1 flex-col" data-page-scroll-lock="true">
          <MobileHeader
            onOpenSessions={() => (isTabletLayout ? toggleSidebar() : setSessionsSheetOpen(true))}
            onOpenWorkspace={openWorkspace}
            compactTitle={isTabletLayout}
          />
          <main ref={chatMainRef} className="relative min-h-0 flex-1 overflow-hidden" data-page-scroll-lock="true">
            <div className="h-full w-full">
              <ErrorBoundary>
                <ChatView />
              </ErrorBoundary>
            </div>
          </main>
        </div>

        {!isTabletLayout ? (
          <MobileSessionsSheet
            open={sessionsSheetOpen}
            onOpenChange={setSessionsSheetOpen}
            footer={sessionsFooter}
          />
        ) : null}

        <aside
          ref={rightResize.asideRef}
          className={cn(
            'relative flex h-full shrink-0 flex-col overflow-hidden',
          )}
          style={{
            width: workspacePanelWidth,
            minWidth: workspacePanelWidth,
            maxWidth: workspacePanelWidth,
            ['--tr-ipad-sidebar-width' as string]: `${rightResize.width}px`,
            overflowX: 'clip',
          }}
          aria-hidden={!workspacePanelWidth}
          data-page-scroll-lock="true"
        >
          <div
            className={cn(
              'flex h-full min-h-0 shrink-0 flex-col transition-[translate] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
              workspaceAsPanel && 'border-s border-edge bg-background',
              rightResize.isResizing && 'pointer-events-none',
              !workspaceSlide.inPlace && 'pointer-events-none select-none',
            )}
            style={{ width: 'var(--tr-ipad-sidebar-width)', overflowX: 'hidden', paddingTop: 'var(--tr-safe-area-top, 0px)', translate: workspaceSlide.inPlace ? undefined : offEnd }}
          >
            <ErrorBoundary>
              <MobileWorkspaceDrawer
                open={workspaceAsPanel ? workspaceSlide.placed : workspaceOpen}
                onClose={closeWorkspace}
                tab={workspaceTab}
                onTabChange={setWorkspaceTab}
                pendingChangesDiff={pendingChangesDiff}
                pendingChangesCommit={pendingChangesCommit}
                variant={workspaceAsPanel ? 'panel' : 'drawer'}
              />
            </ErrorBoundary>
          </div>
          {workspaceAsPanel && workspaceOpen ? (
            <IpadSidebarResizeHandle
              side="right"
              isResizing={rightResize.isResizing}
              ariaLabel={t('sidebar.resize.rightPanelAria')}
              handleProps={rightResize.handleProps}
            />
          ) : null}
        </aside>

        {activeSurface === 'settings' ? (
          <MobileFullscreenSurface
            open
            variant={surfaceVariant}
            dialogAlign="app"
            onClose={closeSurface}
            ariaLabel={t('mobile.menu.settings')}
            headerless
          >
            <ErrorBoundary>
              <SettingsView
                forceMobile
                isWindowed
                initialMobileStage={settingsInitialMobileStage}
                registerBackHandler={registerSettingsBackHandler}
                visiblePageSlugs={[...MOBILE_SETTINGS_PAGES]}
                onClose={closeSurface}
              />
            </ErrorBoundary>
          </MobileFullscreenSurface>
        ) : null}

        {activeSurface === 'scheduled' ? (
          <MobileFullscreenSurface
            open
            variant={surfaceVariant}
            dialogAlign="app"
            onClose={closeSurface}
            ariaLabel={t('sessions.scheduledTasks.dialog.title')}
            title={t('sessions.scheduledTasks.dialog.title')}
          >
            <ErrorBoundary>
              <ScheduledTasksView layout="mobile" onLeave={leaveScheduledTasks} />
            </ErrorBoundary>
          </MobileFullscreenSurface>
        ) : null}

        {activeSurface === 'archive' ? (
          <MobileFullscreenSurface
            open
            variant={surfaceVariant}
            dialogAlign="app"
            onClose={closeSurface}
            ariaLabel={t('sessions.archivePage.title')}
            title={t('sessions.archivePage.title')}
          >
            <ErrorBoundary>
              <ArchiveSessionsView layout="mobile" onLeave={leaveArchive} />
            </ErrorBoundary>
          </MobileFullscreenSurface>
        ) : null}

        {activeSurface === 'usageStats' ? (
          <MobileFullscreenSurface
            open
            variant={surfaceVariant}
            dialogAlign="app"
            onClose={closeSurface}
            ariaLabel={t('usageStats.title')}
            title={t('usageStats.title')}
          >
            <ErrorBoundary>
              <UsageStatsView className="min-h-0 flex-1" />
            </ErrorBoundary>
          </MobileFullscreenSurface>
        ) : null}

        {activeSurface === 'update' ? (
          <MobileFullscreenSurface
            open
            variant={surfaceVariant}
            dialogAlign="app"
            onClose={closeSurface}
            ariaLabel={t('mobile.menu.update')}
            title={t('mobile.menu.update')}
          >
            <ErrorBoundary>
              <ScrollableOverlay outerClassName="h-full" className="px-5 py-4" disableHorizontal>
                <AboutSettings initialUpdateDialogOpen />
              </ScrollableOverlay>
            </ErrorBoundary>
          </MobileFullscreenSurface>
        ) : null}
      </div>
    </DedicatedMobileAppProvider>
  );
};

function MobileAppContent({ apis }: MobileAppProps) {
  const initializeApp = useConfigStore((state) => state.initializeApp);
  const isInitialized = useConfigStore((state) => state.isInitialized);
  const isConnected = useConfigStore((state) => state.isConnected);
  const providersCount = useConfigStore((state) => state.providers.length);
  const loadProviders = useConfigStore((state) => state.loadProviders);
  const currentDirectory = useDirectoryStore((state) => state.currentDirectory);
  const error = useSessionUIStore((state) => state.error);
  const clearError = useSessionUIStore((state) => state.clearError);
  const setIsMobile = useUIStore((state) => state.setIsMobile);
  const authoritativeSessions = useGlobalSessionsStore((state) => state.authoritativeSessions);
  const cleanupSessions = React.useMemo(() => authoritativeSessions ?? [], [authoritativeSessions]);
  useWebNotificationStream();
  useAuthoritativeSessionCleanup({
    hasAuthoritativeGlobalSessions: authoritativeSessions != null,
    sessions: cleanupSessions,
  });
  const [connectionEpoch, setConnectionEpoch] = React.useState(0);
  const [runtimeEndpointEpoch, setRuntimeEndpointEpoch] = React.useState(0);
  const [, bumpTransportSwitch] = React.useReducer((count: number) => count + 1, 0);
  React.useEffect(() => {
    registerRuntimeAPIs(apis);
    return () => registerRuntimeAPIs(null);
  }, [apis]);

  React.useEffect(() => {
    return subscribeRuntimeEndpointChanged((detail) => {
      const sameDevice = Boolean(detail.runtimeKey) && detail.runtimeKey === detail.previousRuntimeKey;
      if (sameDevice) {
        reconnectAppForTransportSwitch();
        bumpTransportSwitch();
        return;
      }
      resetAppForRuntimeEndpointChange(detail);
      setRuntimeEndpointEpoch((epoch) => epoch + 1);
      setConnectionEpoch((epoch) => epoch + 1);
    });
  }, []);

  React.useEffect(() => {
    setIsMobile(true);
  }, [setIsMobile]);

  React.useEffect(() => {
    void initializeApp();
  }, [connectionEpoch, initializeApp]);

  React.useEffect(() => {
    if (!isConnected) return;
    if (providersCount === 0) void loadProviders({ source: 'mobileApp:recovery' });
  }, [providersCount, isConnected, loadProviders]);

  React.useEffect(() => {
    if (!isConnected) return;
    piClient.setDirectory(currentDirectory);
  }, [currentDirectory, isConnected]);

  React.useEffect(() => {
    if (!error) return;
    const timeout = window.setTimeout(() => clearError(), 5000);
    return () => window.clearTimeout(timeout);
  }, [clearError, error]);

  useAppFontEffects();
  usePushVisibilityBeacon({ enabled: true });
  useUpdatePolling();
  useWindowTitle();
  useRouter();
  useKeepScreenAwake(isConnected);
  const fontsReady = useFontsReady();

  if (!fontsReady) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-[var(--splash-background,var(--surface-background))] text-foreground">
        <PialoLogo width={120} height={120} isAnimated />
      </main>
    );
  }

  return (
    <ErrorBoundary>
      <SyncProvider key={runtimeEndpointEpoch} sdk={piClient} directory={currentDirectory || ''}>
        <RuntimeAPIProvider apis={apis}>
          <TooltipProvider delayDuration={300} skipDelayDuration={150}>
            <div className="h-full bg-background text-foreground">
              <AppStartupOverlay ready animated />
              <SyncAppEffects backgroundWorkEnabled={isInitialized} />
              <MobileAppUpdateToast />
              <MobileShell />
              <AppLinkConfirmDialog />
              <GlobalQuestionDialogs />
              <MobileToaster />
            </div>
          </TooltipProvider>
        </RuntimeAPIProvider>
      </SyncProvider>
    </ErrorBoundary>
  );
}

export function MobileApp(props: MobileAppProps) {
  return <MobileAppContent {...props} />;
}
