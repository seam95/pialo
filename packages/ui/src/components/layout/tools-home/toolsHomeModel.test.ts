import { describe, expect, test } from 'bun:test';
import {
  buildToolsHomeSections,
  type ToolsHomeSubagentEntry,
  type ToolsHomeTaskEntry,
  type ToolsHomeToolEntry,
} from './toolsHomeModel';

const TOOLS: ToolsHomeToolEntry[] = [
  { id: 'diff', label: 'Changes', description: 'Review edits', keywords: ['git', 'diff'], icon: 'git-branch', target: 'right', mode: 'diff', badge: '+4 -1' },
  { id: 'editor', label: 'Files', description: 'Browse files', keywords: ['code'], icon: 'file-edit', target: 'right', mode: 'file', badge: '⌥P' },
  { id: 'context', label: 'Context', description: 'Inspect tokens', keywords: ['tokens'], icon: 'pie-chart', target: 'right', mode: 'context' },
  { id: 'plugins', label: 'Plugins', description: 'Manage plugins', keywords: ['extensions'], icon: 'stack', target: 'settings-plugins', mode: 'home' },
];

const SUBAGENTS: ToolsHomeSubagentEntry[] = [
  { key: 'pi:c1', kind: 'pi', childSessionId: 'c1', title: 'explore · Inspect flow', name: 'explore', role: 'Explore', status: 'running', running: true, executionId: 'e1' },
  { key: 'pi:c2', kind: 'pi', childSessionId: 'c2', title: 'fix · Patch bug', name: 'fix', role: 'General', status: 'completed', running: false, executionId: 'e2' },
  { key: 'pi:c3', kind: 'pi', childSessionId: 'c3', title: 'audit · Review diff', name: 'audit', role: 'Review', status: 'failed', running: false, executionId: 'e3', error: 'timeout' },
  { key: 'pi:c4', kind: 'pi', childSessionId: 'c4', title: 'docs · Update notes', name: 'docs', role: 'General', status: 'completed', running: false, executionId: 'e4' },
];

const TASKS: ToolsHomeTaskEntry[] = [
  { id: 't1', command: 'bun run build', status: 'completed', ownerSessionId: 'ses_1', kind: 'background_command' },
  { id: 't2', command: 'bun test', status: 'running', ownerSessionId: 'ses_1', kind: 'background_command' },
  { id: 't3', command: 'bun run lint', status: 'failed', ownerSessionId: 'ses_1', kind: 'background_command' },
  { id: 't4', command: 'bun run check', status: 'stopped', ownerSessionId: 'ses_1', kind: 'background_command' },
];

describe('buildToolsHomeSections', () => {
  test('previews 3 subagents and 3 running-first tasks alongside tools and recent files', () => {
    const result = buildToolsHomeSections({
      query: '',
      openTabs: [],
      tools: TOOLS,
      files: [],
      recentFiles: ['/r/1.ts', '/r/2.ts', '/r/3.ts', '/r/4.ts', '/r/5.ts', '/r/6.ts'],
      subagents: SUBAGENTS,
      tasks: TASKS,
      showSubagents: true,
      showTasks: true,
      showRecent: true,
    });

    expect(result.mode).toBe('empty');
    expect(result.groups.map((g) => g.id)).toEqual(['tools', 'subagents', 'tasks', 'recent']);
    expect(result.groups[0]?.count).toBe(4);
    expect(result.groups[1]?.count).toBe(4);
    expect(result.groups[1]?.items).toHaveLength(3);
    expect(result.groups[1]?.hasMore).toBe(true);
    expect(result.groups[2]?.count).toBe(4);
    expect(result.groups[2]?.items.map((item) => item.kind === 'task' ? item.task.id : '')).toEqual(['t2', 't1', 't3']);
    expect(result.groups[2]?.hasMore).toBe(true);
    expect(result.groups[3]?.items).toHaveLength(5);
    expect(result.groups[3]?.count).toBe(5);
  });

  test('expands subagents in place and respects collapsed, hidden, and error states', () => {
    const expanded = buildToolsHomeSections({
      query: '',
      openTabs: [],
      tools: TOOLS,
      files: [],
      recentFiles: [],
      subagents: SUBAGENTS,
      tasks: [],
      showSubagents: true,
      showTasks: true,
      showRecent: true,
      expandedSubagents: true,
    });
    expect(expanded.groups[1]?.items).toHaveLength(4);
    expect(expanded.groups[1]?.hasMore).toBe(false);

    const hiddenAndError = buildToolsHomeSections({
      query: '',
      openTabs: [],
      tools: TOOLS,
      files: [],
      recentFiles: ['/r/1.ts'],
      subagents: [],
      tasks: TASKS,
      showSubagents: true,
      showTasks: false,
      showRecent: true,
      hasSubagentError: true,
      collapsedGroups: { recent: true },
    });
    expect(hiddenAndError.groups.map((g) => g.id)).toEqual(['tools', 'subagents', 'recent']);
    expect(hiddenAndError.groups[1]?.count).toBe(0);
    expect(hiddenAndError.groups[2]?.items).toHaveLength(0);
    expect(hiddenAndError.groups[2]?.count).toBe(1);
  });

  test('groups full search hits across openTabs, files, subagents, and tasks without preview caps', () => {
    const result = buildToolsHomeSections({
      query: 'app',
      openTabs: [
        { id: 'file:/repo/app.ts', mode: 'file', label: 'app.ts', targetPath: '/repo/app.ts' },
      ],
      tools: TOOLS,
      files: ['/repo/app.ts', '/repo/app-helper.ts'],
      recentFiles: [],
      subagents: [
        { key: 'pi:a1', kind: 'pi', childSessionId: 'a1', title: 'app-worker · Check app', running: false, status: 'completed' },
      ],
      tasks: [{ id: 't5', command: 'deploy app', status: 'completed', ownerSessionId: 'ses_1', kind: 'shell' }],
      showSubagents: false,
      showTasks: false,
      showRecent: true,
    });

    expect(result.mode).toBe('search');
    expect(result.groups.map((g) => g.id)).toEqual(['openTabs', 'files', 'subagents', 'tasks']);
    expect(result.groups[0]?.items.map((item) => item.key)).toEqual(['open:file:/repo/app.ts']);
    expect(result.groups[1]?.items.map((item) => item.key)).toEqual(['file:/repo/app-helper.ts']);
    expect(result.groups[2]?.items.map((item) => item.key)).toEqual(['pi:a1']);
    expect(result.groups[3]?.items.map((item) => item.key)).toEqual(['task:t5']);
  });
});
