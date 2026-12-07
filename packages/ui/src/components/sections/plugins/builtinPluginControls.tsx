import React from 'react';
import type { ActivationState, WireExtensionEntry } from '@pialo/contracts';
import { useShallow } from 'zustand/react/shallow';

import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { SettingsCardPill } from '@/components/sections/shared/SettingsCards';
import { usePiSettingsLoad } from '@/hooks/usePiSettingsLoad';
import { useI18n } from '@/lib/i18n';
import { usePiSettingsStore } from '@/stores/usePiSettingsStore';
import { useUIStore } from '@/stores/useUIStore';
import {
  CATALOG_PLUGIN_IDS,
  type BuiltinPluginDefinition,
  type CatalogPluginId,
} from './builtinPlugins';

export interface BuiltinPluginControl {
  checked: boolean;
  disabled: boolean;
  pill: React.ReactNode;
  retry: React.ReactNode;
  secondary: React.ReactNode;
  toggle: (checked: boolean) => void;
}

export interface BuiltinPluginControls {
  controlOf: (plugin: BuiltinPluginDefinition) => BuiltinPluginControl;
  codeModeError: string | null;
}

interface UseBuiltinPluginControlsOptions {
  catalogDriven: Record<CatalogPluginId, WireExtensionEntry | null>;
  busyKey: string | null;
  onSetResourceEnabled: (id: string, enabled: boolean, scope: 'user' | 'project') => Promise<void>;
}

export function useBuiltinPluginControls({
  catalogDriven,
  busyKey,
  onSetResourceEnabled,
}: UseBuiltinPluginControlsOptions): BuiltinPluginControls {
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
    visualize: state.agentVisualizeEnabled,
    schedule: state.agentScheduleToolEnabled,
    backgroundCommands: state.agentBackgroundCommandsToolEnabled,
    worktree: state.agentWorktreeToolEnabled,
  })));
  const setters = useUIStore(useShallow((state) => ({
    todos: state.setAgentTodosToolEnabled,
    visualize: state.setAgentVisualizeEnabled,
    schedule: state.setAgentScheduleToolEnabled,
    backgroundCommands: state.setAgentBackgroundCommandsToolEnabled,
    worktree: state.setAgentWorktreeToolEnabled,
  })));
  const visualizeOfflineOnly = useUIStore((state) => state.visualizeOfflineOnly);
  const visualizeOfflineOnlyLocked = useUIStore((state) => state.visualizeOfflineOnlyLocked);
  const visualizeOfflineOnlyLockReason = useUIStore((state) => state.visualizeOfflineOnlyLockReason);
  const setVisualizeOfflineOnly = useUIStore((state) => state.setVisualizeOfflineOnly);

  const catalogSwitch = (catalogId: CatalogPluginId): BuiltinPluginControl => {
    const entry = catalogDriven[catalogId];
    const busy = busyKey !== null;
    if (entry === null) {
      return { checked: false, disabled: true, pill: null, retry: null, secondary: null, toggle: () => {} };
    }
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
    return {
      checked: entry.enabled ?? true,
      disabled: busy || state === 'applying',
      pill,
      retry,
      secondary: null,
      toggle: (checked: boolean) => { void onSetResourceEnabled(CATALOG_PLUGIN_IDS[catalogId], checked, 'user'); },
    };
  };

  const codemodeSwitch = (): BuiltinPluginControl => {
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
      secondary: null,
      toggle: (checked: boolean) => { void piUpdate({ codemodeEnabled: checked }); },
    };
  };

  const offlineOnlySwitch = (pluginEnabled: boolean): React.ReactNode => {
    const reason = visualizeOfflineOnlyLocked
      ? t(visualizeOfflineOnlyLockReason === 'env'
        ? 'settings.plugins.visualize.offlineOnly.lockedEnv'
        : 'settings.plugins.visualize.offlineOnly.locked')
      : pluginEnabled
        ? null
        : t('settings.plugins.visualize.offlineOnly.needsPlugin');
    return (
      <div
        data-settings-item="plugins.visualize.offlineOnly"
        className="flex items-start gap-2 ps-6"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <Switch
          size="sm"
          checked={visualizeOfflineOnly || visualizeOfflineOnlyLocked}
          disabled={visualizeOfflineOnlyLocked || !pluginEnabled}
          aria-label={t('settings.plugins.visualize.offlineOnly.enableAria')}
          onCheckedChange={setVisualizeOfflineOnly}
        />
        <div className="min-w-0">
          <p className="typography-ui-label text-foreground">{t('settings.plugins.visualize.offlineOnly.title')}</p>
          {reason !== null ? <p className="typography-micro text-muted-foreground">{reason}</p> : null}
        </div>
      </div>
    );
  };

  const controlOf = (plugin: BuiltinPluginDefinition): BuiltinPluginControl => {
    if (plugin.kind === 'codemode') return codemodeSwitch();
    if (plugin.kind === 'catalog') return catalogSwitch(plugin.catalogId);
    return {
      checked: instanceTools[plugin.instanceId],
      disabled: false,
      pill: null,
      retry: null,
      secondary: plugin.instanceId === 'visualize' ? offlineOnlySwitch(instanceTools.visualize) : null,
      toggle: (checked: boolean) => { setters[plugin.instanceId](checked); },
    };
  };

  return { controlOf, codeModeError: piError };
}
