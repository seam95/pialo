import React from 'react';
import { cn } from '@/lib/utils';
import { useMinuteTickerNow } from '@/hooks/useDurationTicker';
import { useI18n } from '@/lib/i18n';
import { formatSessionShortRelativeTime } from './sessionRelativeTimeFormat';

export const SessionRelativeTime: React.FC<{
  timestamp: number | null | undefined;
  className?: string;
}> = ({ timestamp, className }) => {
  const { t } = useI18n();
  const valid = typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp > 0;
  const now = useMinuteTickerNow(valid);

  if (!valid) return null;
  const label = formatSessionShortRelativeTime(timestamp, now, t);
  if (!label) return null;

  return (
    <span
      dir="auto"
      className={cn('shrink-0 tabular-nums text-muted-foreground', className)}
    >
      {label}
    </span>
  );
};
