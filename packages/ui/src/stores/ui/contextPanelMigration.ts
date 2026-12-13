import { z } from 'zod';
import type { ContextZonePlacement } from '@/lib/workspace/zones';
import { CONTEXT_ZONES, getZoneView, settleZones, withZoneView, zoneOfMode } from '@/lib/workspace/zones';
import { ensureSubagentsSummaryTab } from './contextPanelState';
import {
  buildSubagentSessionTabDedupeKey,
  createContextPanelTab,
  parsePiSubagentTabDedupeKey,
  parseSessionTabDedupeKey,
} from './contextTabs';
import type { ContextPanelDirectoryState, ContextPanelTab } from './types';

export type ContextPanelChildParentResolver = (childSessionId: string) => string | null;

export const migrateContextPanelTabV35 = (
  tab: ContextPanelTab,
  resolveChildParent: ContextPanelChildParentResolver,
): ContextPanelTab => {
  if (tab.mode === 'chat') {
    const pi = parsePiSubagentTabDedupeKey(tab.dedupeKey);
    if (pi) {
      return createContextPanelTab({
        mode: 'subagents',
        dedupeKey: tab.dedupeKey,
        label: tab.label,
        sessionTitleFallback: tab.sessionTitleFallback,
        readOnly: true,
        ownerSessionId: pi.sessionId,
      });
    }

    const childSessionId = parseSessionTabDedupeKey(tab.dedupeKey);
    if (childSessionId && tab.readOnly) {
      const parentSessionId = resolveChildParent(childSessionId);
      if (parentSessionId) {
        return createContextPanelTab({
          mode: 'subagents',
          dedupeKey: buildSubagentSessionTabDedupeKey(childSessionId),
          label: tab.label,
          sessionTitleFallback: tab.sessionTitleFallback,
          readOnly: true,
          targetDirectory: tab.targetDirectory,
          ownerSessionId: parentSessionId,
        });
      }
    }
  }

  return tab;
};

export const migrateContextPanelDirectoryV35 = (
  panel: ContextPanelDirectoryState,
  placement: ContextZonePlacement,
  resolveChildParent: ContextPanelChildParentResolver,
): ContextPanelDirectoryState => {
  const replacements = new Map<string, ContextPanelTab>();
  const seen = new Set<string>();
  const migratedTabs: ContextPanelTab[] = [];

  for (const tab of panel.tabs) {
    const migrated = migrateContextPanelTabV35(tab, resolveChildParent);
    if (seen.has(migrated.id)) {
      const index = migratedTabs.findIndex((candidate) => candidate.id === migrated.id);
      if (index !== -1 && migrated.touchedAt > migratedTabs[index].touchedAt) migratedTabs[index] = migrated;
      replacements.set(tab.id, migratedTabs.find((candidate) => candidate.id === migrated.id) ?? migrated);
      continue;
    }
    seen.add(migrated.id);
    replacements.set(tab.id, migrated);
    migratedTabs.push(migrated);
  }

  const hasSubagentsDetail = migratedTabs.some((tab) => tab.mode === 'subagents' && tab.dedupeKey !== 'subagents');
  const detailOwner = migratedTabs.find((tab) => tab.mode === 'subagents' && tab.dedupeKey !== 'subagents')?.ownerSessionId ?? null;
  const tabs = hasSubagentsDetail ? ensureSubagentsSummaryTab(migratedTabs, detailOwner) : migratedTabs;

  let next: ContextPanelDirectoryState = { ...panel, tabs };
  for (const zone of CONTEXT_ZONES) {
    const view = getZoneView(panel, zone);
    const migrated = view.activeTabId ? replacements.get(view.activeTabId) : undefined;
    if (!migrated) continue;

    const targetZone = zoneOfMode(placement, migrated.mode);
    if (targetZone === zone) {
      next = withZoneView(next, zone, { activeTabId: migrated.id, isOpen: view.isOpen });
      continue;
    }

    const targetView = getZoneView(next, targetZone);
    const targetActive = targetView.activeTabId
      ? next.tabs.find((tab) => tab.id === targetView.activeTabId) ?? null
      : null;
    if (!targetView.isOpen || !targetActive) {
      next = withZoneView(next, targetZone, { activeTabId: migrated.id, isOpen: view.isOpen });
    }
  }

  return settleZones(next, placement);
};

export const migrateContextPanelByDirectoryV35 = (
  panels: Record<string, ContextPanelDirectoryState>,
  placement: ContextZonePlacement,
  resolveChildParent: ContextPanelChildParentResolver,
): Record<string, ContextPanelDirectoryState> => Object.fromEntries(
  Object.entries(panels).map(([directory, panel]) => [
    directory,
    migrateContextPanelDirectoryV35(panel, placement, resolveChildParent),
  ]),
);

