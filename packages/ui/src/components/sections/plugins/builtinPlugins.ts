import { SUBAGENTS_PLUGIN_ID, SUBSESSIONS_PLUGIN_ID, TOOL_SEARCH_PLUGIN_ID } from '@pialo/contracts';

import type { IconName } from '@/components/icon/icons';
import { matchesCapabilityQuery } from '@/components/sections/shared/capabilityQuery';
import type { I18nKey, I18nParams } from '@/lib/i18n';

export type CatalogPluginId = 'subagents' | 'subsessions' | 'toolSearch';
export type InstancePluginId = 'todos' | 'render' | 'schedule' | 'backgroundCommands';
export type BuiltinPluginId = CatalogPluginId | 'codemode' | InstancePluginId;

interface BuiltinPluginBase {
  readonly id: BuiltinPluginId;
  readonly icon: IconName;
  readonly tools: readonly string[];
  readonly searchKeys?: readonly I18nKey[];
}

export type BuiltinPluginDefinition =
  | (BuiltinPluginBase & { readonly kind: 'catalog'; readonly catalogId: CatalogPluginId })
  | (BuiltinPluginBase & { readonly kind: 'codemode' })
  | (BuiltinPluginBase & { readonly kind: 'instance'; readonly instanceId: InstancePluginId });

export const BUILTIN_PLUGINS: readonly BuiltinPluginDefinition[] = [
  {
    kind: 'catalog',
    id: 'subagents',
    catalogId: 'subagents',
    icon: 'robot-2',
    tools: ['Agent', 'subagent_result', 'subagent_send', 'subagent_list', 'subagent_stop'],
  },
  {
    kind: 'catalog',
    id: 'subsessions',
    catalogId: 'subsessions',
    icon: 'chat-3',
    tools: ['start_session', 'hand_off_to_session', 'dismiss_task', 'session_list', 'session_info', 'session_read', 'session_search', 'session_send'],
    searchKeys: [
      'settings.plugins.subsessions.newTaskPrompt.title',
      'settings.plugins.subsessions.newTaskPrompt.ask',
      'settings.plugins.subsessions.newTaskPrompt.here',
      'settings.plugins.subsessions.newTaskPrompt.newSession',
    ],
  },
  { kind: 'codemode', id: 'codemode', icon: 'code-box', tools: ['codemode'] },
  { kind: 'catalog', id: 'toolSearch', catalogId: 'toolSearch', icon: 'search', tools: ['tool_search'] },
  { kind: 'instance', id: 'todos', instanceId: 'todos', icon: 'list-check-2', tools: ['TodoWrite'] },
  { kind: 'instance', id: 'render', instanceId: 'render', icon: 'panel-card', tools: ['pialo_render'] },
  { kind: 'instance', id: 'schedule', instanceId: 'schedule', icon: 'calendar-schedule', tools: ['pialo_schedule'] },
  { kind: 'instance', id: 'backgroundCommands', instanceId: 'backgroundCommands', icon: 'terminal-box', tools: ['background_command'] },
];

export const CATALOG_PLUGIN_IDS = {
  subagents: SUBAGENTS_PLUGIN_ID,
  subsessions: SUBSESSIONS_PLUGIN_ID,
  toolSearch: TOOL_SEARCH_PLUGIN_ID,
} satisfies Record<CatalogPluginId, string>;

export type Translate = (key: I18nKey, params?: I18nParams) => string;

const pluginTextKeys = (id: BuiltinPluginId) => ({
  title: `settings.plugins.${id}.title`,
  description: `settings.plugins.${id}.description`,
  enableAria: `settings.plugins.${id}.enableAria`,
}) satisfies Record<'title' | 'description' | 'enableAria', I18nKey>;

export const builtinPluginSettingsItem = (id: BuiltinPluginId): string => `plugins.${id}`;

export const matchingBuiltinPlugins = (search: string, t: Translate): readonly BuiltinPluginDefinition[] => {
  if (search.trim() === '') return BUILTIN_PLUGINS;
  return BUILTIN_PLUGINS.filter((plugin) => {
    const keys = pluginTextKeys(plugin.id);
    return matchesCapabilityQuery(
      search,
      t(keys.title),
      t(keys.description),
      ...(plugin.searchKeys ?? []).map((key) => t(key)),
      ...plugin.tools,
    );
  });
};

export const builtinPluginText = (plugin: BuiltinPluginDefinition, t: Translate) => {
  const keys = pluginTextKeys(plugin.id);
  return { title: t(keys.title), description: t(keys.description), enableAria: t(keys.enableAria) };
};
