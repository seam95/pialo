import { describe, expect, test } from 'bun:test';
import {
  carryShownSurfaces,
  carrySurfaceToZone,
  CLOSED_ZONE_VIEW,
  isZoneShown,
  railDockOf,
  resolveZoneActiveTab,
  keepZoneViewsOnTabs,
  withRailDock,
  zonePlacementSchema,
  zoneViewsSchema,
  settleZones,
  shownContextModes,
  type ContextZonePlacement,
  type ZonedPanel,
} from './zones';

const tab = (id: string, mode: 'file' | 'context' | 'terminal' | 'diff', touchedAt = 1) => ({ id, mode, touchedAt });

const panel = (patch: Partial<ZonedPanel> = {}): ZonedPanel => ({
  isOpen: false,
  expanded: false,
  activeTabId: null,
  tabs: [tab('diff', 'diff'), tab('file:a', 'file'), tab('terminal', 'terminal')],
  zones: { left: CLOSED_ZONE_VIEW, bottom: CLOSED_ZONE_VIEW },
  ...patch,
});

describe('workspace zones', () => {
  test('a zone never shows a tab whose surface is placed elsewhere', () => {
    const placement: ContextZonePlacement = { file: 'left' };
    const state = panel({ isOpen: true, activeTabId: 'file:a' });

    // The right zone named the file tab before Files moved left.
    expect(resolveZoneActiveTab(state, placement, 'right')?.id).toBe('terminal');
    expect(resolveZoneActiveTab(state, placement, 'left')?.id).toBe('file:a');
  });

  test('shown modes list one surface per open zone', () => {
    const placement: ContextZonePlacement = { terminal: 'bottom' };
    const state = panel({
      isOpen: true,
      activeTabId: 'diff',
      zones: { left: CLOSED_ZONE_VIEW, bottom: { isOpen: true, expanded: false, activeTabId: 'terminal' } },
    });

    expect([...shownContextModes(state, placement)].sort()).toEqual(['diff', 'terminal']);
    expect(isZoneShown(state, placement, 'left')).toBe(false);
  });

  test('settling closes a zone left without tabs and drops its expansion', () => {
    const state = panel({ zones: { left: { isOpen: true, expanded: true, activeTabId: 'gone' }, bottom: CLOSED_ZONE_VIEW } });

    expect(settleZones(state, {}).zones.left).toEqual(CLOSED_ZONE_VIEW);
  });

  test('a surface on screen takes its zone along, and the zone it left closes', () => {
    const state = panel({ isOpen: true, expanded: true, activeTabId: 'file:a' });
    const moved = carrySurfaceToZone(state, 'file', 'right', 'left', { file: 'left' });

    expect(moved.zones.left).toEqual({ isOpen: true, expanded: false, activeTabId: 'file:a' });
    expect(moved.isOpen).toBe(false);
    expect(moved.expanded).toBe(false);
  });

  test('a surface off screen moves without opening anything', () => {
    const state = panel({ isOpen: true, activeTabId: 'diff' });
    const moved = carrySurfaceToZone(state, 'terminal', 'right', 'bottom', { terminal: 'bottom' });

    expect(moved.zones.bottom.isOpen).toBe(false);
    expect(moved.isOpen).toBe(true);
    expect(moved.activeTabId).toBe('diff');
  });

  test('placement keeps known surfaces in a known zone only', () => {
    expect(zonePlacementSchema.parse({
      file: 'left',
      terminal: 'bottom',
      git: 'right',
      diff: 'top',
      'plugin:notes-x': 'left',
      'not a mode': 'left',
    })).toEqual({ file: 'left', terminal: 'bottom' });
    expect(zonePlacementSchema.parse({ diff: 'right' })).toEqual({ diff: 'right' });
    expect(zonePlacementSchema.parse('left')).toEqual({});
    expect(zonePlacementSchema.parse(undefined)).toEqual({});
  });

  test('placement saved with the rail at the bottom keeps the rail and the surfaces placed elsewhere', () => {
    expect(zonePlacementSchema.parse({ '*': 'bottom', diff: 'right', terminal: 'bottom', file: 'left' }))
      .toEqual({ '*': 'bottom', diff: 'right', terminal: 'bottom', file: 'left' });
    expect(zonePlacementSchema.parse({ '*': 'left', diff: 'left' })).toEqual({ diff: 'left' });
    expect(railDockOf({})).toBe('right');
    expect(railDockOf(withRailDock({}, 'bottom'))).toBe('bottom');
    expect(withRailDock(withRailDock({ terminal: 'left' }, 'bottom'), 'right')).toEqual({ terminal: 'left' });
  });

  test('carryShownSurfaces moves active tabs to their new zones and clears expansion', () => {
    const carried = carryShownSurfaces(
      { '/repo': panel({ isOpen: true, expanded: true, activeTabId: 'diff', tabs: [tab('diff', 'diff')] }) },
      {},
      { '*': 'bottom' },
    );
    expect(carried['/repo']?.isOpen).toBe(false);
    expect(carried['/repo']?.expanded).toBe(false);
    expect(carried['/repo']?.zones.bottom).toEqual({ isOpen: true, expanded: false, activeTabId: 'diff' });
  });

  test('stored zone views load closed when missing, malformed or pointing at a closed tab', () => {
    const ids = new Set(['diff']);
    expect(keepZoneViewsOnTabs(zoneViewsSchema.parse(undefined), ids)).toEqual({ left: CLOSED_ZONE_VIEW, bottom: CLOSED_ZONE_VIEW });
    expect(keepZoneViewsOnTabs(zoneViewsSchema.parse({ left: 'open' }), ids)).toEqual({ left: CLOSED_ZONE_VIEW, bottom: CLOSED_ZONE_VIEW });
    expect(keepZoneViewsOnTabs(zoneViewsSchema.parse({ left: { isOpen: true, expanded: true, activeTabId: 'gone' } }), ids).left).toEqual(CLOSED_ZONE_VIEW);
    expect(keepZoneViewsOnTabs(zoneViewsSchema.parse({ bottom: { isOpen: true, expanded: false, activeTabId: 'diff' } }), ids).bottom)
      .toEqual({ isOpen: true, expanded: false, activeTabId: 'diff' });
  });
});
