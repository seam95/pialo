import React from 'react';
import type { ActivationState, WireExtensionEntry } from '@pialo/contracts';

import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { SettingsCardChip, SettingsCardPill } from '@/components/sections/shared/SettingsCards';
import {
  openGlobalCapabilitySettings,
} from '@/components/sections/shared/capabilityTrustNavigation';
import {
  SettingsChipGroup,
  SettingsNewBadge,
  SettingsSection,
} from '@/components/sections/shared/SettingsSection';
import { usePiSettingsLoad } from '@/hooks/usePiSettingsLoad';
import { useI18n } from '@/lib/i18n';
import type { I18nKey } from '@/lib/i18n';
import { usePiSettingsStore } from '@/stores/usePiSettingsStore';
import { useUIStore } from '@/stores/useUIStore';
import {
  builtinPluginSettingsItem,
  builtinPluginText,
  CATALOG_PLUGIN_IDS,
  matchingBuiltinPlugins,
  type BuiltinPluginDefinition,
  type CatalogPluginId,
} from './builtinPlugins';
import { useShallow } from 'zustand/react/shallow';

const stateKeys = {
  enabled: 'settings.plugins.builtin.state.enabled',
  disabled: 'settings.plugins.builtin.state.disabled',
  applying: 'settings.plugins.builtin.state.applying',
  failed: 'settings.plugins.builtin.state.failed',
} as const satisfies Record<ActivationState, I18nKey>;

const stateTone = (state: ActivationState): 'success' | 'warning' | 'error' | 'neutral' => {
  if (state === 'enabled') return 'success';
  if (state === 'applying') return 'warning';
  if (state === 'failed') return 'error';
  return 'neutral';
};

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

  const catalogSwitch = (catalogId: CatalogPluginId): SwitchState => {
    const entry = catalogDriven[catalogId];
    const busy = busyKey !== null;
    if (entry === null) return { checked: false, disabled: true, pill: null, retry: null };
    const state: ActivationState = entry.activationState ?? (entry.enabled === false ? 'disabled' : 'enabled');
    const pill = (
      <SettingsCardPill tone={stateTone(state)}>
        {busyKey === `resource:${CATALOG_PLUGIN_IDS[catalogId]}` ? t('settings.common.actions.saving') : t(stateKeys[state])}
      </SettingsCardPill>
    );
    const retry = state === 'failed' ? (
      <Button
        size="sm"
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
        <Button size="sm" variant="ghost" disabled={piStatus === 'loading'} onClick={() => void piLoad()}>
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

  const renderEmbedded = (plugin: BuiltinPluginDefinition): React.ReactNode => {
    if (plugin.kind === 'catalog' && plugin.catalogId === 'subagents') {
      return (
        <div className="border-t border-[var(--interactive-border)] pt-3">
          <Button size="sm" variant="ghost" onClick={() => openGlobalCapabilitySettings('agents')}>
            {t('settings.plugins.subagents.manage')}
          </Button>
        </div>
      );
    }
    if (plugin.kind === 'catalog' && plugin.catalogId === 'subsessions') {
      return (
        <div
          data-settings-item="plugins.subsessions.newTaskPrompt"
          className={subsessionsOff
            ? 'space-y-2 border-t border-[var(--interactive-border)] pt-3 opacity-60'
            : 'space-y-2 border-t border-[var(--interactive-border)] pt-3'}
        >
          <div className="flex flex-col gap-2 @xl:flex-row @xl:items-center @xl:justify-between">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-1.5">
                <p className="typography-ui-label font-medium text-foreground">{t('settings.plugins.subsessions.newTaskPrompt.title')}</p>
                <SettingsNewBadge items={['plugins.subsessions.newTaskPrompt']} />
              </div>
              <p className="typography-meta text-muted-foreground">{t('settings.plugins.subsessions.newTaskPrompt.description')}</p>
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
        </div>
      );
    }
    if (plugin.kind === 'codemode' && piError !== null) {
      return (
        <div className="border-t border-[var(--interactive-border)] pt-3">
          <p role="alert" className="typography-meta break-all text-[var(--status-error)]">{piError}</p>
        </div>
      );
    }
    return null;
  };

  return (
    <SettingsSection title={t('settings.plugins.builtin.section')} settingsItem="plugins.builtin">
      <div className="space-y-2">
        {matchingBuiltinPlugins(query, t).map((plugin) => {
          const state = switchStateOf(plugin);
          const text = builtinPluginText(plugin, t);
          const settingsItem = builtinPluginSettingsItem(plugin.id);
          return (
            <div key={plugin.id} data-settings-item={settingsItem} className="tr-tile space-y-3 rounded-lg px-3.5 py-3">
              <div className="flex flex-col gap-3 @xl:flex-row @xl:items-center @xl:justify-between">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="typography-ui-label font-medium text-foreground">{text.title}</span>
                    <SettingsNewBadge items={[settingsItem]} />
                    <SettingsCardChip>{t('settings.capability.filter.builtin')}</SettingsCardChip>
                    {state.pill}
                  </div>
                  <p className="typography-meta text-muted-foreground">{text.description}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {plugin.tools.map((tool) => (
                      <span key={tool} dir="ltr" className="font-mono"><SettingsCardChip>{tool}</SettingsCardChip></span>
                    ))}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2 @xl:justify-end">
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
              {renderEmbedded(plugin)}
            </div>
          );
        })}
      </div>
    </SettingsSection>
  );
};
