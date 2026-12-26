import React from 'react';
import { Header } from './Header';
import { Sidebar } from './Sidebar';
import { SidebarTopBar } from './SidebarTopBar';
import { useSidebarPeek } from './useSidebarPeek';
import { useLayoutAnimationMs } from '@/hooks/useLayoutAnimationMs';
import { useContextPanelSessionSync } from '@/hooks/useContextPanelSession';
import { TitlebarLeftControls } from './TitlebarLeftControls';
import { ContextPanel } from './ContextPanel';
import { BottomTerminalDock } from './BottomTerminalDock';
import { ContextSurfacePanes } from './ContextSurfacePanes';
import { MaximizedQuickComposer } from './MaximizedQuickComposer';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { SessionSidebar } from '@/components/session/SessionSidebar';
import { SessionDialogs } from '@/components/session/SessionDialogs';
import { DiffWorkerProvider } from '@/contexts/DiffWorkerProvider';
import { ProjectActionsProvider } from './ProjectActionsProvider';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { normalizeContextPanelDirectoryKey, useUIStore } from '@/stores/useUIStore';
import { NARROW_SINGLE_VIEW_MAX_WIDTH, WORKSPACE_DUAL_PANE_MIN_WIDTH } from '@/lib/workspace/zones';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useUpdatePolling } from '@/hooks/useUpdatePolling';
import { useTerminalSessionKeepalive } from '@/hooks/useTerminalSessionKeepalive';
import { useDeviceInfo } from '@/lib/device';
import { cn } from '@/lib/utils';
import { useOnDemandComponent } from '@/hooks/useOnDemandComponent';
import { usePaletteShortcuts } from '@/hooks/usePaletteShortcuts';
import { useSessionListSync } from '@/components/session/sidebar/list/useSessionListSync';
import { setChatCovered, setNarrowSingleView, setWorkStatusHost, setWorkStatusOverlayHost } from './rightSlot';
import { ChatView } from '@/components/views/ChatView';
import { DiagnosticDialogAvailableContext } from '@/lib/diagnostics/dialog-availability';
import { registerCloseTabTarget } from '@/lib/closeTabTarget';

const loadSettingsWindow = () => import('@/components/views/SettingsWindow').then(m => m.SettingsWindow);

const MotionTuningPanel = import.meta.env.DEV ? React.lazy(() => import('@/components/dev/MotionTuningPanel')) : null;

const loadCommandPalette = () => import('../ui/CommandPalette').then((m) => m.CommandPalette);
const loadHelpDialog = () => import('../ui/HelpDialog').then((m) => m.HelpDialog);
const loadProjectActionsDialog = () => import('./ProjectActionsDialog').then((m) => m.ProjectActionsDialog);
const loadScheduledTasksDialog = () => import('@/components/session/ScheduledTasksDialog').then((m) => m.ScheduledTasksDialog);
const loadArchiveView = () => import('@/components/views/ArchiveView').then((m) => m.ArchiveView);
const loadWorktreesView = () => import('@/components/views/WorktreesView').then((m) => m.WorktreesView);
const loadUsageStatsPage = () => import('@/components/views/usage/UsageStatsPage').then((m) => m.UsageStatsPage);

const closeMainSurfaces = () => useUIStore.getState().closeMainSurfaces();

export const computeWorkspaceLayoutMode = ({
    viewportWidth,
    workspaceWidth,
    isSidebarOpen,
    sidebarFoldedForExpandedZone,
    rightToolsOpen,
}: {
    viewportWidth: number;
    workspaceWidth: number;
    isSidebarOpen: boolean;
    sidebarFoldedForExpandedZone: boolean;
    rightToolsOpen: boolean;
}): { shouldFoldSidebar: boolean; narrowSingleView: boolean } => {
    const narrowViewport = viewportWidth > 0 && viewportWidth <= NARROW_SINGLE_VIEW_MAX_WIDTH;
    const tightWorkspace = workspaceWidth > 0 && workspaceWidth < WORKSPACE_DUAL_PANE_MIN_WIDTH;
    const shouldFoldSidebar = !narrowViewport && rightToolsOpen && tightWorkspace && isSidebarOpen && !sidebarFoldedForExpandedZone;
    const narrowSingleView = narrowViewport || (rightToolsOpen && tightWorkspace && (!isSidebarOpen || sidebarFoldedForExpandedZone));
    return { shouldFoldSidebar, narrowSingleView };
};

