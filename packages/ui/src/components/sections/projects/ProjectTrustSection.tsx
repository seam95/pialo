import React from 'react';

import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { SettingsFieldRow, SettingsSection } from '@/components/sections/shared/SettingsSection';
import { useProjectTrust } from '@/hooks/useProjectTrust';
import { useI18n } from '@/lib/i18n';
import type { ProjectRef } from '@/lib/pialoConfig';
import { ensureSharedSetupTrusted, resetSharedSetupTrust } from '@/lib/sharedTrustConfirmation';
import type { ProjectSetupState } from './useProjectSetup';

interface ProjectTrustSectionProps {
  directory: string | null;
  projectRef: ProjectRef;
  setupState: ProjectSetupState;
}

export const ProjectTrustSection: React.FC<ProjectTrustSectionProps> = ({
  directory,
  projectRef,
  setupState,
}) => {
  const { t } = useI18n();
  const trust = useProjectTrust(directory);
  const { load, reload } = setupState;
  const setup = load.state === 'ready' ? load.setup : null;
  const [teamBusy, setTeamBusy] = React.useState(false);
  const [teamError, setTeamError] = React.useState<string | null>(null);

  const summary = trust.summary;
  const pendingPiResources = summary?.pendingPiResources ?? [];
  const pendingAliasSkills = summary?.pendingAliasSkills ?? [];
  const acknowledgedSkills = summary?.acknowledgedSkills ?? [];
  const piTrusted = summary?.piResourceTrust === 'granted';

  const reviewTeamTrust = async () => {
    if (!setup) return;
    setTeamBusy(true);
    setTeamError(null);
    try {
      await ensureSharedSetupTrusted(projectRef, setup);
      await reload();
    } finally {
      setTeamBusy(false);
    }
  };

  const revokeTeamTrust = async () => {
    setTeamBusy(true);
    setTeamError(null);
    try {
      if (!(await resetSharedSetupTrust(projectRef))) {
        setTeamError(t('settings.projects.shared.toast.shareFailed'));
      }
      await reload();
    } finally {
      setTeamBusy(false);
    }
  };

  if (!directory) {
    return (
      <SettingsSection
        title={t('settings.projects.trust.section.title')}
        info={t('settings.projects.trust.section.info')}
      >
        <p className="typography-meta text-muted-foreground">{t('settings.capability.state.noProject')}</p>
      </SettingsSection>
    );
  }

  const piDescription = pendingPiResources.length > 0 ? (
    <span className="text-[var(--status-warning)]">
      {t('settings.projects.trust.pi.pending', { resources: pendingPiResources.join(', ') })}
    </span>
  ) : trust.loading && !summary ? (
    t('settings.capability.state.loading')
  ) : undefined;

  return (
    <SettingsSection
      title={t('settings.projects.trust.section.title')}
      info={t('settings.projects.trust.section.info')}
      contentClassName="space-y-3"
    >
      <div>
        <SettingsFieldRow
          settingsItem="projects.trust.pi-resources"
          label={t('settings.projects.trust.pi.title')}
          info={t('settings.projects.trust.pi.description')}
          description={piDescription}
        >
          <Switch
            size="sm"
            checked={piTrusted}
            disabled={trust.loading || trust.busy}
            aria-label={t('settings.projects.trust.pi.title')}
            onCheckedChange={(checked: boolean) => void trust.setPiResourceTrust(checked ? 'granted' : 'untrusted')}
          />
        </SettingsFieldRow>

        <div data-settings-item="projects.trust.alias-skills" className="space-y-2">
          <SettingsFieldRow
            label={t('settings.projects.trust.alias.title')}
            info={t('settings.projects.trust.alias.description')}
          >
            <Switch
              size="sm"
              checked={summary?.trusted ?? false}
              disabled={trust.loading || trust.busy}
              aria-label={t('settings.projects.trust.alias.toggle')}
              onCheckedChange={(checked: boolean) => void trust.setAliasSkillTrust(checked)}
            />
          </SettingsFieldRow>

          {pendingAliasSkills.length > 0 ? (
            <div className="space-y-2 ps-4">
              <p className="typography-meta text-[var(--status-warning)]">
                {t('settings.projects.trust.alias.pending', { skills: pendingAliasSkills.join(', ') })}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {pendingAliasSkills.map((name) => (
                  <Button
                    key={name}
                    size="xs"
                    variant="secondary"
                    disabled={trust.busy}
                    onClick={() => void trust.acknowledgeSkills([name])}
                  >
                    {name}
                  </Button>
                ))}
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={trust.busy}
                  onClick={() => void trust.acknowledgeSkills(pendingAliasSkills)}
                >
                  {t('settings.projects.trust.alias.acknowledgeAll')}
                </Button>
              </div>
            </div>
          ) : null}

          {acknowledgedSkills.length > 0 ? (
            <p className="ps-4 typography-meta text-muted-foreground">
              {t('settings.projects.trust.alias.acknowledged')}: {acknowledgedSkills.join(', ')}
            </p>
          ) : null}
        </div>

        {setup && setup.trust.hash !== null ? (
          <SettingsFieldRow
            label={t('settings.projects.trust.team.title')}
            description={
              <span className={setup.trust.trusted ? undefined : 'text-[var(--status-warning)]'}>
                {setup.trust.trusted ? t('settings.projects.team.trust.allowed') : t('settings.projects.team.trust.waiting')}
              </span>
            }
          >
            {setup.trust.trusted ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={teamBusy}
                onClick={() => void revokeTeamTrust()}
              >
                {t('settings.projects.team.trust.revoke')}
              </Button>
            ) : (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={teamBusy}
                onClick={() => void reviewTeamTrust()}
              >
                {t('settings.projects.team.trust.review')}
              </Button>
            )}
          </SettingsFieldRow>
        ) : null}
      </div>

      {trust.error || teamError ? (
        <p role="alert" className="typography-meta text-[var(--status-error)]">{trust.error ?? teamError}</p>
      ) : null}
    </SettingsSection>
  );
};
