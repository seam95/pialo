import { z } from 'zod';
import type { ContextPanelMode } from '@/lib/surfaces/modes';

export type WorkspaceZone = 'right' | 'bottom';
export type ContextZone = WorkspaceZone;
export type RailDock = 'right' | 'bottom';

export const CONTEXT_ZONES: readonly ContextZone[] = ['right', 'bottom'];

export const RIGHT_TOOLS_DEFAULT_WIDTH = 684;
export const RIGHT_TOOLS_MIN_WIDTH = 330;
export const MAIN_AREA_MIN_WIDTH = 380;
export const WORKSPACE_DUAL_PANE_MIN_WIDTH = 710;
export const BOTTOM_TERMINAL_DEFAULT_HEIGHT = 308;
export const BOTTOM_TERMINAL_MIN_HEIGHT = 165;
export const UPPER_ROW_MIN_HEIGHT = 216;
export const NARROW_SINGLE_VIEW_MAX_WIDTH = 780;

export const resolveDefaultRightToolsWidth = (availableWidth: number | null): number => {
  if (availableWidth === null || !Number.isFinite(availableWidth) || availableWidth <= 0) {
    return RIGHT_TOOLS_DEFAULT_WIDTH;
  }
  const proportional = Math.round(availableWidth * 0.46);
  return Math.min(RIGHT_TOOLS_DEFAULT_WIDTH, Math.max(RIGHT_TOOLS_MIN_WIDTH, proportional));
};

export type ContextZonePlacement = Partial<Record<ContextPanelMode, ContextZone>> & { '*'?: 'bottom' };

export type ContextZoneView = {
  isOpen: boolean;
  expanded: boolean;
  activeTabId: string | null;
};

export const CLOSED_ZONE_VIEW: ContextZoneView = { isOpen: false, expanded: false, activeTabId: null };

export type MovedZoneViews = { left: ContextZoneView; bottom: ContextZoneView };

type ZonedTab = { id: string; mode: ContextPanelMode; touchedAt: number };

export type ZonedPanel<T extends ZonedTab = ZonedTab> = ContextZoneView & {
  tabs: readonly T[];
  zones: MovedZoneViews;
};

export const zoneOfMode = (mode: ContextPanelMode): WorkspaceZone => (
  mode === 'terminal' ? 'bottom' : 'right'
);

export const getZoneView = (panel: ZonedPanel, zone: ContextZone): ContextZoneView => (
  zone === 'right'
    ? { isOpen: panel.isOpen, expanded: panel.expanded, activeTabId: panel.activeTabId }
    : panel.zones.bottom
);

export const withZoneView = <P extends ZonedPanel>(panel: P, zone: ContextZone, patch: Partial<ContextZoneView>): P => (
  zone === 'right'
    ? { ...panel, ...patch }
    : { ...panel, zones: { ...panel.zones, bottom: { ...panel.zones.bottom, ...patch } } }
);

const tabsInZone = <T extends ZonedTab>(tabs: readonly T[], zone: ContextZone): T[] => (
  tabs.filter((tab) => zoneOfMode(tab.mode) === zone)
);

export const resolveZoneActiveTabId = (
  tabs: readonly ZonedTab[],
  _placement: ContextZonePlacement,
  zone: ContextZone,
  activeTabId: string | null,
): string | null => {
  const zoneTabs = tabsInZone(tabs, zone);
  if (activeTabId && zoneTabs.some((tab) => tab.id === activeTabId)) return activeTabId;
  return zoneTabs.at(-1)?.id ?? null;
};

export const resolveZoneActiveTab = <T extends ZonedTab>(
  panel: ZonedPanel<T>,
  placement: ContextZonePlacement,
  zone: ContextZone,
): T | null => {
  const id = resolveZoneActiveTabId(panel.tabs, placement, zone, getZoneView(panel, zone).activeTabId);
  return id ? panel.tabs.find((tab) => tab.id === id) ?? null : null;
};

export const shownContextModes = (panel: ZonedPanel | undefined, placement: ContextZonePlacement): Set<ContextPanelMode> => {
  const modes = new Set<ContextPanelMode>();
  if (!panel) return modes;
  if (getZoneView(panel, 'right').isOpen) {
    const tab = resolveZoneActiveTab(panel, placement, 'right');
    if (tab) modes.add(tab.mode);
  }
  return modes;
};

export const settleZones = <P extends ZonedPanel>(panel: P, placement: ContextZonePlacement): P => {
  let next = panel;
  for (const zone of CONTEXT_ZONES) {
    const view = getZoneView(next, zone);
    const activeTabId = resolveZoneActiveTabId(next.tabs, placement, zone, view.activeTabId);
    const isOpen = view.isOpen && activeTabId !== null;
    const expanded = view.expanded && isOpen;
    if (activeTabId !== view.activeTabId || isOpen !== view.isOpen || expanded !== view.expanded) {
      next = withZoneView(next, zone, { activeTabId, isOpen, expanded });
    }
  }
  return next;
};

const zoneViewSchema = z.object({
  isOpen: z.boolean().catch(false),
  expanded: z.boolean().catch(false),
  activeTabId: z.string().nullable().catch(null),
}).catch(CLOSED_ZONE_VIEW);

export const zoneViewsSchema = z.object({
  left: zoneViewSchema.default(CLOSED_ZONE_VIEW),
  bottom: zoneViewSchema.default(CLOSED_ZONE_VIEW),
}).catch({ left: CLOSED_ZONE_VIEW, bottom: CLOSED_ZONE_VIEW });

export const keepZoneViewsOnTabs = (views: MovedZoneViews, tabIds: ReadonlySet<string>): MovedZoneViews => {
  const keep = (view: ContextZoneView): ContextZoneView => {
    const activeTabId = view.activeTabId && tabIds.has(view.activeTabId) ? view.activeTabId : null;
    return { isOpen: view.isOpen && activeTabId !== null, expanded: view.expanded && view.isOpen && activeTabId !== null, activeTabId };
  };
  return { left: keep(views.left), bottom: keep(views.bottom) };
};
