import { describe, expect, test } from 'bun:test';
import { formatSessionShortRelativeTime } from './sessionRelativeTimeFormat';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const MONTH = 30 * DAY;
const YEAR = 365 * DAY;
const NOW = 1_770_000_000_000;

describe('formatSessionShortRelativeTime', () => {
  test('returns null for missing or non-positive timestamps', () => {
    expect(formatSessionShortRelativeTime(0, NOW)).toBeNull();
    expect(formatSessionShortRelativeTime(-1000, NOW)).toBeNull();
    expect(formatSessionShortRelativeTime(Number.NaN, NOW)).toBeNull();
  });

  test('formats minutes, hours, days, weeks, months, and years with fixed compact units', () => {
    expect(formatSessionShortRelativeTime(NOW + 5_000, NOW)).toBe('1m');
    expect(formatSessionShortRelativeTime(NOW - 10_000, NOW)).toBe('1m');
    expect(formatSessionShortRelativeTime(NOW - 55 * MINUTE, NOW)).toBe('55m');
    expect(formatSessionShortRelativeTime(NOW - 59 * MINUTE - 59_000, NOW)).toBe('59m');
    expect(formatSessionShortRelativeTime(NOW - HOUR, NOW)).toBe('1h');
    expect(formatSessionShortRelativeTime(NOW - 12 * HOUR, NOW)).toBe('12h');
    expect(formatSessionShortRelativeTime(NOW - 23 * HOUR - 59 * MINUTE, NOW)).toBe('23h');
    expect(formatSessionShortRelativeTime(NOW - DAY, NOW)).toBe('1d');
    expect(formatSessionShortRelativeTime(NOW - 5 * DAY, NOW)).toBe('5d');
    expect(formatSessionShortRelativeTime(NOW - 6 * DAY, NOW)).toBe('6d');
    expect(formatSessionShortRelativeTime(NOW - WEEK, NOW)).toBe('1w');
    expect(formatSessionShortRelativeTime(NOW - 4 * WEEK, NOW)).toBe('4w');
    expect(formatSessionShortRelativeTime(NOW - 5 * WEEK, NOW)).toBe('1mo');
    expect(formatSessionShortRelativeTime(NOW - 11 * MONTH, NOW)).toBe('11mo');
    expect(formatSessionShortRelativeTime(NOW - 360 * DAY, NOW)).toBe('11mo');
    expect(formatSessionShortRelativeTime(NOW - 364 * DAY, NOW)).toBe('11mo');
    expect(formatSessionShortRelativeTime(NOW - YEAR, NOW)).toBe('1y');
    expect(formatSessionShortRelativeTime(NOW - 3 * YEAR, NOW)).toBe('3y');
  });
});
