import React from 'react';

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
type LegendEntry = { key: string; labelKey: I18nKey; color: string; dot?: boolean };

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
      dot: true,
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
      <div className="tr-tile-inset flex h-[152px] w-full items-center justify-center rounded-md typography-micro text-muted-foreground">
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
  const hoveredSegments = hoveredStep !== null ? segmentsFor(hoveredStep, mode) : [];
  const hoveredFraction = hovered !== null && steps.length > 0 ? (hovered + 0.5) / steps.length : 0;
  const tooltipOnLeft = hoveredFraction > 0.58;

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 typography-micro text-muted-foreground">
        {legend.map((entry) => (
          <span key={entry.key} className="inline-flex items-center gap-1.5">
            <span
              className={cn('size-2 shrink-0', entry.dot ? 'rounded-full' : 'rounded-[2px]')}
              style={{ backgroundColor: entry.color }}
            />
            <span>{t(entry.labelKey)}</span>
          </span>
        ))}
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
                opacity={dimmed ? 0.45 : 1}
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
        {hoveredStep !== null ? (
          <div
            className="tr-glass-popover tr-glass-floating pointer-events-none absolute top-1 z-10 min-w-44 rounded-lg px-2.5 py-2"
            style={tooltipOnLeft ? { left: '8px' } : { right: '62px' }}
            dir="auto"
          >
            <div className="flex items-center justify-between gap-3 typography-micro font-medium text-foreground">
              <span className="tabular-nums">
                {t('contextInspector.evolution.step', { index: hoveredStep.index + 1 })}
              </span>
              {hoveredStep.flag === 'cache_miss' ? (
                <span className="text-[var(--status-warning-text)]">
                  {t('contextInspector.overview.event.cacheMiss')}
                </span>
              ) : hoveredStep.flag === 'compaction' ? (
                <span className="text-primary">
                  {t('contextInspector.overview.event.compaction')}
                </span>
              ) : null}
            </div>
            <div className="mt-1 space-y-0.5">
              {hoveredSegments.filter((segment) => segment.value > 0).map((segment) => (
                <div key={segment.key} className="flex items-center justify-between gap-4 typography-micro text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-1.5 rounded-full" style={{ backgroundColor: segment.color }} />
                    {t(segmentLabelKey[segment.key])}
                  </span>
                  <span className="tabular-nums text-foreground">
                    {mode === 'latency' ? formatTelemetryDuration(segment.value) : formatContextTokens(segment.value)}
                  </span>
                </div>
              ))}
              {hoveredStep.delta !== null && hoveredStep.delta > 0 && mode === 'stack' ? (
                <div className="flex items-center justify-between gap-4 typography-micro text-muted-foreground">
                  <span>+Δ</span>
                  <span className="tabular-nums text-foreground">+{formatContextTokens(hoveredStep.delta)}</span>
                </div>
              ) : null}
              {hoveredStep.cacheHitPercent !== null && mode !== 'latency' ? (
                <div className="flex items-center justify-between gap-4 typography-micro text-muted-foreground">
                  <span>{t('contextInspector.usage.cacheHit')}</span>
                  <span className="tabular-nums text-foreground">{hoveredStep.cacheHitPercent.toFixed(1)}%</span>
                </div>
              ) : null}
              {hoveredStep.cost !== null ? (
                <div className="flex items-center justify-between gap-4 border-t border-edge-muted pt-1 typography-micro text-muted-foreground">
                  <span>{t('contextInspector.usage.cost')}</span>
                  <span className="tabular-nums text-foreground">{formatMoney(hoveredStep.cost)}</span>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
};
