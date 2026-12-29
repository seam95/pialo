import type { UsageModel, UsageStats, UsageTokens, UsageToolTotals } from '@pialo/contracts';

import { formatDateTime } from '@/lib/timeFormat';

export const USAGE_RANGES = ['1d', '7d', '30d', '90d', 'all'] as const;
export type UsageRange = (typeof USAGE_RANGES)[number];

const RANGE_DAYS = {
  '1d': 1,
  '7d': 7,
  '30d': 30,
  '90d': 90,
} satisfies Record<Exclude<UsageRange, 'all'>, number>;

export type ActivityStackKey = 'top1' | 'top2' | 'other';

export interface ActivityStackSegment {
  key: ActivityStackKey;
  tokens: number;
}

export interface ActivityBar {
  date: string;
  tokens: number;
  segments: ActivityStackSegment[];
}

export interface ActivityModelLegend {
  key: 'top1' | 'top2';
  providerID: string;
  modelID: string;
  tokens: number;
}

export interface ActivitySeries {
  bars: ActivityBar[];
  weekly: boolean;
  hasBreakdown: boolean;
  topModels: ActivityModelLegend[];
  hasOther: boolean;
}

export type TokenSegmentKey = 'input' | 'output' | 'cacheRead' | 'cacheWrite';

export interface TokenSegment {
  key: TokenSegmentKey;
  value: number;
  share: number;
}

export interface GroupedUsageModel {
  key: string;
  modelID: string;
  primaryProviderID: string;
  steps: number;
  tokens: UsageTokens;
  cost: number;
  children: UsageModel[];
}

export const rangeStart = (range: UsageRange, now: number): number | undefined => {
  if (range === 'all') return undefined;
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (RANGE_DAYS[range] - 1));
  return start.getTime();
};

export const previousRangeWindow = (
  range: UsageRange,
  now: number,
): { from: number; to: number } | undefined => {
  if (range === 'all') return undefined;
  const currentStart = rangeStart(range, now);
  if (currentStart === undefined) return undefined;
  const previousStart = new Date(currentStart);
  previousStart.setDate(previousStart.getDate() - RANGE_DAYS[range]);
  previousStart.setHours(0, 0, 0, 0);
  return { from: previousStart.getTime(), to: currentStart };
};

export const periodDelta = (current: number, previous: number | undefined): number | null => {
  if (previous === undefined || previous <= 0) return null;
  return (current - previous) / previous;
};

export const activeDayLevels = (bars: readonly ActivityBar[], limit = 30): number[] => {
  const window = bars.length > limit ? bars.slice(-limit) : bars;
  const peak = Math.max(0, ...window.map((bar) => bar.tokens));
  if (peak <= 0) return window.map(() => 0);
  return window.map((bar) => {
    if (bar.tokens <= 0) return 0;
    const ratio = bar.tokens / peak;
    if (ratio <= 0.25) return 1;
    if (ratio <= 0.6) return 2;
    return 3;
  });
};

export const formatActivityDay = (date: string): string => {
  const [year, month, day] = date.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) return date;
  return formatDateTime(new Date(year, month - 1, day), { month: 'short', day: 'numeric' });
};

const pad = (value: number): string => String(value).padStart(2, '0');

const localDayKey = (date: Date): string =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

const calendarDay = (date: Date): number => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;

const emptyTokens = (): UsageTokens => ({
  input: 0,
  output: 0,
  reasoning: 0,
  reasoningReportedOutput: 0,
  cacheRead: 0,
  cacheWrite: 0,
  total: 0,
});

const addTokens = (target: UsageTokens, source: UsageTokens): void => {
  target.input += source.input;
  target.output += source.output;
  target.reasoning += source.reasoning;
  target.reasoningReportedOutput += source.reasoningReportedOutput;
  target.cacheRead += source.cacheRead;
  target.cacheWrite += source.cacheWrite;
  target.total += source.total;
};

const collectTopModels = (stats: UsageStats) => {
  const hasBreakdown = stats.activity.some((day) => day.models !== undefined && day.models.length > 0);
  if (!hasBreakdown) {
    const empty: ActivityModelLegend[] = [];
    return { hasBreakdown: false, topModels: empty };
  }

  const totals = new Map<string, { tokens: number; primaryProviderID: string; primaryTokens: number }>();
  for (const day of stats.activity) {
    for (const entry of day.models ?? []) {
      if (entry.tokens <= 0) continue;
      const existing = totals.get(entry.modelID);
      if (existing === undefined) {
        totals.set(entry.modelID, {
          tokens: entry.tokens,
          primaryProviderID: entry.providerID,
          primaryTokens: entry.tokens,
        });
      } else {
        existing.tokens += entry.tokens;
        if (entry.tokens > existing.primaryTokens) {
          existing.primaryProviderID = entry.providerID;
          existing.primaryTokens = entry.tokens;
        }
      }
    }
  }

  const ranked = [...totals.entries()]
    .sort((left, right) => (right[1].tokens - left[1].tokens) || (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0))
    .slice(0, 2);

  const topModels: ActivityModelLegend[] = ranked.map(([modelID, entry], index) => ({
    key: index === 0 ? 'top1' : 'top2',
    providerID: entry.primaryProviderID,
    modelID,
    tokens: entry.tokens,
  }));

  return {
    hasBreakdown: ranked.length > 0,
    topModels,
  };
};

