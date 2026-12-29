import { describe, expect, test } from 'bun:test';

import { createUIStorePersistOptions } from './persistence';

type MigratedPanel = {
  isOpen: boolean;
  activeTabId: string | null;
  tabs: Array<{ id: string; mode: string; targetPath: string | null }>;
  bottomTerminal?: { isOpen: boolean; expanded: boolean; targetDirectory: string | null };
  zones: { left: { isOpen: boolean; expanded: boolean; activeTabId: string | null } };
};

type MigratedState = {
  workStatusExpandedSections?: unknown;
  contextSurfaceZones?: object;
  contextZoneExpandedChatSizes?: unknown;
  contextZoneSizes?: { right?: number; bottom?: number };
  workStatusSectionOrder?: string[];
  workStatusHiddenSections?: string[];
  contextPanelByDirectory?: Record<string, MigratedPanel>;
};

describe('UI store persistence migration v43', () => {
  test('removes deprecated workStatusExpandedSections from older versions', () => {
    const options = createUIStorePersistOptions();
    const migrate = options.migrate;
    if (!migrate) throw new Error('Missing migrate function');

    // SAFETY: persist migrate returns the updated persisted UIState object shape.
    const result = migrate({
      workStatusExpandedSections: { telemetry: true, subagents: true, tasks: false },
    }, 42) as MigratedState;

    expect(result.workStatusExpandedSections).toBeUndefined();
  });

  test('moves legacy zones into right tools and bottom terminal while preserving custom sizes and 11-item status order', () => {
    const options = createUIStorePersistOptions();
    const migrate = options.migrate;
    if (!migrate) throw new Error('Missing migrate function');

    // SAFETY: persist migrate returns the updated persisted UIState object shape.
    const result = migrate({
      contextSurfaceZones: { terminal: 'right', file: 'bottom', diff: 'left' },
      contextZoneSizes: { left: 420, right: 640, bottom: 320 },
      contextZoneExpandedChatSizes: { right: 500 },
      workStatusSectionOrderExplicit: true,
      workStatusSectionOrder: ['tasks', 'repository', 'telemetry', 'session', 'subagents', 'backgroundCommands', 'pinned', 'skills', 'mcp'],
      workStatusHiddenSections: ['mcp', 'tasks'],
      contextPanelByDirectory: {
        '/repo': {
          isOpen: true,
          expanded: false,
          activeTabId: 'terminal',
          touchedAt: 10,
          tabs: [
            { id: 'terminal', mode: 'terminal', dedupeKey: 'terminal', targetDirectory: '/repo-wt', touchedAt: 1 },
            { id: 'file:/repo/a.ts', mode: 'file', targetPath: '/repo/a.ts', dedupeKey: '/repo/a.ts', touchedAt: 2 },
            { id: 'file:/repo/a.ts', mode: 'file', targetPath: '/repo/a.ts', dedupeKey: '/repo/a.ts', touchedAt: 3 },
            { id: 'diff', mode: 'diff', dedupeKey: 'diff', touchedAt: 4 },
          ],
          zones: {
            left: { isOpen: true, expanded: false, activeTabId: 'diff' },
            bottom: { isOpen: true, expanded: true, activeTabId: 'file:/repo/a.ts' },
          },
        },
      },
    }, 42) as MigratedState;

    expect(result.contextSurfaceZones).toEqual({});
    expect(result.contextZoneExpandedChatSizes).toBeUndefined();
    expect(result.contextZoneSizes).toEqual({ right: 684, bottom: 308 });
    expect(result.workStatusSectionOrder).toEqual([
      'plan', 'project', 'branch', 'diff', 'stats', 'context', 'cost', 'images', 'agents', 'jobs', 'pins',
    ]);
    expect(result.workStatusHiddenSections).toEqual(['plan']);

    const repo = result.contextPanelByDirectory?.['/repo'];
    expect(repo?.tabs.map((tab) => tab.id)).toEqual(['file:/repo/a.ts', 'diff']);
    expect(repo?.isOpen).toBe(true);
    expect(repo?.activeTabId).toBe('diff');
    expect(repo?.bottomTerminal).toEqual({ isOpen: true, expanded: false, targetDirectory: '/repo-wt' });
    expect(repo?.zones.left).toEqual({ isOpen: false, expanded: false, activeTabId: null });
  });

  test('preserves custom non-default zone sizes during v43 migration', () => {
    const options = createUIStorePersistOptions();
    const migrate = options.migrate;
    if (!migrate) throw new Error('Missing migrate function');

    // SAFETY: persist migrate returns the updated persisted UIState object shape.
    const result = migrate({
      contextZoneSizes: { left: 400, right: 777, bottom: 260 },
      contextPanelByDirectory: {},
    }, 42) as MigratedState;

    expect(result.contextZoneSizes).toEqual({ right: 777, bottom: 260 });
  });
});

describe('UI store persistence migration v44', () => {
  test('maps legacy interface font weight presets to numeric values', () => {
    const options = createUIStorePersistOptions();
    const migrate = options.migrate;
    if (!migrate) throw new Error('Missing migrate function');

    // SAFETY: persist migrate returns the updated persisted UIState object shape.
    const result = migrate({ uiFontWeight: 'balanced' }, 43) as { uiFontWeight?: unknown };

    expect(result.uiFontWeight).toBe(450);
  });
});
