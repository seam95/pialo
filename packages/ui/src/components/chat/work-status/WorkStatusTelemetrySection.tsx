import React from 'react';
import type { IconName } from '@/components/icon/icons';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useDurationTickerNow } from '@/hooks/useDurationTicker';
import { useI18n } from '@/lib/i18n';
import type { Message } from '@/lib/pi/model';
import { useUIStore } from '@/stores/useUIStore';
import { useDirectorySync, useSessionMessageRecords, useSessionMessagesSelector } from '@/sync/sync-context';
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
  getRunningTurnTelemetry,
  isSameRunningTurnTelemetry,
  type RunningTurnTelemetry,
} from './telemetry';

type Props = {
  sessionId: string | null;
  directory: string | null;
};

const UNKNOWN_VALUE = '\u2014';

const selectRunningTurnTelemetry = (messages: Message[]): RunningTurnTelemetry | null =>
  getRunningTurnTelemetry(messages);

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

const WaitingDuration: React.FC = () => {
  const now = useDurationTickerNow(true);
  const [startedAt] = React.useState(() => Date.now());
  return <>{formatTelemetryDuration(Math.max(0, now - startedAt))}</>;
};

export const WorkStatusTelemetrySection: React.FC<Props> = ({ sessionId, directory }) => {
  const { t } = useI18n();
  const expanded = useUIStore((state) => state.workStatusExpandedSections.telemetry ?? false);
  const status = useDirectorySync(
    React.useCallback((state) => sessionId
      ? state.session_status[sessionId]?.type ?? (state.sessionStatusReady && !state.sessionStatusInvalidated?.[sessionId] ? 'idle' : 'unknown')
      : 'unknown', [sessionId]),
    directory ?? undefined,
  );
  const running = Boolean(sessionId) && (status === 'busy' || status === 'retry');
  const settled = Boolean(sessionId) && status === 'idle';

  const live = useSessionMessagesSelector(
    running ? sessionId ?? '' : '',
    directory ?? undefined,
    selectRunningTurnTelemetry,
    isSameRunningTurnTelemetry,
  );

  const records = useSessionMessageRecords(
    sessionId ?? '',
    directory ?? undefined,
    { enabled: settled },
  );

  const stats = React.useMemo(() => {
    if (!settled) return null;
    return getLatestCompletedTurnStats(records);
  }, [settled, records]);

  const activeStart = live?.activeStepStartMs ?? null;
  const activeFirstToken = live?.activeStepFirstTokenMs ?? null;
  const waiting = running && activeStart !== null && activeFirstToken === null;
  const liveTtftMs = activeStart !== null && activeFirstToken !== null
    ? Math.max(0, activeFirstToken - activeStart)
    : live?.completed?.turnTtftMs ?? null;
  const liveRate = live?.completed?.generationTokensPerSecond ?? null;
  const liveRatePending = running && (live === null || live.completed === null);

  const settledTtftMs = stats?.turnTtftMs ?? null;
  const settledRate = stats?.generationTokensPerSecond ?? null;
  const shownTtftMs = running ? liveTtftMs : settledTtftMs;
  const shownRate = running ? liveRate : settledRate;

  const ttftValue = waiting
    ? <WaitingDuration key={activeStart} />
    : shownTtftMs !== null
      ? formatTelemetryDuration(shownTtftMs)
      : UNKNOWN_VALUE;
  const rateValue = shownRate !== null
    ? formatThroughputRate(shownRate)
    : running && liveRatePending
      ? t('chat.workStatus.telemetry.generating')
      : UNKNOWN_VALUE;

  const liveFigures = [
    liveTtftMs !== null ? formatTelemetryDuration(liveTtftMs) : null,
    liveRate !== null ? formatThroughputRate(liveRate) : (liveRatePending ? t('chat.workStatus.telemetry.generating') : null),
  ].filter((figure): figure is string => figure !== null).join(' · ');

  const figures = running
    ? (expanded ? '' : liveFigures)
    : stats
      ? (expanded
          ? (stats.elapsedDurationMs !== null ? formatTelemetryDuration(stats.elapsedDurationMs) : '')
          : [
              stats.elapsedDurationMs !== null ? formatTelemetryDuration(stats.elapsedDurationMs) : null,
              stats.turnTtftMs !== null ? formatTelemetryDuration(stats.turnTtftMs) : null,
              stats.generationTokensPerSecond !== null ? formatThroughputRate(stats.generationTokensPerSecond) : null,
            ].filter((figure): figure is string => figure !== null).join(' · '))
      : '';
  const previousTurn = !running && stats !== null && stats.previousTurn;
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
      summary={summary}
    >
      {running || stats ? (
        <>
          <TelemetryRow
            icon="timer"
            label={t('chat.workStatus.telemetry.ttftLabel')}
            description={t('chat.workStatus.telemetry.ttftLabelDescription')}
            value={(
              <WorkStatusValue tone={shownTtftMs === null && !waiting ? 'muted' : 'default'}>
                {ttftValue}
              </WorkStatusValue>
            )}
          />

          <TelemetryRow
            icon="speed-up"
            label={t('chat.workStatus.telemetry.generationSpeed')}
            description={t('chat.workStatus.telemetry.generationSpeedDescription')}
            value={(
              <WorkStatusValue tone={shownRate === null ? 'muted' : 'default'}>
                {rateValue}
              </WorkStatusValue>
            )}
          />
        </>
      ) : null}
    </WorkStatusCollapsibleSection>
  );
};
