import { z } from 'zod';
import { readFileDraft } from '@/lib/fileDrafts';
import { rebaseMovedPath } from '@/lib/filePathMoves';
import {
  getZoneView,
  resolveZoneActiveTabId,
  keepZoneViewsOnTabs,
  zoneViewsSchema,
  settleZones,
  withZoneView,
  zoneOfMode,
  CLOSED_ZONE_VIEW,
  CONTEXT_ZONES,
} from '@/lib/workspace/zones';
import type { ContextZone, ContextZonePlacement, ContextZoneView } from '@/lib/workspace/zones';
import type { BottomTerminalViewState, ContextPanelTab, ContextPanelTabDescriptor, ContextPanelDirectoryState, LegacyZoneSizes } from './types';
import {
  CONTEXT_HOME_TAB_KEY,
  CONTEXT_PANEL_MAX_TABS,
  CONTEXT_SUBAGENTS_SUMMARY_KEY,
  isContextPanelSummaryTab,
  isProtectedContextPanelTab,
  isToolsHomeTab,
  filterContextPanelTabsForOwner,
  normalizeDirectoryPath,
  clampContextZoneSize,
  buildContextPanelTabID,
  createContextPanelTab,
  clampContextPanelTabs,
  sanitizeContextPanelTabs,
  resolveActiveContextPanelTabID,
} from './contextTabs';

const DEFAULT_BOTTOM_TERMINAL: BottomTerminalViewState = {
  isOpen: false,
  expanded: false,
  targetDirectory: null,
};

const bottomTerminalSchema = z.object({
  isOpen: z.boolean().catch(false),
  expanded: z.boolean().catch(false),
  targetDirectory: z.string().nullable().catch(null),
}).catch(DEFAULT_BOTTOM_TERMINAL);

const MAX_CONTEXT_PANEL_OWNER_VIEWS = 8;

const ownerModeViewSchema = z.object({
  activeTabId: z.string().nullable().catch(null),
  isOpen: z.boolean().catch(false),
}).catch({ activeTabId: null, isOpen: false });

const ownerViewSchema = z.object({
  chat: ownerModeViewSchema,
  subagents: ownerModeViewSchema,
  right: ownerModeViewSchema.optional(),
  touchedAt: z.number().finite().catch(() => Date.now()),
}).catch({
  chat: { activeTabId: null, isOpen: false },
  subagents: { activeTabId: null, isOpen: false },
  touchedAt: Date.now(),
});

const ownerViewsSchema = z.record(z.string(), ownerViewSchema).catch({});

const sanitizeOwnerViews = (value: unknown): ContextPanelDirectoryState['ownerViews'] => Object.fromEntries(
  Object.entries(ownerViewsSchema.parse(value))
    .sort((left, right) => right[1].touchedAt - left[1].touchedAt)
    .slice(0, MAX_CONTEXT_PANEL_OWNER_VIEWS),
);

export const ensureSubagentsSummaryTab = (
  tabs: readonly ContextPanelTab[],
  ownerSessionId: string | null,
  ownerKey?: string | null,
): ContextPanelTab[] => {
  const current = tabs.find((tab) => tab.mode === 'subagents' && isContextPanelSummaryTab(tab));
  if (current) {
    const nextOwnerKey = ownerKey === undefined ? current.ownerKey : ownerKey;
    const ownerChanged = current.ownerSessionId !== ownerSessionId || current.ownerKey !== nextOwnerKey;
    return ownerChanged
      ? tabs.map((tab) => (tab.id === current.id ? { ...tab, ownerSessionId, ownerKey: nextOwnerKey } : tab))
      : [...tabs];
  }
  return [
    createContextPanelTab({ mode: 'subagents', dedupeKey: CONTEXT_SUBAGENTS_SUMMARY_KEY, ownerSessionId, ownerKey }),
    ...tabs,
  ];
};

const persistedPixelsSchema = z.number().finite().optional().catch(undefined);

