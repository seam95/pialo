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
};

export const WorkStatusSegmentedMeter: React.FC<Props> = ({
  segments,
  formatTooltip,
  fallbackPercent = 0,
  fallbackColor = 'var(--muted-foreground)',
  className,
}) => {
  const touch = React.useContext(WorkStatusTouchContext);
  const trackMargin = touch ? 'mx-2.5 mb-2' : 'mx-1 mt-[3px] mb-[5px]';
  const totalPercent = segments.reduce((sum, segment) => sum + segment.percent, 0);
  const scale = totalPercent > 100 ? 100 / totalPercent : 1;

  return (
    <div
      className={cn(
        'flex h-1.5 w-auto gap-[1px] overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)] dark:bg-[color-mix(in_srgb,var(--foreground)_14%,transparent)]',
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
          const bar = (
            <div
              key={segment.id}
              data-breakdown-segment={segment.id}
              className="h-full min-w-[3px] shrink-0 first:rounded-s-full last:rounded-e-full"
              style={{
                width: `${Math.max(0, segment.percent * scale)}%`,
                backgroundColor: segment.color,
              }}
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
    </div>
  );
};
