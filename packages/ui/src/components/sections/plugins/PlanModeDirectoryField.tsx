import React from 'react';
import { DEFAULT_PLAN_MODE_DIRECTORY, normalizePlanModeDirectory } from '@pialo/contracts';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui';
import { SettingsFieldRow, SettingsSection } from '@/components/sections/shared/SettingsSection';
import { useI18n } from '@/lib/i18n';
import { useUIStore } from '@/stores/useUIStore';

const PlanModeDirectoryForm: React.FC<{ savedValue: string; disabled: boolean }> = ({ savedValue, disabled }) => {
  const { t } = useI18n();
  const setPlanModeDirectory = useUIStore((state) => state.setPlanModeDirectory);
  const [draft, setDraft] = React.useState(savedValue);
  const parsed = normalizePlanModeDirectory(draft);
  const error = draft.trim().length > 0 && !parsed.ok ? t('settings.plugins.planMode.directory.invalid') : null;
  const dirty = draft.trim() !== savedValue;

  const save = (): void => {
    const check = normalizePlanModeDirectory(draft);
    if (!check.ok) return;
    setPlanModeDirectory(check.value);
    setDraft(check.value);
    toast.success(t('settings.plugins.planMode.directory.saved'));
  };

  const reset = (): void => {
    setPlanModeDirectory(DEFAULT_PLAN_MODE_DIRECTORY);
    setDraft(DEFAULT_PLAN_MODE_DIRECTORY);
    toast.success(t('settings.plugins.planMode.directory.saved'));
  };

  return (
    <SettingsSection title={t('settings.plugins.detail.settings')}>
      <SettingsFieldRow
        label={t('settings.plugins.planMode.directory.title')}
        description={t('settings.plugins.planMode.directory.description')}
        settingsItem="plugins.planMode.directory"
        controlClassName="max-w-none"
      >
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              dir="ltr"
              value={draft}
              disabled={disabled}
              placeholder={t('settings.plugins.planMode.directory.placeholder')}
              aria-label={t('settings.plugins.planMode.directory.title')}
              aria-invalid={error !== null}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && parsed.ok && dirty) save();
              }}
              className="min-w-[14rem] flex-1 font-mono text-xs"
            />
            <Button
              size="sm"
              variant="outline"
              disabled={disabled || !dirty || !parsed.ok}
              onClick={save}
            >
              {t('settings.plugins.planMode.directory.save')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={disabled || savedValue === DEFAULT_PLAN_MODE_DIRECTORY}
              onClick={reset}
            >
              {t('settings.plugins.planMode.directory.reset')}
            </Button>
          </div>
          {error !== null ? (
            <p role="alert" className="typography-meta text-[var(--status-error)]">{error}</p>
          ) : null}
        </div>
      </SettingsFieldRow>
    </SettingsSection>
  );
};

export const PlanModeDirectoryField: React.FC<{ disabled: boolean }> = ({ disabled }) => {
  const savedDirectory = useUIStore((state) => state.planModeDirectory);
  return <PlanModeDirectoryForm key={savedDirectory} savedValue={savedDirectory} disabled={disabled} />;
};
