import React from 'react';
import { normalizePlanModeDirectory } from '@pialo/contracts';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui';
import { SettingsFieldRow, SettingsSection } from '@/components/sections/shared/SettingsSection';
import { useI18n } from '@/lib/i18n';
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
  const trimmed = draft.trim();
  const parsed = trimmed.length > 0 ? normalizePlanModeDirectory(trimmed) : null;
  const invalid = parsed !== null && !parsed.ok;
  const nextValue = parsed?.ok ? parsed.value : null;
  const dirty = trimmed !== savedValue;

  const persist = async (next: string | null): Promise<void> => {
    setSaving(true);
    try {
      const ok = await updateProjectSetup(projectRef, { planModeDirectory: next });
      if (!ok) {
        toast.error(t('settings.projects.planMode.saveFailed'));
        return;
      }
      await reload();
      toast.success(t('settings.projects.planMode.saved'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsSection title={t('settings.projects.planMode.title')}>
      <SettingsFieldRow
        label={t('settings.projects.planMode.title')}
        description={t('settings.projects.planMode.description')}
        settingsItem="projects.planMode.directory"
        controlClassName="max-w-none"
      >
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              dir="ltr"
              value={draft}
              disabled={saving}
              placeholder={t('settings.projects.planMode.placeholder')}
              aria-label={t('settings.projects.planMode.title')}
              aria-invalid={invalid}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && dirty && !invalid) {
                  void persist(nextValue);
                }
              }}
              className="min-w-[14rem] flex-1 font-mono text-xs"
            />
            <Button
              size="sm"
              variant="outline"
              disabled={saving || !dirty || invalid}
              onClick={() => void persist(nextValue)}
            >
              {t('settings.projects.planMode.save')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={saving || savedValue.length === 0}
              onClick={() => void persist(null)}
            >
              {t('settings.projects.planMode.clear')}
            </Button>
          </div>
          {invalid ? (
            <p role="alert" className="typography-meta text-[var(--status-error)]">
              {t('settings.projects.planMode.invalid')}
            </p>
          ) : null}
        </div>
      </SettingsFieldRow>
    </SettingsSection>
  );
};

export const ProjectPlanModeSection: React.FC<{
  projectRef: ProjectRef;
  setupState: ProjectSetupState;
}> = ({ projectRef, setupState }) => {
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
