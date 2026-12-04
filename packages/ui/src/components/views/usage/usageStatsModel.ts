import type { UsageStats, UsageTokens, UsageToolTotals } from '@pialo/contracts';

export const USAGE_RANGES = ['1d', '7d', '30d', '90d', 'all'] as const;
export type UsageRange = (typeof USAGE_RANGES)[number];

const RANGE_DAYS = {
  '1d': 1,
  '7d': 7,
  '30d': 30,
  '90d': 90,
} satisfies Record<Exclude<UsageRange, 'all'>, number>;

export interface ActivityBar {
  date: string;
  steps: number;
  tokens: number;
}

export interface ActivitySeries {
  bars: ActivityBar[];
  weekly: boolean;
}

export type TokenSegmentKey = 'input' | 'output' | 'cacheRead' | 'cacheWrite';

export interface TokenSegment {
  key: TokenSegmentKey;
  value: number;
  share: number;
}

export const rangeStart = (range: UsageRange, now: number): number | undefined => {
  if (range === 'all') return undefined;
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (RANGE_DAYS[range] - 1));
  return start.getTime();
};

const pad = (value: number): string => String(value).padStart(2, '0');

const localDayKey = (date: Date): string =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

const calendarDay = (date: Date): number => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;

export const buildActivitySeries = (stats: UsageStats): ActivitySeries => {
  if (stats.range.to <= stats.range.from) return { bars: [], weekly: false };
  const stepsByDay = new Map<string, number>();
  const tokensByDay = new Map<string, number>();
  for (const day of stats.activity) {
    stepsByDay.set(day.date, day.steps);
    tokensByDay.set(day.date, day.tokens);
  }
  const start = new Date(stats.range.from);
  start.setHours(0, 0, 0, 0);
  const end = new Date(stats.range.to - 1);
  end.setHours(0, 0, 0, 0);
  const firstDay = calendarDay(start);
  const lastDay = calendarDay(end);
  if (lastDay < firstDay) return { bars: [], weekly: false };
  const days: ActivityBar[] = [];
  const cursor = new Date(start);
  for (let day = firstDay; day <= lastDay; day += 1) {
    const key = localDayKey(cursor);
    days.push({ date: key, steps: stepsByDay.get(key) ?? 0, tokens: tokensByDay.get(key) ?? 0 });
    cursor.setDate(cursor.getDate() + 1);
  }
  if (days.length <= 92) return { bars: days, weekly: false };
  const bars: ActivityBar[] = [];
  for (let index = 0; index < days.length; index += 7) {
    const week = days.slice(index, index + 7);
    const first = week[0];
    if (first === undefined) continue;
    bars.push({
      date: first.date,
      steps: week.reduce((sum, entry) => sum + entry.steps, 0),
      tokens: week.reduce((sum, entry) => sum + entry.tokens, 0),
    });
  }
  return { bars, weekly: true };
};

export const isEmptyReport = (stats: UsageStats): boolean =>
  stats.prompts === 0 && stats.steps === 0 && stats.tokens.total === 0;

export const cacheHitRate = (tokens: UsageTokens): number | null => {
  const denominator = tokens.input + tokens.cacheWrite + tokens.cacheRead;
  return denominator > 0 ? tokens.cacheRead / denominator : null;
};

export const averagePer = (total: number, count: number): number | null =>
  count > 0 ? total / count : null;

export const costPerMillionTokens = (cost: number, tokens: UsageTokens): number | null =>
  tokens.total > 0 ? (cost / tokens.total) * 1_000_000 : null;

export const reasoningShare = (tokens: UsageTokens): number | null =>
  tokens.reasoningReportedOutput > 0
    ? Math.min(1, tokens.reasoning / tokens.reasoningReportedOutput)
    : null;

export const toolSuccessRate = (totals: UsageToolTotals): number | null =>
  totals.calls > 0 ? totals.succeeded / totals.calls : null;

export const tokenSegments = (tokens: UsageTokens): TokenSegment[] => {
  const total = tokens.total;
  const share = (value: number): number => (total > 0 ? value / total : 0);
  return [
    { key: 'input', value: tokens.input, share: share(tokens.input) },
    { key: 'output', value: tokens.output, share: share(tokens.output) },
    { key: 'cacheRead', value: tokens.cacheRead, share: share(tokens.cacheRead) },
    { key: 'cacheWrite', value: tokens.cacheWrite, share: share(tokens.cacheWrite) },
  ];
};

export const projectDisplayName = (project: { label?: string; path: string }): string => {
  const label = project.label?.trim();
  if (label) return label;
  const normalized = project.path.replace(/[/\\]+$/, '');
  const segment = normalized.slice(Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\')) + 1);
  return segment.length > 0 ? segment : project.path;
};

export const isSameLocalDay = (left: number, right: number): boolean =>
  new Date(left).toDateString() === new Date(right).toDateString();
