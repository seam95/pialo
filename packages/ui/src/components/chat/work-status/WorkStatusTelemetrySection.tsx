import React from 'react';
import { useDurationTickerNow } from '@/hooks/useDurationTicker';
import { useI18n } from '@/lib/i18n';
import type { Message } from '@/lib/pi/model';
import { useSessionActivityStartedAt } from '@/sync/session-activity-timing';
import { useDirectorySync, useSessionMessageRecords, useSessionMessagesSelector } from '@/sync/sync-context';
import type { State } from '@/sync/types';
import { computeLastReplyCacheHit } from './contextUsage';
import {
  WorkStatusCollapsibleSection,
  WorkStatusRow,
} from './WorkStatusPrimitives';
import { useReportWorkStatusPresence } from './presenceContext';
import {
  formatTelemetryDuration,
  formatTelemetryTokens,
  formatThroughputRate,
  getLatestCompletedTurnStats,
  getRunningTurnTelemetry,
  isSameRunningTurnTelemetry,
  type CompletedStepsSummary,
  type RunningTurnTelemetry,
} from './telemetry';

type Props = {
  sessionId: string | null;
  directory: string | null;
};

const selectRunningTurnTelemetry = (messages: Message[], state: State): RunningTurnTelemetry | null =>
  getRunningTurnTelemetry(messages, (id) => state.part[id]);

const formatExactTokens = (value: number): string => Math.round(value).toLocaleString('en-US');

const formatSeconds = (ms: number): string => (ms / 1000).toFixed(2);

const TelemetryRow: React.FC<{ label: string; description: React.ReactNode; value: React.ReactNode }> = ({
  label,
  description,
  value,
}) => (
  <WorkStatusRow
    label={label}
    value={value}
    tooltip={(
      <>
        <p className="font-medium">{label}</p>
        <p>{description}</p>
      </>
    )}
  />
);

const LiveElapsedText: React.FC<{ startedAt: number }> = ({ startedAt }) => {
  const now = useDurationTickerNow(true);
  return <>{formatTelemetryDuration(Math.max(0, now - startedAt))}</>;
};

const LiveElapsedRow: React.FC<{ startedAt: number }> = ({ startedAt }) => {
  const { t } = useI18n();
  const now = useDurationTickerNow(true);
  const elapsed = Math.max(0, now - startedAt);
  return (
    <TelemetryRow
      label={t('chat.workStatus.telemetry.elapsed')}
      description={t('chat.workStatus.telemetry.elapsedDescription', { seconds: formatSeconds(elapsed) })}
      value={<span dir="ltr">{formatTelemetryDuration(elapsed)}</span>}
    />
  );
};

const summaryWithSeparators = (pieces: readonly React.ReactNode[]): React.ReactNode => {
  if (pieces.length === 0) return undefined;
  return (
    <>
      {pieces.map((piece, index) => (
        <React.Fragment key={index}>
          {index > 0 ? ' · ' : null}
          {piece}
        </React.Fragment>
      ))}
    </>
  );
};

