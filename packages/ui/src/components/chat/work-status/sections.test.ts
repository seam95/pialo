import { describe, expect, test } from 'bun:test';
import {
  WORK_STATUS_ITEM_IDS,
  WORK_STATUS_ITEM_LABEL_KEYS,
  areAllWorkStatusItemsHidden,
  getWorkStatusPanelPresentation,
  isWorkStatusItemVisible,
  migrateWorkStatusItemsV43,
  sanitizeWorkStatusHiddenItems,
  sanitizeWorkStatusItemOrder,
} from './sections';

describe('work status 11 flat item registry', () => {
  test('defines the 11 flat items in V8 default order with 1:1 label keys', () => {
    expect(WORK_STATUS_ITEM_IDS).toEqual([
      'project',
      'branch',
      'diff',
      'context',
      'cost',
      'images',
      'stats',
      'plan',
      'agents',
      'jobs',
      'pins',
    ]);
    expect(Object.keys(WORK_STATUS_ITEM_LABEL_KEYS).sort()).toEqual([...WORK_STATUS_ITEM_IDS].sort());
  });

  test('expands legacy 9-section custom order losslessly into 11 flat items', () => {
    const state: {
      workStatusSectionOrderExplicit: boolean;
      workStatusSectionOrder: string[];
      workStatusHiddenSections: string[];
      mobileWorkStatusHiddenSections: string[];
    } = {
      workStatusSectionOrderExplicit: true,
      workStatusSectionOrder: ['tasks', 'session', 'repository', 'telemetry', 'skills', 'mcp'],
      workStatusHiddenSections: ['tasks', 'skills', 'mcp'],
      mobileWorkStatusHiddenSections: ['subagents', 'mcp'],
    };
    migrateWorkStatusItemsV43(state);

    expect(state.workStatusSectionOrder).toEqual([
      'plan',
      'context',
      'cost',
      'images',
      'project',
      'branch',
      'diff',
      'stats',
      'agents',
      'jobs',
      'pins',
    ]);
    expect(state.workStatusHiddenSections).toEqual(['plan']);
    expect(state.mobileWorkStatusHiddenSections).toEqual(['agents']);
  });

  test('resets order to default when unarranged and ignores unknown ids', () => {
    expect(sanitizeWorkStatusItemOrder(['pins', 'project'], false)).toEqual([...WORK_STATUS_ITEM_IDS]);
    expect(sanitizeWorkStatusItemOrder(['unknown', 'pins', 'session'])).toEqual([
      'pins',
      'context',
      'cost',
      'images',
      'project',
      'branch',
      'diff',
      'stats',
      'plan',
      'agents',
      'jobs',
    ]);
    expect(sanitizeWorkStatusHiddenItems(['unknown', 'backgroundCommands', 'pinned'])).toEqual(['jobs', 'pins']);
  });

  test('visibility and all-hidden helpers check the 11 flat items only', () => {
    expect(isWorkStatusItemVisible([], 'plan')).toBe(true);
    expect(isWorkStatusItemVisible(['plan'], 'plan')).toBe(false);
    expect(isWorkStatusItemVisible(['plan'], 'agents')).toBe(true);
    expect(areAllWorkStatusItemsHidden([...WORK_STATUS_ITEM_IDS.slice(0, -1), 'stale'])).toBe(false);
    expect(areAllWorkStatusItemsHidden([...WORK_STATUS_ITEM_IDS, 'stale'])).toBe(true);
  });

  test('keeps presentation contract for all-hidden empty state', () => {
    expect(getWorkStatusPanelPresentation({
      visible: true,
      contentMounted: true,
      renderedSections: 0,
      allSectionsHidden: true,
    })).toEqual({ interactive: true, showEmptyState: true });
    expect(getWorkStatusPanelPresentation({
      visible: true,
      contentMounted: true,
      renderedSections: 0,
      allSectionsHidden: false,
    })).toEqual({ interactive: false, showEmptyState: false });
  });
});
