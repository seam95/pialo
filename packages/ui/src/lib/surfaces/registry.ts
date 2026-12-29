import type { IconName } from '@/components/icon/icons';
import type { I18nKey } from '@/lib/i18n';
import type { ContextPanelMode } from '@/lib/surfaces/modes';
import type { ShortcutActionId } from '@/lib/shortcuts';

type BuiltInContextSurfaceId =
  | 'diff'
  | 'editor'
  | 'context'
  | 'chat'
  | 'subagents'
  | 'tasks'
  | 'plugins'
  | 'terminal';

export type ContextSurfaceId = BuiltInContextSurfaceId;

export type SurfaceAccent = 'number' | 'function' | 'type' | 'keyword' | 'string' | 'operator';

export type ContextSurfaceDescriptor = {
  id: ContextSurfaceId;
  mode: ContextPanelMode;
  icon: IconName;
  labelKey: I18nKey;
  availability: 'always' | 'has-content';
  descriptionKey: I18nKey;
  keywords: readonly string[];
  shortcutActionId?: ShortcutActionId;
  target: 'right' | 'bottom-terminal' | 'settings-plugins';
};

export const CONTEXT_SURFACES: readonly ContextSurfaceDescriptor[] = [
  {
    id: 'diff',
    descriptionKey: 'contextRail.surface.diff.unifiedDescription',
    mode: 'diff',
    icon: 'file-diff',
    labelKey: 'contextPanel.mode.diff',
    availability: 'always',
    keywords: ['diff', 'git', 'changes', 'review', 'stage', 'commit', '更改', '审查'],
    shortcutActionId: 'open_git_panel',
    target: 'right',
  },
  {
    id: 'editor',
    descriptionKey: 'contextRail.surface.editor.description',
    mode: 'file',
    icon: 'file-edit',
    labelKey: 'contextPanel.mode.files',
    availability: 'always',
    keywords: ['file', 'files', 'editor', 'code', 'tree', '文件', '代码'],
    shortcutActionId: 'quick_open_file',
    target: 'right',
  },
  {
    id: 'context',
    descriptionKey: 'contextRail.surface.context.description',
    mode: 'context',
    icon: 'gauge',
    labelKey: 'contextPanel.mode.context',
    availability: 'always',
    keywords: ['context', 'tokens', 'trajectory', 'usage', 'stats', '上下文', '轨迹'],
    shortcutActionId: 'show_context_usage',
    target: 'right',
  },
  {
    id: 'chat',
    descriptionKey: 'contextRail.surface.chat.description',
    mode: 'chat',
    icon: 'chat-4',
    labelKey: 'contextPanel.mode.chat',
    availability: 'has-content',
    keywords: ['btw', 'side', 'chat', 'fork', 'ask', '旁问', '对话'],
    target: 'right',
  },
  {
    id: 'subagents',
    descriptionKey: 'contextRail.surface.subagents.description',
    mode: 'subagents',
    icon: 'ai-agent',
    labelKey: 'contextPanel.mode.subagents',
    availability: 'has-content',
    keywords: ['subagent', 'agent', 'child', 'parallel', '子智能体'],
    target: 'right',
  },
  {
    id: 'tasks',
    descriptionKey: 'toolsHome.tool.tasksDescription',
    mode: 'tasks',
    icon: 'square-activity',
    labelKey: 'contextPanel.mode.tasks',
    availability: 'always',
    keywords: ['tasks', 'jobs', 'background', 'logs', 'shell', '后台', '任务', '日志'],
    target: 'right',
  },
  {
    id: 'plugins',
    descriptionKey: 'toolsHome.tool.pluginsDescription',
    mode: 'home',
    icon: 'blocks',
    labelKey: 'toolsHome.tool.plugins',
    availability: 'always',
    keywords: ['plugins', 'extensions', 'addons', 'manage', '插件', '扩展'],
    target: 'settings-plugins',
  },
  {
    id: 'terminal',
    descriptionKey: 'contextRail.surface.terminal.description',
    mode: 'terminal',
    icon: 'terminal-box',
    labelKey: 'layout.mainTab.terminal',
    availability: 'always',
    keywords: ['terminal', 'shell', 'cli', 'bash', 'zsh', '终端'],
    shortcutActionId: 'toggle_terminal',
    target: 'bottom-terminal',
  },
];

export const CORE_RIGHT_TOOLS: readonly ContextSurfaceDescriptor[] = CONTEXT_SURFACES.filter(
  (surface) => surface.target !== 'bottom-terminal',
);

export type ContextRailContentAvailability = {
  chat?: boolean;
};

export type ToolsHomeSurfaceOptions = {
  includeSearchOnly?: boolean;
};

const modeHasContent = (
  mode: ContextPanelMode,
  tabs: readonly { mode: ContextPanelMode; dedupeKey?: string }[],
  content: ContextRailContentAvailability,
): boolean => {
  if (mode === 'chat') {
    return content.chat === true || tabs.some((tab) => tab.mode === 'chat');
  }
  return tabs.some((tab) => tab.mode === mode);
};

export const visibleToolsHomeSurfaces = (
  tabs: readonly { mode: ContextPanelMode; dedupeKey?: string }[],
  content: ContextRailContentAvailability = {},
  options: ToolsHomeSurfaceOptions = {},
): ContextSurfaceDescriptor[] => CORE_RIGHT_TOOLS.filter((surface) => {
  if (surface.id === 'subagents') return false;
  if (surface.id === 'tasks' && !options.includeSearchOnly) return false;
  return surface.availability === 'always' || modeHasContent(surface.mode, tabs, content);
});
