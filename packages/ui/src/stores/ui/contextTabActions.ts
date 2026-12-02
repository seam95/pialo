import { directoryMayHaveActiveProjectAction, useTerminalStore } from '@/stores/useTerminalStore';
import { useFilesViewTabsStore } from '../useFilesViewTabsStore';
import { getZoneView, resolveZoneActiveTabId, withZoneView, zoneOfMode } from '@/lib/workspace/zones';
import type { ContextPanelTab, UIStore, UIStoreSlice } from './types';
import {
  rememberContextPanelOwnerView,
  restoreContextPanelOwnerView,
  contextPanelSessionTabs,
} from './contextPanelSession';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { ensureSubagentsSummaryTab } from './contextPanelState';
import {
  buildBtwTabDedupeKey,
  buildContextPanelOwnerKey,
  contextTabKeyOwnerSessionId,
  filterContextPanelTabsForOwner,
} from './contextTabs';
import { contextPanelOwnerSessionScope } from './contextPanelSession';
import {
  pickContextPanelChatTab,
  pickContextPanelSubagentsTab,
} from '@/stores/ui/contextPanelSession';
import { useBtwStore } from '@/stores/useBtwStore';
import {
  normalizeDirectoryPath,
  normalizeContextTargetPath,
  normalizeContextTargetDirectory,
  contextPanelModeKeepsTargetDirectory,
  normalizePendingDiffScope } from './contextTabs';
import {
  touchContextPanelState,
  upsertContextPanelTab,
  closeContextPanelTabs,
  reorderContextPanelTabs,
  setContextPanelTabTargetPath,
  moveContextPanelFileTabs,
  clampContextPanelRoots,
  setEmptyContextZone,
} from './contextPanelState';

const openFileTab = (state: UIStore, directory: string, filePath: string, preview: boolean) => {
  const tabs = state.contextPanelByDirectory[directory]?.tabs ?? [];
  const replacedPreviewPath = preview
    ? tabs.find((tab) => tab.preview && tab.targetPath !== filePath)?.targetPath ?? null
    : null;
  const alreadyOpen = tabs.some((tab) => tab.mode === 'file' && tab.targetPath === filePath);
  state.openContextPanelTab(directory, { mode: 'file', targetPath: filePath, preview });
  useFilesViewTabsStore.getState().setSelectedPath(directory, filePath, { allowOutsideRoot: true });
  if (replacedPreviewPath && !alreadyOpen) {
    useFilesViewTabsStore.getState().removeOpenPath(directory, replacedPreviewPath);
  }
};

export const createContextTabActions: UIStoreSlice<
  | 'openContextSurface'
  | 'openToolInZone'
  | 'switchContextPanelOwner'
  | 'openContextPanelTab'
  | 'openContextDiff'
  | 'openContextFile'
  | 'openContextFileAtLine'
  | 'openContextOverview'
  | 'setContextPanelTabTargetPath'
  | 'moveContextFilePaths'
  | 'setActiveContextPanelTab'
  | 'reorderContextPanelTabs'
  | 'pinContextPanelTab'
  | 'closeContextPanelTab'
  | 'closeContextFile'
  | 'closeContextFileSurface'
  | 'closeContextPanelTabs'
