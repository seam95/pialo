import React from 'react';
import { TooltipLabelWithShortcut } from '@/components/ui/action-toolbar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { formatShortcutForDisplay, getEffectiveShortcutCombo } from '@/lib/shortcuts';

import { Button } from '@/components/ui/button';
import { SortableTabsStrip } from '@/components/ui/sortable-tabs-strip';
import { lazyWithChunkRecovery } from '@/lib/chunkLoadRecovery';
import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';
import { runBackgroundNetworkTask } from '@/lib/background-network';
import { normalizePath } from '@/lib/pathNormalization';
import { sessionEvents } from '@/lib/sessionEvents';
import { useEffectiveGitDirectory, useGitStatus, useGitStore } from '@/stores/useGitStore';
import { useSessionUIStore } from '@/sync/session-ui-store';

const GitView = lazyWithChunkRecovery(() => import('@/components/views/GitView').then((m) => ({ default: m.GitView })));
import { isContextPanelSummaryTab, parseBtwTabDedupeKey, filterContextPanelTabsForOwner } from '@/stores/ui/contextTabs';
import { BtwTabPromoteButton } from '@/components/chat/btw/BtwTabPromoteButton';
import { getModeLabel } from './contextPanelTabLabels';
import { SubagentsPanel } from '@/components/chat/subagents/SubagentsPanel';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { useContextPanelSessionScope } from '@/hooks/useContextPanelSession';
import { resolveVisibleZoneActiveTab } from '@/stores/ui/contextPanelSession';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { clampContextEditorTreeWidth, useUIStore, type ContextPanelMode } from '@/stores/useUIStore';
import { ContextPanelContent } from './ContextSidebarTab';
import { ContextPanelEmptyLauncher } from './ContextPanelEmptyLauncher';
import { ContextPanelToolPicker } from './ContextPanelToolPicker';
import { FILE_SURFACE_STRIP_ID, parseTerminalStripId, useContextZoneTabs } from './useContextZoneTabs';
import { TerminalTabRenameDialog } from '@/components/terminal/TerminalTabRenameDialog';
import { Icon } from "@/components/icon/Icon";
import { beginLayoutAnimation, cancelWhenLayoutSettled, holdLayoutAnimation, LAYOUT_ANIMATION_EASING, runWhenLayoutSettled } from '@/lib/layoutAnimation';
import { useLayoutAnimationMs } from '@/hooks/useLayoutAnimationMs';
import { WORK_STATUS_COLUMN_WIDTH } from '@/components/chat/work-status/useWorkStatusVisibility';
import { setWorkStatusHost, useRightSlotStore } from './rightSlot';
import { sidebarPendingWidth } from './sidebarPendingWidth';
import { CLOSED_ZONE_VIEW, CONTEXT_ZONE_DEFAULT_WIDTH, getZoneView, isZoneShown, sideZoneWidth, type ContextZone } from '@/lib/workspace/zones';
import { registerCloseTabTarget } from '@/lib/closeTabTarget';
import { useClosingZoneTab } from './useClosingZoneTab';
import { beginZoneDrag, cancelZoneDrag, finishZoneDrag, updateZoneDrag } from './zoneDrag';
import { setZoneBody, setZoneHeaderSlot } from './zoneHosts';
import { useOpenUntilSettled, useOpenWhenSettled } from './useOpenUntilSettled';
import { isZoneExposed } from './zoneInteractiveContext';
import { DockedPanelSurfaceContext } from '@/hooks/usePageColors';

const CONTEXT_PANEL_MIN_WIDTH = 320;
const CONTEXT_CHAT_MIN_WIDTH = 320;

const normalizeDirectoryKey = (value: string): string => {
  if (!value) return '';

  const raw = value.replace(/\\/g, '/');
  const hadUncPrefix = raw.startsWith('//');
  let normalized = raw.replace(/\/+$/g, '');
  normalized = normalized.replace(/\/+/g, '/');

  if (hadUncPrefix && !normalized.startsWith('//')) {
    normalized = `/${normalized}`;
  }

  if (normalized === '') {
    return raw.startsWith('/') ? '/' : '';
  }

  return normalized;
};

const clampWidth = (width: number, maxWidth: number): number => {
  if (!Number.isFinite(width)) {
    return CONTEXT_ZONE_DEFAULT_WIDTH;
  }

  return Math.min(maxWidth, Math.max(CONTEXT_PANEL_MIN_WIDTH, Math.round(width)));
};

const maxPanelWidth = (availableWidth: number | null): number => {
  if (availableWidth === null) return Number.POSITIVE_INFINITY;
  return Math.max(CONTEXT_PANEL_MIN_WIDTH, availableWidth - CONTEXT_CHAT_MIN_WIDTH);
};