const persistedZoneSizesSchema = z.object({
  sizeByZone: z.object({
    left: persistedPixelsSchema,
    right: persistedPixelsSchema,
    bottom: persistedPixelsSchema,
  }).optional().catch(undefined),
  widthByMode: z.record(z.string(), persistedPixelsSchema).catch({}),
  heightByMode: z.record(z.string(), persistedPixelsSchema).catch({}),
});

export const touchContextPanelState = (
  prev: ContextPanelDirectoryState | undefined,
  placement: ContextZonePlacement,
): ContextPanelDirectoryState => {
  if (prev) {
    const tabs = sanitizeContextPanelTabs(prev.tabs).filter((tab) => tab.mode !== 'terminal');
    const bottomTerminal = bottomTerminalSchema.parse(prev.bottomTerminal);
    return settleZones({
      ...prev,
      tabs,
      bottomTerminal,
      lastActiveRightTabId: prev.lastActiveRightTabId ?? null,
      zones: keepZoneViewsOnTabs(zoneViewsSchema.parse(prev.zones), new Set(tabs.map((tab) => tab.id))),
      touchedAt: Date.now(),
    }, placement);
  }

  return {
    isOpen: false,
    expanded: false,
    tabs: [],
    activeTabId: null,
    lastActiveRightTabId: null,
    bottomTerminal: DEFAULT_BOTTOM_TERMINAL,
    zones: { left: CLOSED_ZONE_VIEW, bottom: CLOSED_ZONE_VIEW },
    touchedAt: Date.now(),
    ownerViews: {},
  };
};

export const upsertContextPanelTab = (
  current: ContextPanelDirectoryState,
  descriptor: ContextPanelTabDescriptor,
  placement: ContextZonePlacement,
  options?: { reveal?: boolean },
): ContextPanelDirectoryState => {
  const reveal = options?.reveal !== false;
  if (descriptor.mode === 'terminal') {
    const prevTerminal = current.bottomTerminal ?? DEFAULT_BOTTOM_TERMINAL;
    const nextTerminal: BottomTerminalViewState = {
      isOpen: reveal ? true : prevTerminal.isOpen,
      expanded: prevTerminal.expanded,
      targetDirectory: descriptor.targetDirectory !== undefined ? (descriptor.targetDirectory ?? null) : prevTerminal.targetDirectory,
    };
    return {
      ...current,
      bottomTerminal: nextTerminal,
      touchedAt: Date.now(),
    };
  }
  const nextTab = createContextPanelTab(descriptor);
  let baseTabs = current.tabs.filter((tab) => tab.mode !== 'terminal');
  if (nextTab.mode === 'file' && nextTab.targetPath) {
    baseTabs = baseTabs.filter((tab) => !(tab.mode === 'file' && !tab.targetPath));
  }
  if (reveal && !isToolsHomeTab(nextTab)) {
    baseTabs = baseTabs.filter((tab) => !isToolsHomeTab(tab));
  }
  if (nextTab.mode === 'subagents') {
    baseTabs = ensureSubagentsSummaryTab(baseTabs, nextTab.ownerSessionId, nextTab.ownerKey);
  }
  const existingIndex = baseTabs.findIndex((tab) => tab.id === nextTab.id);
  const replacedPreviewIndex = existingIndex === -1 && nextTab.preview
    ? baseTabs.findIndex((tab) => tab.preview)
    : -1;
  const tabs = replacedPreviewIndex !== -1
    ? baseTabs.map((tab, index) => (index === replacedPreviewIndex ? nextTab : tab))
    : existingIndex === -1
    ? [...baseTabs, nextTab]
    : baseTabs.map((tab, index) => (index === existingIndex
      ? {
          ...tab,
          mode: nextTab.mode,
          targetPath: nextTab.targetPath || tab.targetPath,
          targetDirectory: nextTab.targetDirectory,
          dedupeKey: nextTab.dedupeKey,
          ownerSessionId: nextTab.ownerSessionId ?? tab.ownerSessionId,
          ownerKey: nextTab.ownerKey ?? tab.ownerKey,
          label: nextTab.label,
          sessionTitleFallback: nextTab.sessionTitleFallback || tab.sessionTitleFallback,
          stagedDiff: nextTab.stagedDiff,
          diffScope: nextTab.diffScope,
          readOnly: nextTab.readOnly,
          preview: tab.preview && nextTab.preview,
          touchedAt: Date.now(),
        }
      : tab));

  const zone = zoneOfMode(nextTab.mode);
  const view = getZoneView(current, zone);
  const activeTabId = reveal
    ? nextTab.id
    : resolveZoneActiveTabId(tabs, placement, zone, view.activeTabId) ?? nextTab.id;
  const clampedTabs = clampContextPanelTabs(
    tabs,
    CONTEXT_PANEL_MAX_TABS,
    activeTabId,
    (filePath) => Boolean(readFileDraft(filePath)),
  );
  const previousActive = current.activeTabId && current.activeTabId !== CONTEXT_HOME_TAB_KEY
    ? current.activeTabId
    : current.lastActiveRightTabId ?? null;

  return settleZones(withZoneView({
    ...current,
    tabs: clampedTabs,
    lastActiveRightTabId: isToolsHomeTab(nextTab) ? previousActive : null,
    touchedAt: Date.now(),
  }, zone, {
    isOpen: reveal ? true : view.isOpen,
    activeTabId,
  }), placement);
};

