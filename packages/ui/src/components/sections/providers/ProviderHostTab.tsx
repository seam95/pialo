import React from 'react';

import type { CacheWarmingMode } from '@pialo/contracts';

import { EnvironmentVariablesEditor } from '@/components/sections/shared/EnvironmentVariablesEditor';
import { SettingsCardPill } from '@/components/sections/shared/SettingsCards';
import {
  SettingsChipGroup,
  SettingsFieldRow,
  SettingsSection,
} from '@/components/sections/shared/SettingsSection';
import type { PiHostSettingsController } from '@/hooks/usePiHostSettings';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { PiHostSettingsFields } from './PiHostSettingsFields';

const CACHE_WARMING_OPTIONS: ReadonlyArray<{ value: CacheWarmingMode; labelKey: I18nKey }> = [
  { value: 'off', labelKey: 'settings.providers.host.cacheWarming.off' },
  { value: 'streaming', labelKey: 'settings.providers.host.cacheWarming.streaming' },
  { value: 'idle', labelKey: 'settings.providers.host.cacheWarming.idle' },
];

export interface ProviderHostTabProps {
  host: PiHostSettingsController;
}

export const ProviderHostTab: React.FC<ProviderHostTabProps> = ({ host }) => {
  const { t } = useI18n();

  const hostDescription = React.useMemo(() => {
    const agentDir = host.status?.effectiveAgentDir;
    const restartRequired = host.status?.restartRequired;
    if (!agentDir && !restartRequired) return undefined;
    return (
      <div className="flex flex-wrap items-center gap-2">
        {agentDir ? (
          <code dir="ltr" className="tr-tile-inset rounded-sm px-2 py-0.5 typography-code">
            {agentDir}
          </code>
        ) : null}
        {restartRequired ? (
          <SettingsCardPill tone="warning">
            {t('settings.environment.user.restartNote')}
          </SettingsCardPill>
        ) : null}
      </div>
    );
  }, [host.status?.effectiveAgentDir, host.status?.restartRequired, t]);

  const cacheWarmingOptions = React.useMemo(
    () => CACHE_WARMING_OPTIONS.map((option) => ({ value: option.value, label: t(option.labelKey) })),
    [t],
  );

  return (
    <SettingsSection
      title={t('settings.providers.host.title')}
      description={hostDescription}
      className="pt-0"
      contentClassName="space-y-5"
    >
      <PiHostSettingsFields />

      <SettingsFieldRow
        label={t('settings.providers.host.cacheWarming')}
        alignEnd={false}
      >
        <SettingsChipGroup
          value={host.cacheWarming?.mode ?? 'off'}
          options={cacheWarmingOptions}
          onChange={(mode) => void host.setCacheWarming(mode)}
          aria-label={t('settings.providers.host.cacheWarming')}
        />
      </SettingsFieldRow>

      <div data-settings-item="providers.host-environment" className="space-y-2">
        <EnvironmentVariablesEditor
          names={host.status?.stored.varNames ?? []}
          disabled={host.loading}
          onSet={(name, value) => host.update({ set: [{ name, value }] })}
          onRemove={(name) => host.update({ unset: [name] })}
        />
      </div>

      {host.error ? (
        <p role="alert" className="typography-meta text-[var(--status-error)]">{host.error}</p>
      ) : null}
    </SettingsSection>
  );
};