const OnDemand: React.FC<{
    needed: boolean;
    load: () => Promise<React.ComponentType>;
    onFailure: () => void;
}> = ({ needed, load, onFailure }) => {
    const Component = useOnDemandComponent(needed, load, onFailure);
    return Component ? <Component /> : null;
};

const LeftSidebar = React.memo<{ isMobile: boolean }>(({ isMobile }) => {
    const isSidebarOpen = useUIStore((state) => state.isSidebarOpen);
    const peek = useSidebarPeek({ enabled: !isSidebarOpen && !isMobile, layoutAnimationMs: useLayoutAnimationMs() });
    const [listControlsSlot, setListControlsSlot] = React.useState<HTMLDivElement | null>(null);
    return (
        <Sidebar
            isOpen={isSidebarOpen}
            isMobile={isMobile}
            className="border-border"
            topBar={<SidebarTopBar actionsSlotRef={setListControlsSlot} />}
            peek={peek}
        >
            <SessionSidebar isVisible={isSidebarOpen || peek.state !== false} listControlsSlot={listControlsSlot} />
        </Sidebar>
    );
});
LeftSidebar.displayName = 'LeftSidebar';

export const MainLayout: React.FC = () => {
    useContextPanelSessionSync();
    useSessionListSync();
    usePaletteShortcuts();
    useTerminalSessionKeepalive();
    const effectiveDirectory = useEffectiveDirectory() ?? '';
    const directoryKey = React.useMemo(
        () => (effectiveDirectory ? normalizeContextPanelDirectoryKey(effectiveDirectory) : ''),
        [effectiveDirectory],
    );
    const currentSessionId = useSessionUIStore((state) => state.currentSessionId ?? null);
    const setIsMobile = useUIStore((state) => state.setIsMobile);
    const isSettingsDialogOpen = useUIStore((state) => state.isSettingsDialogOpen);
    const setSettingsDialogOpen = useUIStore((state) => state.setSettingsDialogOpen);
    const SettingsWindow = useOnDemandComponent(isSettingsDialogOpen, loadSettingsWindow, () => setSettingsDialogOpen(false));
    const isScheduledTasksPageOpen = useUIStore((state) => state.isScheduledTasksDialogOpen);
    const isArchivePageOpen = useUIStore((state) => state.isArchivePageOpen);
    const worktreesPageProjectId = useUIStore((state) => state.worktreesPageProjectId);
    const isUsageStatsPageOpen = useUIStore((state) => state.isUsageStatsPageOpen);
    const isCommandPaletteOpen = useUIStore((state) => state.isCommandPaletteOpen);
    const isHelpDialogOpen = useUIStore((state) => state.isHelpDialogOpen);
    const isProjectActionsDialogOpen = useUIStore((state) => state.isProjectActionsDialogOpen);
    const expandedContextZone = useUIStore((state) => state.expandedContextZone);
    const rightToolsOpen = useUIStore((state) => Boolean(directoryKey && state.contextPanelByDirectory[directoryKey]?.isOpen));
    const bottomTerminalOpen = useUIStore((state) => Boolean(directoryKey && state.contextPanelByDirectory[directoryKey]?.bottomTerminal?.isOpen));
    const isSidebarOpen = useUIStore((state) => state.isSidebarOpen);
    const sidebarFoldedForExpandedZone = useUIStore((state) => state.sidebarFoldedForExpandedZone);
    const sidebarWidth = useUIStore((state) => state.sidebarWidth);

    const workspaceRootRef = React.useRef<HTMLDivElement | null>(null);
    const [workspaceWidth, setWorkspaceWidth] = React.useState(0);
    const [viewportWidth, setViewportWidth] = React.useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1440));
    const prevBottomOpenRef = React.useRef(bottomTerminalOpen);

    React.useEffect(() => {
        const updateViewport = () => setViewportWidth(window.innerWidth);
        updateViewport();
        window.addEventListener('resize', updateViewport);
        return () => window.removeEventListener('resize', updateViewport);
    }, []);

    React.useLayoutEffect(() => {
        const node = workspaceRootRef.current;
        if (!node || typeof ResizeObserver === 'undefined') return undefined;
        setWorkspaceWidth(Math.round(node.getBoundingClientRect().width));
        const observer = new ResizeObserver((entries) => {
            const width = entries[0]?.contentRect.width;
            if (width !== undefined) setWorkspaceWidth(Math.round(width));
        });
        observer.observe(node);
        return () => observer.disconnect();
    }, []);

    const { shouldFoldSidebar, narrowSingleView } = React.useMemo(
        () => computeWorkspaceLayoutMode({
            viewportWidth,
            workspaceWidth,
            isSidebarOpen,
            sidebarFoldedForExpandedZone,
            rightToolsOpen,
        }),
        [isSidebarOpen, rightToolsOpen, sidebarFoldedForExpandedZone, viewportWidth, workspaceWidth],
    );

    React.useEffect(() => {
        setNarrowSingleView(narrowSingleView);
    }, [narrowSingleView]);

    React.useEffect(() => () => setNarrowSingleView(false), []);

    React.useEffect(() => {
        const ui = useUIStore.getState();
        if (shouldFoldSidebar) {
            ui.setSidebarOpen(false);
            ui.setSidebarFoldedForExpandedZone(true);
            return;
        }
        if (
            sidebarFoldedForExpandedZone
            && expandedContextZone === null
            && viewportWidth > NARROW_SINGLE_VIEW_MAX_WIDTH
            && workspaceWidth >= WORKSPACE_DUAL_PANE_MIN_WIDTH + sidebarWidth
        ) {
            ui.setSidebarOpen(true);
            ui.setSidebarFoldedForExpandedZone(false);
        }
    }, [expandedContextZone, shouldFoldSidebar, sidebarFoldedForExpandedZone, sidebarWidth, viewportWidth, workspaceWidth]);

    React.useEffect(() => {
        if (narrowSingleView && expandedContextZone !== null) {
            useUIStore.setState({ expandedContextZone: null });
        }
    }, [expandedContextZone, narrowSingleView]);

    React.useEffect(() => {
        const openedBottom = bottomTerminalOpen && !prevBottomOpenRef.current;
        prevBottomOpenRef.current = bottomTerminalOpen;
        if (narrowSingleView && openedBottom && rightToolsOpen && directoryKey) {
            useUIStore.getState().closeContextZone(directoryKey, 'right');
        }
    }, [bottomTerminalOpen, directoryKey, narrowSingleView, rightToolsOpen]);

    const isSurfacePageOpen = isScheduledTasksPageOpen || isArchivePageOpen || isUsageStatsPageOpen || Boolean(worktreesPageProjectId);
    const mainRef = React.useRef<HTMLElement | null>(null);
    React.useEffect(() => {
        if (!isSurfacePageOpen) return;
        return registerCloseTabTarget(() => useUIStore.getState().closeMainSurfaces(), mainRef, 1);
    }, [isSurfacePageOpen]);
    React.useLayoutEffect(() => {
        setChatCovered(isSurfacePageOpen);
    }, [isSurfacePageOpen]);
    React.useEffect(() => () => setChatCovered(false), []);

    React.useEffect(() => {
        const closeSurfacePages = () => useUIStore.getState().closeMainSurfaces();
        const unsubscribeSession = useSessionUIStore.subscribe((state, prev) => {
            const sessionSelected = Boolean(state.currentSessionId) && state.currentSessionId !== prev.currentSessionId;
            const draftOpened = Boolean(state.newSessionDraft?.open) && state.newSessionDraft !== prev.newSessionDraft;
            if (sessionSelected || draftOpened) closeSurfacePages();
        });
        return () => {
            unsubscribeSession();
        };
    }, []);
    const { isMobile } = useDeviceInfo();

    useUpdatePolling();

    React.useEffect(() => {
        const previous = useUIStore.getState().isMobile;
        if (previous !== isMobile) {
            setIsMobile(isMobile);
        }
    }, [isMobile, setIsMobile]);

    const showQuickComposer = !isSurfacePageOpen && !narrowSingleView && expandedContextZone === 'right' && rightToolsOpen;

    return (
        <DiagnosticDialogAvailableContext.Provider value><DiffWorkerProvider>
            <ProjectActionsProvider>
            <div
                data-page-scroll-lock="true"
                className="main-content-safe-area relative flex h-[100dvh] bg-background"
            >
                <OnDemand needed={isCommandPaletteOpen} load={loadCommandPalette} onFailure={() => useUIStore.getState().setCommandPaletteOpen(false)} />
                <OnDemand needed={isHelpDialogOpen} load={loadHelpDialog} onFailure={() => useUIStore.getState().setHelpDialogOpen(false)} />
                <OnDemand needed={isProjectActionsDialogOpen} load={loadProjectActionsDialog} onFailure={() => useUIStore.getState().setProjectActionsDialogOpen(false)} />
                <SessionDialogs />

                <TitlebarLeftControls />
                <div className="flex flex-1 overflow-hidden" data-page-scroll-lock="true">
                    <LeftSidebar isMobile={isMobile} />
                    <div className="relative flex flex-1 min-w-0 flex-col overflow-hidden bg-background" data-page-scroll-lock="true">
                        <Header />
                        <div
                            ref={workspaceRootRef}
                            data-workspace-root="true"
                            data-narrow-single-view={narrowSingleView ? 'true' : undefined}
                            data-page-scroll-lock="true"
                            className="relative flex flex-1 min-h-0 overflow-hidden bg-background"
                        >
                            <div
                                data-workspace-main="true"
                                data-workspace-row="true"
                                className={cn(
                                    'relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background',
                                    narrowSingleView && rightToolsOpen && 'invisible pointer-events-none',
                                )}
                                data-page-scroll-lock="true"
                            >
                                <div
                                    data-workspace-upper="true"
                                    data-chat-area="true"
                                    className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
                                    data-page-scroll-lock="true"
                                >
                                    <main ref={mainRef} className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-background" data-page-scroll-lock="true">
                                        <div className={cn('absolute inset-0', isSurfacePageOpen && 'invisible')}>
                                            <ErrorBoundary><ChatView active={!isSettingsDialogOpen && !isSurfacePageOpen} /></ErrorBoundary>
                                        </div>
                                        <ErrorBoundary><OnDemand needed={isScheduledTasksPageOpen} load={loadScheduledTasksDialog} onFailure={closeMainSurfaces} /></ErrorBoundary>
                                        <ErrorBoundary><OnDemand needed={isArchivePageOpen} load={loadArchiveView} onFailure={closeMainSurfaces} /></ErrorBoundary>
                                        <ErrorBoundary><OnDemand needed={Boolean(worktreesPageProjectId)} load={loadWorktreesView} onFailure={closeMainSurfaces} /></ErrorBoundary>
                                        <ErrorBoundary><OnDemand needed={isUsageStatsPageOpen} load={loadUsageStatsPage} onFailure={closeMainSurfaces} /></ErrorBoundary>
                                    </main>
                                    <div
                                        ref={setWorkStatusHost}
                                        data-work-status-inline-host="true"
                                        className={cn(
                                            'relative flex min-h-0 shrink-0 overflow-hidden',
                                            isSurfacePageOpen && 'hidden',
                                        )}
                                    />
                                </div>
                                {!isSurfacePageOpen ? <BottomTerminalDock narrowSingleView={narrowSingleView} /> : null}
                            </div>
                            <ContextPanel zone="right" narrowSingleView={narrowSingleView} />
                            <ContextSurfacePanes />
                            {showQuickComposer ? (
                                <MaximizedQuickComposer
                                    sessionId={currentSessionId}
                                    directory={effectiveDirectory || null}
                                    onSent={() => useUIStore.setState({ expandedContextZone: null })}
                                />
                            ) : null}
                            <div
                                ref={setWorkStatusOverlayHost}
                                data-work-status-overlay-host="true"
                                className="pointer-events-none absolute inset-0 z-40 overflow-hidden"
                            />
                        </div>
                    </div>
                </div>

                {SettingsWindow ? (
                    <SettingsWindow
                        open={isSettingsDialogOpen}
                        onOpenChange={setSettingsDialogOpen}
                    />
                ) : null}
                {MotionTuningPanel ? (
                    <React.Suspense fallback={null}><MotionTuningPanel /></React.Suspense>
                ) : null}
            </div>
            </ProjectActionsProvider>
        </DiffWorkerProvider></DiagnosticDialogAvailableContext.Provider>
    );
};
