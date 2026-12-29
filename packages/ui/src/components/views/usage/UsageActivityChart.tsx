import React from 'react';

import { useI18n } from '@/lib/i18n';
import { getProviderModelDisplayName } from '@/lib/modelDisplay';
import { formatCompactNumber } from '@/lib/numberFormat';
import { cn } from '@/lib/utils';

import { formatActivityDay, type ActivityBar, type ActivitySeries, type ActivityStackKey } from './usageStatsModel';

const STACK_CLASS = {
  top1: 'bg-chart-1',
  top2: 'bg-chart-2',
  other: 'bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--foreground)_16%,transparent)_0_2px,var(--chart-muted)_2px_5px)]',
} satisfies Record<ActivityStackKey, string>;

const STACK_LEGEND_MARK_CLASS = {
  top1: 'size-2.5 rounded-none bg-chart-1',
  top2: 'size-2.5 rounded-full bg-chart-2',
  other: 'size-2.5 rounded-none border border-edge-strong bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--foreground)_18%,transparent)_0_2px,var(--chart-muted)_2px_4px)]',
} satisfies Record<ActivityStackKey, string>;

const barHeight = (value: number, max: number): string => (
  value === 0 ? '2px' : `${Math.max(3, (value / max) * 100)}%`
);

interface UsageActivityChartProps {
  series: ActivitySeries;
  resolveProvider: (providerID: string) => Parameters<typeof getProviderModelDisplayName>[0];
  onActiveBarChange?: (bar: ActivityBar | null) => void;
}

export function UsageActivityChart({
  series,
  resolveProvider,
  onActiveBarChange,
}: UsageActivityChartProps): React.ReactNode {
  const { t } = useI18n();
  const [activeIndex, setActiveIndex] = React.useState<number | null>(null);
  const barRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const bars = series.bars;
  const maxTokens = Math.max(1, ...bars.map((bar) => bar.tokens));
  const active = activeIndex !== null && activeIndex < bars.length ? activeIndex : null;
  const activeBar: ActivityBar | undefined = active === null ? undefined : bars[active];
  const tooltipId = React.useId();
  const midIndex = Math.floor(bars.length / 2);

  const selectIndex = (next: number | null): void => {
    setActiveIndex(next);
    onActiveBarChange?.(next === null ? null : (bars[next] ?? null));
  };

  const focusBar = (index: number): void => {
    if (bars.length === 0) return;
    const next = Math.max(0, Math.min(bars.length - 1, index));
    selectIndex(next);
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
    date: formatActivityDay(bar.date),
    tokens: formatCompactNumber(bar.tokens),
  });

  const firstBar = bars[0];
  const midBar = bars[midIndex];
  const lastBar = bars[bars.length - 1];

  return (
    <div
      dir="ltr"
      data-usage-activity=""
      role="group"
      className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-2"
      onKeyDown={handleKeyDown}
      onMouseLeave={() => selectIndex(null)}
    >
      <div className="flex h-40 min-w-9 flex-col justify-between text-end typography-micro leading-none text-muted-foreground tabular-nums" aria-hidden="true">
        <span>{formatCompactNumber(maxTokens)}</span>
        <span>{formatCompactNumber(Math.round(maxTokens / 2))}</span>
        <span>0</span>
      </div>
      <div className="relative h-40 min-w-0">
        <div className="pointer-events-none absolute inset-0 flex flex-col justify-between" aria-hidden="true">
          <div className="border-t border-dashed border-edge-muted" />
          <div className="border-t border-dashed border-edge-muted" />
          <div className="border-t border-edge" />
        </div>
        <div className="relative flex h-full items-end gap-0.5">
          {bars.map((bar, index) => {
            const isActive = active === index;
            const dimmed = active !== null && !isActive;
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
                  onMouseEnter={() => selectIndex(index)}
                  onFocus={() => selectIndex(index)}
                  onBlur={() => selectIndex(null)}
                  className="flex h-full w-full cursor-default items-end justify-center rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                >
                  {bar.tokens === 0 ? (
                    <span className="block h-[2px] w-full max-w-6 rounded-t-sm bg-edge" />
                  ) : (
                    <span
                      className={cn(
                        'flex w-full max-w-6 flex-col-reverse gap-[1px] overflow-hidden rounded-t-sm transition-opacity duration-150',
                        dimmed ? 'opacity-35' : 'opacity-100',
                      )}
                      style={{ height: barHeight(bar.tokens, maxTokens) }}
                    >
                      {bar.segments.map((segment) => (
                        <span
                          key={segment.key}
                          className={cn('block w-full', STACK_CLASS[segment.key])}
                          style={{ height: `${(segment.tokens / bar.tokens) * 100}%` }}
                        />
                      ))}
                    </span>
                  )}
                </button>
                {isActive && activeBar ? (
                  <div
                    id={tooltipId}
                    role="tooltip"
                    dir="auto"
                    className={cn('tr-glass-tooltip pointer-events-none absolute bottom-full z-10 mb-1.5 w-max max-w-44 rounded-md px-2 py-1 text-center typography-micro tabular-nums', align)}
                  >
                    {labelOf(activeBar)}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      {firstBar && midBar && lastBar ? (
        <div className="col-start-2 flex items-center justify-between typography-micro text-muted-foreground tabular-nums" aria-hidden="true">
          <span>{formatActivityDay(firstBar.date)}</span>
          {bars.length >= 3 ? <span>{formatActivityDay(midBar.date)}</span> : null}
          {bars.length >= 2 ? <span>{formatActivityDay(lastBar.date)}</span> : null}
        </div>
      ) : null}

      {series.hasBreakdown && series.topModels.length > 0 ? (
        <div className="col-start-2 flex flex-wrap items-center gap-x-4 gap-y-1 typography-micro text-muted-foreground" dir="auto">
          {series.topModels.map((model) => (
            <span key={model.key} className="inline-flex min-w-0 items-center gap-1.5">
              <span className={cn('shrink-0', STACK_LEGEND_MARK_CLASS[model.key])} />
              <span className="truncate">{getProviderModelDisplayName(resolveProvider(model.providerID), model.modelID)}</span>
            </span>
          ))}
          {series.hasOther ? (
            <span className="inline-flex items-center gap-1.5">
              <span className={cn('shrink-0', STACK_LEGEND_MARK_CLASS.other)} />
              <span>{t('usageStats.activity.otherModels')}</span>
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
