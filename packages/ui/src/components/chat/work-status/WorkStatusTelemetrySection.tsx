import React from 'react';
import type { IconName } from '@/components/icon/icons';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useI18n } from '@/lib/i18n';
import { normalizePath } from '@/lib/pathNormalization';
import { useUIStore } from '@/stores/useUIStore';
import { buildSessionMessageRecordsSnapshot, useDirectoryStore, useDirectorySync, useSessionMessageRecords, useSyncDirectory, useSyncRuntime } from '@/sync/sync-context';
import {
  WorkStatusCollapsibleSection,
  WorkStatusRow,
  WorkStatusValue,
} from './WorkStatusPrimitives';
import { useReportWorkStatusPresence } from './presenceContext';
import {
  formatTelemetryDuration,
  formatThroughputRate,
  getLatestCompletedTurnStats,
  getPreviousCompletedTurnStats,
  type CompletedTurnStats,
} from './telemetry';

type Props = {
  sessionId: string | null;
  directory: string | null;
};

const UNKNOWN_VALUE = '\u2014';

const TelemetryRow: React.FC<{ icon: IconName; label: string; description: string; value: React.ReactNode }> = ({
  icon,
  label,
  description,
  value,
}) => (
  <Tooltip delayDuration={300}>
    <TooltipTrigger asChild>
      <div tabIndex={0} className="min-w-0 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <WorkStatusRow icon={icon} label={label} value={value} />
      </div>
    </TooltipTrigger>
    <TooltipContent side="top" sideOffset={4} className="max-w-[min(320px,calc(100vw-24px))] whitespace-normal break-words text-start">
      <p className="font-medium">{label}</p>
      <p>{description}</p>
    </TooltipContent>
  </Tooltip>
);

export const WorkStatusTelemetrySection: React.FC<Props> = ({ sessionId, directory }) => {
  const { t } = useI18n();
  const { runtimeKey } = useSyncRuntime();
  const syncDirectory = useSyncDirectory();
  const store = useDirectoryStore(directory ?? undefined);
  const expanded = useUIStore((state) => state.workStatusExpandedSections.telemetry ?? true);
  const scope = JSON.stringify([runtimeKey, normalizePath(directory ?? syncDirectory), sessionId]);
  const status = useDirectorySync(
    React.useCallback((state) => sessionId
      ? state.session_status[sessionId]?.type ?? (state.sessionStatusReady && !state.sessionStatusInvalidated?.[sessionId] ? 'idle' : 'unknown')
      : 'unknown', [sessionId]),
    directory ?? undefined,
  );
  const eligibleForStats = Boolean(sessionId && status === 'idle');

  const records = useSessionMessageRecords(
    sessionId ?? '',
    directory ?? undefined,
    { enabled: eligibleForStats },
  );

  const computed = React.useMemo(() => {
    if (!eligibleForStats) return null;
    return getLatestCompletedTurnStats(records);
  }, [eligibleForStats, records]);

  const [retained, setRetained] = React.useState<{ scope: string; stats: CompletedTurnStats | null } | null>(null);
  React.useEffect(() => {
    if (eligibleForStats) {
      setRetained({ scope, stats: computed });
    } else if (status === 'unknown') {
      setRetained(null);
    } else if (retained?.scope !== scope) {
      const snapshot = buildSessionMessageRecordsSnapshot(store.getState(), sessionId ?? '');
      setRetained({ scope, stats: getPreviousCompletedTurnStats(snapshot.list) });
    }
  }, [scope, status, eligibleForStats, computed, retained?.scope, store, sessionId]);
  const stats = eligibleForStats ? computed : status !== 'unknown' && retained?.scope === scope ? retained.stats : null;
  const previousTurn = stats !== null && (stats.previousTurn || !eligibleForStats);
  const figures = stats
    ? (expanded
        ? (stats.elapsedDurationMs !== null ? formatTelemetryDuration(stats.elapsedDurationMs) : '')
        : [
            stats.turnTtftMs !== null ? formatTelemetryDuration(stats.turnTtftMs) : null,
            stats.generationTokensPerSecond !== null ? formatThroughputRate(stats.generationTokensPerSecond) : null,
          ].filter((figure): figure is string => figure !== null).join(' · '))
    : '';
  const summary = previousTurn
    ? figures
      ? t('chat.workStatus.telemetry.previousTurnRate', { rate: figures })
      : t('chat.workStatus.telemetry.previousTurn')
    : figures || undefined;

  useReportWorkStatusPresence('telemetry', Boolean(sessionId));

  if (!sessionId) return null;

  return (
    <WorkStatusCollapsibleSection
      id="telemetry"
      title={t('chat.workStatus.section.telemetry')}
      icon="bar-chart-2"
      defaultExpanded
      summary={summary}
    >
      {stats ? (
        <>
          <TelemetryRow
            icon="timer"
            label={t('chat.workStatus.telemetry.ttftLabel')}
            description={t('chat.workStatus.telemetry.ttftLabelDescription')}
            value={(
              <WorkStatusValue tone={stats.turnTtftMs === null ? 'muted' : 'default'}>
                {stats.turnTtftMs !== null ? formatTelemetryDuration(stats.turnTtftMs) : UNKNOWN_VALUE}
              </WorkStatusValue>
            )}
          />

          <TelemetryRow
            icon="speed-up"
            label={t('chat.workStatus.telemetry.generationSpeed')}
            description={t('chat.workStatus.telemetry.generationSpeedDescription')}
            value={(
              <WorkStatusValue tone={stats.generationTokensPerSecond === null ? 'muted' : 'default'}>
                {stats.generationTokensPerSecond !== null ? formatThroughputRate(stats.generationTokensPerSecond) : UNKNOWN_VALUE}
              </WorkStatusValue>
            )}
          />
        </>
      ) : null}
    </WorkStatusCollapsibleSection>
  );
};
