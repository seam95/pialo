import { shownMobileWorkspaceTabs, storedMobileWorkspaceTabOrder } from '@/lib/mobileWorkspaceTabs';
import { getZoneView, withZoneView, zoneOfMode } from '@/lib/workspace/zones';
import { sanitizeWorkStatusItemOrder } from '@/components/chat/work-status/sections';
import { clampContextEditorTreeWidth } from './preferences';
import type { UIStoreSlice } from './types';
import { normalizeDirectoryPath, clampContextZoneSize } from './contextTabs';
import { touchContextPanelState, clampContextPanelRoots } from './contextPanelState';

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
  | 'toggleContextPanelExpanded'
  | 'setExpandedContextZone'
  | 'setContextZoneSize'
  | 'resetContextZoneSize'
  | 'setContextZoneExpandedChatSize'
  | 'moveContextSurfaceToZone'
  | 'setContextRailDock'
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
  | 'setToolsHomeSectionEnabled'
  | 'toggleToolsHomeGroupCollapsed'
> = (set, get) => ({
  toggleSidebar: () => {
    set((state) => ({ isSidebarOpen: !state.isSidebarOpen, sidebarFoldedForExpandedZone: false }));
  },

  setSidebarOpen: (open) => {
    set((state) => (
      state.isSidebarOpen === open && !state.sidebarFoldedForExpandedZone
        ? state
        : { isSidebarOpen: open, sidebarFoldedForExpandedZone: false }
    ));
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
      const prev = state.contextPanelByDirectory[normalizedDirectory];
      if (!prev || !getZoneView(prev, zone).isOpen) {
        return state;
      }

      const byDirectory = {
        ...state.contextPanelByDirectory,
        [normalizedDirectory]: withZoneView(touchContextPanelState(prev, state.contextSurfaceZones), zone, { isOpen: false }),
      };

      return {
        contextPanelByDirectory: clampContextPanelRoots(byDirectory, 20),
        expandedContextZone: state.expandedContextZone === zone ? null : state.expandedContextZone,
      };
    });
  },

  toggleContextPanelExpanded: (directory, zone = 'right') => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) {
      return;
    }

    set((state) => ({ expandedContextZone: state.expandedContextZone === zone ? null : zone }));
  },

  setExpandedContextZone: (zone) => {
    set((state) => (state.expandedContextZone === zone ? state : { expandedContextZone: zone }));
  },

  setContextZoneSize: (zone, size) => {
    set((state) => ({ contextZoneSizes: { ...state.contextZoneSizes, [zone]: clampContextZoneSize(zone, size) } }));
  },

  resetContextZoneSize: (zone) => {
    set((state) => {
      if (!(zone in state.contextZoneSizes)) return state;
      const next = { ...state.contextZoneSizes };
      delete next[zone];
      return { contextZoneSizes: next };
    });
  },

  setContextZoneExpandedChatSize: (zone, size) => {
    if (!Number.isFinite(size)) return;
    set((state) => ({ contextZoneExpandedChatSizes: { ...state.contextZoneExpandedChatSizes, [zone]: Math.max(0, Math.round(size)) } }));
  },

  moveContextSurfaceToZone: (mode, zone) => {
    if (zoneOfMode(mode) === zone) return;
  },

  setContextRailDock: () => undefined,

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
    set({ workStatusSectionOrder: sanitizeWorkStatusItemOrder(sectionIds), workStatusSectionOrderExplicit: true });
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

  setToolsHomeSectionEnabled: (section, enabled) => {
    set((state) => (
      state.toolsHomeSections[section] === enabled
        ? state
        : { toolsHomeSections: { ...state.toolsHomeSections, [section]: enabled } }
    ));
  },

  toggleToolsHomeGroupCollapsed: (group) => {
    set((state) => ({
      toolsHomeCollapsedGroups: {
        ...state.toolsHomeCollapsedGroups,
        [group]: !state.toolsHomeCollapsedGroups[group],
      },
    }));
  },
});
