import React from 'react';

import { useI18n } from '@/lib/i18n';
import { formatCompactNumber } from '@/lib/numberFormat';
import { formatDateTime } from '@/lib/timeFormat';
import { cn } from '@/lib/utils';

import type { ActivityBar, ActivitySeries } from './usageStatsModel';

interface UsageActivityChartProps {
  series: ActivitySeries;
}

const dayLabel = (date: string): string => {
  const [year, month, day] = date.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) return date;
  return formatDateTime(new Date(year, month - 1, day), { month: 'short', day: 'numeric' });
};

const barHeight = (value: number, max: number): string => (
  value === 0 ? '1px' : `${Math.max(2, (value / max) * 100)}%`
);

export function UsageActivityChart({ series }: UsageActivityChartProps): React.ReactNode {
  const { t } = useI18n();
  const [activeIndex, setActiveIndex] = React.useState<number | null>(null);
  const barRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const bars = series.bars;
  const maxTokens = Math.max(1, ...bars.map((bar) => bar.tokens));
  const maxSteps = Math.max(1, ...bars.map((bar) => bar.steps));
  const active = activeIndex !== null && activeIndex < bars.length ? activeIndex : null;
  const activeBar: ActivityBar | undefined = active === null ? undefined : bars[active];
  const tooltipId = React.useId();

  const focusBar = (index: number): void => {
    if (bars.length === 0) return;
    const next = Math.max(0, Math.min(bars.length - 1, index));
    setActiveIndex(next);
    barRefs.current[next]?.focus();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (bars.length === 0) return;
    const current = active ?? bars.length - 1;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      focusBar(current - 1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      focusBar(current + 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusBar(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusBar(bars.length - 1);
    }
  };

  const labelOf = (bar: ActivityBar): string => t('usageStats.activity.barLabel', {
    date: dayLabel(bar.date),
    tokens: formatCompactNumber(bar.tokens),
    steps: formatCompactNumber(bar.steps),
  });

  return (
    <div
      dir="ltr"
      data-usage-activity=""
      className="flex flex-col gap-2"
      onKeyDown={handleKeyDown}
      onMouseLeave={() => setActiveIndex(null)}
    >
      <div className="flex h-32 items-end gap-0.5">
        {bars.map((bar, index) => {
          const isActive = active === index;
          const align = index === 0
            ? 'start-0 translate-x-0'
            : index === bars.length - 1
              ? 'end-0 translate-x-0'
              : 'start-1/2 -translate-x-1/2';
          return (
            <div key={bar.date} className="relative flex h-full flex-1 items-end justify-center">
              <button
                ref={(element) => { barRefs.current[index] = element; }}
                type="button"
                tabIndex={active === null ? (index === bars.length - 1 ? 0 : -1) : index === active ? 0 : -1}
                aria-label={labelOf(bar)}
                aria-describedby={isActive ? tooltipId : undefined}
                onMouseEnter={() => setActiveIndex(index)}
                onFocus={() => setActiveIndex(index)}
                onBlur={() => setActiveIndex(null)}
                className="flex h-full w-full cursor-default items-end rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
              >
                <span
                  className={cn('block w-full rounded-t-sm', bar.tokens === 0 ? 'bg-edge' : 'bg-chart-1')}
                  style={{ height: barHeight(bar.tokens, maxTokens) }}
                />
              </button>
              {isActive && activeBar ? (
                <div
                  id={tooltipId}
                  role="tooltip"
                  dir="auto"
                  className={cn('tr-glass-tooltip pointer-events-none absolute bottom-full z-10 mb-1 w-max max-w-40 rounded-md px-2 py-1 text-center typography-micro', align)}
                >
                  {labelOf(activeBar)}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className="flex h-6 items-end gap-0.5" aria-hidden="true">
        {bars.map((bar, index) => (
          <div key={bar.date} className="flex h-full flex-1 items-end justify-center">
            <span
              className={cn(
                'block w-full rounded-t-sm',
                bar.steps === 0 ? 'bg-edge' : 'bg-chart-2',
                bar.steps === 0 ? undefined : active === index ? 'opacity-100' : 'opacity-40',
              )}
              style={{ height: barHeight(bar.steps, maxSteps) }}
            />
          </div>
        ))}
      </div>
      <div className="flex items-center gap-3 typography-micro text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-chart-1" />
          {t('usageStats.metric.tokens')}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-chart-2" />
          {t('usageStats.models.bySteps')}
        </span>
      </div>
    </div>
  );
}
