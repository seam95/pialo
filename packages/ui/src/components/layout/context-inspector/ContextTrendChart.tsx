import React from 'react';

import { Button } from '@/components/ui/button';
import { formatContextTokens } from '@/components/chat/work-status/contextUsage';
import { formatTelemetryDuration } from '@/components/chat/work-status/telemetry';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { formatMoney } from '@/lib/money';
import { cn } from '@/lib/utils';
import type { TrendStepPoint } from './contextInspectorModel';

export type TrendMode = 'stack' | 'cache' | 'latency';

type Props = {
  steps: readonly TrendStepPoint[];
  mode: TrendMode;
  contextWindow: number;
  reserveTokens: number | null;
  selectedStepId?: string | null;
  autoScale?: boolean;
  onToggleAutoScale?: () => void;
  onSelectStep: (stepId: string) => void;
};

const CHART_WIDTH = 720;
const CHART_HEIGHT = 152;
const CHART_PADDING_TOP = 14;
const CHART_PADDING_BOTTOM = 22;
const CHART_LEFT = 4;
const CHART_RIGHT = CHART_WIDTH - 56;
const AXIS_FONT_SIZE = 11;

const segmentLabelKey = {
  prefix: 'contextInspector.overview.trend.prefix',
  assistant: 'contextInspector.overview.trend.assistant',
  tool: 'contextInspector.overview.trend.tool',
  cacheRead: 'contextInspector.overview.trend.cacheRead',
  cacheWrite: 'contextInspector.overview.trend.cacheWrite',
  uncached: 'contextInspector.overview.trend.uncached',
  duration: 'contextInspector.overview.trend.duration',
} satisfies Record<string, I18nKey>;

type SegmentKey = keyof typeof segmentLabelKey;
type Segment = { key: SegmentKey; value: number; color: string };
type LegendEntry = { key: string; labelKey: I18nKey; color: string };

const CHART_MODE_LABEL_KEYS = {
  stack: 'contextInspector.overview.trend.composition',
  cache: 'contextInspector.overview.trend.cache',
  latency: 'contextInspector.overview.trend.latency',
} satisfies Record<TrendMode, I18nKey>;

const stackSegments = (step: TrendStepPoint): Segment[] => {
  const hasSplit = step.prefixTokens !== null || step.assistantTokens !== null || step.toolResultTokens !== null;
  if (!hasSplit && step.windowTokens !== null && step.windowTokens > 0) {
    return [{ key: 'assistant', value: step.windowTokens, color: 'var(--chart-1)' }];
  }
  return [
    { key: 'prefix', value: step.prefixTokens ?? 0, color: 'var(--muted-foreground)' },
    { key: 'assistant', value: step.assistantTokens ?? 0, color: 'var(--chart-1)' },
    { key: 'tool', value: step.toolResultTokens ?? 0, color: 'var(--chart-3)' },
  ];
};

const cacheSegments = (step: TrendStepPoint): Segment[] => [
  { key: 'cacheRead', value: step.cacheReadTokens ?? 0, color: 'var(--chart-1)' },
  { key: 'cacheWrite', value: step.cacheWriteTokens ?? 0, color: 'var(--chart-2)' },
  { key: 'uncached', value: step.uncachedInputTokens ?? 0, color: 'var(--chart-3)' },
];

const latencySegments = (step: TrendStepPoint): Segment[] => [
  { key: 'duration', value: step.durationMs ?? 0, color: 'var(--chart-2)' },
];

const segmentsFor = (step: TrendStepPoint, mode: TrendMode): Segment[] => {
  if (mode === 'cache') return cacheSegments(step);
  if (mode === 'latency') return latencySegments(step);
  return stackSegments(step);
};