const buildDaySegments = (
  entries: ReadonlyMap<string, number>,
  totalTokens: number,
  topModels: readonly ActivityModelLegend[],
) => {
  const top1Id = topModels[0]?.modelID;
  const top2Id = topModels[1]?.modelID;
  const top1Tokens = top1Id === undefined ? 0 : (entries.get(top1Id) ?? 0);
  const top2Tokens = top2Id === undefined ? 0 : (entries.get(top2Id) ?? 0);
  const known = top1Tokens + top2Tokens;
  const otherTokens = Math.max(0, totalTokens - known);
  const segments: ActivityStackSegment[] = [];
  if (top1Tokens > 0) segments.push({ key: 'top1', tokens: top1Tokens });
  if (top2Tokens > 0) segments.push({ key: 'top2', tokens: top2Tokens });
  if (otherTokens > 0) segments.push({ key: 'other', tokens: otherTokens });
  return { segments, otherTokens };
};

export const buildActivitySeries = (stats: UsageStats): ActivitySeries => {
  if (stats.range.to <= stats.range.from) {
    return { bars: [], weekly: false, hasBreakdown: false, topModels: [], hasOther: false };
  }
  const { hasBreakdown, topModels } = collectTopModels(stats);
  const tokensByDay = new Map<string, number>();
  const modelsByDay = new Map<string, Map<string, number>>();
  for (const day of stats.activity) {
    tokensByDay.set(day.date, day.tokens);
    if (!hasBreakdown || day.models === undefined) continue;
    let map = modelsByDay.get(day.date);
    if (map === undefined) {
      map = new Map<string, number>();
      modelsByDay.set(day.date, map);
    }
    for (const entry of day.models) {
      if (entry.tokens <= 0) continue;
      map.set(entry.modelID, (map.get(entry.modelID) ?? 0) + entry.tokens);
    }
  }

  const start = new Date(stats.range.from);
  start.setHours(0, 0, 0, 0);
  const end = new Date(stats.range.to - 1);
  end.setHours(0, 0, 0, 0);
  const firstDay = calendarDay(start);
  const lastDay = calendarDay(end);
  if (lastDay < firstDay) {
    return { bars: [], weekly: false, hasBreakdown: false, topModels: [], hasOther: false };
  }

  const days: Array<{ date: string; tokens: number; models: Map<string, number> }> = [];
  const cursor = new Date(start);
  for (let day = firstDay; day <= lastDay; day += 1) {
    const key = localDayKey(cursor);
    days.push({
      date: key,
      tokens: tokensByDay.get(key) ?? 0,
      models: modelsByDay.get(key) ?? new Map<string, number>(),
    });
    cursor.setDate(cursor.getDate() + 1);
  }

  const toBar = (date: string, totalTokens: number, modelMap: Map<string, number>) => {
    if (!hasBreakdown) {
      const segments: ActivityStackSegment[] = totalTokens > 0 ? [{ key: 'top1', tokens: totalTokens }] : [];
      const bar: ActivityBar = { date, tokens: totalTokens, segments };
      return { bar, otherTokens: 0 };
    }
    const { segments, otherTokens } = buildDaySegments(modelMap, totalTokens, topModels);
    const bar: ActivityBar = { date, tokens: totalTokens, segments };
    return { bar, otherTokens };
  };

  let hasOther = false;
  if (days.length <= 92) {
    const bars = days.map((entry) => {
      const built = toBar(entry.date, entry.tokens, entry.models);
      if (built.otherTokens > 0) hasOther = true;
      return built.bar;
    });
    return { bars, weekly: false, hasBreakdown, topModels, hasOther };
  }

  const bars: ActivityBar[] = [];
  for (let index = 0; index < days.length; index += 7) {
    const week = days.slice(index, index + 7);
    const first = week[0];
    if (first === undefined) continue;
    const totalTokens = week.reduce((sum, entry) => sum + entry.tokens, 0);
    const mergedModels = new Map<string, number>();
    if (hasBreakdown) {
      for (const entry of week) {
        for (const [modelID, value] of entry.models) {
          mergedModels.set(modelID, (mergedModels.get(modelID) ?? 0) + value);
        }
      }
    }
    const built = toBar(first.date, totalTokens, mergedModels);
    if (built.otherTokens > 0) hasOther = true;
    bars.push(built.bar);
  }
  return { bars, weekly: true, hasBreakdown, topModels, hasOther };
};

export const groupModelsByModelID = (models: readonly UsageModel[]): GroupedUsageModel[] => {
  const groups = new Map<string, { modelID: string; primaryProviderID: string; primaryTokens: number; steps: number; tokens: UsageTokens; cost: number; children: UsageModel[] }>();
  for (const model of models) {
    const existing = groups.get(model.modelID);
    if (existing === undefined) {
      const tokens = emptyTokens();
      addTokens(tokens, model.tokens);
      groups.set(model.modelID, {
        modelID: model.modelID,
        primaryProviderID: model.providerID,
        primaryTokens: model.tokens.total,
        steps: model.steps,
        tokens,
        cost: model.cost,
        children: [model],
      });
    } else {
      addTokens(existing.tokens, model.tokens);
      existing.steps += model.steps;
      existing.cost += model.cost;
      existing.children.push(model);
      if (model.tokens.total > existing.primaryTokens) {
        existing.primaryProviderID = model.providerID;
        existing.primaryTokens = model.tokens.total;
      }
    }
  }
  return [...groups.values()].map((group) => ({
    key: group.modelID,
    modelID: group.modelID,
    primaryProviderID: group.primaryProviderID,
    steps: group.steps,
    tokens: group.tokens,
    cost: group.cost,
    children: group.children,
  }));
};

export const hasAnyCost = (stats: Pick<UsageStats, 'cost' | 'models'>): boolean =>
  stats.cost > 0 || stats.models.some((model) => model.cost > 0);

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
