import React from 'react';

import type { SessionContextBreakdown, SessionStats } from '@pialo/contracts';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { formatContextTokens } from '@/components/chat/work-status/contextUsage';
import { formatTelemetryDuration, formatTelemetryTokens } from '@/components/chat/work-status/telemetry';
import { useI18n } from '@/lib/i18n';
import { formatMoney } from '@/lib/money';
import { cn } from '@/lib/utils';
import {
  buildTrendSeries,
  summarizeLoadedStepsTiming,
  type RequestInspectTarget,
  type SessionMessageRecord,
  type TrendStepPoint,
} from './contextInspectorModel';
import { ContextTrendChart, type TrendMode } from './ContextTrendChart';
import { percentText, tokenText } from './contextInspectorFormat';
import { OverviewCard, SegmentedButton, SegmentedGroup } from './ContextOverviewPrimitives';

type Props = {
  records: readonly SessionMessageRecord[];
  serverBreakdown: SessionContextBreakdown | null;
  stats: SessionStats | null;
  statsError: string | null;
  reserveTokens: number | null;
  contextWindow: number;
  partialTailCount: number | null;
  onInspectTarget: (target: RequestInspectTarget) => void;
};

const lastAssistantTrendStep = (steps: readonly TrendStepPoint[]): TrendStepPoint | null => {
  for (let index = steps.length - 1; index >= 0; index -= 1) {
    const step = steps[index];
    if (step?.role === 'assistant') return step;
  }
  return null;
};

const stepInputTokens = (step: TrendStepPoint | null): number | null => {
  if (step === null) return null;
  if (
    step.cacheReadTokens === null
    && step.cacheWriteTokens === null
    && step.uncachedInputTokens === null
  ) {
    return null;
  }
  return (step.cacheReadTokens ?? 0) + (step.cacheWriteTokens ?? 0) + (step.uncachedInputTokens ?? 0);
};

