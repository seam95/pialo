import { describe, expect, test } from 'bun:test';
import { z } from 'zod';

import { createUIStorePersistOptions } from './persistence';

const migratedSchema = z.object({
  workStatusExpandedSections: z.record(z.string(), z.boolean()),
});

describe('UI store persistence migration v38', () => {
  test('clears legacy subagents expansion from version 37 while keeping other sections', () => {
    const options = createUIStorePersistOptions();
    const migrate = options.migrate;
    if (!migrate) throw new Error('Missing migrate function');

    const originalExpanded = { subagents: true, tasks: false };
    const input = {
      workStatusExpandedSections: originalExpanded,
    };
    const migrated = migratedSchema.parse(migrate(input, 37));

    expect(migrated.workStatusExpandedSections).toEqual({ tasks: false });
    expect(originalExpanded.subagents).toBe(true);
  });

  test('preserves manual subagents expansion saved at version 38', () => {
    const options = createUIStorePersistOptions();
    const migrate = options.migrate;
    if (!migrate) throw new Error('Missing migrate function');

    const migrated = migratedSchema.parse(
      migrate({ workStatusExpandedSections: { subagents: true, tasks: false } }, 38),
    );

    expect(migrated.workStatusExpandedSections).toEqual({ subagents: true, tasks: false });
  });
});

describe('UI store persistence migration v42', () => {
  test('clears legacy telemetry expansion from version 41 while keeping other sections', () => {
    const options = createUIStorePersistOptions();
    const migrate = options.migrate;
    if (!migrate) throw new Error('Missing migrate function');

    const originalExpanded = { telemetry: true, subagents: true, tasks: false };
    const migrated = migratedSchema.parse(
      migrate({ workStatusExpandedSections: originalExpanded }, 41),
    );

    expect(migrated.workStatusExpandedSections).toEqual({ subagents: true, tasks: false });
    expect(originalExpanded.telemetry).toBe(true);
  });

  test('preserves manual telemetry expansion saved at version 42', () => {
    const options = createUIStorePersistOptions();
    const migrate = options.migrate;
    if (!migrate) throw new Error('Missing migrate function');

    const migrated = migratedSchema.parse(
      migrate({ workStatusExpandedSections: { telemetry: true, tasks: false } }, 42),
    );

    expect(migrated.workStatusExpandedSections).toEqual({ telemetry: true, tasks: false });
  });
});

describe('UI store persistence migration v43', () => {
  test('moves legacy zones into right tools and bottom terminal while preserving custom sizes and 11-item status order', () => {
    const options = createUIStorePersistOptions();
    const migrate = options.migrate;
    if (!migrate) throw new Error('Missing migrate function');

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
    }, 42) as Record<string, unknown>;

    expect(result.contextSurfaceZones).toEqual({});
    expect(result.contextZoneExpandedChatSizes).toBeUndefined();
    expect(result.contextZoneSizes).toEqual({ right: 684, bottom: 308 });
    expect(result.workStatusSectionOrder).toEqual([
      'plan', 'project', 'branch', 'diff', 'stats', 'context', 'cost', 'images', 'agents', 'jobs', 'pins',
    ]);
    expect(result.workStatusHiddenSections).toEqual(['plan']);

    const panels = result.contextPanelByDirectory as Record<string, {
      isOpen: boolean;
      activeTabId: string | null;
      tabs: Array<{ id: string; mode: string; targetPath: string | null }>;
      bottomTerminal?: { isOpen: boolean; expanded: boolean; targetDirectory: string | null };
      zones: { left: { isOpen: boolean; activeTabId: string | null } };
    }>;
    const repo = panels['/repo'];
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

    const result = migrate({
      contextZoneSizes: { left: 400, right: 777, bottom: 260 },
      contextPanelByDirectory: {},
    }, 42) as Record<string, unknown>;

    expect(result.contextZoneSizes).toEqual({ right: 777, bottom: 260 });
  });
});
