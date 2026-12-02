import React from 'react';

import type { PiQueueDeliveryMode } from '@pialo/contracts';

import {
  SettingsChipGroup,
  SettingsFieldRow,
  SettingsSection,
} from '@/components/sections/shared/SettingsSection';
import { usePiSettingsLoad } from '@/hooks/usePiSettingsLoad';
import { useI18n } from '@/lib/i18n';
import { useMessageQueueStore, type FollowUpBehavior } from '@/stores/messageQueueStore';
import { usePiSettingsStore } from '@/stores/usePiSettingsStore';

export const MessageQueueSettings: React.FC = () => {
  const { t } = useI18n();
  usePiSettingsLoad();

  const followUpBehavior = useMessageQueueStore((state) => state.followUpBehavior);
  const setFollowUpBehavior = useMessageQueueStore((state) => state.setFollowUpBehavior);

  const settings = usePiSettingsStore((state) => state.settings);
  const status = usePiSettingsStore((state) => state.status);
  const saving = usePiSettingsStore((state) => state.saving);
  const update = usePiSettingsStore((state) => state.update);

  const piDisabled = settings === null || status === 'error' || saving;

  const followUpOptions = React.useMemo<Array<{ value: FollowUpBehavior; label: string }>>(() => [
    { value: 'steer', label: t('settings.pialo.visual.option.followUpBehavior.steer.label') },
    { value: 'queue', label: t('settings.pialo.visual.option.followUpBehavior.queue.label') },
  ], [t]);

  const deliveryOptions = React.useMemo<Array<{ value: PiQueueDeliveryMode; label: string; disabled: boolean }>>(() => [
    { value: 'one-at-a-time', label: t('settings.behavior.queue.mode.oneAtATime'), disabled: piDisabled },
    { value: 'all', label: t('settings.behavior.queue.mode.all'), disabled: piDisabled },
  ], [piDisabled, t]);

  return (
    <SettingsSection
      title={t('settings.behavior.queue.title')}
      description={status === 'error' ? t('settings.pi.loadFailed') : undefined}
    >
      <div>
        <SettingsFieldRow
          label={t('settings.pialo.visual.section.followUpBehavior')}
          settingsItem="chat.follow-up-behavior"
        >
          <SettingsChipGroup
            value={followUpBehavior}
            options={followUpOptions}
            onChange={setFollowUpBehavior}
            aria-label={t('settings.pialo.visual.section.followUpBehaviorAria')}
          />
        </SettingsFieldRow>
        <SettingsFieldRow
          label={t('settings.behavior.queue.steeringMode')}
          info={t('settings.behavior.queue.steeringModeInfo')}
          settingsItem="behavior.steering-mode"
        >
          <SettingsChipGroup
            value={settings?.steeringMode ?? 'one-at-a-time'}
            options={deliveryOptions}
            onChange={(steeringMode) => void update({ steeringMode })}
            aria-label={t('settings.behavior.queue.steeringMode')}
          />
        </SettingsFieldRow>
        <SettingsFieldRow
          label={t('settings.behavior.queue.followUpMode')}
          info={t('settings.behavior.queue.followUpModeInfo')}
          settingsItem="behavior.follow-up-mode"
        >
          <SettingsChipGroup
            value={settings?.followUpMode ?? 'one-at-a-time'}
            options={deliveryOptions}
            onChange={(followUpMode) => void update({ followUpMode })}
            aria-label={t('settings.behavior.queue.followUpMode')}
          />
        </SettingsFieldRow>
      </div>
    </SettingsSection>
  );
};
