import { describe, expect, test } from 'bun:test';
import {
  BOTTOM_TERMINAL_DEFAULT_HEIGHT,
  BOTTOM_TERMINAL_MIN_HEIGHT,
  CLOSED_ZONE_VIEW,
  MAIN_AREA_MIN_WIDTH,
  NARROW_SINGLE_VIEW_MAX_WIDTH,
  RIGHT_TOOLS_DEFAULT_WIDTH,
  RIGHT_TOOLS_MIN_WIDTH,
  UPPER_ROW_MIN_HEIGHT,
  WORKSPACE_DUAL_PANE_MIN_WIDTH,
  keepZoneViewsOnTabs,
  resolveDefaultRightToolsWidth,
  zoneOfMode,
  zoneViewsSchema,
} from './zones';

describe('workspace zones', () => {
  test('fixes terminal to bottom zone and every other mode to right zone', () => {
    expect(zoneOfMode('terminal')).toBe('bottom');
    for (const mode of ['home', 'diff', 'file', 'context', 'chat', 'subagents', 'tasks'] as const) {
      expect(zoneOfMode(mode)).toBe('right');
    }
  });

  test('exports V8 layout dimension constants', () => {
    expect(RIGHT_TOOLS_DEFAULT_WIDTH).toBe(684);
    expect(RIGHT_TOOLS_MIN_WIDTH).toBe(330);
    expect(MAIN_AREA_MIN_WIDTH).toBe(380);
    expect(WORKSPACE_DUAL_PANE_MIN_WIDTH).toBe(710);
    expect(BOTTOM_TERMINAL_DEFAULT_HEIGHT).toBe(308);
    expect(BOTTOM_TERMINAL_MIN_HEIGHT).toBe(165);
    expect(UPPER_ROW_MIN_HEIGHT).toBe(216);
    expect(NARROW_SINGLE_VIEW_MAX_WIDTH).toBe(780);
  });

  test('scales default right tools width proportionally on narrower desktop windows', () => {
    expect(resolveDefaultRightToolsWidth(null)).toBe(RIGHT_TOOLS_DEFAULT_WIDTH);
    expect(resolveDefaultRightToolsWidth(1024)).toBe(471);
    expect(resolveDefaultRightToolsWidth(640)).toBe(RIGHT_TOOLS_MIN_WIDTH);
    expect(resolveDefaultRightToolsWidth(1800)).toBe(RIGHT_TOOLS_DEFAULT_WIDTH);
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
