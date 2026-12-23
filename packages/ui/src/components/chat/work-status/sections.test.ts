import { describe, expect, test } from 'bun:test';
import {
  WORK_STATUS_SECTION_IDS,
  WORK_STATUS_SECTION_LABEL_KEYS,
  areAllWorkStatusSectionsHidden,
  getWorkStatusPanelPresentation,
  isWorkStatusSectionVisible,
  sanitizeWorkStatusHiddenSections,
  sanitizeWorkStatusSectionOrder } from './sections';

describe('section registry', () => {
  test('restores defaults for missing or empty saved order', () => {
    for (const value of [undefined, null, []]) {
      expect(sanitizeWorkStatusSectionOrder(value)).toEqual([...WORK_STATUS_SECTION_IDS]);
    }
  });

  test('drops legacy contextSources and removed extension sections while keeping built-in order', () => {
    expect(sanitizeWorkStatusSectionOrder(['pinned', 'contextSources', 'ext:example', 'session']).slice(0, 2)).toEqual(['pinned', 'session']);
    expect(sanitizeWorkStatusSectionOrder(['ext:example', 'contextSources'])).toEqual([...WORK_STATUS_SECTION_IDS]);
  });

  test('puts project before session and keeps tasks before telemetry', () => {
    const repository = WORK_STATUS_SECTION_IDS.indexOf('repository');
    const session = WORK_STATUS_SECTION_IDS.indexOf('session');
    const tasks = WORK_STATUS_SECTION_IDS.indexOf('tasks');
    const telemetry = WORK_STATUS_SECTION_IDS.indexOf('telemetry');
    const skills = WORK_STATUS_SECTION_IDS.indexOf('skills');
    const mcp = WORK_STATUS_SECTION_IDS.indexOf('mcp');
    expect(repository).toBe(0);
    expect(session).toBe(1);
    expect(tasks).toBeGreaterThan(session);
    expect(tasks).toBeLessThan(telemetry);
    expect(skills).toBeGreaterThan(telemetry);
    expect(skills).toBeLessThan(mcp);
    expect(WORK_STATUS_SECTION_LABEL_KEYS.tasks).toBe('chat.workStatus.section.tasks');
    expect(WORK_STATUS_SECTION_LABEL_KEYS.skills).toBe('chat.workStatus.section.skills');
  });

  test('adopts the default order when unarranged and preserves custom order when arranged', () => {
    expect(sanitizeWorkStatusSectionOrder(['session', 'repository', 'tasks'], false))
      .toEqual([...WORK_STATUS_SECTION_IDS]);
    expect(sanitizeWorkStatusSectionOrder(['session', 'repository', 'tasks'], true))
      .toEqual(['session', 'repository', 'tasks', 'subagents', 'backgroundCommands', 'pinned', 'telemetry', 'skills', 'mcp']);
  });

  test('every section has a label, and every label a section', () => {
    // One list drives the panel and the dialog; a mismatch means a section the
    // user cannot switch, or a switch for nothing.
    expect(Object.keys(WORK_STATUS_SECTION_LABEL_KEYS).sort())
      .toEqual([...WORK_STATUS_SECTION_IDS].sort());
  });
});

describe('isWorkStatusSectionVisible', () => {
  test('everything is visible by default', () => {
    // Storing the hidden set means a section added later is on for everyone,
    // rather than invisible to whoever had settings saved before it existed.
    expect(isWorkStatusSectionVisible([], 'session')).toBe(true);
    expect(isWorkStatusSectionVisible(undefined, 'session')).toBe(true);
    expect(isWorkStatusSectionVisible(null, 'session')).toBe(true);
  });

  test('hides exactly the listed section', () => {
    expect(isWorkStatusSectionVisible(['session'], 'session')).toBe(false);
    expect(isWorkStatusSectionVisible(['session'], 'telemetry')).toBe(true);
  });
});