const HEADER_DRAG_DISTANCE_PX = 8;
const HEADER_DRAG_EXCLUDED = 'button, a, input, textarea, select, label, [role="button"], [role="tab"], [role="combobox"], [role="switch"], [role="slider"], [data-sortable-tab-id], [contenteditable="true"]';

const isRemountedSurface = (mode: ContextPanelMode): boolean => (
  mode === 'context' || mode === 'git'
);

const CONTEXT_PANEL_DEFAULT_HEIGHT = 320;
const CONTEXT_PANEL_MIN_HEIGHT = 160;
const CONTEXT_CHAT_MIN_HEIGHT = 200;

const ZONE_GEOMETRY = {
  right: {
    axis: 'x',
    gutter: 'mb-2 ms-2 me-1.5',
    gutterSize: '0.875rem',
    handle: 'absolute bottom-2 inset-s-1 top-0 z-50 w-2 cursor-col-resize',
    sizeVariable: '--tr-context-panel-width',
  },
  left: {
    axis: 'x',
    gutter: 'mb-2 ms-1.5 me-2',
    gutterSize: '0.875rem',
    handle: 'absolute bottom-2 inset-e-1 top-0 z-50 w-2 cursor-col-resize',
    sizeVariable: '--tr-context-panel-width',
  },
  bottom: {
    axis: 'y',
    gutter: 'mb-2 mt-2',
    gutterSize: '1rem',
    handle: 'absolute inset-x-0 top-1 z-50 h-2 cursor-row-resize',
    sizeVariable: '--tr-context-panel-height',
  },
} as const;

const clampHeight = (height: number, maxHeight: number): number => {
  if (!Number.isFinite(height)) {
    return CONTEXT_PANEL_DEFAULT_HEIGHT;
  }

  return Math.min(maxHeight, Math.max(CONTEXT_PANEL_MIN_HEIGHT, Math.round(height)));
};

const maxPanelHeight = (availableHeight: number | null): number => {
  if (availableHeight === null) return Number.POSITIVE_INFINITY;
  return Math.max(CONTEXT_PANEL_MIN_HEIGHT, availableHeight - CONTEXT_CHAT_MIN_HEIGHT);
};

