import { formatTelemetryTokens } from '@/components/chat/work-status/telemetry';
import { getCurrentIntlLocale } from '@/lib/i18n/intl';

export const percentText = (value: number | null): string => (
  value === null || !Number.isFinite(value) ? '--' : `${value.toFixed(1)}%`
);

export const tokenText = (value: number | null | undefined): string => (
  value === null || value === undefined || !Number.isFinite(value) ? '--' : formatTelemetryTokens(value)
);

export const formatShortDate = (timestamp: number): string => (
  new Intl.DateTimeFormat(getCurrentIntlLocale(), { month: 'short', day: 'numeric' }).format(new Date(timestamp))
);

export const formatClockTime = (timestamp: number): string => {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
  return new Intl.DateTimeFormat(getCurrentIntlLocale(), {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(timestamp));
};
