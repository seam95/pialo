import { directoryMayHaveActiveProjectAction, useTerminalStore } from '@/stores/useTerminalStore';
import { useFilesViewTabsStore } from '../useFilesViewTabsStore';
import { discardFileDrafts, readFileDraft } from '@/lib/fileDrafts';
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
  clampContextPanelTabs,
  CLOSED_RIGHT_TABS_MAX,
  CONTEXT_HOME_TAB_KEY,
  CONTEXT_PANEL_MAX_TABS,
  contextTabKeyOwnerSessionId,
  filterContextPanelTabsForOwner,
  isContextTabVisibleToSession,
  isRestorableRightTab,
  isToolsHomeTab,
  RECENT_FILES_MAX,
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
} from './contextPanelState';
import type { ClosedRightTabEntry } from './types';

const recordRecentFile = (
  current: Record<string, string[]>,
  directory: string,
  filePath: string,
) => {
  const prev = current[directory] ?? [];
  const next = [filePath, ...prev.filter((item) => item !== filePath)].slice(0, RECENT_FILES_MAX);
  return { ...current, [directory]: next };
};

const toClosedTabDescriptor = (tab: ContextPanelTab) => ({
  mode: tab.mode,
  targetPath: tab.targetPath,
  targetDirectory: tab.targetDirectory,
  dedupeKey: tab.dedupeKey,
  label: tab.label,
  sessionTitleFallback: tab.sessionTitleFallback,
  readOnly: tab.readOnly,
  stagedDiff: tab.stagedDiff,
  diffScope: tab.diffScope,
  turnId: tab.turnId,
  preview: false,
  ownerSessionId: tab.ownerSessionId,
  ownerKey: tab.ownerKey,
});

const openFileTab = (state: UIStore, directory: string, filePath: string, preview: boolean) => {
  const tabs = state.contextPanelByDirectory[directory]?.tabs ?? [];
  const previewTab = preview ? tabs.find((tab) => tab.preview && tab.targetPath !== filePath) : undefined;
  if (previewTab?.targetPath && readFileDraft(previewTab.targetPath)) {
    state.pinContextPanelTab(directory, previewTab.id);
  }
  const replacedPreviewPath = previewTab?.targetPath && !readFileDraft(previewTab.targetPath) ? previewTab.targetPath : null;
  const alreadyOpen = tabs.some((tab) => tab.mode === 'file' && tab.targetPath === filePath);
  state.openContextPanelTab(directory, { mode: 'file', targetPath: filePath, preview });
  if (replacedPreviewPath && !alreadyOpen) {
    useFilesViewTabsStore.getState().removeOpenPath(directory, replacedPreviewPath);
  }
};

export const createContextTabActions: UIStoreSlice<
  | 'openContextSurface'
  | 'openToolsHome'
  | 'dismissToolsHome'
  | 'toggleRightToolsPanel'
  | 'toggleBottomTerminal'
  | 'restoreClosedRightTab'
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
  | 'closeContextPanelTabs'
