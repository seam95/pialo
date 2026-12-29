import React from 'react';

import {
  SETTINGS_SELECT_ROW_TRIGGER_CLASS,
  SettingsFieldRow,
  SettingsSection,
  SettingsSkeletonBlock,
} from '@/components/sections/shared/SettingsSection';
import type { HostDefaultModelUpdate } from '@pialo/contracts';
import { reportSettingsSaveState } from '@/lib/persistence';
import { useConfigStore } from '@/stores/useConfigStore';
import { useI18n } from '@/lib/i18n';
import { parseModelIdentifier } from '@/lib/modelIdentifier';
import { ALL_THINKING_LEVELS } from '@/lib/modelEfforts';
import { ModelThinkingPicker, type ModelThinkingValue } from '@/components/model-picker/ModelThinkingPicker';
import { PermissionDefaultModeField } from './PermissionDefaultModeField';
import { SessionTitleModelField } from './SessionTitleModelField';
import { defaultModelUpdateFor, defaultThinkingUpdateFor } from './sessionDefaultPicks';

export const DefaultsSettings: React.FC = () => {
  const { t } = useI18n();
  const defaultModel = useConfigStore((state) => state.settingsDefaultModel) ?? '';
  const defaultVariant = useConfigStore((state) => state.settingsDefaultVariant) ?? '';
  const loaded = useConfigStore((state) => state.settingsDefaultsLoaded);
  const unavailable = useConfigStore((state) => state.settingsDefaultsUnavailable);
  const saveSessionDefaults = useConfigStore((state) => state.saveSessionDefaults);
  const providers = useConfigStore((state) => state.providers);
  const [saving, setSaving] = React.useState(false);

  const savingRef = React.useRef(false);

  const save = async (update: HostDefaultModelUpdate) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    reportSettingsSaveState('saving');
    try {
      await saveSessionDefaults(update);
      reportSettingsSaveState('saved');
    } catch {
      reportSettingsSaveState('error');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const apply = (update: HostDefaultModelUpdate | null) => {
    if (update) void save(update);
    else reportSettingsSaveState('error');
  };

  const parsedDefaultModel = React.useMemo(() => parseModelIdentifier(defaultModel), [defaultModel]);
  const value = React.useMemo<ModelThinkingValue>(() => {
    if (parsedDefaultModel) {
      return { providerID: parsedDefaultModel.providerId, modelID: parsedDefaultModel.modelId };
    }
    return defaultModel ? { providerID: '', modelID: defaultModel } : null;
  }, [defaultModel, parsedDefaultModel]);
  const modelKnown = React.useMemo(() => Boolean(value && providers.some((provider) => (
    provider.id === value.providerID
    && (provider.models ?? []).some((model) => model.id === value.modelID || model.modelID === value.modelID)
  ))), [providers, value]);
  const showModelUnavailable = loaded && !unavailable && Boolean(defaultModel) && !modelKnown;

  return (
    <SettingsSection
      title={t('settings.pialo.defaults.newSessionsTitle')}
      description={unavailable ? t('settings.pialo.defaults.loadFailed') : undefined}
    >
      <div>
        <SettingsFieldRow
          settingsItem="sessions.default-model"
          label={t('settings.pialo.defaults.field.model')}
          description={showModelUnavailable ? (
            <span role="status" className="text-[var(--status-warning)]">
              {t('settings.pialo.defaults.field.modelUnavailable')}
            </span>
          ) : undefined}
        >
          {!loaded && !unavailable ? (
            <SettingsSkeletonBlock className="h-7 w-40" />
          ) : (
            <ModelThinkingPicker
              providers={providers}
              value={value}
              level={defaultVariant || null}
              levelsWhenModelUnknown={ALL_THINKING_LEVELS}
              defaultLevel={null}
              onModelChange={(next) => apply(defaultModelUpdateFor(next))}
              onLevelChange={(next) => apply(defaultThinkingUpdateFor(next))}
              emptyModelLabel={t('settings.pialo.defaults.field.fallbackModelNone')}
              noneOptionLabel={t('settings.pialo.defaults.field.fallbackModelNone')}
              modelLabel={defaultModel || undefined}
              levelTitle={t('settings.pialo.defaults.field.defaultThinking')}
              defaultLevelLabel={t('settings.pialo.defaults.field.thinkingDefault')}
              ariaLabel={t('settings.pialo.defaults.field.model')}
              triggerClassName={SETTINGS_SELECT_ROW_TRIGGER_CLASS}
              disabled={!loaded || unavailable || saving}
            />
          )}
        </SettingsFieldRow>
        <SessionTitleModelField />
        <PermissionDefaultModeField />
      </div>
    </SettingsSection>
  );
};

export { SessionCompactionSettings as SessionContextSettings } from './SessionCompactionSettings';
