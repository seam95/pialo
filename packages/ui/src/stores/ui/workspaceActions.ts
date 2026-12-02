import { shownMobileWorkspaceTabs, storedMobileWorkspaceTabOrder } from '@/lib/mobileWorkspaceTabs';
import {
  carrySurfaceToZone,
  CLOSED_ZONE_VIEW,
  CONTEXT_ZONES,
  getZoneView,
  resolveZoneActiveTabId,
  shownContextModes,
  withZoneView,
  zoneOfMode,
} from '@/lib/workspace/zones';
import type { ContextZonePlacement } from '@/lib/workspace/zones';
import { sanitizeWorkStatusSectionOrder } from '@/components/chat/work-status/sections';
import { clampContextEditorTreeWidth } from './preferences';
import type { ContextPanelDirectoryState, UIStoreSlice } from './types';
import { filterContextPanelTabsForOwner, normalizeDirectoryPath, clampContextZoneSize } from './contextTabs';
import { contextPanelOwnerSessionScope } from './contextPanelSession';
import { touchContextPanelState, clampContextPanelRoots, setEmptyContextZone } from './contextPanelState';

export const createWorkspaceActions: UIStoreSlice<
  | 'toggleSidebar'
  | 'setSidebarOpen'
  | 'setSidebarFoldedForExpandedZone'
  | 'setSidebarWidth'
  | 'setContextRailOrder'
  | 'toggleContextEditorTree'
  | 'toggleContextEditor'
  | 'setContextEditorTreeWidth'
  | 'closeContextPanel'
  | 'closeContextZone'
  | 'toggleContextZone'
  | 'toggleContextPanelExpanded'
  | 'setContextZoneSize'
  | 'setContextZoneExpandedChatSize'
  | 'moveContextSurfaceToZone'
  | 'setWorkStatusSectionExpanded'
  | 'setMessageQueueExpanded'
  | 'setWorkStatusScrollTop'
  | 'setWorkStatusPanelEnabled'
  | 'setWorkStatusPanelVisible'
  | 'setWorkStatusPanelFits'
  | 'setWorkStatusOverlayOpen'
  | 'setWorkStatusSectionVisible'
  | 'setWorkStatusHiddenSections'
  | 'setMobileWorkStatusSectionVisible'
  | 'setMobileWorkStatusHiddenSections'
  | 'setWorkStatusSectionOrder'
  | 'setContextRailSurfaceVisible'
  | 'setContextRailHiddenSurfaces'
  | 'setMobileWorkspaceTabOrder'
  | 'setMobileWorkspaceTabVisible'