const telemetryRows = (
  shown: CompletedStepsSummary | null,
  t: ReturnType<typeof useI18n>['t'],
  elapsedRow: React.ReactNode,
  lastReplyCacheHit: number | null,
): React.ReactNode[] => {
  const rows: React.ReactNode[] = [];
  if (!shown) return elapsedRow ? [elapsedRow] : [];

  if (shown.generationTokensPerSecond !== null
    && shown.totalGeneratedTokens !== null
    && shown.totalGenerationDurationMs !== null) {
    rows.push(
      <TelemetryRow
        key="responseSpeed"
        label={t('chat.workStatus.telemetry.responseSpeed')}
        description={t('chat.workStatus.telemetry.responseSpeedDescription', {
          output: formatExactTokens(shown.totalGeneratedTokens),
          seconds: formatSeconds(shown.totalGenerationDurationMs),
        })}
        value={<span dir="ltr">{formatThroughputRate(shown.generationTokensPerSecond)}</span>}
      />,
    );
  }

  if (shown.tokensPerSecond !== null
    && shown.totalGeneratedTokens !== null
    && shown.totalLlmDurationMs !== null) {
    rows.push(
      <TelemetryRow
        key="speed"
        label={t('chat.workStatus.telemetry.speed')}
        description={t('chat.workStatus.telemetry.speedDescription', {
          output: formatExactTokens(shown.totalGeneratedTokens),
          seconds: formatSeconds(shown.totalLlmDurationMs),
        })}
        value={<span dir="ltr">{formatThroughputRate(shown.tokensPerSecond)}</span>}
      />,
    );
  }

  if (elapsedRow) rows.push(elapsedRow);

  if (shown.totalLlmDurationMs !== null) {
    rows.push(
      <TelemetryRow
        key="llmDuration"
        label={t('chat.workStatus.telemetry.llmDuration')}
        description={t('chat.workStatus.telemetry.llmDurationDescription', {
          steps: String(shown.stepsCount),
          seconds: formatSeconds(shown.totalLlmDurationMs),
        })}
        value={<span dir="ltr">{formatTelemetryDuration(shown.totalLlmDurationMs)}</span>}
      />,
    );
  }

  const toolMin = shown.totalToolDurationMinMs;
  const toolMax = shown.totalToolDurationMaxMs;
  if (toolMin !== null && toolMax !== null
    && formatTelemetryDuration(toolMin) === formatTelemetryDuration(toolMax)) {
    const estimated = toolMin !== toolMax;
    rows.push(
      <TelemetryRow
        key="toolDuration"
        label={t('chat.workStatus.telemetry.toolDuration')}
        description={estimated
          ? t('chat.workStatus.telemetry.toolDurationEstimateDescription', {
              calls: String(shown.toolCallsCount),
              min: formatSeconds(toolMin),
              max: formatSeconds(toolMax),
            })
          : t('chat.workStatus.telemetry.toolDurationDescription', {
              calls: String(shown.toolCallsCount),
              seconds: formatSeconds(toolMin),
            })}
        value={<span dir="ltr">{formatTelemetryDuration(toolMin)}</span>}
      />,
    );
  }

  if (shown.avgFirstOutputMs !== null) {
    rows.push(
      <TelemetryRow
        key="firstOutput"
        label={t('chat.workStatus.telemetry.firstOutput')}
        description={t('chat.workStatus.telemetry.firstOutputDescription', {
          samples: String(shown.firstOutputSampleCount),
          seconds: formatSeconds(shown.avgFirstOutputMs),
        })}
        value={<span dir="ltr">{formatTelemetryDuration(shown.avgFirstOutputMs)}</span>}
      />,
    );
  }

  rows.push(
    <TelemetryRow
      key="steps"
      label={t('chat.workStatus.telemetry.steps')}
      description={t('chat.workStatus.telemetry.stepsDescription', { count: String(shown.stepsCount) })}
      value={String(shown.stepsCount)}
    />,
  );

  if (shown.requestInputTokens !== null && shown.totalGeneratedTokens !== null) {
    const input = formatExactTokens(shown.requestInputTokens);
    const output = formatExactTokens(shown.totalGeneratedTokens);
    const reasoning = shown.reasoningTokens;
    const description = reasoning !== null
      && reasoning >= 0
      && reasoning <= shown.totalGeneratedTokens
      ? t('chat.workStatus.telemetry.tokensDescription', {
          input,
          output,
          reasoning: formatExactTokens(reasoning),
        })
      : t('chat.workStatus.telemetry.tokensDescriptionNoReasoning', { input, output });
    rows.push(
      <TelemetryRow
        key="tokens"
        label={t('chat.workStatus.telemetry.tokens')}
        description={description}
        value={(
          <span dir="ltr">
            {t('chat.workStatus.telemetry.tokens.inOut', {
              input: formatTelemetryTokens(shown.requestInputTokens),
              output: formatTelemetryTokens(shown.totalGeneratedTokens),
            })}
          </span>
        )}
      />,
    );
  }

  const turnCacheHit = shown.cacheHitPercent !== null
    && shown.requestInputTokens !== null
    && shown.requestInputTokens > 0
    ? {
        percent: shown.cacheHitPercent,
        read: Math.round((shown.requestInputTokens * shown.cacheHitPercent) / 100),
        input: shown.requestInputTokens,
      }
    : null;
  const recentCacheHit = lastReplyCacheHit !== null ? `${lastReplyCacheHit.toFixed(1)}%` : null;
  if (recentCacheHit !== null || turnCacheHit !== null) {
    const pieces: React.ReactNode[] = [];
    if (recentCacheHit !== null) {
      pieces.push(t('chat.workStatus.telemetry.cacheHitLast', { value: recentCacheHit }));
    }
    if (turnCacheHit !== null) {
      pieces.push(t('chat.workStatus.telemetry.cacheHitTurn', { value: `${turnCacheHit.percent.toFixed(1)}%` }));
    }
    rows.push(
      <TelemetryRow
        key="cacheHit"
        label={t('chat.workStatus.replyCacheHit')}
        description={(
          <>
            {recentCacheHit !== null ? (
              <span className="block">{t('chat.workStatus.replyCacheHitDescription')}</span>
            ) : null}
            {turnCacheHit !== null ? (
              <span className={recentCacheHit !== null ? 'mt-1 block' : 'block'}>
                {t('chat.workStatus.telemetry.cacheHitDescription', {
                  read: formatExactTokens(turnCacheHit.read),
                  input: formatExactTokens(turnCacheHit.input),
                  percent: turnCacheHit.percent.toFixed(2),
                })}
              </span>
            ) : null}
          </>
        )}
        value={<span dir="auto">{summaryWithSeparators(pieces)}</span>}
      />,
    );
  }

  return rows;
};

