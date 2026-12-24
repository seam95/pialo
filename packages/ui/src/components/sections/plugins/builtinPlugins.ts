import { SUBAGENTS_PLUGIN_ID, SUBSESSIONS_PLUGIN_ID, TOOL_SEARCH_PLUGIN_ID } from '@pialo/contracts';

import type { IconName } from '@/components/icon/icons';
import { matchesCapabilityQuery } from '@/components/sections/shared/capabilityQuery';
import type { I18nKey, I18nParams } from '@/lib/i18n';

export type CatalogPluginId = 'subagents' | 'subsessions' | 'toolSearch';
export type InstancePluginId = 'todos' | 'visualize' | 'schedule' | 'backgroundCommands' | 'worktree' | 'planMode';
export type BuiltinPluginId = CatalogPluginId | 'codemode' | InstancePluginId;
/** Which runtime ships the plugin: the Pi SDK's built-in extensions, or an extension this host registers. */
export type BuiltinPluginOrigin = 'pi' | 'pialo';

interface BuiltinPluginBase {
  readonly id: BuiltinPluginId;
  readonly origin: BuiltinPluginOrigin;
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
    origin: 'pialo',
    catalogId: 'subagents',
    icon: 'robot-2',
    tools: ['Agent', 'subagent_result', 'subagent_send', 'subagent_list', 'subagent_stop'],
  },
  {
    kind: 'catalog',
    id: 'subsessions',
    origin: 'pialo',
    catalogId: 'subsessions',
    icon: 'chat-3',
    tools: ['start_session', 'hand_off_to_session', 'dismiss_task', 'session_list', 'session_info', 'session_read', 'session_search', 'session_send', 'session_stop', 'session_archive', 'session_wait', 'lead_brief', 'lead_digest'],
    searchKeys: [
      'settings.plugins.subsessions.newTaskPrompt.title',
      'settings.plugins.subsessions.newTaskPrompt.ask',
      'settings.plugins.subsessions.newTaskPrompt.here',
      'settings.plugins.subsessions.newTaskPrompt.newSession',
      'settings.plugins.subsessions.waitsEnabled.title',
      'settings.plugins.subsessions.waitsEnabled.description',
      'settings.plugins.subsessions.leadEnabled.title',
      'settings.plugins.subsessions.leadEnabled.description',
      'settings.plugins.subsessions.leadWakeImmediately.title',
      'settings.plugins.subsessions.leadWakeImmediately.description',
      'settings.plugins.subsessions.leadModelApproval.title',
      'settings.plugins.subsessions.leadModelApproval.description',
    ],
  },
  { kind: 'codemode', id: 'codemode', origin: 'pi', icon: 'code-box', tools: ['codemode'] },
  { kind: 'catalog', id: 'toolSearch', origin: 'pi', catalogId: 'toolSearch', icon: 'search', tools: ['tool_search'] },
  { kind: 'instance', id: 'todos', origin: 'pialo', instanceId: 'todos', icon: 'list-check-2', tools: ['TodoWrite'] },
  {
    kind: 'instance',
    id: 'visualize',
    origin: 'pialo',
    instanceId: 'visualize',
    icon: 'panel-card',
    tools: [],
    searchKeys: [
      'settings.plugins.visualize.offlineOnly.title',
      'settings.plugins.visualize.offlineOnly.enableAria',
    ],
  },
  { kind: 'instance', id: 'schedule', origin: 'pialo', instanceId: 'schedule', icon: 'calendar-schedule', tools: ['pialo_schedule'] },
  { kind: 'instance', id: 'backgroundCommands', origin: 'pialo', instanceId: 'backgroundCommands', icon: 'terminal-box', tools: ['background_command'] },
  { kind: 'instance', id: 'worktree', origin: 'pialo', instanceId: 'worktree', icon: 'worktree', tools: ['enter_worktree', 'integrate_worktree'] },
  {
    kind: 'instance',
    id: 'planMode',
    origin: 'pialo',
    instanceId: 'planMode',
    icon: 'file-text',
    tools: [],
    searchKeys: [
      'settings.plugins.planMode.directory.title',
      'settings.plugins.planMode.directory.description',
    ],
  },
];

export const CATALOG_PLUGIN_IDS = {
  subagents: SUBAGENTS_PLUGIN_ID,
  subsessions: SUBSESSIONS_PLUGIN_ID,
  toolSearch: TOOL_SEARCH_PLUGIN_ID,
} satisfies Record<CatalogPluginId, string>;

export type Translate = (key: I18nKey, params?: I18nParams) => string;

const ORIGIN_LABEL_KEYS = {
  pi: 'settings.plugins.builtin.origin.pi',
  pialo: 'settings.plugins.builtin.origin.pialo',
} satisfies Record<BuiltinPluginOrigin, I18nKey>;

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
  return {
    title: t(keys.title),
    description: t(keys.description),
    enableAria: t(keys.enableAria),
    originLabel: t(ORIGIN_LABEL_KEYS[plugin.origin]),
  };
};
