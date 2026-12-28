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
  icon: string;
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

export type ToolsHomeItem =
  | { kind: 'openTab'; key: string; id: string; label: string; targetPath?: string | null; mode: string }
  | { kind: 'tool'; key: string; tool: ToolsHomeToolEntry }
  | { kind: 'file'; key: string; path: string; label: string }
  | { kind: 'task'; key: string; task: ToolsHomeTaskEntry };

export type ToolsHomeSections = {
  mode: 'empty' | 'search';
  groups: Array<{
    id: 'openTabs' | 'tools' | 'files' | 'tasks' | 'recent';
    items: ToolsHomeItem[];
    count: number;
  }>;
  flatItems: ToolsHomeItem[];
};

export type ToolsHomeInput = {
  query: string;
  openTabs: readonly ToolsHomeOpenTab[];
  tools: readonly ToolsHomeToolEntry[];
  files: readonly string[];
  recentFiles: readonly string[];
  tasks: readonly ToolsHomeTaskEntry[];
  showTasks: boolean;
  showRecent: boolean;
  collapsedGroups?: { tasks?: boolean; recent?: boolean };
};

const MAX_RECENT_FILES = 5;
const MAX_SEARCH_FILES = 20;

const fileName = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

const matches = (needle: string, ...fields: Array<string | undefined | null>): boolean => {
  if (!needle) return true;
  return fields.some((field) => field && field.toLowerCase().includes(needle));
};

export function buildToolsHomeSections(input: ToolsHomeInput): ToolsHomeSections {
  const needle = input.query.trim().toLowerCase();

  if (!needle) {
    const groups: ToolsHomeSections['groups'] = [];
    const toolItems: ToolsHomeItem[] = input.tools.map((tool) => ({
      kind: 'tool',
      key: `tool:${tool.id}`,
      tool,
    }));
    groups.push({ id: 'tools', items: toolItems, count: toolItems.length });

    if (input.showTasks && input.tasks.length > 0) {
      groups.push({
        id: 'tasks',
        items: input.collapsedGroups?.tasks
          ? []
          : input.tasks.map((task) => ({ kind: 'task', key: `task:${task.id}`, task })),
        count: input.tasks.length,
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

  const taskItems: ToolsHomeItem[] = input.tasks
    .filter((task) => matches(needle, task.command, task.status, task.id))
    .map((task) => ({ kind: 'task', key: `task:${task.id}`, task }));

  const groups: ToolsHomeSections['groups'] = [];
  if (openTabItems.length > 0) groups.push({ id: 'openTabs', items: openTabItems, count: openTabItems.length });
  if (toolItems.length > 0) groups.push({ id: 'tools', items: toolItems, count: toolItems.length });
  if (fileItems.length > 0) groups.push({ id: 'files', items: fileItems, count: fileItems.length });
  if (taskItems.length > 0) groups.push({ id: 'tasks', items: taskItems, count: taskItems.length });

  return { mode: 'search', groups, flatItems: groups.flatMap((group) => group.items) };
}
