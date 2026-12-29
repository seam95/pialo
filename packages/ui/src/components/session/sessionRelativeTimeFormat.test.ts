import { describe, expect, test } from 'bun:test';
import { dict as enDict } from '@/lib/i18n/messages/en';
import { dict as zhCnDict } from '@/lib/i18n/messages/zh-CN';
import { dict as frDict } from '@/lib/i18n/messages/fr';
import { dict as esDict } from '@/lib/i18n/messages/es';
import { dict as ptBrDict } from '@/lib/i18n/messages/pt-BR';
import { dict as plDict } from '@/lib/i18n/messages/pl';
import { dict as arDict } from '@/lib/i18n/messages/ar';
import { formatTemplate } from '@/lib/i18n/format';
import type { I18nKey } from '@/lib/i18n';
import type { I18nParams } from '@/lib/i18n/format';
import { formatSessionShortRelativeTime } from './sessionRelativeTimeFormat';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const MONTH = 30 * DAY;
const YEAR = 365 * DAY;
const NOW = 1_770_000_000_000;

const translateFrom = (dict: Record<string, string>) => (key: I18nKey, params?: I18nParams): string => (
  formatTemplate(dict[key] ?? key, params)
);

describe('formatSessionShortRelativeTime', () => {
  test('returns null for missing or non-positive timestamps', () => {
    const t = translateFrom(enDict);
    expect(formatSessionShortRelativeTime(0, NOW, t)).toBeNull();
    expect(formatSessionShortRelativeTime(-1000, NOW, t)).toBeNull();
    expect(formatSessionShortRelativeTime(Number.NaN, NOW, t)).toBeNull();
  });

  test('formats minutes, hours, days, weeks, months, and years with localized compact units', () => {
    const t = translateFrom(enDict);
    expect(formatSessionShortRelativeTime(NOW + 5_000, NOW, t)).toBe('1m');
    expect(formatSessionShortRelativeTime(NOW - 10_000, NOW, t)).toBe('1m');
    expect(formatSessionShortRelativeTime(NOW - 55 * MINUTE, NOW, t)).toBe('55m');
    expect(formatSessionShortRelativeTime(NOW - 59 * MINUTE - 59_000, NOW, t)).toBe('59m');
    expect(formatSessionShortRelativeTime(NOW - HOUR, NOW, t)).toBe('1h');
    expect(formatSessionShortRelativeTime(NOW - 12 * HOUR, NOW, t)).toBe('12h');
    expect(formatSessionShortRelativeTime(NOW - 23 * HOUR - 59 * MINUTE, NOW, t)).toBe('23h');
    expect(formatSessionShortRelativeTime(NOW - DAY, NOW, t)).toBe('1d');
    expect(formatSessionShortRelativeTime(NOW - 5 * DAY, NOW, t)).toBe('5d');
    expect(formatSessionShortRelativeTime(NOW - 6 * DAY, NOW, t)).toBe('6d');
    expect(formatSessionShortRelativeTime(NOW - WEEK, NOW, t)).toBe('1w');
    expect(formatSessionShortRelativeTime(NOW - 4 * WEEK, NOW, t)).toBe('4w');
    expect(formatSessionShortRelativeTime(NOW - 5 * WEEK, NOW, t)).toBe('1mo');
    expect(formatSessionShortRelativeTime(NOW - 11 * MONTH, NOW, t)).toBe('11mo');
    expect(formatSessionShortRelativeTime(NOW - 360 * DAY, NOW, t)).toBe('11mo');
    expect(formatSessionShortRelativeTime(NOW - 364 * DAY, NOW, t)).toBe('11mo');
    expect(formatSessionShortRelativeTime(NOW - YEAR, NOW, t)).toBe('1y');
    expect(formatSessionShortRelativeTime(NOW - 3 * YEAR, NOW, t)).toBe('3y');
  });

  test('uses the active locale units', () => {
    const t = translateFrom(zhCnDict);
    expect(formatSessionShortRelativeTime(NOW - 4 * MINUTE, NOW, t)).toBe('4分');
    expect(formatSessionShortRelativeTime(NOW - 2 * HOUR, NOW, t)).toBe('2小时');
    expect(formatSessionShortRelativeTime(NOW - 3 * DAY, NOW, t)).toBe('3天');
  });

  test('uses unit abbreviations that do not change with the count', () => {
    expect(formatSessionShortRelativeTime(NOW - 2 * YEAR, NOW, translateFrom(frDict))).toBe('2 a');
    expect(formatSessionShortRelativeTime(NOW - 2 * MONTH, NOW, translateFrom(esDict))).toBe('2 m');
    expect(formatSessionShortRelativeTime(NOW - 2 * YEAR, NOW, translateFrom(esDict))).toBe('2 a');
    expect(formatSessionShortRelativeTime(NOW - 2 * MONTH, NOW, translateFrom(ptBrDict))).toBe('2 m');
    expect(formatSessionShortRelativeTime(NOW - 2 * YEAR, NOW, translateFrom(ptBrDict))).toBe('2 a');
    expect(formatSessionShortRelativeTime(NOW - 5 * DAY, NOW, translateFrom(plDict))).toBe('5 d.');
    expect(formatSessionShortRelativeTime(NOW - 2 * YEAR, NOW, translateFrom(plDict))).toBe('2 r.');
    expect(formatSessionShortRelativeTime(NOW - 2 * DAY, NOW, translateFrom(arDict))).toBe('2 ي');
    expect(formatSessionShortRelativeTime(NOW - 2 * MONTH, NOW, translateFrom(arDict))).toBe('2 ش');
  });
});
