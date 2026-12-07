import type { SettingsSearchItem } from './search';

export const PLUGIN_SEARCH_ITEMS: readonly SettingsSearchItem[] = [
  {
    id: 'plugins.subagents',
    page: 'plugins',
    titleKey: 'settings.plugins.subagents.title',
    descriptionKey: 'settings.plugins.subagents.description',
    keywords: ['subagents', 'delegation', 'agent', 'roles', 'background tasks'],
  },
  {
    id: 'plugins.subsessions',
    page: 'plugins',
    titleKey: 'settings.plugins.subsessions.title',
    descriptionKey: 'settings.plugins.subsessions.description',
    keywords: ['subsessions', 'built-in', 'builtin', 'start_session', 'hand_off_to_session', 'dismiss_task', 'session_list', 'session_read', 'session_send', 'unrelated task', 'new session', 'ask me', 'keep it here'],
  },
  {
    id: 'plugins.codemode',
    page: 'plugins',
    titleKey: 'settings.plugins.codemode.title',
    descriptionKey: 'settings.plugins.codemode.description',
    keywords: ['codemode', 'code mode', 'built-in', 'builtin', 'scripts'],
  },
  {
    id: 'plugins.toolSearch',
    page: 'plugins',
    titleKey: 'settings.plugins.toolSearch.title',
    descriptionKey: 'settings.plugins.toolSearch.description',
    keywords: ['tool search', 'tool_search', 'built-in', 'builtin', 'deferred tools'],
  },
  {
    id: 'plugins.todos',
    page: 'plugins',
    titleKey: 'settings.plugins.todos.title',
    descriptionKey: 'settings.plugins.todos.description',
    keywords: ['todos', 'todo', 'TodoWrite', 'built-in', 'builtin', 'checklist'],
  },
  {
    id: 'plugins.visualize',
    page: 'plugins',
    titleKey: 'settings.plugins.visualize.title',
    descriptionKey: 'settings.plugins.visualize.description',
    keywords: ['visualize', 'visualization', 'charts', 'diagrams', 'interactive', 'html', 'page', 'offline', 'offline only', 'PIALO_VISUALIZE_OFFLINE_ONLY', 'built-in', 'builtin'],
  },
  {
    id: 'plugins.visualize.offlineOnly',
    page: 'plugins',
    titleKey: 'settings.plugins.visualize.offlineOnly.title',
    descriptionKey: 'settings.plugins.visualize.offlineOnly.enableAria',
    keywords: ['offline', 'offline only', 'network', 'cdn', 'PIALO_VISUALIZE_OFFLINE_ONLY', 'visualize', 'visualization'],
  },
  {
    id: 'plugins.schedule',
    page: 'plugins',
    titleKey: 'settings.plugins.schedule.title',
    descriptionKey: 'settings.plugins.schedule.description',
    keywords: ['schedule', 'scheduled', 'cron', 'pialo_schedule', 'built-in', 'builtin', 'tasks'],
  },
  {
    id: 'plugins.worktree',
    page: 'plugins',
    titleKey: 'settings.plugins.worktree.title',
    descriptionKey: 'settings.plugins.worktree.description',
    keywords: ['worktree', 'git worktree', 'enter_worktree', 'integrate_worktree', 'branch', 'built-in', 'builtin'],
  },
  {
    id: 'plugins.backgroundCommands',
    page: 'plugins',
    titleKey: 'settings.plugins.backgroundCommands.title',
    descriptionKey: 'settings.plugins.backgroundCommands.description',
    keywords: ['background', 'command', 'background_command', 'shell', 'built-in', 'builtin'],
  },
];
