import React from 'react';

import type { EvolutionStep } from './contextInspectorModel';

type Props = {
  steps: readonly EvolutionStep[];
  mode: 'total' | 'delta';
  selectedId: string | null;
  onSelect: (id: string) => void;
  contextWindow: number;
  emptyLabel: string;
};

const CHART_HEIGHT = 96;
const TOP = 8;
const BOTTOM = 12;
const PLOT_HEIGHT = CHART_HEIGHT - TOP - BOTTOM;

const barWidth = (count: number): number => Math.max(3, Math.min(10, 320 / Math.max(count, 1)));

export const ContextEvolutionChart: React.FC<Props> = ({
  steps,
  mode,
  selectedId,
  onSelect,
  contextWindow,
  emptyLabel,
}) => {
  const visible = steps.slice(-60);
  if (visible.length === 0) {
    return (
      <div className="flex h-24 items-center justify-center typography-micro text-muted-foreground">
        {emptyLabel}
      </div>
    );
  }

  const width = Math.max(60, visible.length * (barWidth(visible.length) + 2));
  const gap = 2;
  const maxWindow = Math.max(
    contextWindow,
    ...visible.map((step) => step.windowTokens ?? 0),
    1,
  );
  const maxDelta = Math.max(1, ...visible.map((step) => Math.abs(step.delta ?? 0)));
  const baseline = mode === 'delta' ? TOP + PLOT_HEIGHT / 2 : TOP + PLOT_HEIGHT;

  return (
    <svg
      viewBox={`0 0 ${width} ${CHART_HEIGHT}`}
      className="h-24 w-full"
      role="img"
      aria-label="context evolution"
      preserveAspectRatio="none"
    >
      {mode === 'total'
        ? [0.25, 0.5, 0.75].map((fraction) => (
          <line
            key={fraction}
            x1={0}
            x2={width}
            y1={TOP + PLOT_HEIGHT * fraction}
            y2={TOP + PLOT_HEIGHT * fraction}
            stroke="color-mix(in srgb, var(--foreground) 10%, transparent)"
            strokeWidth={0.5}
            strokeDasharray="2 3"
          />
        ))
        : (
          <line
            x1={0}
            x2={width}
            y1={baseline}
            y2={baseline}
            stroke="color-mix(in srgb, var(--foreground) 14%, transparent)"
            strokeWidth={0.5}
          />
        )}
      {visible.map((step, index) => {
        const x = index * (barWidth(visible.length) + gap);
        const selected = selectedId === step.id;
        if (mode === 'delta') {
          const delta = step.delta ?? 0;
          const height = (Math.abs(delta) / maxDelta) * (PLOT_HEIGHT / 2 - 4);
          const isRecovery = delta < 0 || step.flag === 'compaction';
          const y = delta >= 0 ? baseline - height : baseline;
          return (
            <rect
              key={step.id}
              data-evolution-step={step.id}
              x={x}
              y={y}
              width={barWidth(visible.length)}
              height={Math.max(1, height)}
              rx={1}
              fill={isRecovery ? 'var(--status-success)' : step.flag === 'spike' ? 'var(--status-warning)' : 'var(--chart-2)'}
              opacity={selected ? 1 : 0.6}
              className="cursor-pointer"
              onClick={() => onSelect(step.id)}
            />
          );
        }
        const tokens = step.windowTokens ?? 0;
        const height = (tokens / maxWindow) * PLOT_HEIGHT;
        return (
          <g key={step.id}>
            <rect
              data-evolution-step={step.id}
              x={x}
              y={TOP + PLOT_HEIGHT - height}
              width={barWidth(visible.length)}
              height={Math.max(1, height)}
              rx={1}
              fill={step.flag === 'compaction' ? 'var(--status-success)' : 'var(--chart-1)'}
              opacity={selected ? 1 : 0.6}
              className="cursor-pointer"
              onClick={() => onSelect(step.id)}
            />
            {step.flag === 'compaction' || step.flag === 'spike' ? (
              <circle
                cx={x + barWidth(visible.length) / 2}
                cy={TOP + PLOT_HEIGHT - height - 3}
                r={1.6}
                fill={step.flag === 'compaction' ? 'var(--status-success)' : 'var(--status-warning)'}
              />
            ) : null}
          </g>
        );
      })}
    </svg>
  );
};
