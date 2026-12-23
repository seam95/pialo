import React from 'react';
import { useMobileAppActions } from '@/apps/mobileAppContext';
import { canReplayTour, REPLAY_TOUR } from '@/components/onboarding/tour';
import { useI18n } from '@/lib/i18n';
import { isCapacitorApp } from '@/lib/platform';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { useEnterprisePolicyStore } from '@/stores/useEnterprisePolicyStore';
import { useUIStore } from '@/stores/useUIStore';
import { useUpdateStore } from '@/stores/useUpdateStore';
import { UpdateDialog } from '@/components/ui/UpdateDialog';
import { useDeviceInfo } from '@/lib/device';
import { Button } from '@/components/ui/button';
import { AboutLogo } from '@/components/ui/AboutLogo';
import { Icon } from '@/components/icon/Icon';
import { AboutReleaseNotes } from './AboutReleaseNotes';
import {
  SettingsSection,
  SettingsFieldRow,
  SETTINGS_BRAND_TITLE_CLASS,
} from '@/components/sections/shared/SettingsSection';

declare const __APP_VERSION__: string | undefined;

const describeVersion = (version: string, beside?: string | null): string => {
  if (!version) return beside ?? '';
  if (!beside || beside === version) return version;
  return `${version} (${beside})`;
};

export const AboutSettings: React.FC<{ initialUpdateDialogOpen?: boolean }> = ({ initialUpdateDialogOpen = false }) => {
  const { t } = useI18n();
  const { isMobile } = useDeviceInfo();
  const mobileApp = useMobileAppActions();
  const runtimeKey = getRuntimeKey();
  const tourAvailable = canReplayTour({
    isMobile,
    isCapacitor: isCapacitorApp(),
    isHostedMobile: Boolean(mobileApp),
  });
  React.useEffect(() => {
    const status = useEnterprisePolicyStore.getState().status;
    if (status === 'idle' || status === 'error') {
      void useEnterprisePolicyStore.getState().loadPolicy();
    }
  }, [runtimeKey]);
  const checking = useUpdateStore((state) => state.checking);
  const available = useUpdateStore((state) => state.available);
  const downloading = useUpdateStore((state) => state.downloading);
  const downloaded = useUpdateStore((state) => state.downloaded);
  const installing = useUpdateStore((state) => state.installing);
  const progress = useUpdateStore((state) => state.progress);
  const info = useUpdateStore((state) => state.info);
  const error = useUpdateStore((state) => state.error);
  const runtimeType = useUpdateStore((state) => state.runtimeType);
  const checkForUpdates = useUpdateStore((state) => state.checkForUpdates);
  const downloadUpdate = useUpdateStore((state) => state.downloadUpdate);
  const restartToUpdate = useUpdateStore((state) => state.restartToUpdate);
  const [dialogOpen, setDialogOpen] = React.useState(initialUpdateDialogOpen);

  const version = typeof __APP_VERSION__ === 'string' && __APP_VERSION__.length > 0
    ? __APP_VERSION__
    : 'unknown';
  const canInstall = runtimeType === 'desktop';
  const versionValue = (value: string) => (
    <span className="typography-meta font-mono text-muted-foreground">{value || 'unknown'}</span>
  );

  const updateDialog = (
    <UpdateDialog
      open={dialogOpen}
      onOpenChange={setDialogOpen}
      info={info}
      downloading={downloading}
      downloaded={downloaded}
      installing={installing}
      progress={progress}
      error={error}
      onDownload={downloadUpdate}
      onRestart={restartToUpdate}
      runtimeType={runtimeType ?? 'web'}
    />
  );

  return (
    <div className="w-full space-y-6 pb-2">
      <div className={isMobile ? 'flex flex-col items-center text-center' : 'flex items-center gap-4'}>
        <AboutLogo size={isMobile ? 72 : 48} />
        <div className={isMobile ? 'mt-4 space-y-1' : 'min-w-0 space-y-1'}>
          <h2 className={SETTINGS_BRAND_TITLE_CLASS}>Pialo</h2>
          <p className="typography-meta text-muted-foreground">
            Version
          </p>
          {versionValue(version)}
        </div>
      </div>

      <SettingsSection contentClassName="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void checkForUpdates()}
            disabled={checking}
          >
            <Icon name="refresh" className="size-4" />
            Check for updates
          </Button>
          {available ? (
            <Button type="button" size="sm" onClick={() => setDialogOpen(true)}>
              <Icon name="download" className="size-4" />
              Update available
            </Button>
          ) : null}
          {tourAvailable ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-settings-item="about.tour"
              onClick={() => {
                useUIStore.getState().setSettingsDialogOpen(false);
                window.dispatchEvent(new Event(REPLAY_TOUR));
              }}
            >
              {t('tour.replay')}
            </Button>
          ) : null}
        </div>
        {error ? (
          <p className="rounded-lg bg-[var(--status-error-background)] px-3 py-2 typography-meta text-[var(--status-error)]">
            {error}
          </p>
        ) : null}
        {info ? (
          <SettingsFieldRow label="Latest version">
            {versionValue(describeVersion(info.version || '', info.currentVersion))}
          </SettingsFieldRow>
        ) : null}
      </SettingsSection>

      {canInstall ? updateDialog : null}
      <AboutReleaseNotes
        version={version}
        since={null}
        describeVersion={describeVersion}
        owner="installed"
      />
    </div>
  );
};