export const closeContextPanelTabs = (
  current: ContextPanelDirectoryState,
  tabIds: readonly string[],
  placement: ContextZonePlacement,
  owner: { ownerSessionId: string | null; ownerKey?: string | null },
): ContextPanelDirectoryState => {
  const requested = new Set(tabIds);
  const closed = new Set([...requested].filter((id) => {
    const tab = current.tabs.find((candidate) => candidate.id === id);
    return tab ? !isProtectedContextPanelTab(tab) : false;
  }));
  if (closed.size === 0) return current;
  const closedTabs = current.tabs.filter((tab) => closed.has(tab.id));
  const nextTabs = current.tabs.filter((tab) => !closed.has(tab.id));
  if (nextTabs.length === current.tabs.length) {
    return current;
  }

  const views: Partial<Record<ContextZone, Partial<ContextZoneView>>> = {};
  for (const zone of CONTEXT_ZONES) {
    const view = getZoneView(current, zone);
    const storedTab = view.activeTabId
      ? current.tabs.find((tab) => tab.id === view.activeTabId) ?? null
      : null;
    const scope = storedTab && closed.has(storedTab.id)
      ? { ownerSessionId: storedTab.ownerSessionId, ownerKey: storedTab.ownerKey }
      : owner;
    const visibleBefore = filterContextPanelTabsForOwner(current.tabs, scope.ownerSessionId, scope.ownerKey);
    const visibleActiveId = resolveZoneActiveTabId(visibleBefore, placement, zone, view.activeTabId);
    if (!visibleActiveId || !closed.has(visibleActiveId)) {
      if (visibleActiveId !== view.activeTabId) {
        views[zone] = { activeTabId: visibleActiveId };
      }
      continue;
    }

    const visibleAfter = filterContextPanelTabsForOwner(nextTabs, scope.ownerSessionId, scope.ownerKey);
    const activeMode = closedTabs.find((tab) => tab.id === visibleActiveId)?.mode ?? null;
    const sameModeTabs = activeMode ? visibleAfter.filter((tab) => tab.mode === activeMode) : [];
    const nextSameModeTab = sameModeTabs.length > 0
      ? sameModeTabs.reduce((best, tab) => (tab.touchedAt >= best.touchedAt ? tab : best))
      : null;

    if (activeMode === 'subagents') {
      const summary = visibleAfter.find((tab) => tab.mode === 'subagents' && isContextPanelSummaryTab(tab));
      views[zone] = summary
        ? { activeTabId: summary.id, isOpen: true }
        : { activeTabId: null, isOpen: false, expanded: false };
      continue;
    }

    if (activeMode === 'home') {
      const rememberedId = current.lastActiveRightTabId;
      const remembered = rememberedId && rememberedId !== CONTEXT_HOME_TAB_KEY
        ? visibleAfter.find((tab) => tab.id === rememberedId) ?? null
        : null;
      const fallback = remembered ?? (visibleAfter.length > 0
        ? visibleAfter.reduce((best, tab) => (tab.touchedAt >= best.touchedAt ? tab : best))
        : null);
      views[zone] = fallback
        ? { activeTabId: fallback.id }
        : { activeTabId: null, isOpen: false, expanded: false };
      continue;
    }

    if (activeMode === 'file' && !nextSameModeTab) {
      const fallback = visibleAfter.length > 0
        ? visibleAfter.reduce((best, tab) => (tab.touchedAt >= best.touchedAt ? tab : best))
        : null;
      views[zone] = fallback
        ? { activeTabId: fallback.id }
        : { activeTabId: null, isOpen: false, expanded: false };
      continue;
    }

    views[zone] = nextSameModeTab
      ? { activeTabId: nextSameModeTab.id }
      : { activeTabId: null, isOpen: false, expanded: false };
  }

  const clearingHome = closedTabs.some((tab) => isToolsHomeTab(tab));
  let next: ContextPanelDirectoryState = {
    ...current,
    tabs: nextTabs,
    lastActiveRightTabId: clearingHome ? null : current.lastActiveRightTabId ?? null,
    touchedAt: Date.now(),
  };
  for (const zone of CONTEXT_ZONES) {
    const view = getZoneView(next, zone);
    const patch = views[zone];
    const activeTabId = patch && 'activeTabId' in patch
      ? patch.activeTabId ?? null
      : resolveZoneActiveTabId(next.tabs, placement, zone, view.activeTabId);
    const isOpen = (patch?.isOpen ?? view.isOpen) && activeTabId !== null;
    const expanded = (patch?.expanded ?? view.expanded) && isOpen;
    if (activeTabId !== view.activeTabId || isOpen !== view.isOpen || expanded !== view.expanded) {
      next = withZoneView(next, zone, { activeTabId, isOpen, expanded });
    }
  }
  return next;
};