describe('areAllWorkStatusSectionsHidden', () => {
  test('returns false when no sections are hidden', () => {
    expect(areAllWorkStatusSectionsHidden([])).toBe(false);
  });

  test('returns false for null and undefined', () => {
    expect(areAllWorkStatusSectionsHidden(null)).toBe(false);
    expect(areAllWorkStatusSectionsHidden(undefined)).toBe(false);
  });

  test('returns false when only some sections are hidden', () => {
    expect(areAllWorkStatusSectionsHidden(['telemetry'])).toBe(false);
  });

  test('returns true when every known section is hidden', () => {
    expect(areAllWorkStatusSectionsHidden([...WORK_STATUS_SECTION_IDS])).toBe(true);
  });

  test('ignores stale ids that are no longer in the section list', () => {
    // A future section-ID removal should not trick the length check into
    // reporting all-hidden when real sections are still visible.
    const withStale = [...WORK_STATUS_SECTION_IDS.slice(0, -1), 'removed_section'];
    expect(areAllWorkStatusSectionsHidden(withStale)).toBe(false);
  });

  test('returns true even with extra stale ids alongside all real ones', () => {
    const withExtra = [...WORK_STATUS_SECTION_IDS, 'removed_section'];
    expect(areAllWorkStatusSectionsHidden(withExtra)).toBe(true);
  });
});

describe('getWorkStatusPanelPresentation', () => {
  test('keeps a visible all-hidden panel interactive and renders its recovery state', () => {
    expect(getWorkStatusPanelPresentation({
      visible: true,
      contentMounted: true,
      renderedSections: 0,
      allSectionsHidden: true,
    })).toEqual({ interactive: true, showEmptyState: true });
  });

  test('covers the optimistic fresh-mount count when all sections are hidden', () => {
    expect(getWorkStatusPanelPresentation({
      visible: true,
      contentMounted: true,
      renderedSections: 1,
      allSectionsHidden: true,
    })).toEqual({ interactive: true, showEmptyState: true });
  });

  test('preserves collapse when no section has data but sections remain enabled', () => {
    expect(getWorkStatusPanelPresentation({
      visible: true,
      contentMounted: true,
      renderedSections: 0,
      allSectionsHidden: false,
    })).toEqual({ interactive: false, showEmptyState: false });
  });

  test('does not expose controls or the empty state during a hidden collapse', () => {
    expect(getWorkStatusPanelPresentation({
      visible: false,
      contentMounted: false,
      renderedSections: 0,
      allSectionsHidden: true,
    })).toEqual({ interactive: false, showEmptyState: false });
  });
});

describe('sanitizeWorkStatusHiddenSections', () => {
  test('keeps known ids and drops everything else including legacy contextSources', () => {
    expect(sanitizeWorkStatusHiddenSections(['nope', 42, null, 'ext:example', 'contextSources', 'pinned']))
      .toEqual(['pinned']);
  });

  test('deduplicates', () => {
    expect(sanitizeWorkStatusHiddenSections(['session'])).toEqual(['session']);
  });

  test('treats a non-array payload as default hidden preference', () => {
    expect(sanitizeWorkStatusHiddenSections(undefined)).toEqual([]);
    expect(sanitizeWorkStatusHiddenSections('session')).toEqual([]);
    expect(sanitizeWorkStatusHiddenSections({ session: true })).toEqual([]);
  });

  test('removes only the old implicit telemetry default', () => {
    expect(sanitizeWorkStatusHiddenSections(['pinned', 'telemetry'], false)).toEqual(['pinned']);
    expect(sanitizeWorkStatusHiddenSections([], false)).toEqual([]);
  });

  test('preserves explicit hiding, including hiding every section', () => {
    expect(sanitizeWorkStatusHiddenSections(['pinned', 'telemetry'], true)).toEqual(['pinned', 'telemetry']);
    expect(sanitizeWorkStatusHiddenSections([...WORK_STATUS_SECTION_IDS], true)).toEqual([...WORK_STATUS_SECTION_IDS]);
  });
});