const rawZoneV37Schema = z.object({
  isOpen: z.boolean().optional(),
  expanded: z.boolean().optional(),
  activeTabId: z.string().nullable().optional(),
}).passthrough();

const rawTabV37Schema = z.object({
  id: z.string().optional(),
  mode: z.string().optional(),
}).passthrough();

const rawPanelV37Schema = z.object({
  isOpen: z.boolean().optional(),
  expanded: z.boolean().optional(),
  mode: z.string().optional(),
  activeTabId: z.string().nullable().optional(),
  touchedAt: z.number().finite().optional(),
  tabs: z.array(z.unknown()).optional(),
  zones: z.object({
    left: rawZoneV37Schema.optional(),
    bottom: rawZoneV37Schema.optional(),
  }).passthrough().optional(),
}).passthrough();

const rawRecordV37Schema = z.record(z.string(), z.unknown());

type RawZoneV37 = z.infer<typeof rawZoneV37Schema>;

const migrateZoneActiveIdV37 = (
  zone: RawZoneV37 | undefined,
  gitTabIds: ReadonlySet<string>,
  targetDiffId: string,
): RawZoneV37 | undefined => {
  if (!zone) return zone;
  if (!zone.activeTabId || !gitTabIds.has(zone.activeTabId)) return zone;
  return { ...zone, activeTabId: targetDiffId };
};

export interface PersistedUIStateV37Input {
  contextSurfaceZones?: unknown;
  contextRailOrder?: unknown;
  contextRailHiddenSurfaces?: unknown;
  contextPanelByDirectory?: unknown;
  diffFileListMode?: unknown;
}