const StepMetricsTable: React.FC<{
  steps: readonly TrendStepPoint[];
  onSelectStep: (stepId: string) => void;
}> = ({ steps, onSelectStep }) => {
  const { t } = useI18n();
  const maxDuration = Math.max(1, ...steps.map((step) => step.durationMs ?? 0));
  const reversed = React.useMemo(() => [...steps].reverse(), [steps]);

  if (reversed.length === 0) {
    return (
      <div className="tr-tile-inset flex h-28 items-center justify-center rounded-md typography-micro text-muted-foreground">
        {t('contextInspector.overview.activity.empty')}
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-md border border-edge-muted">
      <ScrollableOverlay outerClassName="max-h-56" disableHorizontal={false}>
        <table className="w-full border-collapse text-start typography-micro tabular-nums">
          <thead>
            <tr className="sticky top-0 z-10 border-b border-edge bg-[var(--surface-muted)] text-muted-foreground">
              <th className="px-2.5 py-1.5 text-start font-medium">{t('contextInspector.overview.steps.columnStep')}</th>
              <th className="px-2.5 py-1.5 text-start font-medium">{t('contextInspector.overview.steps.columnWindow')}</th>
              <th className="px-2.5 py-1.5 text-end font-medium">{t('contextInspector.overview.steps.columnOutput')}</th>
              <th className="px-2.5 py-1.5 text-end font-medium">{t('contextInspector.overview.steps.columnCache')}</th>
              <th className="px-2.5 py-1.5 text-start font-medium">{t('contextInspector.overview.steps.columnDuration')}</th>
              <th className="px-2.5 py-1.5 text-end font-medium">{t('contextInspector.overview.steps.columnCost')}</th>
            </tr>
          </thead>
          <tbody>
            {reversed.map((step) => {
              const durationPercent = step.durationMs !== null && step.durationMs > 0
                ? Math.max(4, Math.round((step.durationMs / maxDuration) * 100))
                : 0;
              return (
                <tr
                  key={step.id}
                  data-trend-step={step.id}
                  tabIndex={step.stepId !== null ? 0 : undefined}
                  onClick={() => {
                    if (step.stepId !== null) onSelectStep(step.stepId);
                  }}
                  onKeyDown={(event) => {
                    if (step.stepId === null) return;
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    onSelectStep(step.stepId);
                  }}
                  className={cn(
                    'border-b border-edge-muted last:border-b-0 transition-colors',
                    step.stepId !== null && 'cursor-pointer hover:bg-interactive-hover',
                  )}
                >
                  <td className="whitespace-nowrap px-2.5 py-1.5">
                    <span className="font-medium text-foreground">#{step.index + 1}</span>
                    {step.turn > 0 ? (
                      <span className="ms-1.5 text-muted-foreground">T{step.turn}</span>
                    ) : null}
                    {step.flag === 'cache_miss' ? (
                      <span className="ms-1.5 inline-flex items-center rounded bg-[var(--status-warning-background)] px-1.5 py-0.5 text-2xs font-medium text-[var(--status-warning-text)]">
                        {t('contextInspector.overview.event.cacheMiss')}
                      </span>
                    ) : step.flag === 'compaction' ? (
                      <span className="ms-1.5 inline-flex items-center rounded bg-[var(--status-info-background)] px-1.5 py-0.5 text-2xs font-medium text-[var(--status-info-text)]">
                        {t('contextInspector.overview.event.compaction')}
                      </span>
                    ) : step.flag === 'spike' ? (
                      <span className="ms-1.5 inline-flex items-center rounded bg-[var(--status-warning-background)] px-1.5 py-0.5 text-2xs font-medium text-[var(--status-warning-text)]">
                        {t('contextInspector.overview.event.spike')}
                      </span>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap px-2.5 py-1.5 text-foreground">
                    {step.windowTokens !== null ? formatContextTokens(step.windowTokens) : '--'}
                    {step.delta !== null && step.delta > 0 ? (
                      <span className="ms-1 text-[var(--status-warning-text)]">+{formatContextTokens(step.delta)}</span>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap px-2.5 py-1.5 text-end text-muted-foreground">
                    {step.outputTokens !== null ? formatContextTokens(step.outputTokens) : '--'}
                  </td>
                  <td
                    className={cn(
                      'whitespace-nowrap px-2.5 py-1.5 text-end',
                      step.cacheHitPercent !== null && step.cacheHitPercent < 50
                        ? 'text-[var(--status-warning-text)]'
                        : 'text-foreground',
                    )}
                  >
                    {percentText(step.cacheHitPercent)}
                  </td>
                  <td className="whitespace-nowrap px-2.5 py-1.5">
                    {step.durationMs !== null ? (
                      <div className="flex items-center gap-2">
                        <span className="h-1.5 w-12 shrink-0 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)]">
                          <span
                            className="block h-full rounded-full"
                            style={{ width: `${durationPercent}%`, backgroundColor: 'var(--chart-2)' }}
                          />
                        </span>
                        <span className="text-muted-foreground">{formatTelemetryDuration(step.durationMs)}</span>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">--</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-2.5 py-1.5 text-end text-muted-foreground">
                    {step.cost !== null ? formatMoney(step.cost) : '--'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollableOverlay>
    </div>
  );
};

export const ContextUsageCard: React.FC<Props> = ({
  records,
  serverBreakdown,
  stats,
  statsError,
  reserveTokens,
  contextWindow,
  partialTailCount,
  onInspectTarget,
}) => {
  const { t } = useI18n();
  const [mode, setMode] = React.useState<'session' | 'recent'>('session');
  const [trendMode, setTrendMode] = React.useState<TrendMode>('stack');
  const [trendView, setTrendView] = React.useState<'chart' | 'table'>('chart');
  const [autoScale, setAutoScale] = React.useState(true);

  const steps = React.useMemo(() => buildTrendSeries(records, serverBreakdown), [records, serverBreakdown]);
  const recent = lastAssistantTrendStep(steps);
  const loadedTiming = React.useMemo(() => summarizeLoadedStepsTiming(steps), [steps]);
  const cacheMissCount = serverBreakdown?.cacheWaste?.missCount ?? 0;
  const rangeLabel = partialTailCount !== null
    ? t('contextInspector.overview.recentRange', { count: partialTailCount })
    : null;

  const sessionCacheHit = stats !== null
    ? (() => {
        const totalInput = stats.tokens.input + stats.tokens.cacheRead + stats.tokens.cacheWrite;
        return totalInput > 0 ? (stats.tokens.cacheRead / totalInput) * 100 : null;
      })()
    : null;

  const cacheHit = mode === 'session' ? sessionCacheHit : recent?.cacheHitPercent ?? null;
  const cost = mode === 'session' ? stats?.cost ?? null : recent?.cost ?? null;
  const inputTokens = mode === 'session'
    ? stats !== null ? stats.tokens.input + stats.tokens.cacheRead + stats.tokens.cacheWrite : null
    : stepInputTokens(recent);
  const outputTokens = mode === 'session'
    ? stats?.tokens.output ?? null
    : recent?.outputTokens ?? null;

  const timingPrimary = mode === 'session'
    ? loadedTiming.totalDurationMs !== null ? formatTelemetryDuration(loadedTiming.totalDurationMs) : '--'
    : recent?.durationMs !== null && recent?.durationMs !== undefined
      ? formatTelemetryDuration(recent.durationMs)
      : '--';

  const recentTps = recent?.durationMs !== null && recent?.durationMs !== undefined && recent.durationMs > 0
    && recent.outputTokens !== null && recent.outputTokens !== undefined && recent.outputTokens > 0
    ? Math.round((recent.outputTokens / recent.durationMs) * 1_000)
    : null;

  const timingSub = mode === 'session'
    ? [
        loadedTiming.avgTokensPerSecond !== null ? `${loadedTiming.avgTokensPerSecond} tok/s` : null,
        loadedTiming.stepCount > 0 ? t('contextInspector.overview.stepsCount', { count: loadedTiming.stepCount }) : null,
      ].filter((part): part is string => part !== null).join(' · ')
    : recentTps !== null
      ? `${recentTps} tok/s`
      : '';

  const inOutSub = mode === 'session' && stats !== null
    ? `${t('contextInspector.overview.trend.cacheRead')} ${formatTelemetryTokens(stats.tokens.cacheRead)}`
    : mode === 'recent' && recent?.delta !== null && recent?.delta !== undefined && recent.delta > 0
      ? `+${formatContextTokens(recent.delta)}`
      : '';

  const handleSelectStep = (stepId: string) => {
    onInspectTarget({ stepId, entryId: stepId });
  };

  const cacheHitContent = (
    <>
      <div className="flex items-center justify-between gap-1">
        <span className="typography-micro text-muted-foreground">{t('contextInspector.usage.cacheHit')}</span>
        {cacheMissCount > 0 ? (
          <Icon
            name="arrow-right-s"
            className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover/cache-miss:text-foreground"
          />
        ) : null}
      </div>
      <div className="mt-0.5 typography-ui-label font-semibold tabular-nums text-foreground">
        {percentText(cacheHit)}
      </div>
      {cacheMissCount > 0 ? (
        <div className="mt-0.5 typography-micro tabular-nums text-[var(--status-warning-text)]">
          {t('contextInspector.overview.cacheMisses', { count: cacheMissCount })}
        </div>
      ) : null}
    </>
  );

  return (
    <OverviewCard className="@container/usage-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="typography-ui-label font-medium text-foreground">{t('contextInspector.usage.title')}</span>
          {rangeLabel && mode === 'session' ? (
            <span className="tr-tile-inset rounded px-1.5 py-0.5 typography-micro tabular-nums text-muted-foreground">
              {rangeLabel}
            </span>
          ) : null}
        </div>
        <SegmentedGroup>
          <SegmentedButton active={mode === 'session'} onClick={() => setMode('session')}>
            {t('contextInspector.overview.total')}
          </SegmentedButton>
          <SegmentedButton active={mode === 'recent'} onClick={() => setMode('recent')}>
            {t('contextInspector.overview.recent')}
          </SegmentedButton>
        </SegmentedGroup>
      </div>

      <div className="mt-3 grid grid-cols-2 border-y border-edge-muted @[30rem]/usage-card:grid-cols-4">
        {cacheMissCount > 0 ? (
          <button
            type="button"
            className="group/cache-miss cursor-pointer border-b border-e border-edge-muted bg-[color-mix(in_srgb,var(--status-warning)_5%,transparent)] px-2.5 py-2 text-start transition-colors hover:bg-interactive-hover @[30rem]/usage-card:border-b-0"
            onClick={() => onInspectTarget({ latestCacheMiss: true })}
          >
            {cacheHitContent}
          </button>
        ) : (
          <div className="border-b border-e border-edge-muted px-2.5 py-2 @[30rem]/usage-card:border-b-0 @[30rem]/usage-card:ps-0">{cacheHitContent}</div>
        )}

        <div className="border-b border-edge-muted px-2.5 py-2 @[30rem]/usage-card:border-b-0 @[30rem]/usage-card:border-e @[30rem]/usage-card:px-3">
          <div className="typography-micro text-muted-foreground">{t('contextInspector.usage.cost')}</div>
          <div className="mt-0.5 typography-ui-label font-semibold tabular-nums text-foreground">
            {cost === null ? '--' : formatMoney(cost)}
          </div>
          {mode === 'session' && stats?.tokens.reasoning !== undefined && stats.tokens.reasoning > 0 ? (
            <div className="mt-0.5 truncate typography-micro tabular-nums text-muted-foreground">
              {t('contextInspector.overview.reasoning')} {formatTelemetryTokens(stats.tokens.reasoning)}
            </div>
          ) : null}
        </div>

        <div className="border-e border-edge-muted px-2.5 py-2 @[30rem]/usage-card:px-3">
          <div className="typography-micro text-muted-foreground">{t('contextInspector.overview.inOut')}</div>
          <div className="mt-0.5 typography-ui-label font-semibold tabular-nums text-foreground" dir="auto">
            {tokenText(inputTokens)} / {tokenText(outputTokens)}
          </div>
          {inOutSub ? (
            <div className="mt-0.5 truncate typography-micro tabular-nums text-muted-foreground">{inOutSub}</div>
          ) : null}
        </div>

        <div className="px-2.5 py-2 @[30rem]/usage-card:pe-0 @[30rem]/usage-card:ps-3">
          <div className="typography-micro text-muted-foreground">{t('contextInspector.overview.timingRate')}</div>
          <div className="mt-0.5 typography-ui-label font-semibold tabular-nums text-foreground" dir="auto">
            {timingPrimary}
          </div>
          {timingSub ? (
            <div className="mt-0.5 truncate typography-micro tabular-nums text-muted-foreground" dir="auto">
              {timingSub}
            </div>
          ) : null}
        </div>
      </div>

      {statsError ? (
        <div className="mt-2 typography-micro text-[var(--status-warning-text)]">{statsError}</div>
      ) : null}

      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-edge-muted pt-3">
        <div className="flex flex-wrap items-center gap-2">
          {trendView === 'chart' ? (
            <>
              <SegmentedGroup>
                <SegmentedButton active={trendMode === 'stack'} onClick={() => setTrendMode('stack')}>
                  {t('contextInspector.overview.trend.composition')}
                </SegmentedButton>
                <SegmentedButton active={trendMode === 'cache'} onClick={() => setTrendMode('cache')}>
                  {t('contextInspector.overview.trend.cache')}
                </SegmentedButton>
                <SegmentedButton active={trendMode === 'latency'} onClick={() => setTrendMode('latency')}>
                  {t('contextInspector.overview.trend.latency')}
                </SegmentedButton>
              </SegmentedGroup>
              {trendMode === 'stack' ? (
                <Button
                  variant="ghost"
                  size="xs"
                  aria-pressed={autoScale}
                  className="text-muted-foreground hover:text-foreground"
                  onClick={() => setAutoScale((value) => !value)}
                >
                  {autoScale
                    ? t('contextInspector.overview.trend.scaleAuto')
                    : t('contextInspector.overview.trend.scaleWindow')}
                </Button>
              ) : null}
            </>
          ) : (
            <span className="typography-micro text-muted-foreground">
              {t('contextInspector.overview.stepsCount', { count: steps.length })}
            </span>
          )}
        </div>
        <SegmentedGroup>
          <SegmentedButton active={trendView === 'chart'} onClick={() => setTrendView('chart')}>
            {t('contextInspector.overview.trend.viewChart')}
          </SegmentedButton>
          <SegmentedButton active={trendView === 'table'} onClick={() => setTrendView('table')}>
            {t('contextInspector.overview.trend.viewTable')}
          </SegmentedButton>
        </SegmentedGroup>
      </div>

      <div className="mt-2.5">
        {trendView === 'chart' ? (
          <ContextTrendChart
            steps={steps}
            mode={trendMode}
            contextWindow={contextWindow}
            reserveTokens={reserveTokens}
            autoScale={autoScale}
            onSelectStep={handleSelectStep}
          />
        ) : (
          <StepMetricsTable
            steps={steps}
            onSelectStep={handleSelectStep}
          />
        )}
      </div>
    </OverviewCard>
  );
};
