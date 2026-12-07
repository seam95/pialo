import React from 'react';

import { formatContextTokens } from '@/components/chat/work-status/contextUsage';
import {
  formatTelemetryDuration,
} from '@/components/chat/work-status/telemetry';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import type { TrendStepPoint } from './contextInspectorModel';

export type TrendMode = 'stack' | 'cache' | 'latency';

type Props = {
  steps: readonly TrendStepPoint[];
  mode: TrendMode;
  contextWindow: number;
  reserveTokens: number | null;
  selectedStepId: string | null;
  onSelectStep: (stepId: string) => void;
};

const CHART_HEIGHT = 132;
const CHART_PADDING_TOP = 8;
const CHART_PADDING_BOTTOM = 16;
const AXIS_FONT_SIZE = 12;

type Segment = { key: string; value: number; color: string };

const stackSegments = (step: TrendStepPoint): Segment[] => [
  { key: 'prefix', value: step.prefixTokens ?? 0, color: 'var(--muted-foreground)' },
  { key: 'assistant', value: step.assistantTokens ?? 0, color: 'var(--chart-1)' },
  { key: 'tool', value: step.toolResultTokens ?? 0, color: 'var(--chart-3)' },
];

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

const segmentLabelKey: Record<string, I18nKey> = {
  prefix: 'contextInspector.overview.trend.prefix',
  assistant: 'contextInspector.overview.trend.assistant',
  tool: 'contextInspector.overview.trend.tool',
  cacheRead: 'contextInspector.overview.trend.cacheRead',
  cacheWrite: 'contextInspector.overview.trend.cacheWrite',
  uncached: 'contextInspector.overview.trend.uncached',
  duration: 'contextInspector.overview.trend.duration',
};

export const ContextTrendChart: React.FC<Props> = ({
  steps,
  mode,
  contextWindow,
  reserveTokens,
  selectedStepId,
  onSelectStep,
}) => {
  const { t } = useI18n();
  const [hovered, setHovered] = React.useState<number | null>(null);
  const width = 720;
  const chartLeft = 4;
  const chartRight = width - 52;
  const chartWidth = chartRight - chartLeft;
  const chartTop = CHART_PADDING_TOP;
  const chartBottom = CHART_HEIGHT - CHART_PADDING_BOTTOM;
  const chartHeight = chartBottom - chartTop;

  const ceiling = React.useMemo(() => {
    if (mode === 'latency') {
      return Math.max(1, ...steps.map((step) => step.durationMs ?? 0));
    }
    if (mode === 'cache') {
      return Math.max(1, ...steps.map((step) => (
        (step.cacheReadTokens ?? 0) + (step.cacheWriteTokens ?? 0) + (step.uncachedInputTokens ?? 0)
      )));
    }
    return Math.max(
      contextWindow > 0 ? contextWindow : 1,
      ...steps.map((step) => step.windowTokens ?? 0),
    );
  }, [contextWindow, mode, steps]);

  if (steps.length === 0) {
    return <div className="h-[132px] w-full rounded-md bg-[var(--surface-subtle)]" aria-hidden />;
  }

  const slot = chartWidth / steps.length;
  const barWidth = Math.max(2, Math.min(14, slot * 0.62));
  const reserveY = reserveTokens !== null && mode === 'stack' && ceiling > 0
    ? chartBottom - (reserveTokens / ceiling) * chartHeight
    : null;

  const gridValues = mode === 'latency'
    ? [0, ceiling / 2, ceiling]
    : [0, ceiling / 2, ceiling];

  const hoveredStep = hovered !== null ? steps[hovered] ?? null : null;
  const hoveredSegments = hoveredStep !== null ? segmentsFor(hoveredStep, mode) : [];

  return (
    <div className="relative" dir="ltr">
      <svg
        role="img"
        aria-label={t('contextInspector.overview.trend.composition')}
        viewBox={`0 0 ${width} ${CHART_HEIGHT}`}
        className="h-[132px] w-full"
      >
        {gridValues.map((value, index) => {
          const y = chartBottom - (value / ceiling) * chartHeight;
          return (
            <g key={`grid-${index}`}>
              <line
                x1={chartLeft}
                x2={chartRight}
                y1={y}
                y2={y}
                stroke="var(--border)"
                strokeWidth={1}
                strokeDasharray={index === 0 ? undefined : '3 4'}
              />
              <text
                x={chartRight + 6}
                y={y + 4}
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
        {reserveY !== null ? (
          <line
            x1={chartLeft}
            x2={chartRight}
            y1={reserveY}
            y2={reserveY}
            stroke="var(--status-warning)"
            strokeWidth={1}
            strokeDasharray="4 4"
          />
        ) : null}
        {steps.map((step, index) => {
          const x = chartLeft + slot * index + (slot - barWidth) / 2;
          const segments = segmentsFor(step, mode);
          let cursor = chartBottom;
          const selected = step.stepId !== null && step.stepId === selectedStepId;
          return (
            <g
              key={step.id}
              data-trend-step={step.id}
              opacity={hovered !== null && hovered !== index ? 0.55 : 1}
              onMouseEnter={() => setHovered(index)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => {
                if (step.stepId === null) return;
                onSelectStep(step.stepId);
              }}
              className={cn(step.stepId !== null && 'cursor-pointer')}
            >
              {segments.map((segment) => {
                const height = ceiling > 0 ? (segment.value / ceiling) * chartHeight : 0;
                if (height <= 0) return null;
                cursor -= height;
                return (
                  <rect
                    key={`${step.id}:${segment.key}`}
                    x={x}
                    y={cursor}
                    width={barWidth}
                    height={height}
                    fill={segment.color}
                    rx={1}
                  />
                );
              })}
              {selected ? (
                <rect
                  x={x - 1}
                  y={chartTop}
                  width={barWidth + 2}
                  height={chartHeight}
                  fill="none"
                  stroke="var(--primary)"
                  strokeWidth={1}
                  rx={2}
                />
              ) : null}
            </g>
          );
        })}
      </svg>
      {hoveredStep !== null ? (
        <div
          className="pointer-events-none absolute end-0 top-0 z-10 min-w-40 rounded-md border border-border bg-[var(--surface-elevated)] p-2 shadow-sm"
          dir="auto"
        >
          <div className="typography-micro tabular-nums text-foreground">
            {t('contextInspector.evolution.step', { index: hoveredStep.index + 1 })}
          </div>
          {hoveredSegments.map((segment) => (
            <div key={segment.key} className="flex items-center justify-between gap-3 typography-micro text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <span className="size-1.5 rounded-full" style={{ backgroundColor: segment.color }} />
                {t(segmentLabelKey[segment.key] ?? 'contextInspector.overview.trend.composition')}
              </span>
              <span className="tabular-nums">
                {mode === 'latency' ? formatTelemetryDuration(segment.value) : formatContextTokens(segment.value)}
              </span>
            </div>
          ))}
          {mode === 'stack' && hoveredStep.cost !== null ? (
            <div className="mt-1 flex items-center justify-between gap-3 typography-micro text-muted-foreground">
              <span>{t('contextInspector.usage.cost')}</span>
              <span className="tabular-nums">${hoveredStep.cost.toFixed(4)}</span>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