export const migrateUnifiedChangesStateV37 = (state: PersistedUIStateV37Input): void => {
  const parsedPlacement = rawRecordV37Schema.safeParse(state.contextSurfaceZones);
  if (parsedPlacement.success) {
    const rawPlacement: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsedPlacement.data)) {
      const parsedValue = z.string().safeParse(value);
      if (parsedValue.success) rawPlacement[key] = parsedValue.data;
    }
    if ((rawPlacement.git === 'left' || rawPlacement.git === 'bottom')
      && rawPlacement.diff !== 'left' && rawPlacement.diff !== 'bottom') {
      rawPlacement.diff = rawPlacement.git;
    }
    delete rawPlacement.git;
    state.contextSurfaceZones = rawPlacement;
  }

  const parsedOrder = z.array(z.unknown()).safeParse(state.contextRailOrder);
  if (parsedOrder.success) {
    const seen = new Set<string>();
    const migratedOrder: string[] = [];
    for (const entry of parsedOrder.data) {
      const parsedEntry = z.string().safeParse(entry);
      if (!parsedEntry.success || !parsedEntry.data.trim()) continue;
      const mapped = parsedEntry.data === 'git' ? 'diff' : parsedEntry.data;
      if (seen.has(mapped)) continue;
      seen.add(mapped);
      migratedOrder.push(mapped);
    }
    state.contextRailOrder = migratedOrder;
  }

  const parsedHidden = z.array(z.unknown()).safeParse(state.contextRailHiddenSurfaces);
  if (parsedHidden.success) {
    const hidden: string[] = [];
    for (const entry of parsedHidden.data) {
      const parsedEntry = z.string().safeParse(entry);
      if (parsedEntry.success && parsedEntry.data.trim() !== '') {
        hidden.push(parsedEntry.data);
      }
    }
    const hidGit = hidden.includes('git');
    const hidDiff = hidden.includes('diff');
    const withoutBoth = hidden.filter((id) => id !== 'git' && id !== 'diff');
    state.contextRailHiddenSurfaces = hidGit && hidDiff ? [...withoutBoth, 'diff'] : withoutBoth;
  }

  const resolvedPlacement = rawRecordV37Schema.safeParse(state.contextSurfaceZones);
  const diffZoneValue = resolvedPlacement.success ? resolvedPlacement.data.diff : undefined;
  const diffTargetZone = diffZoneValue === 'left' || diffZoneValue === 'bottom'
    ? diffZoneValue
    : 'right';

  const parsedPanels = rawRecordV37Schema.safeParse(state.contextPanelByDirectory);
  if (parsedPanels.success) {
    const nextByDirectory: Record<string, z.infer<typeof rawPanelV37Schema> | unknown> = {};
    for (const [directory, rawEntry] of Object.entries(parsedPanels.data)) {
      const parsedPanel = rawPanelV37Schema.safeParse(rawEntry);
      if (!parsedPanel.success) {
        nextByDirectory[directory] = rawEntry;
        continue;
      }

      const rawPanel = parsedPanel.data;
      if (!rawPanel.tabs) {
        if (rawPanel.mode === 'git') {
          nextByDirectory[directory] = {
            ...rawPanel,
            mode: 'diff',
            activeTabId: 'diff',
            tabs: [{
              id: 'diff',
              mode: 'diff',
              dedupeKey: 'diff',
              targetPath: null,
              targetDirectory: null,
              label: null,
              stagedDiff: false,
              diffScope: 'working',
              touchedAt: rawPanel.touchedAt ?? Date.now(),
            }],
          };
        } else {
          nextByDirectory[directory] = rawEntry;
        }
        continue;
      }

      const validTabs: Array<z.infer<typeof rawTabV37Schema>> = [];
      for (const candidate of rawPanel.tabs) {
        const parsedTab = rawTabV37Schema.safeParse(candidate);
        if (parsedTab.success) validTabs.push(parsedTab.data);
      }

      const gitTabIds = new Set<string>();
      for (const rawTab of validTabs) {
        if (rawTab.mode === 'git' && rawTab.id) {
          gitTabIds.add(rawTab.id);
        }
      }

      if (gitTabIds.size === 0) {
        nextByDirectory[directory] = rawEntry;
        continue;
      }

      const existingDiffTab = validTabs.find((rawTab) => rawTab.mode === 'diff' && rawTab.id);
      const targetDiffId = existingDiffTab?.id ?? 'diff';
      let converted = false;
      const migratedTabs: Array<z.infer<typeof rawTabV37Schema>> = [];

      for (const rawTab of validTabs) {
        if (rawTab.mode === 'git') {
          if (existingDiffTab || converted) continue;
          converted = true;
          migratedTabs.push({
            ...rawTab,
            id: 'diff',
            mode: 'diff',
            dedupeKey: 'diff',
            targetPath: null,
            targetDirectory: null,
            label: null,
            stagedDiff: false,
            diffScope: 'working',
          });
          continue;
        }
        migratedTabs.push(rawTab);
      }

      const rawZones = rawPanel.zones;
      const wasOpenOnGit = (zone: RawZoneV37 | undefined): boolean => Boolean(
        zone && zone.isOpen === true && zone.activeTabId && gitTabIds.has(zone.activeTabId)
      );
      const gitWasOpen = wasOpenOnGit(rawPanel)
        || wasOpenOnGit(rawZones?.left)
        || wasOpenOnGit(rawZones?.bottom);

      let updatedRight: z.infer<typeof rawPanelV37Schema> = {
        ...rawPanel,
        activeTabId: rawPanel.activeTabId && gitTabIds.has(rawPanel.activeTabId)
          ? targetDiffId
          : rawPanel.activeTabId,
      };
      let nextLeft = migrateZoneActiveIdV37(rawZones?.left, gitTabIds, targetDiffId);
      let nextBottom = migrateZoneActiveIdV37(rawZones?.bottom, gitTabIds, targetDiffId);

      if (gitWasOpen) {
        if (diffTargetZone === 'right' && updatedRight.isOpen !== true) {
          updatedRight = { ...updatedRight, isOpen: true, activeTabId: targetDiffId };
        } else if (diffTargetZone === 'left' && nextLeft?.isOpen !== true) {
          nextLeft = { ...(nextLeft ?? { expanded: false }), isOpen: true, activeTabId: targetDiffId };
        } else if (diffTargetZone === 'bottom' && nextBottom?.isOpen !== true) {
          nextBottom = { ...(nextBottom ?? { expanded: false }), isOpen: true, activeTabId: targetDiffId };
        }
      }

      const nextZones = rawZones || nextLeft !== undefined || nextBottom !== undefined
        ? (() => {
            const zonesObj: NonNullable<z.infer<typeof rawPanelV37Schema>['zones']> = { ...(rawZones ?? {}) };
            if (nextLeft !== undefined) zonesObj.left = nextLeft;
            if (nextBottom !== undefined) zonesObj.bottom = nextBottom;
            return zonesObj;
          })()
        : undefined;

      nextByDirectory[directory] = {
        ...updatedRight,
        tabs: migratedTabs,
        zones: nextZones,
      };
    }
    state.contextPanelByDirectory = nextByDirectory;
  }

  state.diffFileListMode = 'tree';
};