const legendFor = (mode: TrendMode, hasCacheMiss: boolean): LegendEntry[] => {
  const base: LegendEntry[] = mode === 'cache'
    ? [
        { key: 'cacheRead', labelKey: 'contextInspector.overview.trend.cacheRead', color: 'var(--chart-1)' },
        { key: 'cacheWrite', labelKey: 'contextInspector.overview.trend.cacheWrite', color: 'var(--chart-2)' },
        { key: 'uncached', labelKey: 'contextInspector.overview.trend.uncached', color: 'var(--chart-3)' },
      ]
    : mode === 'latency'
      ? [{ key: 'duration', labelKey: 'contextInspector.overview.trend.duration', color: 'var(--chart-2)' }]
      : [
          { key: 'prefix', labelKey: 'contextInspector.overview.trend.prefix', color: 'var(--muted-foreground)' },
          { key: 'assistant', labelKey: 'contextInspector.overview.trend.assistant', color: 'var(--chart-1)' },
          { key: 'tool', labelKey: 'contextInspector.overview.trend.tool', color: 'var(--chart-3)' },
        ];
  if (hasCacheMiss) {
    base.push({
      key: 'cache_miss',
      labelKey: 'contextInspector.overview.event.cacheMiss',
      color: 'var(--status-warning)',
    });
  }
  return base;
};

const xAxisTickIndexes = (count: number): Set<number> => {
  if (count <= 0) return new Set();
  if (count === 1) return new Set([0]);
  if (count <= 4) return new Set([0, count - 1]);
  const step = Math.floor((count - 1) / 3);
  return new Set([0, step, step * 2, count - 1]);
};

