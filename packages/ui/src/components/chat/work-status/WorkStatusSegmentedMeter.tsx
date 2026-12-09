import React from 'react';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { ContextBreakdownSegment } from './contextBreakdownView';
import { WorkStatusTouchContext } from './touchContext';

type Props = {
  segments: readonly ContextBreakdownSegment[];
  formatTooltip?: (segment: ContextBreakdownSegment) => React.ReactNode;
  fallbackPercent?: number;
  fallbackColor?: string;
  className?: string;
  barHeightClass?: string;
  reservePercent?: number;
  reserveTooltip?: React.ReactNode;
  focusedSegmentId?: string | null;
  onSegmentHover?: (id: string | null) => void;
};

export const WorkStatusSegmentedMeter: React.FC<Props> = ({
  segments,
  formatTooltip,
  fallbackPercent = 0,
  fallbackColor = 'var(--muted-foreground)',
  className,
  barHeightClass = 'h-1.5',
  reservePercent = 0,
  reserveTooltip,
  focusedSegmentId = null,
  onSegmentHover,
}) => {
  const touch = React.useContext(WorkStatusTouchContext);
  const trackMargin = touch ? 'mx-2.5 mb-2' : 'mx-1.5 mt-1 mb-1.5';
  const totalPercent = segments.reduce((sum, segment) => sum + segment.percent, 0);
  const scale = totalPercent > 100 ? 100 / totalPercent : 1;
  const reserve = Number.isFinite(reservePercent) ? Math.max(0, Math.min(100, reservePercent)) : 0;

  const reserveBar = reserve > 0 ? (
    <div
      data-reserve-meter=""
      className="absolute inset-y-0 end-0 overflow-hidden rounded-e-full"
      style={{ width: `${reserve}%` }}
    >
      <div
        className="h-full w-full opacity-70"
        style={{
          backgroundImage:
            'repeating-linear-gradient(135deg, color-mix(in srgb, var(--muted-foreground) 35%, transparent) 0 1px, transparent 1px 4px)',
        }}
      />
      <div className="absolute inset-y-0 start-0 w-[1.5px] bg-[var(--status-warning)]" />
    </div>
  ) : null;

  return (
    <div
      className={cn(
        'relative flex w-auto gap-[1px] overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)] dark:bg-[color-mix(in_srgb,var(--foreground)_14%,transparent)]',
        barHeightClass,
        className ?? trackMargin,
      )}
    >
      {segments.length === 0 ? (
        <div
          className={cn('h-full rounded-full', fallbackPercent > 0 && 'min-w-1')}
          style={{
            width: `${Math.max(0, Math.min(100, fallbackPercent))}%`,
            backgroundColor: fallbackColor,
          }}
        />
      ) : (
        segments.map((segment) => {
          const dimmed = focusedSegmentId !== null && focusedSegmentId !== segment.id;
          const bar = (
            <div
              key={segment.id}
              data-breakdown-segment={segment.id}
              className="h-full min-w-[3px] shrink-0 transition-opacity first:rounded-s-full last:rounded-e-full"
              style={{
                width: `${Math.max(0, segment.percent * scale)}%`,
                backgroundColor: segment.color,
                opacity: dimmed ? 0.35 : 1,
              }}
              onMouseEnter={onSegmentHover ? () => onSegmentHover(segment.id) : undefined}
              onMouseLeave={onSegmentHover ? () => onSegmentHover(null) : undefined}
            />
          );
          if (!formatTooltip) return bar;
          return (
            <Tooltip key={segment.id} delayDuration={200}>
              <TooltipTrigger asChild>{bar}</TooltipTrigger>
              <TooltipContent side="top" sideOffset={4} className="whitespace-nowrap">
                {formatTooltip(segment)}
              </TooltipContent>
            </Tooltip>
          );
        })
      )}
      {reserveBar ? (
        reserveTooltip ? (
          <Tooltip delayDuration={200}>
            <TooltipTrigger asChild>{reserveBar}</TooltipTrigger>
            <TooltipContent side="top" sideOffset={4} className="whitespace-nowrap">
              {reserveTooltip}
            </TooltipContent>
          </Tooltip>
        ) : reserveBar
      ) : null}
    </div>
  );
};