export const ContextPanel: React.FC<{ zone?: ContextZone }> = ({ zone = 'right' }) => {
  const geometry = ZONE_GEOMETRY[zone];
  const layoutAnimationMs = useLayoutAnimationMs();
  const isVertical = geometry.axis === 'y';
  const { t, direction } = useI18n();
  const { git } = useRuntimeAPIs();
  const isRtl = direction === 'rtl';
  const effectiveDirectory = useEffectiveDirectory() ?? '';
  const directoryKey = React.useMemo(() => normalizeDirectoryKey(effectiveDirectory), [effectiveDirectory]);
  const { ownerKey, ownerSessionId } = useContextPanelSessionScope();

  const panelState = useUIStore((state) => (directoryKey ? state.contextPanelByDirectory[directoryKey] : undefined));
  const emptyOpen = useUIStore((state) => Boolean(directoryKey && state.emptyContextZones[directoryKey]?.[zone]));
  const placement = useUIStore((state) => state.contextSurfaceZones);
  const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
  const closeContextZone = useUIStore((state) => state.closeContextZone);
  const moveContextSurfaceToZone = useUIStore((state) => state.moveContextSurfaceToZone);
  const pinContextPanelTab = useUIStore((state) => state.pinContextPanelTab);
  const toggleContextPanelExpanded = useUIStore((state) => state.toggleContextPanelExpanded);
  const setContextZoneSize = useUIStore((state) => state.setContextZoneSize);
  const setContextZoneExpandedChatSize = useUIStore((state) => state.setContextZoneExpandedChatSize);
  const contextEditorTreeVisible = useUIStore((state) => state.contextEditorTreeVisible);
  const contextEditorTreeWidth = useUIStore((state) => state.contextEditorTreeWidth);
  const setContextEditorTreeWidth = useUIStore((state) => state.setContextEditorTreeWidth);
  const toggleContextEditorTree = useUIStore((state) => state.toggleContextEditorTree);
  const contextEditorVisible = useUIStore((state) => state.contextEditorVisible);
  const toggleContextEditor = useUIStore((state) => state.toggleContextEditor);
  const registerHeaderSlot = React.useCallback((element: HTMLDivElement | null) => {
    setZoneHeaderSlot(zone, element);
  }, [zone]);
  const registerBody = React.useCallback((element: HTMLDivElement | null) => {
    setZoneBody(zone, element);
  }, [zone]);

  const gitRoot = effectiveDirectory || null;
  const gitDirectory = useEffectiveGitDirectory(gitRoot);
  const gitStatus = useGitStatus(gitDirectory);
  const ensureGitStatus = useGitStore((state) => state.ensureStatus);
  const fetchGitStatus = useGitStore((state) => state.fetchStatus);
  React.useEffect(() => {
    if (zone !== 'right' || !git || !gitRoot || !gitDirectory || gitDirectory === gitRoot) return;
    void runBackgroundNetworkTask(() => ensureGitStatus(gitDirectory, git));
    const root = normalizePath(gitRoot);
    const repository = normalizePath(gitDirectory);
    return sessionEvents.onGitRefreshHint((hint) => {
      const hinted = normalizePath(hint.directory);
      if (hinted !== root && hinted !== repository) return;
      void runBackgroundNetworkTask(() => fetchGitStatus(gitDirectory, git, { silent: true }));
    });
  }, [ensureGitStatus, fetchGitStatus, git, gitDirectory, gitRoot, zone]);
  const changedFilesCount = gitStatus?.files.length ?? 0;
  const sessionId = useSessionUIStore((state) => state.currentSessionId ?? null);

  const tabs = React.useMemo(() => panelState?.tabs ?? [], [panelState?.tabs]);
  const visibleTabs = React.useMemo(
    () => filterContextPanelTabsForOwner(tabs, ownerSessionId, ownerKey),
    [ownerKey, ownerSessionId, tabs],
  );
  const storedActiveTab = panelState ? resolveVisibleZoneActiveTab(panelState, placement, zone, ownerSessionId, ownerKey) : null;
  const zoneView = panelState ? getZoneView(panelState, zone) : CLOSED_ZONE_VIEW;
  const workStatusReserved = useRightSlotStore((state) => state.workStatusReserved);
  const workStatusBesidePanel = useRightSlotStore((state) => state.workStatusBesidePanel);
  const chatCovered = useRightSlotStore((state) => state.chatCovered);
  const coveredByPage = zone === 'bottom' && chatCovered;
  const isOpen = Boolean(((zoneView.isOpen && storedActiveTab) || (emptyOpen && !storedActiveTab))) && !coveredByPage;
  const activeTab = useClosingZoneTab(storedActiveTab, isOpen);
  const hasOpenEditorFile = React.useMemo(
    () => visibleTabs.some((tab) => tab.mode === 'file' && tab.targetPath),
    [visibleTabs],
  );
  const showsEditor = hasOpenEditorFile && (contextEditorVisible || !contextEditorTreeVisible);
  const isTreeOnly = !isVertical && activeTab?.mode === 'file' && !showsEditor;
  const isExpanded = Boolean(isOpen && zoneView.expanded && !isTreeOnly);
  const manualSize = useUIStore((state) => state.contextZoneSizes[zone]);
  const desiredSize = isTreeOnly
    ? contextEditorTreeWidth
    : isVertical
      ? clampHeight(manualSize ?? CONTEXT_PANEL_DEFAULT_HEIGHT, Number.POSITIVE_INFINITY)
      : clampWidth(manualSize ?? CONTEXT_ZONE_DEFAULT_WIDTH, Number.POSITIVE_INFINITY);
  const clampSize = React.useCallback((next: number, available: number | null) => (
    isVertical ? clampHeight(next, maxPanelHeight(available)) : clampWidth(next, maxPanelWidth(available))
  ), [isVertical]);
  const chatMinimum = isVertical ? CONTEXT_CHAT_MIN_HEIGHT : CONTEXT_CHAT_MIN_WIDTH;
  const sidebarWidth = useUIStore((state) => (isVertical ? 0 : state.sidebarWidth));
  const expandedChatManual = useUIStore((state) => state.contextZoneExpandedChatSizes[zone]);
  const expandedChatSize = Math.max(
    chatMinimum,
    expandedChatManual ?? (isVertical ? CONTEXT_CHAT_MIN_HEIGHT : sidebarWidth),
  );

  const otherSide = zone === 'right' ? 'left' : zone === 'left' ? 'right' : null;
  const otherSideWidth = useUIStore((state) => {
    if (!otherSide || !directoryKey) return 0;
    const panel = state.contextPanelByDirectory[directoryKey];
    const tab = panel ? resolveVisibleZoneActiveTab(panel, state.contextSurfaceZones, otherSide, ownerSessionId, ownerKey) : null;
    const view = panel ? getZoneView(panel, otherSide) : null;
    if (panel && tab && view?.isOpen) return sideZoneWidth(panel, tab, otherSide, state);
    return !tab && Boolean(state.emptyContextZones[directoryKey]?.[otherSide])
      ? (state.contextZoneSizes[otherSide] ?? CONTEXT_ZONE_DEFAULT_WIDTH)
      : 0;
  });
  const otherSideReserved = otherSide === 'right' && workStatusReserved && !chatCovered && otherSideWidth === 0
    ? WORK_STATUS_COLUMN_WIDTH
    : otherSideWidth;
  const workStatusColumn = zone === 'right' && workStatusReserved && !chatCovered;
  const cardBesidePanel = workStatusColumn && workStatusBesidePanel && !isExpanded;
  const [measuredArea, setMeasuredArea] = React.useState<number | null>(null);
  const measuredAreaSizeRef = React.useRef<number | null>(null);
  const otherSideRef = React.useRef(otherSideReserved);
  otherSideRef.current = otherSideReserved;
  const isOpenRef = React.useRef(isOpen);
  isOpenRef.current = isOpen;
  const areaDecidesRef = React.useRef<(measured: number) => boolean>(() => false);
  areaDecidesRef.current = (measured) => isExpanded || (!isTreeOnly && measured - otherSideRef.current - chatMinimum < desiredSize);
  const applyAreaSize = React.useCallback(() => {
    let measured = measuredAreaSizeRef.current;
    if (measured !== null && !isVertical && isOpenRef.current) measured += sidebarPendingWidth();
    setMeasuredArea(measured !== null && areaDecidesRef.current(measured) ? measured : null);
  }, [isVertical]);
  const areaSize = measuredArea !== null ? measuredArea - otherSideReserved : null;
  const size = isTreeOnly
    ? desiredSize
    : isExpanded && areaSize !== null
      ? (isVertical ? Math.max(CONTEXT_PANEL_MIN_HEIGHT, areaSize - expandedChatSize) : Math.max(CONTEXT_PANEL_MIN_WIDTH, areaSize - expandedChatSize))
      : clampSize(desiredSize, areaSize);

  const [isResizing, setIsResizing] = React.useState(false);
  const startPointerRef = React.useRef(0);
  const startSizeRef = React.useRef(size);
  const resizingSizeRef = React.useRef<number | null>(null);
  const activeResizePointerIDRef = React.useRef<number | null>(null);
  const panelRef = React.useRef<HTMLElement | null>(null);
  const focusSinkRef = React.useRef<HTMLDivElement | null>(null);
  const wasOpenRef = React.useRef(false);

  React.useLayoutEffect(() => {
    const parent = isVertical
      ? panelRef.current?.parentElement
      : panelRef.current?.closest<HTMLElement>('[data-workspace-row]');
    if (!parent || typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver((entries) => {
      const rect = entries[entries.length - 1]?.contentRect;
      const measured = isVertical ? rect?.height : rect?.width;
      measuredAreaSizeRef.current = measured ? Math.round(measured) : null;
      runWhenLayoutSettled(applyAreaSize);
    });
    observer.observe(parent);
    measuredAreaSizeRef.current = (isVertical ? parent.clientHeight : parent.clientWidth) || null;
    applyAreaSize();

    return () => {
      observer.disconnect();
      cancelWhenLayoutSettled(applyAreaSize);
    };
  }, [applyAreaSize, isVertical]);

  const sidebarMovesZone = !isVertical && isOpen && (isExpanded || measuredArea !== null);
  const sidebarOpen = useUIStore((state) => sidebarMovesZone && state.isSidebarOpen);
  React.useLayoutEffect(() => {
    applyAreaSize();
  }, [applyAreaSize, desiredSize, isExpanded, isOpen, otherSideReserved, sidebarOpen]);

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

  const resizeAvailableSizeRef = React.useRef<number | null>(null);
  const resizeFrameRef = React.useRef<number | null>(null);
  const releaseResizeHoldRef = React.useRef<(() => void) | null>(null);
  const dragShieldRef = React.useRef<HTMLDivElement | null>(null);
  const sizeFromDragRef = React.useRef(false);

  const cardRef = React.useRef<HTMLDivElement | null>(null);
  const besidePanelRef = React.useRef(false);
  const writeDragSize = React.useCallback((next: number) => {
    const panel = panelRef.current;
    const card = cardRef.current;
    if (!panel || !card) return;
    const property = isVertical ? 'height' : 'width';
    panel.style[property] = besidePanelRef.current ? `${next + WORK_STATUS_COLUMN_WIDTH}px` : `min(${next}px, 100%)`;
    card.style[property] = `calc(${next}px - ${geometry.gutterSize})`;
  }, [geometry.gutterSize, isVertical]);

  const applyResizeSize = React.useCallback(() => {
    resizeFrameRef.current = null;
    const next = resizingSizeRef.current;
    if (next !== null) writeDragSize(next);
  }, [writeDragSize]);

  React.useEffect(() => () => {
    if (resizeFrameRef.current !== null) {
      cancelAnimationFrame(resizeFrameRef.current);
    }
    releaseResizeHoldRef.current?.();
    releaseResizeHoldRef.current = null;
    dragShieldRef.current?.remove();
    dragShieldRef.current = null;
  }, []);

  const clampSizeForDrag = React.useCallback((nextSize: number) => {
    const available = resizeAvailableSizeRef.current;
    const clamped = isTreeOnly ? clampContextEditorTreeWidth(nextSize) : clampSize(nextSize, available);
    return available === null ? clamped : Math.min(clamped, Math.max(1, available));
  }, [clampSize, isTreeOnly]);

  const handleResizeStart = React.useCallback((event: React.PointerEvent) => {
    if (!isOpen || !directoryKey) {
      return;
    }

    activeResizePointerIDRef.current = event.pointerId;
    setIsResizing(true);
    startPointerRef.current = isVertical ? event.clientY : event.clientX;
    startSizeRef.current = size;
    resizingSizeRef.current = size;
    const available = isVertical
      ? panelRef.current?.parentElement?.clientHeight
      : (panelRef.current?.closest<HTMLElement>('[data-workspace-row]')?.clientWidth ?? 0) - otherSideRef.current
        - (cardBesidePanel ? WORK_STATUS_COLUMN_WIDTH : 0);
    resizeAvailableSizeRef.current = available && available > 0 ? available : null;
    dragShieldRef.current?.remove();
    const shield = document.createElement('div');
    shield.style.cssText = `position:fixed;inset:0;z-index:2147483647;cursor:${isVertical ? 'row-resize' : 'col-resize'}`;
    document.body.appendChild(shield);
    dragShieldRef.current = shield;
    releaseResizeHoldRef.current?.();
    releaseResizeHoldRef.current = holdLayoutAnimation(isVertical ? 'height' : 'width');
    event.preventDefault();
  }, [cardBesidePanel, directoryKey, isOpen, isVertical, size]);

  const finishResize = React.useCallback(() => {
    const finalSize = clampSizeForDrag(resizingSizeRef.current ?? size);
    const available = resizeAvailableSizeRef.current;
    if (resizeFrameRef.current !== null) {
      cancelAnimationFrame(resizeFrameRef.current);
      resizeFrameRef.current = null;
    }
    const panel = panelRef.current;
    const card = cardRef.current;
    if (panel && card) {
      const property = isVertical ? 'height' : 'width';
      panel.style.setProperty(geometry.sizeVariable, `${finalSize}px`);
      panel.style[property] = slotSizeRef.current;
      card.style[property] = cardSizeRef.current;
    }
    resizingSizeRef.current = null;
    resizeAvailableSizeRef.current = null;
    sizeFromDragRef.current = true;
    dragShieldRef.current?.remove();
    dragShieldRef.current = null;
    if (isTreeOnly) {
      setContextEditorTreeWidth(finalSize);
    } else if (isExpanded) {
      if (available !== null) setContextZoneExpandedChatSize(zone, available - finalSize);
    } else {
      setContextZoneSize(zone, finalSize);
    }
    setIsResizing(false);
    activeResizePointerIDRef.current = null;
    releaseResizeHoldRef.current?.();
    releaseResizeHoldRef.current = null;
  }, [clampSizeForDrag, geometry.sizeVariable, isExpanded, isTreeOnly, isVertical, setContextEditorTreeWidth, setContextZoneExpandedChatSize, setContextZoneSize, size, zone]);

  React.useEffect(() => {
    if (!isResizing) {
      return;
    }

    const handleMove = (event: PointerEvent) => {
      if (activeResizePointerIDRef.current !== event.pointerId) {
        return;
      }
      const pointer = isVertical ? event.clientY : event.clientX;
      const towardChat = zone === 'left' ? pointer - startPointerRef.current : startPointerRef.current - pointer;
      const delta = !isVertical && isRtl ? -towardChat : towardChat;
      const nextSize = clampSizeForDrag(startSizeRef.current + delta);
      if (resizingSizeRef.current === nextSize) {
        return;
      }
      resizingSizeRef.current = nextSize;
      if (resizeFrameRef.current === null) {
        resizeFrameRef.current = requestAnimationFrame(applyResizeSize);
      }
    };

    const handleUp = (event: PointerEvent) => {
      if (activeResizePointerIDRef.current !== event.pointerId) {
        return;
      }
      finishResize();
    };

    const handleWindowBlur = () => {
      finishResize();
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [applyResizeSize, clampSizeForDrag, finishResize, isResizing, isRtl, isVertical, zone]);

  React.useEffect(() => {
    if (!isResizing) {
      resizingSizeRef.current = null;
      dragShieldRef.current?.remove();
      dragShieldRef.current = null;
    }
  }, [isResizing]);

  const handleClose = React.useCallback(() => {
    if (!directoryKey) {
      return;
    }
    closeContextZone(directoryKey, zone);
  }, [closeContextZone, directoryKey, zone]);

  const handleToggleExpanded = React.useCallback(() => {
    if (!directoryKey) {
      return;
    }
    toggleContextPanelExpanded(directoryKey, zone);
  }, [directoryKey, toggleContextPanelExpanded, zone]);

  const activeBtwParentSessionId = activeTab?.mode === 'chat' ? parseBtwTabDedupeKey(activeTab.dedupeKey) : null;
  const activeNonChatContent = activeTab?.mode === 'context'
    ? <ContextPanelContent />
    : activeTab?.mode === 'git'
      ? <React.Suspense fallback={null}><GitView isActive={isOpen} /></React.Suspense>
      : null;

  const isFileTabActive = activeTab?.mode === 'file';
  const {
    openModesInZone,
    terminalTabs,
    tabItems,
    activeStripId,
    renamingTerminalLabel,
    handleRenameTerminalTab,
    closeRenameTerminalDialog,
    closeTabsById,
    closeStripItems,
    renderTabContextMenu,
    handleTabDragOut,
    handleSelectStripTab,
    handleReorderStripTabs,
  } = useContextZoneTabs({
    zone,
    directoryKey,
    isOpen,
    isRtl,
    activeTab,
    visibleTabs,
    placement,
  });

  const editorClosesTab = isFileTabActive && Boolean(activeTab?.targetPath) && showsEditor;
  const terminalClosesTab = activeTab?.mode === 'terminal' && terminalTabs.length > 0;
  const shortcutClosableTabId = isOpen && activeTab && !isContextPanelSummaryTab(activeTab) && !editorClosesTab && !terminalClosesTab
    ? activeTab.id
    : null;
  React.useEffect(() => {
    if (!directoryKey || !shortcutClosableTabId) return;
    return registerCloseTabTarget(() => closeTabsById([shortcutClosableTabId]), panelRef);
  }, [closeTabsById, directoryKey, shortcutClosableTabId]);

  const [headerEl, setHeaderEl] = React.useState<HTMLElement | null>(null);
  const handleHeaderPointerDown = React.useCallback((event: PointerEvent) => {
    if (!activeTab || event.button !== 0 || event.pointerType === 'touch') return;
    if (event.target instanceof Element && event.target.closest(HEADER_DRAG_EXCLUDED)) return;
    const mode = activeTab.mode;
    const label = getModeLabel(mode, t);
    const start = { x: event.clientX, y: event.clientY };
    let dragging = false;
    const onMove = (moveEvent: PointerEvent) => {
      const point = { x: moveEvent.clientX, y: moveEvent.clientY };
      if (!dragging) {
        if (Math.hypot(point.x - start.x, point.y - start.y) < HEADER_DRAG_DISTANCE_PX) return;
        dragging = beginZoneDrag({ mode, label, from: zone });
        if (!dragging) return;
      }
      updateZoneDrag(point);
    };
    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('blur', onCancel);
    };
    const onUp = () => {
      stop();
      if (dragging) finishZoneDrag(directoryKey);
    };
    const onCancel = () => {
      stop();
      if (dragging) cancelZoneDrag();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', onCancel);
  }, [activeTab, directoryKey, t, zone]);
  React.useEffect(() => {
    if (!headerEl) return undefined;
    headerEl.addEventListener('pointerdown', handleHeaderPointerDown);
    return () => headerEl.removeEventListener('pointerdown', handleHeaderPointerDown);
  }, [handleHeaderPointerDown, headerEl]);

  const header = (
    <header
      ref={setHeaderEl}
      className="group/panel-header flex min-h-10 select-none items-stretch border-b border-edge-muted"
    >
      <div className="flex h-10 min-w-0 flex-1 items-stretch gap-0.5 pe-1">
        {tabItems.length > 0 ? (
          <SortableTabsStrip
            items={tabItems}
            activeId={activeStripId}
            onSelect={handleSelectStripTab}
            onClose={(stripId) => closeStripItems([stripId])}
            onReorder={handleReorderStripTabs}
            onDoubleClickTab={(stripId) => {
              if (directoryKey && stripId !== FILE_SURFACE_STRIP_ID && !parseTerminalStripId(stripId)) {
                pinContextPanelTab(directoryKey, stripId);
              }
            }}
            layoutMode="scrollable"
            scrollWithWheel
            variant="default"
            tabContextMenu={renderTabContextMenu}
            onTabDragOut={handleTabDragOut}
            className="flex-initial"
          />
        ) : (
          <div className="flex min-w-0 flex-1 items-center px-3">
            <span className="truncate typography-ui-label text-muted-foreground">
              {t('contextPanel.empty.title')}
            </span>
          </div>
        )}
        <div className="flex shrink-0 items-center">
          <ContextPanelToolPicker
            zone={zone}
            directoryKey={directoryKey}
            openModesInZone={openModesInZone}
            changedFilesCount={changedFilesCount}
            hasSession={Boolean(sessionId)}
          />
        </div>
      </div>
      <div className="flex h-10 shrink-0 items-center gap-1 self-start px-1.5">
        <div ref={registerHeaderSlot} className="flex shrink-0 items-center gap-1 empty:hidden" />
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
        {activeTab ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-context-zone-move={zone === 'bottom' ? 'right' : 'bottom'}
                onClick={() => moveContextSurfaceToZone(activeTab.mode, zone === 'bottom' ? 'right' : 'bottom')}
                className="h-7 w-7 p-0"
                aria-label={t(zone === 'bottom' ? 'contextPanel.zone.moveRight' : 'contextPanel.zone.moveBottom')}
              >
                <Icon name={zone === 'bottom' ? 'layout-right' : 'layout-bottom'} className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              {t(zone === 'bottom' ? 'contextPanel.zone.moveRight' : 'contextPanel.zone.moveBottom')}
            </TooltipContent>
          </Tooltip>
        ) : null}
        {!isTreeOnly && activeTab ? (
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
          <TooltipContent side="bottom" sideOffset={6}><TooltipLabelWithShortcut label={isExpanded ? t('contextPanel.actions.collapsePanel') : t('contextPanel.actions.expandPanel')} shortcut={formatShortcutForDisplay(getEffectiveShortcutCombo('toggle_context_panel_expanded', shortcutOverrides), '')} /></TooltipContent>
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

  const slotSize = !isOpen
    ? (workStatusColumn ? `${WORK_STATUS_COLUMN_WIDTH}px` : '0px')
    : cardBesidePanel
      ? `calc(var(${geometry.sizeVariable}) + ${WORK_STATUS_COLUMN_WIDTH}px)`
      : `min(var(${geometry.sizeVariable}), 100%)`;
  const panelOffset = cardBesidePanel ? `${WORK_STATUS_COLUMN_WIDTH}px` : '0px';
  besidePanelRef.current = cardBesidePanel;

  const emptyLeft = useUIStore((state) => {
    if (zone !== 'bottom' || !directoryKey) return false;
    const panel = state.contextPanelByDirectory[directoryKey];
    const hasTab = panel ? resolveVisibleZoneActiveTab(panel, state.contextSurfaceZones, 'left', ownerSessionId, ownerKey) !== null : false;
    return !hasTab && Boolean(state.emptyContextZones[directoryKey]?.left);
  });
  const emptyRight = useUIStore((state) => {
    if (zone !== 'bottom' || !directoryKey) return false;
    const panel = state.contextPanelByDirectory[directoryKey];
    const hasTab = panel ? resolveVisibleZoneActiveTab(panel, state.contextSurfaceZones, 'right', ownerSessionId, ownerKey) !== null : false;
    return !hasTab && Boolean(state.emptyContextZones[directoryKey]?.right);
  });
  const leftZoneShown = zone === 'bottom' && (isZoneShown(panelState, placement, 'left') || emptyLeft);
  const rightSlotFilled = zone === 'bottom' && ((workStatusReserved && !chatCovered) || isZoneShown(panelState, placement, 'right') || emptyRight);

  const animationKey = `${isOpen}|${isExpanded}|${workStatusColumn}|${isOpen && cardBesidePanel}|${isOpen ? desiredSize : ''}`;
  const animationKeyRef = React.useRef(animationKey);
  const coveredRef = React.useRef(chatCovered);
  const coverChanged = coveredRef.current !== chatCovered;
  React.useLayoutEffect(() => {
    coveredRef.current = chatCovered;
  }, [chatCovered]);
  React.useLayoutEffect(() => {
    if (animationKeyRef.current === animationKey) return;
    animationKeyRef.current = animationKey;
    const draggedSize = sizeFromDragRef.current;
    if (!coverChanged && !draggedSize) beginLayoutAnimation(layoutAnimationMs);
  }, [animationKey, coverChanged, layoutAnimationMs]);
  React.useLayoutEffect(() => {
    sizeFromDragRef.current = false;
  });

  const contentHidden = !isZoneExposed(isOpen, useOpenWhenSettled(isOpen), activeTab?.mode);
  const contentShown = useOpenUntilSettled(isOpen);
  const panelStyle: React.CSSProperties = {
    [geometry.sizeVariable]: `${size}px`,
    ...(isVertical
      ? { height: slotSize, maxHeight: '100%' }
      : { width: slotSize, maxWidth: '100%' }),
    transitionDuration: coverChanged || isResizing ? '0ms' : `${layoutAnimationMs}ms`,
    transitionTimingFunction: LAYOUT_ANIMATION_EASING,
  };

  const cardSize = `calc(var(${geometry.sizeVariable}) - ${geometry.gutterSize})`;
  const slotSizeRef = React.useRef(slotSize);
  slotSizeRef.current = slotSize;
  const cardSizeRef = React.useRef(cardSize);
  cardSizeRef.current = cardSize;

  return (
    <aside
      ref={panelRef}
      data-context-panel="true"
      data-context-zone={zone}
      data-right-slot={zone === 'right' ? '' : undefined}
      data-context-panel-open={isOpen ? 'true' : 'false'}
      data-zone-size={size}
      tabIndex={-1}
      className={cn(
        // external: https://developer.mozilla.org/en-US/docs/Web/CSS/overflow A hidden axis also makes clip on the other axis compute to hidden.
        'flex min-h-0 flex-col overflow-clip bg-background',
        'isolate',
        isVertical ? 'relative w-full flex-shrink-0' : 'relative h-full flex-shrink-0',
        isVertical ? 'transition-[height]' : 'transition-[width]',
        'motion-reduce:transition-none',
      )}
      style={panelStyle}
    >
      <div ref={focusSinkRef} tabIndex={-1} className="absolute size-0 overflow-hidden outline-none" />
      {zone === 'right' ? (
        <div ref={setWorkStatusHost} className={cn('absolute inset-y-0 z-0 flex', cardBesidePanel ? 'inset-s-0' : 'inset-e-0', chatCovered && 'invisible')} />
      ) : null}
      {isOpen && (
        <div
          className={geometry.handle}
          style={{ marginInlineStart: panelOffset }}
          onPointerDown={handleResizeStart}
          role="separator"
          aria-orientation={isVertical ? 'horizontal' : 'vertical'}
          aria-label={t('contextPanel.actions.resizePanelAria')}
        />
      )}
      <div
        ref={cardRef}
        data-zone-card=""
        className={cn(
          'relative z-10 flex min-h-0 shrink-0 flex-col motion-reduce:transition-none',
          geometry.gutter,
          zone === 'bottom' && (leftZoneShown ? 'ms-0' : 'ms-2'),
          zone === 'bottom' && (rightSlotFilled ? 'me-0' : 'me-1.5'),
          isVertical ? null : 'h-[calc(100%-0.5rem)]',
          'tr-panel-edge overflow-hidden rounded-[10px] bg-background',
          isVertical ? 'transition-[height,opacity]' : 'transition-[width,opacity,margin-inline-start]',
          !isOpen && 'opacity-0',
          contentHidden && 'pointer-events-none select-none'
        )}
        style={{
          ...(isVertical
            ? { height: cardSize, width: `calc(100% - ${(leftZoneShown ? 0 : 0.5) + (rightSlotFilled ? 0 : 0.375)}rem)` }
            : { width: cardSize }),
          ...(zone === 'right' ? { marginInlineStart: `calc(0.5rem + ${panelOffset})` } : null),
          transitionDuration: isResizing ? '0ms' : `${layoutAnimationMs}ms`,
          transitionTimingFunction: LAYOUT_ANIMATION_EASING,
        }}
        inert={contentHidden || undefined}
      >
      <DockedPanelSurfaceContext.Provider value>
      <TerminalTabRenameDialog
        currentLabel={renamingTerminalLabel}
        onRename={handleRenameTerminalTab}
        onClose={closeRenameTerminalDialog}
      />
      {header}
      <div ref={registerBody} className="relative min-h-0 flex-1 overflow-hidden">
        {!activeTab && isOpen ? (
          <ContextPanelEmptyLauncher zone={zone} directoryKey={directoryKey} hasSession={Boolean(sessionId)} />
        ) : activeTab && isContextPanelSummaryTab(activeTab) ? (contentShown ? <SubagentsPanel directory={effectiveDirectory || null} /> : null)
          : activeTab && isRemountedSurface(activeTab.mode) ? activeNonChatContent : null}
      </div>
      </DockedPanelSurfaceContext.Provider>
      </div>
    </aside>
  );
};