export const reorderContextPanelTabs = (
  current: ContextPanelDirectoryState,
  activeTabID: string,
  overTabID: string,
): ContextPanelDirectoryState => {
  if (activeTabID === overTabID) {
    return current;
  }

  const fromIndex = current.tabs.findIndex((tab) => tab.id === activeTabID);
  const toIndex = current.tabs.findIndex((tab) => tab.id === overTabID);
  if (fromIndex === -1 || toIndex === -1) {
    return current;
  }

  const movedTab = current.tabs[fromIndex];
  if (isProtectedContextPanelTab(movedTab)) {
    return current;
  }

  const tabs = [...current.tabs];
  const [moved] = tabs.splice(fromIndex, 1);
  if (!moved) {
    return current;
  }

  const summaryIndex = tabs.findIndex((tab) => tab.mode === moved.mode && isContextPanelSummaryTab(tab));
  const insertAt = summaryIndex !== -1 && toIndex <= summaryIndex ? summaryIndex + 1 : toIndex;
  tabs.splice(insertAt, 0, moved);

  return {
    ...current,
    tabs,
    touchedAt: Date.now(),
  };
};

export const setContextPanelTabTargetPath = (
  current: ContextPanelDirectoryState,
  tabID: string,
  targetPath: string,
): ContextPanelDirectoryState => ({
  ...current,
  tabs: current.tabs.map((tab) =>
    tab.id === tabID ? { ...tab, targetPath } : tab,
  ),
});

