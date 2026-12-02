import React from 'react';
import type { ActivationState, WireExtensionEntry } from '@pialo/contracts';
import { useShallow } from 'zustand/react/shallow';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { CapabilityGroupHeader } from '@/components/sections/shared/CapabilityWorkbench';
import { SettingsCardChip, SettingsCardPill } from '@/components/sections/shared/SettingsCards';
import { openGlobalCapabilitySettings } from '@/components/sections/shared/capabilityTrustNavigation';
import {
  SettingsChipGroup,
  SettingsNewBadge,
  SettingsSection,
} from '@/components/sections/shared/SettingsSection';
import { usePiSettingsLoad } from '@/hooks/usePiSettingsLoad';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { usePiSettingsStore } from '@/stores/usePiSettingsStore';
import { useUIStore } from '@/stores/useUIStore';
import {
  builtinPluginSettingsItem,
  builtinPluginText,
  CATALOG_PLUGIN_IDS,
  matchingBuiltinPlugins,
  type BuiltinPluginDefinition,
  type BuiltinPluginId,
  type CatalogPluginId,
} from './builtinPlugins';

interface SwitchState {
  checked: boolean;
  disabled: boolean;
  pill: React.ReactNode;
  retry: React.ReactNode;
}

export interface BuiltinPluginsSectionProps {
  query: string;
  catalogDriven: Record<CatalogPluginId, WireExtensionEntry | null>;
  busyKey: string | null;
  onSetResourceEnabled: (id: string, enabled: boolean, scope: 'user' | 'project') => Promise<void>;
}

