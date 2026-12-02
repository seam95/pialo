import type { SettingsSearchItem } from './search';

export const PROJECT_CAPABILITY_SEARCH_ITEMS: readonly SettingsSearchItem[] = [
  {
    id: 'projects.capability.skills',
    page: 'projects',
    titleKey: 'settings.skills.workbench.tab.skills',
    descriptionKey: 'settings.skills.workbench.searchPlaceholder',
    keywords: ['capability', 'skills', 'project skills', 'enable', 'disable', 'global'],
  },
  {
    id: 'projects.capability.mcp',
    page: 'projects',
    titleKey: 'settings.page.mcp.title',
    descriptionKey: 'settings.mcp.workbench.group.project',
    keywords: ['capability', 'mcp', 'servers', 'approve', 'oauth', 'test', 'log'],
  },
  {
    id: 'projects.capability.prompts',
    page: 'projects',
    titleKey: 'settings.skills.workbench.tab.prompts',
    descriptionKey: 'settings.prompts.workbench.searchPlaceholder',
    keywords: ['capability', 'prompts', 'templates', 'project prompts'],
  },
  {
    id: 'projects.capability.agents',
    page: 'projects',
    titleKey: 'settings.page.agents.title',
    descriptionKey: 'settings.agents.searchPlaceholder',
    keywords: ['capability', 'agents', 'roles', 'subagents', 'project roles'],
  },
  {
    id: 'projects.capability.plugins',
    page: 'projects',
    titleKey: 'settings.page.plugins.title',
    descriptionKey: 'settings.plugins.workbench.group.installed',
    keywords: ['capability', 'plugins', 'packages', 'extensions', 'project plugins', 'install'],
  },
  {
    id: 'projects.capability.instructions',
    page: 'projects',
    titleKey: 'settings.projects.capability.instructions.title',
    descriptionKey: 'settings.projects.capability.instructions.placeholder',
    keywords: ['capability', 'instructions', 'agents.md', 'claude.md', 'project rules', 'project instructions', '指令'],
  },
];
