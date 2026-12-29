import type { I18nKey, I18nParams } from '@/lib/i18n';

type Translate = (key: I18nKey, params?: I18nParams) => string;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
const MONTH_MS = 30 * DAY_MS;
const YEAR_MS = 365 * DAY_MS;

const UNIT_KEYS = {
  minutes: 'common.duration.minutesCompact',
  hours: 'common.duration.hoursCompact',
  days: 'common.duration.daysCompact',
  weeks: 'common.duration.weeksCompact',
  months: 'common.duration.monthsCompact',
  years: 'common.duration.yearsCompact',
} as const satisfies Record<string, I18nKey>;

type RelativeTimeUnit = keyof typeof UNIT_KEYS;

const formatUnit = (t: Translate, unit: RelativeTimeUnit, value: number): string => (
  t(UNIT_KEYS[unit], { [unit]: value })
);

export const formatSessionShortRelativeTime = (
  timestampMs: number,
  nowMs: number = Date.now(),
  t: Translate,
): string | null => {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return null;
  const diff = Math.max(0, nowMs - timestampMs);

  if (diff < HOUR_MS) {
    return formatUnit(t, 'minutes', Math.max(1, Math.floor(diff / MINUTE_MS)));
  }
  if (diff < DAY_MS) {
    return formatUnit(t, 'hours', Math.floor(diff / HOUR_MS));
  }
  if (diff < WEEK_MS) {
    return formatUnit(t, 'days', Math.floor(diff / DAY_MS));
  }
  if (diff < 5 * WEEK_MS) {
    return formatUnit(t, 'weeks', Math.floor(diff / WEEK_MS));
  }
  if (diff < YEAR_MS) {
    return formatUnit(t, 'months', Math.min(11, Math.floor(diff / MONTH_MS)));
  }
  return formatUnit(t, 'years', Math.floor(diff / YEAR_MS));
};