> = (set, get) => ({
  openContextSurface: (directory, mode) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) {
      return;
    }

    const state = get();
    const placement = state.contextSurfaceZones;
    const panelState = state.contextPanelByDirectory[normalizedDirectory];
    const allTabs = panelState?.tabs ?? [];
    const ownerScope = contextPanelOwnerSessionScope();
    const ownerSessionId = ownerScope.ownerSessionId;
    const tabs = filterContextPanelTabsForOwner(allTabs, ownerSessionId, ownerScope.ownerKey);
    const zone = zoneOfMode(placement, mode);
    const zoneView = panelState ? getZoneView(panelState, zone) : null;
    const activeTabId = resolveZoneActiveTabId(tabs, placement, zone, zoneView?.activeTabId ?? null);
    const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;
    const clearTerminalTarget = () => {
      if (mode === 'terminal') {
        const terminalTab = tabs.find((tab) => tab.mode === 'terminal') ?? null;
        const targetDirectory = terminalTab?.targetDirectory ?? null;
        if (targetDirectory) {
          const targetState = useTerminalStore.getState().getDirectoryState(targetDirectory);
          if (directoryMayHaveActiveProjectAction(targetState)) {
            return;
          }
        }
        state.openContextPanelTab(normalizedDirectory, { mode: 'terminal', targetDirectory: null }, { reveal: false });
      }
    };
    if (mode === 'chat' || mode === 'subagents') {
      const defaultTab = mode === 'chat' ? pickContextPanelChatTab(tabs) : pickContextPanelSubagentsTab(tabs);
      if (zoneView?.isOpen && activeTab && defaultTab && activeTab.id === defaultTab.id) {
        state.closeContextZone(normalizedDirectory, zone);
        return;
      }
      if (mode === 'subagents') {
        const summary = defaultTab ?? ensureSubagentsSummaryTab(allTabs, ownerSessionId, ownerScope.ownerKey)[0];
        if (summary) {
          state.openContextPanelTab(normalizedDirectory, {
            mode: 'subagents',
            dedupeKey: summary.dedupeKey,
            ownerSessionId,
          });
        }
        return;
      }
      if (defaultTab) {
        state.setActiveContextPanelTab(normalizedDirectory, defaultTab.id);
        return;
      }
      if (mode === 'chat' && ownerSessionId) {
        state.openContextPanelTab(normalizedDirectory, {
          mode: 'chat',
          dedupeKey: buildBtwTabDedupeKey(ownerSessionId),
          ownerSessionId,
        });
        useBtwStore.getState().setPanelState(ownerSessionId, { pending: true, collapsed: false });
      }
      return;
    }

    if (zoneView?.isOpen && activeTab?.mode === mode) {
      clearTerminalTarget();
      state.closeContextZone(normalizedDirectory, zone);
      return;
    }

    if (mode === 'file' && !state.contextEditorTreeVisible
      && !tabs.some((tab) => tab.mode === 'file' && tab.targetPath)) {
      set({ contextEditorTreeVisible: true });
    }

    const tabsOfMode = tabs.filter((tab) => tab.mode === mode);
    if (tabsOfMode.length > 0) {
      clearTerminalTarget();
      const mostRecent = tabsOfMode.reduce((best, tab) => (tab.touchedAt >= best.touchedAt ? tab : best));
      if (mode === 'diff' && mostRecent.targetDirectory) {
        state.openContextPanelTab(normalizedDirectory, {
          mode,
          targetPath: mostRecent.targetPath,
          stagedDiff: mostRecent.stagedDiff,
          diffScope: mostRecent.diffScope,
          targetDirectory: null,
        });
        return;
      }
      state.setActiveContextPanelTab(normalizedDirectory, mostRecent.id);
      return;
    }

    state.openContextPanelTab(normalizedDirectory, { mode });
  },

  openToolInZone: (directory, mode, zone, options) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) {
      return;
    }

    if (get().emptyContextZones[normalizedDirectory]?.[zone]) {
      set((state) => ({
        emptyContextZones: setEmptyContextZone(state.emptyContextZones, normalizedDirectory, zone, false),
      }));
    }

    if (zoneOfMode(get().contextSurfaceZones, mode) !== zone) {
      get().moveContextSurfaceToZone(mode, zone);
    }

    const state = get();
    const panelState = state.contextPanelByDirectory[normalizedDirectory];
    const allTabs = panelState?.tabs ?? [];
    const ownerScope = contextPanelOwnerSessionScope();
    const ownerSessionId = ownerScope.ownerSessionId;
    const visibleTabs = filterContextPanelTabsForOwner(allTabs, ownerSessionId, ownerScope.ownerKey);

    if (mode === 'terminal') {
      const hasTerminalTab = allTabs.some((tab) => tab.mode === 'terminal');
      const terminalStore = useTerminalStore.getState();
      const dirState = terminalStore.getDirectoryState(normalizedDirectory);
      if (options?.createNewTerminal && hasTerminalTab && (dirState?.tabs.length ?? 0) > 0) {
        const createdTabId = terminalStore.createTab(normalizedDirectory);
        terminalStore.setActiveTab(normalizedDirectory, createdTabId);
      }
      state.openContextPanelTab(normalizedDirectory, { mode: 'terminal', targetDirectory: null });
      return;
    }

    if (mode === 'file') {
      if (!state.contextEditorTreeVisible && !visibleTabs.some((tab) => tab.mode === 'file' && tab.targetPath)) {
        set({ contextEditorTreeVisible: true });
      }
      const fileTabs = visibleTabs.filter((tab) => tab.mode === 'file');
      if (fileTabs.length > 0) {
        const mostRecent = fileTabs.reduce((best, tab) => (tab.touchedAt >= best.touchedAt ? tab : best));
        state.setActiveContextPanelTab(normalizedDirectory, mostRecent.id);
        return;
      }
      state.openContextPanelTab(normalizedDirectory, { mode: 'file' });
      return;
    }

    if (mode === 'subagents') {
      const defaultTab = pickContextPanelSubagentsTab(visibleTabs);
      const summary = defaultTab ?? ensureSubagentsSummaryTab(allTabs, ownerSessionId, ownerScope.ownerKey)[0];
      if (summary) {
        state.openContextPanelTab(normalizedDirectory, {
          mode: 'subagents',
          dedupeKey: summary.dedupeKey,
          ownerSessionId,
        });
      }
      return;
    }

    if (mode === 'chat') {
      const defaultTab = pickContextPanelChatTab(visibleTabs);
      if (defaultTab) {
        state.setActiveContextPanelTab(normalizedDirectory, defaultTab.id);
        return;
      }
      if (ownerSessionId) {
        state.openContextPanelTab(normalizedDirectory, {
          mode: 'chat',
          dedupeKey: buildBtwTabDedupeKey(ownerSessionId),
          ownerSessionId,
        });
        useBtwStore.getState().setPanelState(ownerSessionId, { pending: true, collapsed: false });
      }
      return;
    }

    state.openContextPanelTab(normalizedDirectory, { mode });
  },

  switchContextPanelOwner: ({ from, to }) => {
    set((state) => {
      const placement = state.contextSurfaceZones;
      let byDirectory = state.contextPanelByDirectory;
      if (from && from.ownerKey !== to.ownerKey && from.directory) {
        const previous = byDirectory[from.directory];
        if (previous) {
          byDirectory = {
            ...byDirectory,
            [from.directory]: rememberContextPanelOwnerView(previous, from.ownerKey, placement),
          };
        }
      }

      const target = to.directory ? byDirectory[to.directory] : undefined;
      if (target) {
        const targetUsesSubagents = Boolean(
          target.ownerViews[to.ownerKey]?.subagents.isOpen
          || target.tabs.some((tab) => tab.mode === 'subagents' && tab.ownerSessionId === to.ownerSessionId && tab.dedupeKey !== 'subagents'),
        );
        const tabs = targetUsesSubagents
          ? ensureSubagentsSummaryTab(target.tabs, to.ownerSessionId, to.ownerKey)
          : target.tabs;
        const panel = tabs === target.tabs ? target : { ...target, tabs };
        const visibleTabs = contextPanelSessionTabs(panel, to.ownerSessionId, to.ownerKey);
        byDirectory = {
          ...byDirectory,
          [to.directory]: restoreContextPanelOwnerView(panel, to.ownerKey, visibleTabs, placement),
        };
      }

      return {
        contextPanelByDirectory: byDirectory,
        contextPanelOwnerKey: to.ownerKey,
        emptyContextZones: from?.ownerKey !== to.ownerKey ? {} : state.emptyContextZones,
      };
    });
  },

  openContextPanelTab: (directory, tab, options) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) {
      return;
    }

    const tabOwnerSessionId = tab.ownerSessionId ?? contextTabKeyOwnerSessionId(tab.dedupeKey ?? null);
    const ownedTab = tabOwnerSessionId && !tab.ownerKey
      ? { ...tab, ownerKey: buildContextPanelOwnerKey(getRuntimeKey(), tabOwnerSessionId) }
      : tab;
    const nextTab = ownedTab.mode !== 'chat' && contextPanelModeKeepsTargetDirectory(ownedTab.mode)
      ? {
          ...ownedTab,
          targetDirectory: normalizeContextTargetDirectory(ownedTab.targetDirectory) === normalizedDirectory
            ? null
            : normalizeContextTargetDirectory(ownedTab.targetDirectory),
        }
      : ownedTab;

    const showsFile = nextTab.mode === 'file' && Boolean(nextTab.targetPath) && options?.reveal !== false;

    set((state) => {
      const prev = state.contextPanelByDirectory[normalizedDirectory];
      const current = touchContextPanelState(prev, state.contextSurfaceZones);
      const byDirectory = {
        ...state.contextPanelByDirectory,
        [normalizedDirectory]: upsertContextPanelTab(current, nextTab, state.contextSurfaceZones, options),
      };
      const targetZone = zoneOfMode(state.contextSurfaceZones, nextTab.mode);
      const emptyContextZones = setEmptyContextZone(state.emptyContextZones, normalizedDirectory, targetZone, false);

      return {
        contextPanelByDirectory: clampContextPanelRoots(byDirectory, 20),
        contextEditorVisible: showsFile || state.contextEditorVisible,
        emptyContextZones,
      };
    });
  },

  openContextDiff: (directory, filePath, staged = false, scope = null) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    const normalizedFilePath = (filePath || '').trim();
    if (!normalizedDirectory || !normalizedFilePath) {
      return;
    }

    const diffScope = normalizePendingDiffScope(scope) ?? (staged ? 'staged' : 'working');

    get().openContextPanelTab(normalizedDirectory, {
      mode: 'diff',
      targetPath: normalizedFilePath,
      stagedDiff: diffScope === 'staged',
      diffScope,
    });
  },

  openContextFile: (directory, filePath, options) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    const normalizedFilePath = normalizeContextTargetPath(filePath);
    if (!normalizedDirectory || !normalizedFilePath) {
      return;
    }

    openFileTab(get(), normalizedDirectory, normalizedFilePath, options?.preview === true);
    get().setPendingFileFocusPath(normalizedFilePath);
    get().setPendingFileNavigation(null);
    if (options?.expanded) {
      const zone = zoneOfMode(get().contextSurfaceZones, 'file');
      const panel = get().contextPanelByDirectory[normalizedDirectory];
      if (panel && !getZoneView(panel, zone).expanded) {
        get().toggleContextPanelExpanded(normalizedDirectory, zone);
      }
    }
  },

  openContextFileAtLine: (directory, filePath, line, column, options) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    const normalizedFilePath = normalizeContextTargetPath(filePath);
    const normalizedLine = Number.isFinite(line) ? Math.max(1, Math.trunc(line)) : 1;
    const normalizedColumn = Number.isFinite(column) ? Math.max(1, Math.trunc(column as number)) : 1;
    if (!normalizedDirectory || !normalizedFilePath) {
      return;
    }

    openFileTab(get(), normalizedDirectory, normalizedFilePath, options?.preview === true);
    get().setPendingFileFocusPath(null);
    get().setPendingFileNavigation({
      path: normalizedFilePath,
      line: normalizedLine,
      column: normalizedColumn,
    });
  },

  openContextOverview: (directory) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) {
      return;
    }

    get().openContextPanelTab(normalizedDirectory, { mode: 'context' });
  },

  setContextPanelTabTargetPath: (directory, tabID, targetPath) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    const normalizedTabID = (tabID || '').trim();
    if (!normalizedDirectory || !normalizedTabID) return;
    set((state) => {
      const current = state.contextPanelByDirectory[normalizedDirectory];
      if (!current) return state;
      return {
        contextPanelByDirectory: {
          ...state.contextPanelByDirectory,
          [normalizedDirectory]: setContextPanelTabTargetPath(current, normalizedTabID, targetPath),
        },
      };
    });
  },

  moveContextFilePaths: (directory, fromPath, toPath, filesRoot = directory) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    const normalizedFrom = normalizeContextTargetPath(fromPath);
    const normalizedTo = normalizeContextTargetPath(toPath);
    if (!normalizedDirectory || !normalizedFrom || !normalizedTo || normalizedFrom === normalizedTo) return;
    set((state) => {
      const current = state.contextPanelByDirectory[normalizedDirectory];
      if (!current) return state;
      const next = moveContextPanelFileTabs(current, normalizedFrom, normalizedTo);
      if (next === current) return state;
      return {
        contextPanelByDirectory: {
          ...state.contextPanelByDirectory,
          [normalizedDirectory]: next,
        },
      };
    });
    useFilesViewTabsStore.getState().movePaths(normalizeDirectoryPath(filesRoot.trim()), normalizedFrom, normalizedTo);
  },

  setActiveContextPanelTab: (directory, tabID) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    const normalizedTabID = (tabID || '').trim();
    if (!normalizedDirectory || !normalizedTabID) {
      return;
    }

    set((state) => {
      const prev = state.contextPanelByDirectory[normalizedDirectory];
      const current = touchContextPanelState(prev, state.contextSurfaceZones);
      const targetTab = current.tabs.find((tab) => tab.id === normalizedTabID);
      if (!targetTab) {
        return state;
      }

      const showsFile = targetTab.mode === 'file' && Boolean(targetTab.targetPath);
      const zone = zoneOfMode(state.contextSurfaceZones, targetTab.mode);
      const view = getZoneView(current, zone);
      const emptyContextZones = setEmptyContextZone(state.emptyContextZones, normalizedDirectory, zone, false);

      if (view.activeTabId === normalizedTabID && view.isOpen) {
        if (!showsFile && emptyContextZones === state.emptyContextZones) {
          return state;
        }
        return {
          ...(showsFile ? { contextEditorVisible: true } : null),
          emptyContextZones,
        };
      }

      const byDirectory = {
        ...state.contextPanelByDirectory,
        [normalizedDirectory]: withZoneView({
          ...current,
          touchedAt: Date.now(),
          tabs: current.tabs.map((tab) => (tab.id === normalizedTabID
            ? { ...tab, touchedAt: Date.now() }
            : tab)),
        }, zone, { isOpen: true, activeTabId: normalizedTabID }),
      };

      return {
        contextPanelByDirectory: clampContextPanelRoots(byDirectory, 20),
        contextEditorVisible: showsFile || state.contextEditorVisible,
        emptyContextZones,
      };
    });

    const activatedTab = get().contextPanelByDirectory[normalizedDirectory]?.tabs.find((tab) => tab.id === normalizedTabID);
    if (activatedTab?.mode === 'file' && activatedTab.targetPath) {
      useFilesViewTabsStore.getState().setSelectedPath(normalizedDirectory, activatedTab.targetPath, { allowOutsideRoot: true });
    }
  },

  reorderContextPanelTabs: (directory, activeTabID, overTabID, options) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    const normalizedActiveTabID = (activeTabID || '').trim();
    const normalizedOverTabID = (overTabID || '').trim();
    if (!normalizedDirectory || !normalizedActiveTabID || !normalizedOverTabID) {
      return;
    }

    set((state) => {
      const prev = state.contextPanelByDirectory[normalizedDirectory];
      const current = touchContextPanelState(prev, state.contextSurfaceZones);
      if (!current.tabs.some((tab) => tab.id === normalizedActiveTabID) || !current.tabs.some((tab) => tab.id === normalizedOverTabID)) {
        return state;
      }

      const next = reorderContextPanelTabs(current, normalizedActiveTabID, normalizedOverTabID, options);
      if (next.tabs === current.tabs) {
        return state;
      }

      const byDirectory = {
        ...state.contextPanelByDirectory,
        [normalizedDirectory]: next,
      };

      return { contextPanelByDirectory: clampContextPanelRoots(byDirectory, 20) };
    });
  },

  pinContextPanelTab: (directory, tabID) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) return;
    set((state) => {
      const current = state.contextPanelByDirectory[normalizedDirectory];
      if (!current?.tabs.some((tab) => tab.id === tabID && tab.preview)) return state;
      return {
        contextPanelByDirectory: {
          ...state.contextPanelByDirectory,
          [normalizedDirectory]: {
            ...current,
            tabs: current.tabs.map((tab) => (tab.id === tabID ? { ...tab, preview: false } : tab)),
          },
        },
      };
    });
  },

  closeContextPanelTab: (directory, tabID) => {
    get().closeContextPanelTabs(directory, [tabID]);
  },

  closeContextFile: (directory, filePath) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    const normalizedFilePath = normalizeContextTargetPath(filePath);
    if (!normalizedDirectory || !normalizedFilePath) {
      return;
    }
    const tab = get().contextPanelByDirectory[normalizedDirectory]?.tabs
      .find((candidate) => candidate.mode === 'file' && candidate.targetPath === normalizedFilePath);
    if (tab) {
      get().closeContextPanelTabs(normalizedDirectory, [tab.id]);
      return;
    }
    useFilesViewTabsStore.getState().removeOpenPath(normalizedDirectory, normalizedFilePath);
  },

  closeContextFileSurface: (directory) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) {
      return;
    }

    const closedFileTabs = (get().contextPanelByDirectory[normalizedDirectory]?.tabs ?? [])
      .filter((tab) => tab.mode === 'file');
    if (closedFileTabs.length === 0) {
      return;
    }
    const closedIds = closedFileTabs.map((tab) => tab.id);

    set((state) => {
      const placement = state.contextSurfaceZones;
      const prev = state.contextPanelByDirectory[normalizedDirectory];
      const current = touchContextPanelState(prev, placement);
      const next = closeContextPanelTabs(current, closedIds, placement, { dropFilePlaceholder: true });
      if (next === current) {
        return state;
      }
      return {
        contextPanelByDirectory: clampContextPanelRoots({
          ...state.contextPanelByDirectory,
          [normalizedDirectory]: next,
        }, 20),
      };
    });

    for (const tab of closedFileTabs) {
      if (tab.targetPath) {
        useFilesViewTabsStore.getState().removeOpenPath(normalizedDirectory, tab.targetPath);
      }
    }
  },

  closeContextPanelTabs: (directory, tabIds) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    const normalizedTabIds = (tabIds ?? [])
      .map((id) => (id || '').trim())
      .filter((id) => id.length > 0);
    if (!normalizedDirectory || normalizedTabIds.length === 0) {
      return;
    }

    const closedTabs = normalizedTabIds
      .map((id) => get().contextPanelByDirectory[normalizedDirectory]?.tabs.find((tab) => tab.id === id))
      .filter((tab): tab is ContextPanelTab => Boolean(tab));

    set((state) => {
      const placement = state.contextSurfaceZones;
      const prev = state.contextPanelByDirectory[normalizedDirectory];
      const current = touchContextPanelState(prev, placement);
      if (!current.tabs.some((tab) => normalizedTabIds.includes(tab.id))) {
        return state;
      }

      const next = closeContextPanelTabs(current, normalizedTabIds, placement);
      const byDirectory = {
        ...state.contextPanelByDirectory,
        [normalizedDirectory]: next,
      };

      return {
        contextPanelByDirectory: clampContextPanelRoots(byDirectory, 20),
      };
    });

    for (const tab of closedTabs) {
      if (tab.mode === 'file' && tab.targetPath) {
        useFilesViewTabsStore.getState().removeOpenPath(normalizedDirectory, tab.targetPath);
      }
    }
  },
});
