import type { IconName } from '@/components/icon/icons';

export type ToolsHomeOpenTab = {
  id: string;
  mode: string;
  label: string;
  targetPath?: string | null;
};

export type ToolsHomeToolEntry = {
  id: string;
  label: string;
  description: string;
  keywords: readonly string[];
  badge?: string;
  icon: IconName;
  target: 'right' | 'bottom-terminal' | 'settings-plugins';
  mode: string;
};

export type ToolsHomeTaskEntry = {
  id: string;
  command: string;
  status: 'running' | 'completed' | 'failed' | 'stopped';
  ownerSessionId: string;
  kind: 'background_command' | 'shell' | 'image';
};

export type ToolsHomeSubagentEntry = {
  key: string;
  kind: 'pi' | 'session';
  childSessionId: string;
  title: string;
  name?: string;
  role?: string;
  status?: 'queued' | 'running' | 'completed' | 'failed' | 'stopped' | 'interrupted';
  running: boolean;
  executionId?: string;
  directory?: string;
  label?: string | null;
  error?: string;
};

export type ToolsHomeItem =
  | { kind: 'openTab'; key: string; id: string; label: string; targetPath?: string | null; mode: string }
  | { kind: 'tool'; key: string; tool: ToolsHomeToolEntry }
  | { kind: 'file'; key: string; path: string; label: string }
  | { kind: 'subagent'; key: string; subagent: ToolsHomeSubagentEntry }
  | { kind: 'task'; key: string; task: ToolsHomeTaskEntry };

export type ToolsHomeGroupId = 'openTabs' | 'tools' | 'files' | 'subagents' | 'tasks' | 'recent';

export type ToolsHomeSections = {
  mode: 'empty' | 'search';
  groups: Array<{
    id: ToolsHomeGroupId;
    items: ToolsHomeItem[];
    count: number;
    hasMore?: boolean;
  }>;
  flatItems: ToolsHomeItem[];
};

export type ToolsHomeInput = {
  query: string;
  openTabs: readonly ToolsHomeOpenTab[];
  tools: readonly ToolsHomeToolEntry[];
  files: readonly string[];
  recentFiles: readonly string[];
  subagents?: readonly ToolsHomeSubagentEntry[];
  tasks: readonly ToolsHomeTaskEntry[];
  showSubagents?: boolean;
  showTasks: boolean;
  showRecent: boolean;
  collapsedGroups?: { subagents?: boolean; tasks?: boolean; recent?: boolean };
  expandedSubagents?: boolean;
  hasSubagentError?: boolean;
};

export const TOOLS_HOME_PREVIEW_LIMIT = 3;
const MAX_RECENT_FILES = 5;
const MAX_SEARCH_FILES = 20;

const fileName = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

const matches = (needle: string, ...fields: Array<string | undefined | null>): boolean => {
  if (!needle) return true;
  return fields.some((field) => field && field.toLowerCase().includes(needle));
};

const runningFirstTasks = (tasks: readonly ToolsHomeTaskEntry[]): ToolsHomeTaskEntry[] =>
  [...tasks].sort((left, right) => Number(right.status === 'running') - Number(left.status === 'running'));

