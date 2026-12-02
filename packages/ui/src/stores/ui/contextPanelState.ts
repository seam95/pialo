import { z } from 'zod';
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
import type { ContextPanelTab, ContextPanelTabDescriptor, ContextPanelDirectoryState, LegacyZoneSizes } from './types';
import {
  CONTEXT_PANEL_MAX_TABS,
  CONTEXT_SUBAGENTS_SUMMARY_KEY,
  isContextPanelSummaryTab,
  isProtectedContextPanelTab,
  normalizeDirectoryPath,
  clampContextZoneSize,
  buildContextPanelTabID,
  createContextPanelTab,
  clampContextPanelTabs,
  sanitizeContextPanelTabs,
  resolveActiveContextPanelTabID,
} from './contextTabs';

const MAX_CONTEXT_PANEL_OWNER_VIEWS = 8;

const ownerModeViewSchema = z.object({
  activeTabId: z.string().nullable().catch(null),
  isOpen: z.boolean().catch(false),
}).catch({ activeTabId: null, isOpen: false });

const ownerViewSchema = z.object({
  chat: ownerModeViewSchema,
  subagents: ownerModeViewSchema,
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
    const tabs = sanitizeContextPanelTabs(prev.tabs);
    return settleZones({
      ...prev,
      tabs,
      zones: keepZoneViewsOnTabs(zoneViewsSchema.parse(prev.zones), new Set(tabs.map((tab) => tab.id))),
      touchedAt: Date.now(),
    }, placement);
  }

  return {
    isOpen: false,
    expanded: false,
    tabs: [],
    activeTabId: null,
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
  const nextTab = createContextPanelTab(descriptor);
  let baseTabs = nextTab.mode === 'file' && nextTab.targetPath
    ? current.tabs.filter((tab) => !(tab.mode === 'file' && !tab.targetPath))
    : current.tabs;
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

  const zone = zoneOfMode(placement, nextTab.mode);
  const view = getZoneView(current, zone);
  const activeTabId = reveal
    ? nextTab.id
    : resolveZoneActiveTabId(current.tabs, placement, zone, view.activeTabId) ?? nextTab.id;
  const clampedTabs = clampContextPanelTabs(tabs, CONTEXT_PANEL_MAX_TABS, activeTabId);

  return settleZones(withZoneView({
    ...current,
    tabs: clampedTabs,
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
  options?: { dropFilePlaceholder?: boolean },
): ContextPanelDirectoryState => {
  const requested = new Set(tabIds);
  const closed = new Set([...requested].filter((id) => {
    const tab = current.tabs.find((candidate) => candidate.id === id);
    return tab ? !isProtectedContextPanelTab(tab) : false;
  }));
  if (closed.size === 0) return current;
  const closedTabs = current.tabs.filter((tab) => closed.has(tab.id));
  let nextTabs = current.tabs.filter((tab) => !closed.has(tab.id));
  if (nextTabs.length === current.tabs.length) {
    return current;
  }

  const mostRecent = (list: readonly ContextPanelTab[]): ContextPanelTab | null => (
    list.length > 0 ? list.reduce((best, tab) => (tab.touchedAt >= best.touchedAt ? tab : best)) : null
  );

  const views: Partial<Record<ContextZone, Partial<ContextZoneView>>> = {};
  for (const zone of CONTEXT_ZONES) {
    const view = getZoneView(current, zone);
    const activeClosed = view.activeTabId ? closed.has(view.activeTabId) : false;
    if (!activeClosed) continue;

    const activeMode = closedTabs.find((tab) => tab.id === view.activeTabId)?.mode ?? null;
    const nextZoneTabs = nextTabs.filter((tab) => zoneOfMode(placement, tab.mode) === zone);
    const sameModeTabs = activeMode ? nextZoneTabs.filter((tab) => tab.mode === activeMode) : [];
    const nextSameModeTab = mostRecent(sameModeTabs);

    if (activeMode === 'subagents') {
      const summary = nextZoneTabs.find((tab) => tab.mode === 'subagents' && isContextPanelSummaryTab(tab));
      const fallback = summary ?? mostRecent(nextZoneTabs);
      views[zone] = fallback
        ? { activeTabId: fallback.id, isOpen: true }
        : { activeTabId: null, isOpen: false, expanded: false };
      continue;
    }

    if (activeMode === 'file' && !nextSameModeTab && !options?.dropFilePlaceholder && closedTabs.some((tab) => tab.mode === 'file' && tab.targetPath)) {
      const placeholder = createContextPanelTab({ mode: 'file' });
      nextTabs = [...nextTabs, placeholder];
      views[zone] = { activeTabId: placeholder.id };
      continue;
    }

    const nextTab = nextSameModeTab ?? mostRecent(nextZoneTabs);
    views[zone] = nextTab
      ? { activeTabId: nextTab.id }
      : { activeTabId: null, isOpen: false, expanded: false };
  }

  let next: ContextPanelDirectoryState = { ...current, tabs: nextTabs, touchedAt: Date.now() };
  for (const zone of CONTEXT_ZONES) {
    const patch = views[zone];
    if (patch) next = withZoneView(next, zone, patch);
  }
  return settleZones(next, placement);
};

export const reorderContextPanelTabs = (
  current: ContextPanelDirectoryState,
  activeTabID: string,
  overTabID: string,
  options?: { groupByMode?: boolean },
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

  if (options?.groupByMode) {
    const movedGroup = current.tabs.filter((tab) => tab.mode === movedTab.mode && !isProtectedContextPanelTab(tab));
    const movedIds = new Set(movedGroup.map((tab) => tab.id));
    if (movedIds.has(overTabID)) {
      return current;
    }

    const tabs = current.tabs.filter((tab) => !movedIds.has(tab.id));
    const targetIndex = tabs.findIndex((tab) => tab.id === overTabID);
    if (targetIndex === -1) {
      return current;
    }

    const movingRight = fromIndex < toIndex;
    const rawInsertAt = movingRight ? targetIndex + 1 : targetIndex;
    const summaryIndex = tabs.findIndex((tab) => tab.mode === movedTab.mode && isContextPanelSummaryTab(tab));
    const insertAt = summaryIndex !== -1 && rawInsertAt <= summaryIndex ? summaryIndex + 1 : rawInsertAt;
    tabs.splice(insertAt, 0, ...movedGroup);

    return {
      ...current,
      tabs,
      touchedAt: Date.now(),
    };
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

export const sanitizeContextPanelByDirectory = (
  value: unknown,
  legacySizes?: LegacyZoneSizes[],
): Record<string, ContextPanelDirectoryState> => {
  if (!value || typeof value !== 'object') {
    return {};
  }

  const source = value as Record<string, unknown>;
  const next: Record<string, ContextPanelDirectoryState> = {};

  for (const [rawDirectory, rawState] of Object.entries(source)) {
    const directory = normalizeDirectoryPath(rawDirectory);
    if (!directory || !rawState || typeof rawState !== 'object') {
      continue;
    }

    const candidate = rawState as {
      isOpen?: unknown;
      expanded?: unknown;
      zones?: unknown;
      tabs?: unknown;
      activeTabId?: unknown;
      touchedAt?: unknown;
      mode?: unknown;
      targetPath?: unknown;
      targetDirectory?: string | null;
      dedupeKey?: unknown;
      label?: unknown;
      ownerViews?: unknown;
    };

    let tabs = sanitizeContextPanelTabs(candidate.tabs);
    let activeTabId = typeof candidate.activeTabId === 'string' ? candidate.activeTabId : null;
    if (tabs.some((tab) => tab.mode === 'subagents' && !isContextPanelSummaryTab(tab))) {
      const detail = tabs.find((tab) => tab.mode === 'subagents' && !isContextPanelSummaryTab(tab));
      tabs = ensureSubagentsSummaryTab(tabs, detail?.ownerSessionId ?? null, detail?.ownerKey);
    }

    if (tabs.length === 0 && (candidate.mode === 'diff' || candidate.mode === 'file' || candidate.mode === 'context' || candidate.mode === 'chat' || candidate.mode === 'terminal')) {
      tabs = [createContextPanelTab({
        mode: candidate.mode,
        targetPath: typeof candidate.targetPath === 'string' ? candidate.targetPath : null,
        targetDirectory: candidate.targetDirectory,
        dedupeKey: typeof candidate.dedupeKey === 'string' ? candidate.dedupeKey : null,
        label: typeof candidate.label === 'string' ? candidate.label : null,
      })];
      activeTabId = tabs[0]?.id ?? null;
    }

    const resolvedActiveTabId = resolveActiveContextPanelTabID(tabs, activeTabId);
    const clampedTabs = clampContextPanelTabs(tabs, CONTEXT_PANEL_MAX_TABS, resolvedActiveTabId);

    const resolvedTabId = resolveActiveContextPanelTabID(clampedTabs, resolvedActiveTabId);
    const zones = keepZoneViewsOnTabs(zoneViewsSchema.parse(candidate.zones), new Set(clampedTabs.map((tab) => tab.id)));
    const touchedAt = typeof candidate.touchedAt === 'number' && Number.isFinite(candidate.touchedAt)
      ? candidate.touchedAt
      : Date.now();
    if (legacySizes) {
      const savedSizes = persistedZoneSizesSchema.parse(rawState);
      const sizes: Partial<Record<ContextZone, number>> = {};
      for (const zone of CONTEXT_ZONES) {
        let pixels = savedSizes.sizeByZone?.[zone];
        if (!savedSizes.sizeByZone) {
          const zoneTabId = zone === 'right' ? resolvedTabId : zones[zone].activeTabId;
          const mode = clampedTabs.find((tab) => tab.id === zoneTabId)?.mode;
          pixels = mode ? (zone === 'bottom' ? savedSizes.heightByMode : savedSizes.widthByMode)[mode] : undefined;
        }
        if (pixels !== undefined) sizes[zone] = clampContextZoneSize(zone, pixels);
      }
      legacySizes.push({ sizes, touchedAt });
    }

    next[directory] = {
      isOpen: candidate.isOpen === true,
      expanded: candidate.expanded === true,
      tabs: clampedTabs,
      activeTabId: resolvedTabId,
      zones,
      touchedAt,
      ownerViews: sanitizeOwnerViews(candidate.ownerViews),
    };
  }

  return next;
};

export const setEmptyContextZone = (
  current: Record<string, Partial<Record<ContextZone, boolean>>>,
  directory: string,
  zone: ContextZone,
  open: boolean,
) => {
  const entry = current[directory];
  const wasOpen = Boolean(entry?.[zone]);
  if (wasOpen === open) {
    return current;
  }
  if (open) {
    return { ...current, [directory]: { ...entry, [zone]: true } };
  }
  if (!entry) {
    return current;
  }
  const nextEntry = { ...entry };
  delete nextEntry[zone];
  if (Object.keys(nextEntry).length === 0) {
    const next = { ...current };
    delete next[directory];
    return next;
  }
  return { ...current, [directory]: nextEntry };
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