export const ContextTrendChart: React.FC<Props> = ({
  steps,
  mode,
  contextWindow,
  reserveTokens,
  selectedStepId = null,
  autoScale = true,
  onToggleAutoScale,
  onSelectStep,
}) => {
  const { t } = useI18n();
  const [hovered, setHovered] = React.useState<number | null>(null);

  const chartWidth = CHART_RIGHT - CHART_LEFT;
  const chartTop = CHART_PADDING_TOP;
  const chartBottom = CHART_HEIGHT - CHART_PADDING_BOTTOM;
  const chartHeight = chartBottom - chartTop;

  const ceiling = React.useMemo(() => {
    if (mode === 'latency') {
      const peak = Math.max(0, ...steps.map((step) => step.durationMs ?? 0));
      return Math.max(1, Math.ceil(peak * 1.12));
    }
    if (mode === 'cache') {
      const peak = Math.max(0, ...steps.map((step) => (
        (step.cacheReadTokens ?? 0) + (step.cacheWriteTokens ?? 0) + (step.uncachedInputTokens ?? 0)
      )));
      return Math.max(1, Math.ceil(peak * 1.12));
    }
    const peakStep = Math.max(
      0,
      ...steps.map((step) => {
        const stacked = (step.prefixTokens ?? 0) + (step.assistantTokens ?? 0) + (step.toolResultTokens ?? 0);
        return Math.max(stacked, step.windowTokens ?? 0);
      }),
    );
    if (autoScale && peakStep > 0) {
      const padded = Math.ceil(peakStep * 1.15);
      return contextWindow > 0 ? Math.min(contextWindow, Math.max(padded, 1)) : padded;
    }
    return Math.max(contextWindow > 0 ? contextWindow : 1, peakStep);
  }, [autoScale, contextWindow, mode, steps]);

  const hasCacheMiss = React.useMemo(
    () => steps.some((step) => step.flag === 'cache_miss'),
    [steps],
  );
  const legend = React.useMemo(() => legendFor(mode, hasCacheMiss), [hasCacheMiss, mode]);
  const ticks = React.useMemo(() => xAxisTickIndexes(steps.length), [steps.length]);

  if (steps.length === 0) {
    return (
      <div className="tr-tile flex h-[152px] w-full items-center justify-center rounded-md typography-micro text-muted-foreground">
        {t('contextInspector.overview.activity.empty')}
      </div>
    );
  }

  const slot = chartWidth / steps.length;
  const barWidth = Math.max(3, Math.min(18, slot * 0.62));
  const triggerTokens = reserveTokens !== null && contextWindow > 0
    ? Math.max(0, contextWindow - reserveTokens)
    : null;
  const triggerY = triggerTokens !== null && mode === 'stack' && triggerTokens > 0 && triggerTokens <= ceiling
    ? chartBottom - (triggerTokens / ceiling) * chartHeight
    : null;

  const gridValues = [0, ceiling / 2, ceiling];
  const hoveredStep = hovered !== null ? steps[hovered] ?? null : null;
  const hoveredSegments = hoveredStep !== null ? segmentsFor(hoveredStep, mode).filter((segment) => segment.value > 0) : [];

  return (
    <div className="space-y-1.5">
      <div className="flex min-h-6 flex-wrap items-center justify-between gap-x-3 gap-y-1 typography-micro text-muted-foreground">
        {hoveredStep !== null ? (
          <div
            data-trend-readout={hoveredStep.id}
            className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums"
          >
            <span className="shrink-0 font-medium text-foreground">
              {t('contextInspector.evolution.step', { index: hoveredStep.index + 1 })}
            </span>
            {hoveredStep.flag === 'cache_miss' ? (
              <span className="shrink-0 rounded-sm bg-[var(--status-warning-background)] px-1 py-0.5 font-medium text-[var(--status-warning-text)]">
                {t('contextInspector.overview.event.cacheMiss')}
              </span>
            ) : hoveredStep.flag === 'compaction' ? (
              <span className="shrink-0 rounded-sm bg-[var(--status-info-background)] px-1 py-0.5 font-medium text-[var(--status-info-text)]">
                {t('contextInspector.overview.event.compaction')}
              </span>
            ) : hoveredStep.flag === 'spike' ? (
              <span className="shrink-0 rounded-sm bg-[var(--status-warning-background)] px-1 py-0.5 font-medium text-[var(--status-warning-text)]">
                {t('contextInspector.overview.event.spike')}
              </span>
            ) : null}
            {hoveredStep.cacheHitPercent !== null && mode !== 'latency' ? (
              <span className="shrink-0 tabular-nums">{hoveredStep.cacheHitPercent.toFixed(1)}%</span>
            ) : null}
            {hoveredStep.cost !== null ? (
              <span className="shrink-0 font-medium text-foreground">{formatMoney(hoveredStep.cost)}</span>
            ) : null}
            {hoveredSegments.map((segment) => (
              <span
                key={segment.key}
                title={t(segmentLabelKey[segment.key])}
                className="inline-flex shrink-0 items-center gap-1"
              >
                <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: segment.color }} />
                <span className="font-medium text-foreground">
                  {mode === 'latency' ? formatTelemetryDuration(segment.value) : formatContextTokens(segment.value)}
                </span>
              </span>
            ))}
            {hoveredStep.delta !== null && hoveredStep.delta > 0 && mode === 'stack' ? (
              <span className="shrink-0 text-[var(--status-warning-text)]">+{formatContextTokens(hoveredStep.delta)}</span>
            ) : null}
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
            {legend.map((entry) => (
              <span key={entry.key} className="inline-flex shrink-0 items-center gap-1.5">
                <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: entry.color }} />
                <span>{t(entry.labelKey)}</span>
              </span>
            ))}
          </div>
        )}
        {mode === 'stack' && onToggleAutoScale ? (
          <Button
            variant="ghost"
            size="xs"
            aria-pressed={autoScale}
            className="shrink-0 text-muted-foreground hover:text-foreground"
            onClick={onToggleAutoScale}
          >
            {autoScale
              ? t('contextInspector.overview.trend.scaleAuto')
              : t('contextInspector.overview.trend.scaleWindow')}
          </Button>
        ) : null}
      </div>
      <div className="relative" dir="ltr">
        <svg
          role="img"
          aria-label={t(CHART_MODE_LABEL_KEYS[mode])}
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
          className="h-[152px] w-full"
        >
          {gridValues.map((value, index) => {
            const y = chartBottom - (value / ceiling) * chartHeight;
            return (
              <g key={`grid-${index}`}>
                <line
                  x1={CHART_LEFT}
                  x2={CHART_RIGHT}
                  y1={y}
                  y2={y}
                  stroke="var(--border)"
                  strokeWidth={1}
                  strokeDasharray={index === 0 ? undefined : '3 4'}
                />
                <text
                  x={CHART_RIGHT + 8}
                  y={y + 3.5}
                  fontSize={AXIS_FONT_SIZE}
                  fill="var(--muted-foreground)"
                >
                  {mode === 'latency'
                    ? formatTelemetryDuration(value)
                    : formatContextTokens(Math.round(value))}
                </text>
              </g>
            );
          })}
          {triggerY !== null ? (
            <line
              x1={CHART_LEFT}
              x2={CHART_RIGHT}
              y1={triggerY}
              y2={triggerY}
              stroke="var(--status-warning)"
              strokeWidth={1}
              strokeDasharray="4 4"
            />
          ) : null}
          {steps.map((step, index) => {
            const slotX = CHART_LEFT + slot * index;
            const x = slotX + (slot - barWidth) / 2;
            const segments = segmentsFor(step, mode);
            let cursor = chartBottom;
            const selected = step.stepId !== null && step.stepId === selectedStepId;
            const dimmed = hovered !== null && hovered !== index;
            return (
              <g
                key={step.id}
                data-trend-step={step.id}
                role={step.stepId !== null ? 'button' : undefined}
                tabIndex={step.stepId !== null ? 0 : undefined}
                aria-label={step.stepId !== null ? t('contextInspector.evolution.step', { index: step.index + 1 }) : undefined}
                opacity={dimmed ? 0.35 : 1}
                onMouseEnter={() => setHovered(index)}
                onMouseLeave={() => setHovered(null)}
                onFocus={() => setHovered(index)}
                onBlur={() => setHovered(null)}
                onClick={() => {
                  if (step.stepId === null) return;
                  onSelectStep(step.stepId);
                }}
                onKeyDown={(event) => {
                  if (step.stepId === null) return;
                  if (event.key !== 'Enter' && event.key !== ' ') return;
                  event.preventDefault();
                  onSelectStep(step.stepId);
                }}
                className={cn('transition-opacity', step.stepId !== null && 'cursor-pointer')}
              >
                <rect x={slotX} y={chartTop} width={slot} height={chartHeight} fill="transparent" />
                {step.role === 'compaction' ? (
                  <line
                    x1={x + barWidth / 2}
                    x2={x + barWidth / 2}
                    y1={chartTop}
                    y2={chartBottom}
                    stroke="var(--primary)"
                    strokeWidth={1.5}
                    strokeDasharray="3 3"
                  />
                ) : (
                  segments.map((segment) => {
                    const height = ceiling > 0 ? (segment.value / ceiling) * chartHeight : 0;
                    if (height <= 0) return null;
                    const renderedHeight = Math.max(1.5, height);
                    cursor -= renderedHeight;
                    return (
                      <rect
                        key={`${step.id}:${segment.key}`}
                        x={x}
                        y={Math.max(chartTop, cursor)}
                        width={barWidth}
                        height={renderedHeight}
                        fill={segment.color}
                        rx={1.5}
                      />
                    );
                  })
                )}
                {step.flag === 'cache_miss' ? (
                  <circle
                    cx={x + barWidth / 2}
                    cy={Math.max(6, cursor - 5)}
                    r={3}
                    fill="var(--status-warning)"
                  />
                ) : null}
                {selected ? (
                  <rect
                    x={x - 1.5}
                    y={chartTop}
                    width={barWidth + 3}
                    height={chartHeight}
                    fill="none"
                    stroke="var(--primary)"
                    strokeWidth={1.25}
                    rx={2.5}
                  />
                ) : null}
                {ticks.has(index) ? (
                  <text
                    x={x + barWidth / 2}
                    y={CHART_HEIGHT - 5}
                    textAnchor="middle"
                    fontSize={10}
                    fill="var(--muted-foreground)"
                  >
                    {`#${step.index + 1}`}
                  </text>
                ) : null}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};