export const moveContextPanelFileTabs = (
  current: ContextPanelDirectoryState,
  fromPath: string,
  toPath: string,
): ContextPanelDirectoryState => {
  const renamed = new Map<string, string>();
  const movedIds = new Set<string>();
  const tabs = current.tabs.map((tab) => {
    if (tab.mode !== 'file' || !tab.targetPath) return tab;
    const targetPath = rebaseMovedPath(tab.targetPath, fromPath, toPath);
    if (targetPath === null) return tab;
    const keyFollowsPath = tab.dedupeKey === tab.targetPath;
    const dedupeKey = keyFollowsPath ? targetPath : tab.dedupeKey;
    const id = keyFollowsPath ? buildContextPanelTabID(tab.mode, dedupeKey) : tab.id;
    renamed.set(tab.id, id);
    movedIds.add(id);
    return { ...tab, targetPath, dedupeKey, id };
  });
  if (movedIds.size === 0) return current;

  let next: ContextPanelDirectoryState = {
    ...current,
    tabs: tabs.filter((tab, index) => tab !== current.tabs[index] || !movedIds.has(tab.id)),
    touchedAt: Date.now(),
  };
  for (const zone of CONTEXT_ZONES) {
    const activeTabId = getZoneView(current, zone).activeTabId;
    const renamedId = activeTabId ? renamed.get(activeTabId) : undefined;
    if (renamedId) next = withZoneView(next, zone, { activeTabId: renamedId });
  }
  return next;
};

export const withoutForeignComparisons = (
  byDirectory: Record<string, ContextPanelDirectoryState>,
): Record<string, ContextPanelDirectoryState> => {
  const isForeign = (tab: ContextPanelTab) => tab.mode === 'diff' && tab.targetDirectory !== null;
  if (!Object.values(byDirectory).some((panel) => panel.tabs.some(isForeign))) return byDirectory;
  return Object.fromEntries(Object.entries(byDirectory).map(([directory, panel]) => [directory, panel.tabs.some(isForeign)
    ? { ...panel, tabs: panel.tabs.map((tab) => (isForeign(tab) ? { ...tab, targetDirectory: null } : tab)) }
    : panel]));
};

const legacyDirectoryEntrySchema = z.object({
  activeTabId: z.string().nullable().optional().catch(null),
  zones: z.unknown().optional(),
  tabs: z.array(z.object({
    id: z.string(),
    mode: z.string(),
  }).passthrough()).catch([]),
  touchedAt: z.number().finite().optional().catch(undefined),
}).passthrough();

const legacyDirectoryMapSchema = z.record(z.string(), legacyDirectoryEntrySchema.catch({ tabs: [] }));

export const collectLegacyZoneSizes = (value: unknown): LegacyZoneSizes[] => {
  const parsed = legacyDirectoryMapSchema.safeParse(value);
  if (!parsed.success) return [];
  const legacySizes: LegacyZoneSizes[] = [];
  for (const [rawDirectory, entry] of Object.entries(parsed.data)) {
    const directory = normalizeDirectoryPath(rawDirectory);
    if (!directory) continue;
    const tabModes = new Map<string, string>();
    for (const rawTab of entry.tabs) {
      tabModes.set(rawTab.id, rawTab.mode);
    }
    const zones = zoneViewsSchema.parse(entry.zones);
    const savedSizes = persistedZoneSizesSchema.parse(entry);
    const sizes: Partial<Record<ContextZone, number>> = {};
    for (const zone of CONTEXT_ZONES) {
      let pixels = savedSizes.sizeByZone?.[zone];
      if (!savedSizes.sizeByZone) {
        const rawActiveId = zone === 'right' ? (entry.activeTabId ?? null) : zones[zone].activeTabId;
        const mode = rawActiveId ? tabModes.get(rawActiveId) : undefined;
        pixels = mode ? (zone === 'bottom' ? savedSizes.heightByMode : savedSizes.widthByMode)[mode] : undefined;
      }
      if (pixels !== undefined) sizes[zone] = clampContextZoneSize(zone, pixels);
    }
    const touchedAt = entry.touchedAt ?? Date.now();
    legacySizes.push({ sizes, touchedAt });
  }
  return legacySizes;
};

const rawDirectoryMapSchema = z.record(z.string(), z.unknown());
const rawDirectoryStateSchema = z.object({
  isOpen: z.boolean().optional(),
  expanded: z.boolean().optional(),
  zones: z.unknown().optional(),
  tabs: z.unknown().optional(),
  activeTabId: z.string().nullable().optional(),
  touchedAt: z.number().finite().optional(),
  mode: z.string().optional(),
  targetPath: z.string().nullable().optional(),
  targetDirectory: z.string().nullable().optional(),
  dedupeKey: z.string().nullable().optional(),
  label: z.string().nullable().optional(),
  ownerViews: z.unknown().optional(),
  lastActiveRightTabId: z.string().nullable().optional(),
  bottomTerminal: z.unknown().optional(),
});

