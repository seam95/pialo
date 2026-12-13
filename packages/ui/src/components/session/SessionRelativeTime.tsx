import React from 'react';
import { cn } from '@/lib/utils';
import { useMinuteTickerNow } from '@/hooks/useDurationTicker';
import { formatSessionShortRelativeTime } from './sessionRelativeTimeFormat';

export const SessionRelativeTime: React.FC<{
  timestamp: number | null | undefined;
  className?: string;
}> = ({ timestamp, className }) => {
  const valid = typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp > 0;
  const now = useMinuteTickerNow(valid);

  if (!valid) return null;
  const label = formatSessionShortRelativeTime(timestamp, now);
  if (!label) return null;

  return (
    <span
      dir="ltr"
      className={cn('shrink-0 tabular-nums text-muted-foreground', className)}
    >
      {label}
    </span>
  );
};