export function buildToolsHomeSections(input: ToolsHomeInput): ToolsHomeSections {
  const needle = input.query.trim().toLowerCase();
  const subagents = input.subagents ?? [];
  const showSubagents = input.showSubagents !== false;
  const sortedTasks = runningFirstTasks(input.tasks);

  if (!needle) {
    const groups: ToolsHomeSections['groups'] = [];
    const toolItems: ToolsHomeItem[] = input.tools.map((tool) => ({
      kind: 'tool',
      key: `tool:${tool.id}`,
      tool,
    }));
    groups.push({ id: 'tools', items: toolItems, count: toolItems.length });

    if (showSubagents && (subagents.length > 0 || input.hasSubagentError)) {
      const collapsed = Boolean(input.collapsedGroups?.subagents);
      const visible = collapsed
        ? []
        : input.expandedSubagents
          ? subagents
          : subagents.slice(0, TOOLS_HOME_PREVIEW_LIMIT);
      groups.push({
        id: 'subagents',
        items: visible.map((subagent) => ({ kind: 'subagent', key: subagent.key, subagent })),
        count: subagents.length,
        hasMore: !collapsed && !input.expandedSubagents && subagents.length > TOOLS_HOME_PREVIEW_LIMIT,
      });
    }

    if (input.showTasks && sortedTasks.length > 0) {
      const collapsed = Boolean(input.collapsedGroups?.tasks);
      const visible = collapsed ? [] : sortedTasks.slice(0, TOOLS_HOME_PREVIEW_LIMIT);
      groups.push({
        id: 'tasks',
        items: visible.map((task) => ({ kind: 'task', key: `task:${task.id}`, task })),
        count: sortedTasks.length,
        hasMore: !collapsed && sortedTasks.length > TOOLS_HOME_PREVIEW_LIMIT,
      });
    }

    const recentSlice = input.recentFiles.slice(0, MAX_RECENT_FILES);
    if (input.showRecent && recentSlice.length > 0) {
      groups.push({
        id: 'recent',
        items: input.collapsedGroups?.recent
          ? []
          : recentSlice.map((path) => ({ kind: 'file', key: `recent:${path}`, path, label: fileName(path) })),
        count: recentSlice.length,
      });
    }

    return { mode: 'empty', groups, flatItems: groups.flatMap((group) => group.items) };
  }

  const openFilePaths = new Set(
    input.openTabs
      .filter((tab) => tab.mode === 'file' && tab.targetPath)
      .map((tab) => tab.targetPath!),
  );
  const openModes = new Set(input.openTabs.map((tab) => tab.mode));

  const openTabItems: ToolsHomeItem[] = input.openTabs
    .filter((tab) => tab.mode !== 'home' && matches(needle, tab.label, tab.targetPath, tab.mode))
    .map((tab) => ({
      kind: 'openTab',
      key: `open:${tab.id}`,
      id: tab.id,
      label: tab.label,
      targetPath: tab.targetPath,
      mode: tab.mode,
    }));

  const toolItems: ToolsHomeItem[] = input.tools
    .filter((tool) => {
      if (tool.target === 'right' && tool.mode !== 'file' && tool.mode !== 'home' && openModes.has(tool.mode) && openTabItems.some((item) => item.kind === 'openTab' && item.mode === tool.mode)) {
        return false;
      }
      return matches(needle, tool.label, tool.description, ...tool.keywords);
    })
    .map((tool) => ({ kind: 'tool', key: `tool:${tool.id}`, tool }));

  const fileItems: ToolsHomeItem[] = input.files
    .filter((path) => !openFilePaths.has(path) && matches(needle, path, fileName(path)))
    .slice(0, MAX_SEARCH_FILES)
    .map((path) => ({ kind: 'file', key: `file:${path}`, path, label: fileName(path) }));

  const subagentItems: ToolsHomeItem[] = subagents
    .filter((subagent) => matches(needle, subagent.title, subagent.name, subagent.role, subagent.status, subagent.childSessionId, subagent.error))
    .map((subagent) => ({ kind: 'subagent', key: subagent.key, subagent }));

  const taskItems: ToolsHomeItem[] = sortedTasks
    .filter((task) => matches(needle, task.command, task.status, task.id))
    .map((task) => ({ kind: 'task', key: `task:${task.id}`, task }));

  const groups: ToolsHomeSections['groups'] = [];
  if (openTabItems.length > 0) groups.push({ id: 'openTabs', items: openTabItems, count: openTabItems.length });
  if (toolItems.length > 0) groups.push({ id: 'tools', items: toolItems, count: toolItems.length });
  if (fileItems.length > 0) groups.push({ id: 'files', items: fileItems, count: fileItems.length });
  if (subagentItems.length > 0) groups.push({ id: 'subagents', items: subagentItems, count: subagentItems.length });
  if (taskItems.length > 0) groups.push({ id: 'tasks', items: taskItems, count: taskItems.length });

  return { mode: 'search', groups, flatItems: groups.flatMap((group) => group.items) };
}
