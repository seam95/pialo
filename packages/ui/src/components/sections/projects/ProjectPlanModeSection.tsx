import React from 'react';
import { normalizePlanModeDirectory } from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SettingsFieldRow } from '@/components/sections/shared/SettingsSection';
import { useI18n } from '@/lib/i18n';
import { reportSettingsSaveState } from '@/lib/persistence';
import { updateProjectSetup, type ProjectRef } from '@/lib/pialoConfig';
import type { ProjectSetupState } from './useProjectSetup';

const ProjectPlanModeForm: React.FC<{
  projectRef: ProjectRef;
  savedValue: string;
  reload: () => Promise<void>;
}> = ({ projectRef, savedValue, reload }) => {
  const { t } = useI18n();
  const [draft, setDraft] = React.useState(savedValue);
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const revertingRef = React.useRef(false);
  const trimmed = draft.trim();
  const parsed = trimmed.length > 0 ? normalizePlanModeDirectory(trimmed) : null;
  const invalid = parsed !== null && !parsed.ok;
  const nextValue = parsed?.ok ? parsed.value : null;
  const dirty = trimmed !== savedValue;

  const persist = async (next: string | null): Promise<void> => {
    setSaving(true);
    setSaveError(null);
    reportSettingsSaveState('saving');
    try {
      const ok = await updateProjectSetup(projectRef, { planModeDirectory: next });
      if (!ok) {
        reportSettingsSaveState('error');
        setSaveError(t('settings.projects.planMode.saveFailed'));
        return;
      }
      await reload();
      reportSettingsSaveState('saved');
    } finally {
      setSaving(false);
    }
  };

  const commit = (): void => {
    if (revertingRef.current) {
      revertingRef.current = false;
      return;
    }
    if (saving || invalid || !dirty) return;
    void persist(nextValue);
  };

  return (
    <SettingsFieldRow
      label={t('settings.plugins.planMode.directory.title')}
      info={t('settings.projects.planMode.description')}
      settingsItem="projects.planMode.directory"
    >
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-1.5">
          <Input
            dir="ltr"
            value={draft}
            disabled={saving}
            placeholder={t('settings.projects.planMode.placeholder')}
            aria-label={t('settings.plugins.planMode.directory.title')}
            aria-invalid={invalid}
            onChange={(event) => {
              setDraft(event.target.value);
              setSaveError(null);
            }}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
              if (event.key === 'Escape') {
                revertingRef.current = true;
                setDraft(savedValue);
                setSaveError(null);
                event.currentTarget.blur();
              }
            }}
            className="w-full max-w-[16rem] font-mono typography-meta @xl:w-[16rem]"
          />
          {savedValue.length > 0 ? (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
              disabled={saving}
              aria-label={t('settings.projects.planMode.clear')}
              title={t('settings.projects.planMode.clear')}
              onClick={() => void persist(null)}
            >
              <Icon name="close" className="size-3.5" />
            </Button>
          ) : null}
        </div>
        {invalid ? (
          <p role="alert" className="typography-meta text-[var(--status-error)]">
            {t('settings.projects.planMode.invalid')}
          </p>
        ) : saveError ? (
          <p role="alert" className="typography-meta text-[var(--status-error)]">
            {saveError}
          </p>
        ) : null}
      </div>
    </SettingsFieldRow>
  );
};

export const ProjectPlanModeField: React.FC<{
  projectRef: ProjectRef;
  setupState: ProjectSetupState;
}> = ({ projectRef, setupState }) => {
  const { t } = useI18n();
  if (setupState.load.state === 'loading') {
    return (
      <SettingsFieldRow
        label={t('settings.plugins.planMode.directory.title')}
        info={t('settings.projects.planMode.description')}
        settingsItem="projects.planMode.directory"
      >
        <Input
          dir="ltr"
          disabled
          value=""
          placeholder={t('settings.projects.planMode.placeholder')}
          aria-label={t('settings.plugins.planMode.directory.title')}
          className="w-full max-w-[16rem] font-mono typography-meta @xl:w-[16rem]"
        />
      </SettingsFieldRow>
    );
  }
  if (setupState.load.state !== 'ready') return null;
  const saved = setupState.load.setup.personal.planModeDirectory ?? '';
  return (
    <ProjectPlanModeForm
      key={`${projectRef.id}:${saved}`}
      projectRef={projectRef}
      savedValue={saved}
      reload={setupState.reload}
    />
  );
};