export const BuiltinPluginsSection: React.FC<BuiltinPluginsSectionProps> = ({
  query,
  catalogDriven,
  busyKey,
  onSetResourceEnabled,
}) => {
  const { t } = useI18n();
  usePiSettingsLoad();
  const [expandedTools, setExpandedTools] = React.useState<ReadonlySet<BuiltinPluginId>>(() => new Set());
  const piSettings = usePiSettingsStore((state) => state.settings);
  const piStatus = usePiSettingsStore((state) => state.status);
  const piSaving = usePiSettingsStore((state) => state.saving);
  const piError = usePiSettingsStore((state) => state.error);
  const piLoad = usePiSettingsStore((state) => state.load);
  const piUpdate = usePiSettingsStore((state) => state.update);
  const instanceTools = useUIStore(useShallow((state) => ({
    todos: state.agentTodosToolEnabled,
    render: state.agentRenderToolEnabled,
    schedule: state.agentScheduleToolEnabled,
    backgroundCommands: state.agentBackgroundCommandsToolEnabled,
  })));
  const setters = useUIStore(useShallow((state) => ({
    todos: state.setAgentTodosToolEnabled,
    render: state.setAgentRenderToolEnabled,
    schedule: state.setAgentScheduleToolEnabled,
    backgroundCommands: state.setAgentBackgroundCommandsToolEnabled,
  })));
  const subsessionNewTaskPrompt = useUIStore((state) => state.subsessionNewTaskPrompt);
  const setSubsessionNewTaskPrompt = useUIStore((state) => state.setSubsessionNewTaskPrompt);

  const toggleToolsExpanded = (id: BuiltinPluginId) => {
    setExpandedTools((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const catalogSwitch = (catalogId: CatalogPluginId): SwitchState => {
    const entry = catalogDriven[catalogId];
    const busy = busyKey !== null;
    if (entry === null) return { checked: false, disabled: true, pill: null, retry: null };
    const state: ActivationState = entry.activationState ?? (entry.enabled === false ? 'disabled' : 'enabled');
    const isSaving = busyKey === `resource:${CATALOG_PLUGIN_IDS[catalogId]}`;
    const pill = isSaving ? (
      <SettingsCardPill tone="warning">{t('settings.common.actions.saving')}</SettingsCardPill>
    ) : state === 'applying' ? (
      <SettingsCardPill tone="warning">{t('settings.plugins.builtin.state.applying')}</SettingsCardPill>
    ) : state === 'failed' ? (
      <SettingsCardPill tone="error">{t('settings.plugins.builtin.state.failed')}</SettingsCardPill>
    ) : null;
    const retry = state === 'failed' ? (
      <Button
        size="xs"
        variant="ghost"
        disabled={busy}
        onClick={() => void onSetResourceEnabled(CATALOG_PLUGIN_IDS[catalogId], entry.enabled ?? true, 'user')}
      >
        {t('settings.plugins.builtin.retry')}
      </Button>
    ) : null;
    return { checked: entry.enabled ?? true, disabled: busy || state === 'applying', pill, retry };
  };

  const codemodeSwitch = (): SwitchState => {
    const unavailable = piSettings === null || piStatus === 'error';
    const loading = piStatus === 'loading' || piStatus === 'idle';
    return {
      checked: piSettings?.codemodeEnabled ?? false,
      disabled: unavailable || piSaving,
      pill: loading ? <SettingsCardPill tone="info">{t('settings.capability.state.loading')}</SettingsCardPill> : null,
      retry: unavailable ? (
        <Button size="xs" variant="ghost" disabled={piStatus === 'loading'} onClick={() => void piLoad()}>
          {t('settings.plugins.builtin.retry')}
        </Button>
      ) : null,
    };
  };

  const switchStateOf = (plugin: BuiltinPluginDefinition): SwitchState => {
    if (plugin.kind === 'codemode') return codemodeSwitch();
    if (plugin.kind === 'catalog') return catalogSwitch(plugin.catalogId);
    return { checked: instanceTools[plugin.instanceId], disabled: false, pill: null, retry: null };
  };

  const toggle = (plugin: BuiltinPluginDefinition, checked: boolean): void => {
    if (plugin.kind === 'codemode') void piUpdate({ codemodeEnabled: checked });
    else if (plugin.kind === 'catalog') {
      void onSetResourceEnabled(CATALOG_PLUGIN_IDS[plugin.catalogId], checked, 'user');
    } else setters[plugin.instanceId](checked);
  };

  const subsessionsOff = catalogDriven.subsessions?.enabled === false;
  const visiblePlugins = matchingBuiltinPlugins(query, t);

  const renderToolsToggle = (plugin: BuiltinPluginDefinition, expanded: boolean, panelId: string) => (
    <Button
      size="xs"
      variant="ghost"
      aria-expanded={expanded}
      aria-controls={panelId}
      className="-ms-1.5 font-normal text-muted-foreground hover:text-foreground"
      onClick={() => toggleToolsExpanded(plugin.id)}
    >
      <span>{t('settings.plugins.workbench.extensionTools', { count: plugin.tools.length })}</span>
      <Icon
        name="arrow-down-s"
        className={cn('size-3.5 transition-transform duration-150', expanded && 'rotate-180')}
      />
    </Button>
  );

  const renderToolsDrawer = (plugin: BuiltinPluginDefinition, expanded: boolean, panelId: string) => (
    expanded ? (
      <div
        id={panelId}
        dir="ltr"
        className="tr-tile-inset mt-1.5 rounded-md px-2.5 py-1.5 font-mono typography-micro break-words text-muted-foreground"
      >
        {plugin.tools.join(' · ')}
      </div>
    ) : null
  );

  return (
    <SettingsSection settingsItem="plugins.builtin" contentClassName="space-y-2.5">
      <CapabilityGroupHeader label={t('settings.plugins.builtin.section')} count={visiblePlugins.length} />
      <div className="grid grid-cols-1 gap-2 @2xl:grid-cols-2">
        {visiblePlugins.map((plugin) => {
          const state = switchStateOf(plugin);
          const text = builtinPluginText(plugin, t);
          const settingsItem = builtinPluginSettingsItem(plugin.id);
          const toolsExpanded = expandedTools.has(plugin.id);
          const toolsPanelId = `builtin-plugin-tools-${plugin.id}`;
          const isSubagents = plugin.kind === 'catalog' && plugin.catalogId === 'subagents';
          const isSubsessions = plugin.kind === 'catalog' && plugin.catalogId === 'subsessions';

          return (
            <div
              key={plugin.id}
              data-settings-item={settingsItem}
              className="tr-tile flex flex-col justify-between gap-2.5 rounded-lg px-3.5 py-3"
            >
              <div>
                <div className="flex items-center justify-between gap-2.5">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span className="tr-tile-inset flex size-7 shrink-0 items-center justify-center rounded-md">
                      <Icon name={plugin.icon} className="size-4 text-muted-foreground" />
                    </span>
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="truncate typography-ui-label font-medium text-foreground">{text.title}</span>
                      <SettingsCardChip>{text.originLabel}</SettingsCardChip>
                      <SettingsNewBadge items={[settingsItem]} />
                      {state.pill}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {state.retry}
                    <Switch
                      size="sm"
                      checked={state.checked}
                      disabled={state.disabled}
                      aria-label={text.enableAria}
                      onCheckedChange={(checked: boolean) => toggle(plugin, checked)}
                    />
                  </div>
                </div>
                <p className="mt-2 typography-meta text-muted-foreground">{text.description}</p>
                {isSubsessions ? (
                  <div className="mt-1.5">
                    {renderToolsToggle(plugin, toolsExpanded, toolsPanelId)}
                    {renderToolsDrawer(plugin, toolsExpanded, toolsPanelId)}
                  </div>
                ) : null}
                {plugin.kind === 'codemode' && piError !== null ? (
                  <p role="alert" className="mt-2 typography-meta break-all text-[var(--status-error)]">{piError}</p>
                ) : null}
              </div>

              {isSubsessions ? (
                <div
                  data-settings-item="plugins.subsessions.newTaskPrompt"
                  className={cn(
                    'space-y-2 border-t border-edge-muted pt-2.5',
                    subsessionsOff && 'opacity-60',
                  )}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate typography-micro font-medium text-foreground">
                      {t('settings.plugins.subsessions.newTaskPrompt.title')}
                    </span>
                    <SettingsNewBadge items={['plugins.subsessions.newTaskPrompt']} />
                  </div>
                  <SettingsChipGroup
                    value={subsessionNewTaskPrompt}
                    aria-label={t('settings.plugins.subsessions.newTaskPrompt.title')}
                    onChange={setSubsessionNewTaskPrompt}
                    options={[
                      { value: 'ask', label: t('settings.plugins.subsessions.newTaskPrompt.ask'), disabled: subsessionsOff },
                      { value: 'here', label: t('settings.plugins.subsessions.newTaskPrompt.here'), disabled: subsessionsOff },
                      { value: 'new_session', label: t('settings.plugins.subsessions.newTaskPrompt.newSession'), disabled: subsessionsOff },
                    ]}
                  />
                </div>
              ) : (
                <div className="pt-0.5">
                  <div className="flex items-center justify-between gap-2">
                    {plugin.tools.length > 1 ? (
                      renderToolsToggle(plugin, toolsExpanded, toolsPanelId)
                    ) : (
                      <span dir="ltr" className="truncate font-mono typography-micro text-muted-foreground">
                        {plugin.tools[0]}
                      </span>
                    )}
                    {isSubagents ? (
                      <Button
                        size="xs"
                        variant="ghost"
                        className="-me-1.5"
                        onClick={() => openGlobalCapabilitySettings('agents')}
                      >
                        {t('settings.plugins.subagents.manage')}
                        <Icon name="arrow-right-s" className="size-3.5" />
                      </Button>
                    ) : null}
                  </div>
                  {plugin.tools.length > 1 ? renderToolsDrawer(plugin, toolsExpanded, toolsPanelId) : null}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </SettingsSection>
  );
};
