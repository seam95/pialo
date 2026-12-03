import React from 'react';
import { getCurrentIntlLocale, useI18n } from '@/lib/i18n';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { buildSessionMessageRecordsSnapshot, useDirectoryStore, useDirectorySync, useSessionMessageRecords, useSyncDirectory, useSyncRuntime } from '@/sync/sync-context';
import { normalizePath } from '@/lib/pathNormalization';
import {
  WorkStatusCollapsibleSection,
  WorkStatusRow,
  WorkStatusValue,
} from './WorkStatusPrimitives';
import { useReportWorkStatusPresence } from './presenceContext';
import {
  formatTelemetryDuration,
  formatTelemetryTokens,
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

const traceValueKey = (steps: number, tools: number) => {
  if (steps === 1) {
    return tools === 1
      ? 'chat.workStatus.telemetry.traceValue.oneStepOneTool'
      : 'chat.workStatus.telemetry.traceValue.oneStepManyTools';
  }
  return tools === 1
    ? 'chat.workStatus.telemetry.traceValue.manyStepsOneTool'
    : 'chat.workStatus.telemetry.traceValue.manyStepsManyTools';
};

const TelemetryRow: React.FC<{ label: string; description: string; value: React.ReactNode }> = ({ label, description, value }) => (
  <Tooltip delayDuration={300}>
    <TooltipTrigger asChild>
      <div tabIndex={0} className="min-w-0 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <WorkStatusRow label={label} value={value} />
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
  const figures = stats ? [
    stats.generationTokensPerSecond !== null ? formatThroughputRate(stats.generationTokensPerSecond) : null,
    stats.elapsedDurationMs !== null ? formatTelemetryDuration(stats.elapsedDurationMs) : null,
  ].filter((figure): figure is string => figure !== null).join(' · ') : '';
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
      {stats ? (
        <>
          <TelemetryRow
            label={t('chat.workStatus.telemetry.ttftLabel')}
            description={t('chat.workStatus.telemetry.ttftLabelDescription')}
            value={(
              <WorkStatusValue tone={stats.turnTtftMs === null ? 'muted' : 'default'}>
                {stats.turnTtftMs !== null ? formatTelemetryDuration(stats.turnTtftMs) : UNKNOWN_VALUE}
              </WorkStatusValue>
            )}
          />

          <TelemetryRow
            label={t('chat.workStatus.telemetry.generationSpeed')}
            description={t('chat.workStatus.telemetry.generationSpeedDescription')}
            value={(
              <WorkStatusValue tone={stats.generationTokensPerSecond === null ? 'muted' : 'default'}>
                {stats.generationTokensPerSecond !== null ? formatThroughputRate(stats.generationTokensPerSecond) : UNKNOWN_VALUE}
              </WorkStatusValue>
            )}
          />

          <TelemetryRow
            label={t('chat.workStatus.telemetry.trace')}
            description={t('chat.workStatus.telemetry.traceDescription')}
            value={(
              <WorkStatusValue>
                {t(traceValueKey(stats.stepsCount, stats.toolCallsCount), {
                  steps: stats.stepsCount,
                  tools: stats.toolCallsCount,
                })}
              </WorkStatusValue>
            )}
          />

          {stats.inputTokens !== null && stats.outputTokens !== null && stats.effectiveGeneratedTokens !== null ? (
            <TelemetryRow
              label={t('chat.workStatus.telemetry.tokens')}
              description={t('chat.workStatus.telemetry.tokensDescription', {
                input: stats.inputTokens.toLocaleString(getCurrentIntlLocale()),
                output: stats.outputTokens.toLocaleString(getCurrentIntlLocale()),
                reasoning: (stats.reasoningTokens ?? 0).toLocaleString(getCurrentIntlLocale()),
              })}
              value={(
                <WorkStatusValue>
                  {t('chat.workStatus.telemetry.tokens.inOut', {
                    input: formatTelemetryTokens(stats.inputTokens),
                    output: formatTelemetryTokens(stats.effectiveGeneratedTokens),
                  })}
                </WorkStatusValue>
              )}
            />
          ) : null}
        </>
      ) : null}
    </WorkStatusCollapsibleSection>
  );
};
