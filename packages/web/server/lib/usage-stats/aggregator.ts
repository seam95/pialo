import type {
  UsageActivityDay,
  UsageActivityModelTokens,
  UsageModel,
  UsageStats,
  UsageStatsToolsMode,
  UsageTokens,
  UsageTools,
  UsageToolTotals,
  UsageToolUsage,
} from '@pialo/contracts';

import type { ExtractedSessionUsage, ToolEventRecord, UsageEventRecord } from './extract.js';

export type { ExtractedSessionUsage, ToolEventRecord, UsageEventRecord } from './extract.js';

export interface AggregateUsageOptions {
  from?: number | undefined;
  to: number;
  timezone: string;
  tools: UsageStatsToolsMode;
}

const emptyTokens = (): UsageTokens => ({
  input: 0,
  output: 0,
  reasoning: 0,
  reasoningReportedOutput: 0,
  cacheRead: 0,
  cacheWrite: 0,
  total: 0,
});

function addBaseUsage(tokens: UsageTokens, event: UsageEventRecord): void {
  tokens.input += event.input;
  tokens.output += event.output;
  tokens.cacheRead += event.cacheRead;
  tokens.cacheWrite += event.cacheWrite;
}

function reasoningReportingModels(
  records: readonly ExtractedSessionUsage[],
  from: number,
  to: number,
): ReadonlySet<string> {
  const reporting = new Set<string>();
  for (const record of records) {
    for (const event of record.usageEvents) {
      if (event.ts < from || event.ts >= to) continue;
      if (event.reasoning === undefined || event.reasoning <= 0) continue;
      const key = modelKey(event);
      if (key !== null) reporting.add(key);
    }
  }
  return reporting;
}

function finalizeTokens(tokens: UsageTokens): UsageTokens {
  return {
    ...tokens,
    total: tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite,
  };
}

function modelKey(event: UsageEventRecord): string | null {
  if (event.providerID === undefined || event.modelID === undefined) return null;
  return `${event.providerID}\u0000${event.modelID}\u0000${event.variant ?? ''}`;
}

interface ModelAccumulator {
  providerID: string;
  modelID: string;
  variant: string | null;
  steps: number;
  tokens: UsageTokens;
  cost: number;
  allOutput: number;
  reportsReasoning: boolean;
}

function accumulateModels(
  records: readonly ExtractedSessionUsage[],
  from: number,
  to: number,
): UsageModel[] {
  const models = new Map<string, ModelAccumulator>();
  for (const record of records) {
    for (const event of record.usageEvents) {
      if (event.ts < from || event.ts >= to) continue;
      const key = modelKey(event);
      if (key === null) continue;
      let model = models.get(key);
      if (model === undefined) {
        model = {
          providerID: event.providerID ?? 'unknown',
          modelID: event.modelID ?? 'unknown',
          variant: event.variant,
          steps: 0,
          tokens: emptyTokens(),
          cost: 0,
          allOutput: 0,
          reportsReasoning: false,
        };
        models.set(key, model);
      }
      if (event.kind === 'step') model.steps += 1;
      addBaseUsage(model.tokens, event);
      model.allOutput += event.output;
      if (event.reasoning !== undefined) {
        model.tokens.reasoning += event.reasoning;
        if (event.reasoning > 0) model.reportsReasoning = true;
      }
      model.cost += event.cost;
    }
  }
  return [...models.values()].map((model) => ({
    providerID: model.providerID,
    modelID: model.modelID,
    variant: model.variant,
    steps: model.steps,
    tokens: finalizeTokens({
      ...model.tokens,
      reasoningReportedOutput: model.reportsReasoning ? model.allOutput : 0,
    }),
    cost: model.cost,
  }));
}

function dayNumber(date: string): number {
  const [year, month, day] = date.split('-').map(Number);
  return Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1) / 86_400_000;
}

function longestStreak(activity: readonly UsageActivityDay[]): number {
  let best = 0;
  let current = 0;
  let previous: number | null = null;
  for (const day of activity) {
    const value = dayNumber(day.date);
    current = previous !== null && value === previous + 1 ? current + 1 : 1;
    best = Math.max(best, current);
    previous = value;
  }
  return best;
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] ?? null;
  const before = sorted[middle - 1];
  const after = sorted[middle];
  return before === undefined || after === undefined ? null : (before + after) / 2;
}

interface ToolAccumulator extends UsageToolTotals {
  durations: number[];
}

