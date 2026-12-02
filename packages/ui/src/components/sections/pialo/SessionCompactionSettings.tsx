import React from 'react';

import {
  SETTINGS_FIELDS_STACK_CLASS,
  SETTINGS_HELPER_CLASS,
  SETTINGS_OPTION_STACK_CLASS,
  SettingsCheckboxRow,
  SettingsFieldRow,
  SettingsSection,
} from '@/components/sections/shared/SettingsSection';
import { Input } from '@/components/ui/input';
import { usePiSettingsLoad } from '@/hooks/usePiSettingsLoad';
import { useI18n } from '@/lib/i18n';
import { usePiSettingsStore } from '@/stores/usePiSettingsStore';

const COMPACTION_TOKEN_MIN = 0;
const COMPACTION_TOKEN_MAX = 2_000_000;

interface CompactionTokenInputProps {
  value: number | undefined;
  disabled: boolean;
  ariaLabel: string;
  onCommit: (value: number) => void;
}

const CompactionTokenInput: React.FC<CompactionTokenInputProps> = ({
  value,
  disabled,
  ariaLabel,
  onCommit,
}) => {
  const [draft, setDraft] = React.useState<string | null>(null);
  const externalValue = value === undefined ? '' : String(value);

  const commitDraft = () => {
    if (draft === null) return;
    setDraft(null);
    const trimmed = draft.trim();
    if (!trimmed || !/^\d+$/.test(trimmed)) return;
    const parsed = Number.parseInt(trimmed, 10);
    const clamped = Math.min(COMPACTION_TOKEN_MAX, Math.max(COMPACTION_TOKEN_MIN, parsed));
    if (clamped !== value) onCommit(clamped);
  };

  return (
    <Input
      type="text"
      inputMode="numeric"
      dir="ltr"
      value={draft ?? externalValue}
      disabled={disabled}
      aria-label={ariaLabel}
      className="w-36 tabular-nums"
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commitDraft}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          commitDraft();
          return;
        }
        if (event.key === 'Escape' && draft !== null) {
          event.stopPropagation();
          event.nativeEvent.stopPropagation();
          setDraft(null);
        }
      }}
    />
  );
};

export const SessionCompactionSettings: React.FC = () => {
  const { t } = useI18n();
  usePiSettingsLoad();
  const settings = usePiSettingsStore((state) => state.settings);
  const status = usePiSettingsStore((state) => state.status);
  const saving = usePiSettingsStore((state) => state.saving);
  const update = usePiSettingsStore((state) => state.update);

  const compaction = settings?.compaction;
  const disabled = settings === null || status === 'error' || saving;
  const valuesDisabled = disabled || compaction?.enabled === false;

  return (
    <SettingsSection
      title={t('settings.pi.compaction.title')}
      description={status === 'error' ? t('settings.pi.loadFailed') : undefined}
      contentClassName="space-y-4"
    >
      <div className={SETTINGS_OPTION_STACK_CLASS}>
        <SettingsCheckboxRow
          checked={compaction?.enabled ?? true}
          onChange={(enabled) => void update({ compaction: { enabled } })}
          label={t('settings.pi.compaction.auto')}
          info={t('settings.pi.compaction.autoInfo')}
          disabled={disabled}
          settingsItem="sessions.compaction-auto"
        />
      </div>
      <div className={SETTINGS_FIELDS_STACK_CLASS}>
        <SettingsFieldRow
          label={t('settings.pi.compaction.buffer')}
          info={t('settings.pi.compaction.bufferInfo')}
          settingsItem="sessions.compaction-buffer"
        >
          <CompactionTokenInput
            value={compaction?.reserveTokens}
            onCommit={(reserveTokens) => void update({ compaction: { reserveTokens } })}
            disabled={valuesDisabled}
            ariaLabel={t('settings.pi.compaction.buffer')}
          />
        </SettingsFieldRow>
        <SettingsFieldRow
          label={t('settings.pi.compaction.keep')}
          info={t('settings.pi.compaction.keepInfo')}
          settingsItem="sessions.compaction-keep"
        >
          <CompactionTokenInput
            value={compaction?.keepRecentTokens}
            onCommit={(keepRecentTokens) => void update({ compaction: { keepRecentTokens } })}
            disabled={valuesDisabled}
            ariaLabel={t('settings.pi.compaction.keep')}
          />
        </SettingsFieldRow>
      </div>
      {compaction?.enabled === false ? (
        <p className={SETTINGS_HELPER_CLASS}>{t('settings.pi.compaction.disabledInfo')}</p>
      ) : null}
    </SettingsSection>
  );
};