export const WorkStatusTelemetrySection: React.FC<Props> = ({ sessionId, directory }) => {
  const { t } = useI18n();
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
  const liveLastReplyCacheHit = useSessionMessagesSelector(
    running ? sessionId ?? '' : '',
    directory ?? undefined,
    computeLastReplyCacheHit,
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

  const lastReplyCacheHit = React.useMemo(() => {
    if (!settled) return liveLastReplyCacheHit;
    return computeLastReplyCacheHit(records.map((record) => record.info));
  }, [liveLastReplyCacheHit, records, settled]);

  const activityStartedAt = useSessionActivityStartedAt(sessionId ?? '');
  const liveStart = running ? activityStartedAt : undefined;
  const liveCompleted = running ? live?.completed ?? null : null;
  const shown = running ? liveCompleted : stats;
  const liveRate = liveCompleted?.generationTokensPerSecond ?? null;
  const liveRatePending = running && liveCompleted === null;

  let summary: React.ReactNode;
  if (running) {
    const pieces: React.ReactNode[] = [];
    if (liveRate !== null) pieces.push(<span key="rate" dir="ltr">{formatThroughputRate(liveRate)}</span>);
    else if (liveRatePending) pieces.push(t('chat.workStatus.telemetry.generating'));
    if (liveStart !== undefined) pieces.push(<LiveElapsedText key="elapsed" startedAt={liveStart} />);
    summary = summaryWithSeparators(pieces);
  } else if (stats) {
    const figures = [
      stats.generationTokensPerSecond !== null ? formatThroughputRate(stats.generationTokensPerSecond) : null,
      stats.elapsedDurationMs !== null ? formatTelemetryDuration(stats.elapsedDurationMs) : null,
    ].filter((figure): figure is string => figure !== null).join(' · ');
    summary = stats.previousTurn
      ? figures
        ? t('chat.workStatus.telemetry.previousTurnRate', { rate: figures })
        : t('chat.workStatus.telemetry.previousTurn')
      : figures || undefined;
  }

  const settledElapsedMs = running ? null : stats?.elapsedDurationMs ?? null;
  const elapsedRow = liveStart !== undefined
    ? <LiveElapsedRow key="elapsed" startedAt={liveStart} />
    : settledElapsedMs !== null
      ? (
          <TelemetryRow
            key="elapsed"
            label={t('chat.workStatus.telemetry.elapsed')}
            description={t('chat.workStatus.telemetry.elapsedDescription', {
              seconds: formatSeconds(settledElapsedMs),
            })}
            value={<span dir="ltr">{formatTelemetryDuration(settledElapsedMs)}</span>}
          />
        )
      : null;
  const rows = running || stats ? telemetryRows(shown, t, elapsedRow, lastReplyCacheHit) : [];

  useReportWorkStatusPresence('telemetry', Boolean(sessionId));

  if (!sessionId) return null;

  return (
    <WorkStatusCollapsibleSection
      id="telemetry"
      title={t('chat.workStatus.section.telemetry')}
      icon="bar-chart-2"
      defaultExpanded={false}
      summary={summary}
    >
      {rows.length > 0 ? rows : null}
    </WorkStatusCollapsibleSection>
  );
};