> = (set, get) => ({
  openToolsHome: (directory) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) return;
    get().openContextPanelTab(normalizedDirectory, { mode: 'home', dedupeKey: CONTEXT_HOME_TAB_KEY });
  },

  dismissToolsHome: (directory) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) return;
    const panel = get().contextPanelByDirectory[normalizedDirectory];
    const homeTab = panel?.tabs.find((tab) => isToolsHomeTab(tab));
    if (!homeTab) return;
    get().closeContextPanelTabs(normalizedDirectory, [homeTab.id]);
  },

  toggleRightToolsPanel: (directory) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) return;
    const state = get();
    const panel = state.contextPanelByDirectory[normalizedDirectory];
    if (panel?.isOpen) {
      state.closeContextZone(normalizedDirectory, 'right');
      return;
    }
    const ownerScope = contextPanelOwnerSessionScope();
    const visibleTabs = filterContextPanelTabsForOwner(panel?.tabs ?? [], ownerScope.ownerSessionId, ownerScope.ownerKey)
      .filter((tab) => tab.mode !== 'terminal');
    if (visibleTabs.length === 0) {
      state.openToolsHome(normalizedDirectory);
      return;
    }
    const targetId = panel?.activeTabId && visibleTabs.some((tab) => tab.id === panel.activeTabId)
      ? panel.activeTabId
      : visibleTabs.at(-1)!.id;
    state.setActiveContextPanelTab(normalizedDirectory, targetId);
  },

  toggleBottomTerminal: (directory, options) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) return;
    set((state) => {
      const current = touchContextPanelState(state.contextPanelByDirectory[normalizedDirectory], state.contextSurfaceZones);
      const prevTerminal = current.bottomTerminal ?? { isOpen: false, expanded: false, targetDirectory: null };
      const nextOpen = options?.open !== undefined ? options.open : !prevTerminal.isOpen;
      let nextTarget = prevTerminal.targetDirectory;
      if (options && 'targetDirectory' in options) {
        const normalizedTarget = normalizeContextTargetDirectory(options.targetDirectory);
        nextTarget = normalizedTarget === normalizedDirectory ? null : normalizedTarget;
      } else if (!nextOpen && prevTerminal.targetDirectory) {
        const targetState = useTerminalStore.getState().getDirectoryState(prevTerminal.targetDirectory);
        if (!directoryMayHaveActiveProjectAction(targetState)) {
          nextTarget = null;
        }
      }
      const nextPanel = {
        ...current,
        bottomTerminal: {
          isOpen: nextOpen,
          expanded: nextOpen ? prevTerminal.expanded : false,
          targetDirectory: nextTarget,
        },
        touchedAt: Date.now(),
      };
      return {
        contextPanelByDirectory: clampContextPanelRoots({
          ...state.contextPanelByDirectory,
          [normalizedDirectory]: nextPanel,
        }, 20),
        expandedContextZone: !nextOpen && state.expandedContextZone === 'bottom' ? null : state.expandedContextZone,
      };
    });
  },

  restoreClosedRightTab: (directory) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) return null;
    const state = get();
    const stack = state.closedRightTabsByDirectory[normalizedDirectory] ?? [];
    if (stack.length === 0) return null;
    const ownerScope = contextPanelOwnerSessionScope();
    const current = touchContextPanelState(state.contextPanelByDirectory[normalizedDirectory], state.contextSurfaceZones);
    const existingIds = new Set(current.tabs.map((tab) => tab.id));

    let chosenIndex = -1;
    let chosen: ClosedRightTabEntry | null = null;
    const skippedForeign: ClosedRightTabEntry[] = [];
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      const entry = stack[i];
      if (!entry || !isRestorableRightTab({ mode: entry.descriptor.mode, dedupeKey: entry.descriptor.dedupeKey ?? entry.descriptor.mode })) {
        continue;
      }
      const tempPanel = upsertContextPanelTab({ ...current, tabs: [] }, entry.descriptor, state.contextSurfaceZones);
      const tabId = tempPanel.activeTabId;
      const candidate = tabId ? tempPanel.tabs.find((tab) => tab.id === tabId) ?? null : null;
      if (!candidate) continue;
      if (!isContextTabVisibleToSession(candidate, ownerScope.ownerSessionId, ownerScope.ownerKey)) {
        skippedForeign.unshift(entry);
        continue;
      }
      if (existingIds.has(candidate.id)) continue;
      chosenIndex = i;
      chosen = entry;
      break;
    }

    const nextStack = chosenIndex === -1
      ? skippedForeign
      : [...stack.slice(0, chosenIndex), ...skippedForeign];
    if (!chosen) {
      set((prev) => ({
        closedRightTabsByDirectory: { ...prev.closedRightTabsByDirectory, [normalizedDirectory]: nextStack },
      }));
      return null;
    }

    let restoredTab: ContextPanelTab | null = null;
    set((prev) => {
      const panel = touchContextPanelState(prev.contextPanelByDirectory[normalizedDirectory], prev.contextSurfaceZones);
      let withoutHome = panel.tabs.filter((tab) => !isToolsHomeTab(tab));
      const rebuilt = upsertContextPanelTab({ ...panel, tabs: [] }, chosen.descriptor, prev.contextSurfaceZones);
      const candidate = rebuilt.activeTabId
        ? rebuilt.tabs.find((tab) => tab.id === rebuilt.activeTabId) ?? null
        : rebuilt.tabs.at(-1) ?? null;
      if (!candidate) {
        return {
          closedRightTabsByDirectory: { ...prev.closedRightTabsByDirectory, [normalizedDirectory]: nextStack },
        };
      }
      if (candidate.mode === 'subagents') {
        withoutHome = ensureSubagentsSummaryTab(withoutHome, candidate.ownerSessionId, candidate.ownerKey);
      }
      restoredTab = candidate;
      const insertAt = Math.max(0, Math.min(chosen.index, withoutHome.length));
      const splicedTabs = [...withoutHome];
      if (!splicedTabs.some((tab) => tab.id === candidate.id)) {
        splicedTabs.splice(insertAt, 0, candidate);
      }
      const nextTabs = clampContextPanelTabs(
        splicedTabs,
        CONTEXT_PANEL_MAX_TABS,
        candidate.id,
        (filePath) => Boolean(readFileDraft(filePath)),
      );
      return {
        contextPanelByDirectory: clampContextPanelRoots({
          ...prev.contextPanelByDirectory,
          [normalizedDirectory]: {
            ...panel,
            tabs: nextTabs,
            isOpen: true,
            activeTabId: candidate.id,
            lastActiveRightTabId: null,
            touchedAt: Date.now(),
          },
        }, 20),
        closedRightTabsByDirectory: { ...prev.closedRightTabsByDirectory, [normalizedDirectory]: nextStack },
        contextEditorVisible: candidate.mode === 'file' && candidate.targetPath ? true : prev.contextEditorVisible,
      };
    });
    return restoredTab;
  },

  openContextSurface: (directory, mode) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    if (!normalizedDirectory) {
      return;
    }

    const state = get();
    if (mode === 'terminal') {
      state.toggleBottomTerminal(normalizedDirectory);
      return;
    }
    if (mode === 'home') {
      state.openToolsHome(normalizedDirectory);
      return;
    }

    const placement = state.contextSurfaceZones;
    const panelState = state.contextPanelByDirectory[normalizedDirectory];
    const allTabs = panelState?.tabs ?? [];
    const ownerScope = contextPanelOwnerSessionScope();
    const ownerSessionId = ownerScope.ownerSessionId;
    const tabs = filterContextPanelTabsForOwner(allTabs, ownerSessionId, ownerScope.ownerKey);
    const zone = zoneOfMode(mode);
    const zoneView = panelState ? getZoneView(panelState, zone) : null;
    const activeTabId = resolveZoneActiveTabId(tabs, placement, zone, zoneView?.activeTabId ?? null);
    const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;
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
      state.closeContextZone(normalizedDirectory, zone);
      return;
    }

    if (mode === 'file' && !state.contextEditorTreeVisible
      && !tabs.some((tab) => tab.mode === 'file' && tab.targetPath)) {
      set({ contextEditorTreeVisible: true });
    }

    const tabsOfMode = tabs.filter((tab) => tab.mode === mode);
    if (tabsOfMode.length > 0) {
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

      return { contextPanelByDirectory: byDirectory, contextPanelOwnerKey: to.ownerKey };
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

      return {
        contextPanelByDirectory: clampContextPanelRoots(byDirectory, 20),
        contextEditorVisible: showsFile || state.contextEditorVisible,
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
    set((state) => ({
      recentFilesByDirectory: recordRecentFile(state.recentFilesByDirectory, normalizedDirectory, normalizedFilePath),
    }));
    get().setPendingFileFocusPath(normalizedFilePath);
    get().setPendingFileNavigation(null);
    if (options?.markdownPreview === true) {
      get().setPendingMarkdownPreviewPath(normalizedFilePath);
    }
    if (options?.expanded) {
      const zone = zoneOfMode('file');
      const panel = get().contextPanelByDirectory[normalizedDirectory];
      if (panel && get().expandedContextZone !== zone) {
        get().toggleContextPanelExpanded(normalizedDirectory, zone);
      }
    }
  },

  openContextFileAtLine: (directory, filePath, line, column, options) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    const normalizedFilePath = normalizeContextTargetPath(filePath);
    const normalizedLine = Number.isFinite(line) ? Math.max(1, Math.trunc(line)) : 1;
    const normalizedColumn = column !== undefined && Number.isFinite(column) ? Math.max(1, Math.trunc(column)) : 1;
    if (!normalizedDirectory || !normalizedFilePath) {
      return;
    }

    openFileTab(get(), normalizedDirectory, normalizedFilePath, options?.preview === true);
    set((state) => ({
      recentFilesByDirectory: recordRecentFile(state.recentFilesByDirectory, normalizedDirectory, normalizedFilePath),
    }));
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
      const zone = zoneOfMode(targetTab.mode);
      const view = getZoneView(current, zone);

      if (view.activeTabId === normalizedTabID && view.isOpen) {
        return showsFile ? { contextEditorVisible: true } : state;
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
      };
    });
  },

  reorderContextPanelTabs: (directory, activeTabID, overTabID) => {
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

      const next = reorderContextPanelTabs(current, normalizedActiveTabID, normalizedOverTabID);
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

  closeContextPanelTabs: (directory, tabIds) => {
    const normalizedDirectory = normalizeDirectoryPath((directory || '').trim());
    const normalizedTabIds = (tabIds ?? [])
      .map((id) => (id || '').trim())
      .filter((id) => id.length > 0);
    if (!normalizedDirectory || normalizedTabIds.length === 0) {
      return;
    }

    const prevTabs = get().contextPanelByDirectory[normalizedDirectory]?.tabs ?? [];
    const closedEntries: ClosedRightTabEntry[] = [];
    const closedTabs: ContextPanelTab[] = [];
    const now = Date.now();
    for (const id of normalizedTabIds) {
      const index = prevTabs.findIndex((tab) => tab.id === id);
      if (index === -1) continue;
      const tab = prevTabs[index];
      if (!tab) continue;
      closedTabs.push(tab);
      if (isRestorableRightTab(tab)) {
        closedEntries.push({ descriptor: toClosedTabDescriptor(tab), index, closedAt: now });
      }
    }

    set((state) => {
      const placement = state.contextSurfaceZones;
      const prev = state.contextPanelByDirectory[normalizedDirectory];
      const current = touchContextPanelState(prev, placement);
      if (!current.tabs.some((tab) => normalizedTabIds.includes(tab.id))) {
        return state;
      }

      const next = closeContextPanelTabs(current, normalizedTabIds, placement, contextPanelOwnerSessionScope());
      const byDirectory = {
        ...state.contextPanelByDirectory,
        [normalizedDirectory]: next,
      };
      const existingStack = state.closedRightTabsByDirectory[normalizedDirectory] ?? [];
      const nextStack = closedEntries.length > 0
        ? [...existingStack, ...closedEntries].slice(-CLOSED_RIGHT_TABS_MAX)
        : existingStack;
      const expandedZone = state.expandedContextZone;
      const clearExpanded = expandedZone !== null && !getZoneView(next, expandedZone).isOpen;

      return {
        contextPanelByDirectory: clampContextPanelRoots(byDirectory, 20),
        expandedContextZone: clearExpanded ? null : expandedZone,
        closedRightTabsByDirectory: closedEntries.length > 0
          ? { ...state.closedRightTabsByDirectory, [normalizedDirectory]: nextStack }
          : state.closedRightTabsByDirectory,
      };
    });

    for (const tab of closedTabs) {
      if (tab.mode === 'file' && tab.targetPath) {
        useFilesViewTabsStore.getState().removeOpenPath(normalizedDirectory, tab.targetPath);
        const openElsewhere = Object.values(get().contextPanelByDirectory)
          .some((panel) => panel.tabs.some((other) => other.mode === 'file' && other.targetPath === tab.targetPath));
        if (!openElsewhere) discardFileDrafts([tab.targetPath]);
      }
    }
  },
});
