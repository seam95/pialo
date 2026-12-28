import { describe, expect, test } from 'bun:test';
import { buildToolsHomeSections, type ToolsHomeTaskEntry, type ToolsHomeToolEntry } from './toolsHomeModel';

const TOOLS: ToolsHomeToolEntry[] = [
  { id: 'diff', label: 'Changes', description: 'Review edits', keywords: ['git', 'diff'], icon: 'git-branch', target: 'right', mode: 'diff', badge: '+4 -1' },
  { id: 'editor', label: 'Files', description: 'Browse files', keywords: ['code'], icon: 'file-edit', target: 'right', mode: 'file', badge: '⌥P' },
  { id: 'context', label: 'Context', description: 'Inspect tokens', keywords: ['tokens'], icon: 'pie-chart', target: 'right', mode: 'context' },
  { id: 'tasks', label: 'Tasks', description: 'Background jobs', keywords: ['jobs'], icon: 'terminal-box', target: 'right', mode: 'tasks' },
  { id: 'plugins', label: 'Plugins', description: 'Manage plugins', keywords: ['extensions'], icon: 'stack', target: 'settings-plugins', mode: 'home' },
];

const TASKS: ToolsHomeTaskEntry[] = [
  { id: 't1', command: 'bun test', status: 'running', ownerSessionId: 'ses_1', kind: 'background_command' },
  { id: 't2', command: 'bun run build', status: 'completed', ownerSessionId: 'ses_1', kind: 'background_command' },
];

describe('buildToolsHomeSections', () => {
  test('returns tools, tasks (running + ended), and up to 5 recent files when query is empty', () => {
    const result = buildToolsHomeSections({
      query: '',
      openTabs: [],
      tools: TOOLS,
      files: [],
      recentFiles: ['/r/1.ts', '/r/2.ts', '/r/3.ts', '/r/4.ts', '/r/5.ts', '/r/6.ts'],
      tasks: TASKS,
      showTasks: true,
      showRecent: true,
    });

    expect(result.mode).toBe('empty');
    expect(result.groups.map((g) => g.id)).toEqual(['tools', 'tasks', 'recent']);
    expect(result.groups[0]?.count).toBe(5);
    expect(result.groups[1]?.items).toHaveLength(2);
    expect(result.groups[1]?.count).toBe(2);
    expect(result.groups[2]?.items).toHaveLength(5);
    expect(result.groups[2]?.count).toBe(5);
  });

  test('respects collapsed and hidden sections in empty mode', () => {
    const hidden = buildToolsHomeSections({
      query: '',
      openTabs: [],
      tools: TOOLS,
      files: [],
      recentFiles: ['/r/1.ts'],
      tasks: TASKS,
      showTasks: false,
      showRecent: true,
      collapsedGroups: { recent: true },
    });
    expect(hidden.groups.map((g) => g.id)).toEqual(['tools', 'recent']);
    expect(hidden.groups[1]?.items).toHaveLength(0);
    expect(hidden.groups[1]?.count).toBe(1);
  });

  test('groups search hits into openTabs, tools, files, tasks and deduplicates open files', () => {
    const result = buildToolsHomeSections({
      query: 'app',
      openTabs: [
        { id: 'file:/repo/app.ts', mode: 'file', label: 'app.ts', targetPath: '/repo/app.ts' },
      ],
      tools: TOOLS,
      files: ['/repo/app.ts', '/repo/app-helper.ts'],
      recentFiles: [],
      tasks: [{ id: 't3', command: 'deploy app', status: 'completed', ownerSessionId: 'ses_1', kind: 'shell' }],
      showTasks: true,
      showRecent: true,
    });

    expect(result.mode).toBe('search');
    expect(result.groups.map((g) => g.id)).toEqual(['openTabs', 'files', 'tasks']);
    expect(result.groups[0]?.items.map((item) => item.key)).toEqual(['open:file:/repo/app.ts']);
    expect(result.groups[1]?.items.map((item) => item.key)).toEqual(['file:/repo/app-helper.ts']);
    expect(result.groups[2]?.items.map((item) => item.key)).toEqual(['task:t3']);
  });
});