> = (set, get) => ({
  toggleSidebar: () => {
    set((state) => ({ isSidebarOpen: !state.isSidebarOpen }));
  },

  setSidebarOpen: (open) => {
    set((state) => state.isSidebarOpen === open ? state : { isSidebarOpen: open });
  },

  setSidebarFoldedForExpandedZone: (folded) => {
    set((state) => state.sidebarFoldedForExpandedZone === folded ? state : { sidebarFoldedForExpandedZone: folded });
  },

  setSidebarWidth: (width) => {
    set({ sidebarWidth: width });
  },

  setContextRailOrder: (order) => {
    const sanitized = Array.isArray(order)
      ? order.filter((id, index) => typeof id === 'string' && id.trim() !== '' && order.indexOf(id) === index)
      : [];
    set({ contextRailOrder: sanitized });
  },

  toggleContextEditorTree: () => {
    set((state) => (state.contextEditorTreeVisible && !state.contextEditorVisible
      ? { contextEditorTreeVisible: false, contextEditorVisible: true }
      : { contextEditorTreeVisible: !state.contextEditorTreeVisible }));
  },

  toggleContextEditor: () => {
    set((state) => (state.contextEditorVisible && !state.contextEditorTreeVisible
      ? { contextEditorVisible: false, contextEditorTreeVisible: true }
      : { contextEditorVisible: !state.contextEditorVisible }));
  },

  setContextEditorTreeWidth: (width) => {
    if (!Number.isFinite(width)) {
      return;
    }
    set({ contextEditorTreeWidth: clampContextEditorTreeWidth(width) });
  },

  closeContextPanel: (directory) => {
    get().closeContextZone(directory, 'right');
  },

  closeContextZone: (directory, zone) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) {
      return;
    }

    set((state) => {
      const emptyContextZones = setEmptyContextZone(state.emptyContextZones, normalizedDirectory, zone, false);
      const prev = state.contextPanelByDirectory[normalizedDirectory];
      if ((!prev || !getZoneView(prev, zone).isOpen) && emptyContextZones === state.emptyContextZones) {
        return state;
      }

      if (!prev || !getZoneView(prev, zone).isOpen) {
        return { emptyContextZones };
      }

      const byDirectory = {
        ...state.contextPanelByDirectory,
        [normalizedDirectory]: withZoneView(touchContextPanelState(prev, state.contextSurfaceZones), zone, { isOpen: false }),
      };

      return {
        emptyContextZones,
        contextPanelByDirectory: clampContextPanelRoots(byDirectory, 20),
      };
    });
  },

  toggleContextZone: (directory, zone) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) {
      return;
    }

    const state = get();
    const placement = state.contextSurfaceZones;
    const panelState = state.contextPanelByDirectory[normalizedDirectory];
    const ownerScope = contextPanelOwnerSessionScope();
    const visibleTabs = filterContextPanelTabsForOwner(
      panelState?.tabs ?? [],
      ownerScope.ownerSessionId,
      ownerScope.ownerKey,
    );
    const zoneTabs = visibleTabs.filter((tab) => zoneOfMode(placement, tab.mode) === zone);
    const zoneView = panelState ? getZoneView(panelState, zone) : CLOSED_ZONE_VIEW;
    const currentlyOpen = Boolean(
      (zoneView.isOpen && zoneTabs.length > 0)
      || (zoneTabs.length === 0 && state.emptyContextZones[normalizedDirectory]?.[zone]),
    );

    if (currentlyOpen) {
      state.closeContextZone(normalizedDirectory, zone);
      return;
    }

    if (zoneTabs.length > 0) {
      const targetId = resolveZoneActiveTabId(zoneTabs, placement, zone, zoneView.activeTabId);
      if (targetId) {
        state.setActiveContextPanelTab(normalizedDirectory, targetId);
        return;
      }
    }

    if (zone === 'bottom') {
      const shownElsewhere = shownContextModes(
        panelState ? { ...panelState, tabs: visibleTabs } : undefined,
        placement,
      ).has('terminal') && zoneOfMode(placement, 'terminal') !== 'bottom';
      if (!shownElsewhere) {
        state.openToolInZone(normalizedDirectory, 'terminal', 'bottom');
        return;
      }
    }

    set((current) => ({
      emptyContextZones: setEmptyContextZone(current.emptyContextZones, normalizedDirectory, zone, true),
    }));
  },

  toggleContextPanelExpanded: (directory, zone = 'right') => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) {
      return;
    }

    set((state) => {
      const prev = state.contextPanelByDirectory[normalizedDirectory];
      const current = touchContextPanelState(prev, state.contextSurfaceZones);
      const expanded = !getZoneView(current, zone).expanded;
      let next = current;
      for (const other of CONTEXT_ZONES) {
        next = withZoneView(next, other, { expanded: other === zone ? expanded : false });
      }
      const byDirectory = {
        ...state.contextPanelByDirectory,
        [normalizedDirectory]: next,
      };

      return { contextPanelByDirectory: clampContextPanelRoots(byDirectory, 20) };
    });
  },

  setContextZoneSize: (zone, size) => {
    set((state) => ({ contextZoneSizes: { ...state.contextZoneSizes, [zone]: clampContextZoneSize(zone, size) } }));
  },

  setContextZoneExpandedChatSize: (zone, size) => {
    if (!Number.isFinite(size)) return;
    set((state) => ({ contextZoneExpandedChatSizes: { ...state.contextZoneExpandedChatSizes, [zone]: Math.max(0, Math.round(size)) } }));
  },

  moveContextSurfaceToZone: (mode, zone) => {
    set((state) => {
      const from = zoneOfMode(state.contextSurfaceZones, mode);
      if (from === zone) {
        return state;
      }

      const placement: ContextZonePlacement = { ...state.contextSurfaceZones };
      if (zone === 'right') {
        delete placement[mode];
      } else {
        placement[mode] = zone;
      }

      let emptyContextZones = state.emptyContextZones;
      const byDirectory: Record<string, ContextPanelDirectoryState> = {};
      for (const [directory, panel] of Object.entries(state.contextPanelByDirectory)) {
        const carried = carrySurfaceToZone(panel, mode, from, zone, placement);
        byDirectory[directory] = carried;
        if (getZoneView(carried, zone).isOpen) {
          emptyContextZones = setEmptyContextZone(emptyContextZones, directory, zone, false);
        }
      }

      return {
        contextSurfaceZones: placement,
        contextPanelByDirectory: byDirectory,
        emptyContextZones,
      };
    });
  },

  setWorkStatusSectionExpanded: (sectionId, expanded) => {
    set((state) => (
      state.workStatusExpandedSections[sectionId] === expanded
        ? state
        : {
          workStatusExpandedSections: {
            ...state.workStatusExpandedSections,
            [sectionId]: expanded,
          },
        }
    ));
  },

  setMessageQueueExpanded: (expanded) => {
    set((state) => (state.messageQueueExpanded === expanded ? state : { messageQueueExpanded: expanded }));
  },

  setWorkStatusScrollTop: (scrollTop) => {
    set({ workStatusScrollTop: Math.max(0, scrollTop) });
  },

  setWorkStatusPanelEnabled: (enabled) => {
    set({ workStatusPanelEnabled: enabled });
  },

  setWorkStatusPanelVisible: (visible) => {
    set((state) => (state.workStatusPanelVisible === visible ? state : { workStatusPanelVisible: visible }));
  },

  setWorkStatusPanelFits: (fits) => {
    set((state) => {
      if (state.workStatusPanelFits === fits) return state;
      return fits
        ? { workStatusPanelFits: true, workStatusOverlayOpen: false }
        : { workStatusPanelFits: false };
    });
  },

  setWorkStatusOverlayOpen: (open) => {
    set((state) => (state.workStatusOverlayOpen === open ? state : { workStatusOverlayOpen: open }));
  },

  setWorkStatusSectionVisible: (sectionId, visible) => {
    set((state) => {
      const hidden = state.workStatusHiddenSections;
      const isHidden = hidden.includes(sectionId);
      if (visible === !isHidden) return state;
      return {
        workStatusHiddenSectionsExplicit: true,
        workStatusHiddenSections: visible
          ? hidden.filter((entry) => entry !== sectionId)
          : [...hidden, sectionId],
      };
    });
  },

  setWorkStatusHiddenSections: (sectionIds) => {
    set({ workStatusHiddenSections: [...new Set(sectionIds)], workStatusHiddenSectionsExplicit: true });
  },

  setMobileWorkStatusSectionVisible: (sectionId, visible) => {
    set((state) => {
      const hidden = state.mobileWorkStatusHiddenSections;
      if (visible === !hidden.includes(sectionId)) return state;
      return {
        mobileWorkStatusHiddenSections: visible
          ? hidden.filter((entry) => entry !== sectionId)
          : [...hidden, sectionId],
      };
    });
  },

  setMobileWorkStatusHiddenSections: (sectionIds) => {
    set({ mobileWorkStatusHiddenSections: [...new Set(sectionIds)] });
  },

  setWorkStatusSectionOrder: (sectionIds) => {
    set({ workStatusSectionOrder: sanitizeWorkStatusSectionOrder(sectionIds), workStatusSectionOrderExplicit: true });
  },

  setContextRailSurfaceVisible: (surfaceId, visible) => {
    set((state) => {
      const hidden = state.contextRailHiddenSurfaces;
      const isHidden = hidden.includes(surfaceId);
      if (visible === !isHidden) return state;
      return {
        contextRailHiddenSurfaces: visible
          ? hidden.filter((entry) => entry !== surfaceId)
          : [...hidden, surfaceId],
      };
    });
  },

  setContextRailHiddenSurfaces: (surfaceIds) => {
    set({ contextRailHiddenSurfaces: [...new Set(surfaceIds)] });
  },

  setMobileWorkspaceTabOrder: (order) => {
    set((state) => ({ mobileWorkspaceTabOrder: storedMobileWorkspaceTabOrder(order, state.mobileWorkspaceTabOrder) }));
  },

  setMobileWorkspaceTabVisible: (tab, visible) => {
    set((state) => {
      const hidden = state.mobileWorkspaceHiddenTabs;
      if (visible) {
        return hidden.includes(tab) ? { mobileWorkspaceHiddenTabs: hidden.filter((entry) => entry !== tab) } : state;
      }
      if (hidden.includes(tab)) return state;
      const shown = shownMobileWorkspaceTabs(state.mobileWorkspaceTabOrder, hidden);
      if (shown.length <= 1) return state;
      return { mobileWorkspaceHiddenTabs: [...hidden, tab] };
    });
  },
});
