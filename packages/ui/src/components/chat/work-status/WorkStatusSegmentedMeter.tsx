import React from 'react';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { ContextBreakdownSegment } from './contextBreakdownView';
import { WorkStatusTouchContext } from './touchContext';
import { WorkStatusReserveOverlay } from './WorkStatusPrimitives';

type Props = {
  segments: readonly ContextBreakdownSegment[];
  formatTooltip?: (segment: ContextBreakdownSegment) => React.ReactNode;
  fallbackPercent?: number;
  fallbackColor?: string;
  className?: string;
  barHeightClass?: string;
  reservePercent?: number;
  reserveTooltip?: React.ReactNode;
  protrudeReserveMark?: boolean;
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
  protrudeReserveMark = false,
  focusedSegmentId = null,
  onSegmentHover,
}) => {
  const touch = React.useContext(WorkStatusTouchContext);
  const trackMargin = touch ? 'mx-2.5 mb-2' : 'mx-1.5 mt-1 mb-1.5';
  const totalPercent = segments.reduce((sum, segment) => sum + segment.percent, 0);
  const scale = totalPercent > 100 ? 100 / totalPercent : 1;

  const bars = segments.length === 0 ? (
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
  );

  const reserve = Number.isFinite(reservePercent) ? Math.max(0, Math.min(100, reservePercent)) : 0;

  return (
    <div
      className={cn(
        'relative flex w-auto rounded-full bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)] dark:bg-[color-mix(in_srgb,var(--foreground)_14%,transparent)]',
        !protrudeReserveMark && 'gap-[1px] overflow-hidden',
        barHeightClass,
        className ?? trackMargin,
      )}
    >
      {protrudeReserveMark ? (
        <div className="relative flex h-full w-full gap-[1px] overflow-hidden rounded-full">
          {bars}
          <WorkStatusReserveOverlay
            reservePercent={reserve}
            tooltip={reserveTooltip}
            tone="warning"
          />
        </div>
      ) : (
        <>
          {bars}
          <WorkStatusReserveOverlay
            reservePercent={reserve}
            tooltip={reserveTooltip}
            tone="warning"
          />
        </>
      )}
      {protrudeReserveMark && reserve > 0 ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 end-0"
          style={{ width: `${reserve}%` }}
        >
          <span className="absolute -inset-y-1 start-0 w-[1.5px] rounded-full bg-[var(--status-warning)]" />
        </div>
      ) : null}
    </div>
  );
};
