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
    keywords: ['subsessions', 'built-in', 'builtin', 'start_session', 'hand_off_to_session', 'dismiss_task', 'session_list', 'session_read', 'session_send'],
  },
  {
    id: 'plugins.subsessions.newTaskPrompt',
    page: 'plugins',
    titleKey: 'settings.plugins.subsessions.newTaskPrompt.title',
    descriptionKey: 'settings.plugins.subsessions.newTaskPrompt.description',
    keywords: ['unrelated task', 'new session', 'ask me', 'keep it here'],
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
    id: 'plugins.render',
    page: 'plugins',
    titleKey: 'settings.plugins.render.title',
    descriptionKey: 'settings.plugins.render.description',
    keywords: ['render', 'pialo_render', 'html', 'page', 'built-in', 'builtin'],
  },
  {
    id: 'plugins.schedule',
    page: 'plugins',
    titleKey: 'settings.plugins.schedule.title',
    descriptionKey: 'settings.plugins.schedule.description',
    keywords: ['schedule', 'scheduled', 'cron', 'pialo_schedule', 'built-in', 'builtin', 'tasks'],
  },
  {
    id: 'plugins.backgroundCommands',
    page: 'plugins',
    titleKey: 'settings.plugins.backgroundCommands.title',
    descriptionKey: 'settings.plugins.backgroundCommands.description',
    keywords: ['background', 'command', 'background_command', 'shell', 'built-in', 'builtin'],
  },
];
