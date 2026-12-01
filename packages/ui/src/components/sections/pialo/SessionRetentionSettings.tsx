import React from 'react';
import { toast } from '@/components/ui';
import { NumberInput } from '@/components/ui/number-input';
import { Button } from '@/components/ui/button';
import {
  SettingsSection,
  SettingsFieldRow,
  SettingsCheckboxRow,
  SETTINGS_NUMBER_INPUT_CLASS,
  SETTINGS_NUMBER_STEPPER_ROW_CLASS,
  SETTINGS_NUMBER_UNIT_CLASS,
} from '@/components/sections/shared/SettingsSection';
import { cn } from '@/lib/utils';
import { useUIStore } from '@/stores/useUIStore';
import { useSessionAutoCleanup } from '@/hooks/useSessionAutoCleanup';
import { useI18n } from '@/lib/i18n';

const MIN_DAYS = 1;
const MAX_DAYS = 365;

export const SessionRetentionSettings: React.FC = () => {
  const { t } = useI18n();
  const autoDeleteEnabled = useUIStore((state) => state.autoDeleteEnabled);
  const autoDeleteAfterDays = useUIStore((state) => state.autoDeleteAfterDays);
  const setAutoDeleteEnabled = useUIStore((state) => state.setAutoDeleteEnabled);
  const setAutoDeleteAfterDays = useUIStore((state) => state.setAutoDeleteAfterDays);

  const { candidates, isRunning, runCleanup, status } = useSessionAutoCleanup({ autoRun: false });
  const pendingCount = candidates.length;

  const handleRunCleanup = React.useCallback(async () => {
    const result = await runCleanup({ force: true }).catch(() => {
      toast.error(t('sessions.sidebar.group.empty.loadFailed'));
      return null;
    });
    if (!result || (result.skippedReason && result.skippedReason !== 'no-candidates')) return;

    if (result.completedIds.length === 0 && result.failedIds.length === 0) {
      toast.message(t('settings.pialo.sessionRetention.toast.noneEligibleArchive'));
      return;
    }
    if (result.completedIds.length > 0) {
      toast.success(t('settings.pialo.sessionRetention.toast.archivedCount', { count: result.completedIds.length }));
    }
    if (result.failedIds.length > 0) {
      toast.error(t('settings.pialo.sessionRetention.toast.failedArchiveCount', { count: result.failedIds.length }));
    }
  }, [runCleanup, t]);

  const eligibleText = status === 'error'
    ? t('sessions.sidebar.group.empty.loadFailed')
    : status !== 'ready'
    ? t('sessions.sidebar.group.empty.loadingSessions')
    : t('settings.pialo.sessionRetention.manualCleanup.eligibleArchiveNow', { count: pendingCount });

  return (
    <SettingsSection
      title={t('settings.pialo.sessionRetention.title')}
      info={t('settings.pialo.sessionRetention.tooltip')}
      contentClassName="space-y-2"
    >
      <div>
        <SettingsCheckboxRow
          settingsItem="sessions.auto-cleanup"
          checked={autoDeleteEnabled}
          onChange={setAutoDeleteEnabled}
          label={t('settings.pialo.sessionRetention.field.enableAutoArchive')}
          ariaLabel={t('settings.pialo.sessionRetention.field.enableAutoArchiveAria')}
        />

        <SettingsFieldRow
          settingsItem="sessions.retention-period"
          label={t('settings.pialo.sessionRetention.field.retentionPeriod')}
          info={t('settings.pialo.sessionRetention.field.retentionPeriodInfo')}
        >
          <div className={SETTINGS_NUMBER_STEPPER_ROW_CLASS}>
            <NumberInput
              value={autoDeleteAfterDays}
              onValueChange={setAutoDeleteAfterDays}
              min={MIN_DAYS}
              max={MAX_DAYS}
              step={1}
              disabled={!autoDeleteEnabled}
              aria-label={t('settings.pialo.sessionRetention.field.retentionPeriodAria')}
              className={cn(SETTINGS_NUMBER_INPUT_CLASS, 'tabular-nums')}
            />
            <span className={SETTINGS_NUMBER_UNIT_CLASS}>{t('settings.pialo.sessionRetention.field.days')}</span>
          </div>
        </SettingsFieldRow>

        <SettingsFieldRow label={t('settings.pialo.sessionRetention.manualCleanup.title')}>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleRunCleanup}
            disabled={isRunning}
            className="!font-normal"
          >
            {isRunning ? t('settings.pialo.sessionRetention.actions.cleaningUp') : t('settings.pialo.sessionRetention.actions.runCleanupNow')}
          </Button>
          <span className="typography-meta truncate text-muted-foreground" aria-live="polite" title={eligibleText}>
            {eligibleText}
          </span>
        </SettingsFieldRow>
      </div>
    </SettingsSection>
  );
};