export const sanitizeContextPanelByDirectory = (
  value: unknown,
): Record<string, ContextPanelDirectoryState> => {
  const parsedSource = rawDirectoryMapSchema.safeParse(value);
  if (!parsedSource.success) {
    return {};
  }

  const next: Record<string, ContextPanelDirectoryState> = {};

  for (const [rawDirectory, rawState] of Object.entries(parsedSource.data)) {
    const directory = normalizeDirectoryPath(rawDirectory);
    if (!directory) {
      continue;
    }
    const parsedState = rawDirectoryStateSchema.safeParse(rawState);
    if (!parsedState.success) {
      continue;
    }
    const candidate = parsedState.data;

    let tabs = sanitizeContextPanelTabs(candidate.tabs).filter((tab) => tab.mode !== 'terminal');
    let activeTabId = candidate.activeTabId ?? null;
    if (tabs.some((tab) => tab.mode === 'subagents' && !isContextPanelSummaryTab(tab))) {
      const detail = tabs.find((tab) => tab.mode === 'subagents' && !isContextPanelSummaryTab(tab));
      tabs = ensureSubagentsSummaryTab(tabs, detail?.ownerSessionId ?? null, detail?.ownerKey);
    }

    if (tabs.length === 0 && (candidate.mode === 'home' || candidate.mode === 'diff' || candidate.mode === 'file' || candidate.mode === 'context' || candidate.mode === 'chat' || candidate.mode === 'tasks')) {
      tabs = [createContextPanelTab({
        mode: candidate.mode,
        targetPath: candidate.targetPath ?? null,
        targetDirectory: candidate.targetDirectory,
        dedupeKey: candidate.dedupeKey ?? null,
        label: candidate.label ?? null,
      })];
      activeTabId = tabs[0]?.id ?? null;
    }

    const resolvedActiveTabId = resolveActiveContextPanelTabID(tabs, activeTabId);
    const clampedTabs = clampContextPanelTabs(tabs, CONTEXT_PANEL_MAX_TABS, resolvedActiveTabId);

    const resolvedTabId = resolveActiveContextPanelTabID(clampedTabs, resolvedActiveTabId);
    const zones = keepZoneViewsOnTabs(zoneViewsSchema.parse(candidate.zones), new Set(clampedTabs.map((tab) => tab.id)));
    const touchedAt = candidate.touchedAt ?? Date.now();
    const lastActiveRightTabId = candidate.lastActiveRightTabId
      && clampedTabs.some((tab) => tab.id === candidate.lastActiveRightTabId && tab.mode !== 'home')
      ? candidate.lastActiveRightTabId
      : null;

    next[directory] = {
      isOpen: candidate.isOpen === true && resolvedTabId !== null,
      expanded: candidate.expanded === true && candidate.isOpen === true && resolvedTabId !== null,
      tabs: clampedTabs,
      activeTabId: resolvedTabId,
      lastActiveRightTabId,
      bottomTerminal: bottomTerminalSchema.parse(candidate.bottomTerminal),
      zones,
      touchedAt,
      ownerViews: sanitizeOwnerViews(candidate.ownerViews),
    };
  }

  return next;
};

export const clampContextPanelRoots = (
  byDirectory: Record<string, ContextPanelDirectoryState>,
  maxRoots: number
): Record<string, ContextPanelDirectoryState> => {
  const entries = Object.entries(byDirectory);
  if (entries.length <= maxRoots) {
    return byDirectory;
  }

  entries.sort((a, b) => (b[1]?.touchedAt ?? 0) - (a[1]?.touchedAt ?? 0));
  const next: Record<string, ContextPanelDirectoryState> = {};
  for (const [directory, state] of entries.slice(0, maxRoots)) {
    next[directory] = state;
  }
  return next;
};