function accumulateTools(events: readonly ToolEventRecord[]): UsageTools {
  const byName = new Map<string, ToolAccumulator>();
  const totals: UsageToolTotals = { calls: 0, succeeded: 0, failed: 0, unfinished: 0 };
  for (const event of events) {
    totals.calls += 1;
    totals[event.status] += 1;
    const entry: ToolAccumulator = byName.get(event.name) ?? {
      calls: 0,
      succeeded: 0,
      failed: 0,
      unfinished: 0,
      durations: [],
    };
    byName.set(event.name, entry);
    entry.calls += 1;
    entry[event.status] += 1;
    if (event.durationMs !== null) entry.durations.push(event.durationMs);
  }
  const usage: UsageToolUsage[] = [...byName.entries()]
    .map(([name, entry]) => ({
      name,
      calls: entry.calls,
      succeeded: entry.succeeded,
      failed: entry.failed,
      unfinished: entry.unfinished,
      durationP50: median(entry.durations),
    }))
    .sort((left, right) => (right.calls - left.calls) || (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  return { mode: 'detail', totals, usage };
}

export function aggregateUsageStats(
  records: readonly ExtractedSessionUsage[],
  options: AggregateUsageOptions,
): UsageStats {
  const to = options.to;
  let from = options.from;
  if (from === undefined) {
    let earliest = Number.POSITIVE_INFINITY;
    const consider = (ts: number): void => {
      if (ts < to && ts < earliest) earliest = ts;
    };
    for (const record of records) {
      if (record.kind === 'session') {
        for (const ts of record.promptTimestamps) consider(ts);
      }
      for (const event of record.usageEvents) consider(event.ts);
      for (const event of record.toolEvents) consider(event.ts);
    }
    from = Number.isFinite(earliest) ? earliest : to;
  }

  const inWindow = (ts: number): boolean => ts >= from && ts < to;
  const reportingModels = reasoningReportingModels(records, from, to);
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: options.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const dayByHour = new Map<number, string>();
  const dayOf = (ts: number): string => {
    const hour = Math.floor(ts / 3_600_000);
    const cached = dayByHour.get(hour);
    if (cached !== undefined) return cached;
    const date = formatter.format(ts);
    dayByHour.set(hour, date);
    return date;
  };
  const stepsByDay = new Map<string, number>();
  const tokensByDay = new Map<string, number>();
  const modelsByDay = new Map<string, Map<string, UsageActivityModelTokens>>();
  const tokens = emptyTokens();
  const toolsEvents: ToolEventRecord[] = [];
  let sessions = 0;
  let subagents = 0;
  let prompts = 0;
  let steps = 0;
  let cost = 0;

  for (const record of records) {
    let recordPrompts = 0;
    if (record.kind === 'session') {
      for (const ts of record.promptTimestamps) {
        if (inWindow(ts)) recordPrompts += 1;
      }
      prompts += recordPrompts;
    }
    let recordEventCount = 0;
    for (const event of record.usageEvents) {
      if (!inWindow(event.ts)) continue;
      recordEventCount += 1;
      addBaseUsage(tokens, event);
      cost += event.cost;
      if (event.kind === 'step') {
        steps += 1;
        const date = dayOf(event.ts);
        const eventTokens = event.input + event.output + event.cacheRead + event.cacheWrite;
        stepsByDay.set(date, (stepsByDay.get(date) ?? 0) + 1);
        tokensByDay.set(date, (tokensByDay.get(date) ?? 0) + eventTokens);
        if (eventTokens > 0 && event.providerID !== undefined && event.modelID !== undefined) {
          let dayModels = modelsByDay.get(date);
          if (dayModels === undefined) {
            dayModels = new Map<string, UsageActivityModelTokens>();
            modelsByDay.set(date, dayModels);
          }
          const entryKey = `${event.providerID}\u0000${event.modelID}`;
          const existing = dayModels.get(entryKey);
          if (existing === undefined) {
            dayModels.set(entryKey, { providerID: event.providerID, modelID: event.modelID, tokens: eventTokens });
          } else {
            existing.tokens += eventTokens;
          }
        }
      }
      if (event.reasoning !== undefined) {
        tokens.reasoning += event.reasoning;
        const key = modelKey(event);
        if (key === null ? event.reasoning > 0 : reportingModels.has(key)) {
          tokens.reasoningReportedOutput += event.output;
        }
      }
    }
    if (options.tools === 'detail') {
      for (const event of record.toolEvents) {
        if (inWindow(event.ts)) toolsEvents.push(event);
      }
    }
    const active = record.kind === 'session'
      ? recordPrompts > 0 || recordEventCount > 0
      : recordEventCount > 0;
    if (active) {
      if (record.kind === 'session') sessions += 1;
      else subagents += 1;
    }
  }

  const activity: UsageActivityDay[] = [...stepsByDay.entries()]
    .map(([date, daySteps]) => {
      const dayModels = modelsByDay.get(date);
      const models = dayModels === undefined
        ? undefined
        : [...dayModels.values()].sort((left, right) => right.tokens - left.tokens);
      const entry: UsageActivityDay = {
        date,
        steps: daySteps,
        tokens: tokensByDay.get(date) ?? 0,
      };
      if (models !== undefined && models.length > 0) entry.models = models;
      return entry;
    })
    .sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0));
  return {
    range: { from, to },
    sessions,
    subagents,
    prompts,
    steps,
    tokens: finalizeTokens(tokens),
    cost,
    tools: options.tools === 'detail' ? accumulateTools(toolsEvents) : { mode: 'none' },
    activeDays: activity.length,
    streak: longestStreak(activity),
    activity,
    models: accumulateModels(records, from, to),
  };
}
