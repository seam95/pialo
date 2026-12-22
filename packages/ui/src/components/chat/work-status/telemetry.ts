import type { AssistantMessage, Message, Part } from '@/lib/pi/model';
import { isConversationRole } from '@/lib/pi/model';
import { computeCacheHitRate } from '@/stores/utils/tokenUtils';

type SessionMessageRecord = {
  info: Message;
  parts: readonly Part[];
};

type CompletedStepStats = {
  toolDurationMs: number | null;
  toolDurationMinMs: number | null;
  toolDurationMaxMs: number | null;
  adjustedLlmDurationMs: number | null;
  generationDurationMs: number | null;
  ttftMs: number | null;
  firstOutputMs: number | null;
  toolCallsCount: number;
  inputTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  generatedTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  cost: number | null;
};

export type CompletedTurnStats = {
  lastAssistantMessageId: string;
  previousTurn: boolean;
  stepsCount: number;
  toolCallsCount: number;
  elapsedDurationMs: number | null;
  totalLlmDurationMs: number | null;
  totalGenerationDurationMs: number | null;
  totalToolDurationMs: number | null;
  totalToolDurationMinMs: number | null;
  totalToolDurationMaxMs: number | null;
  avgTtftMs: number | null;
  avgFirstOutputMs: number | null;
  firstOutputSampleCount: number;
  turnTtftMs: number | null;
  tokensPerSecond: number | null;
  responseTokensPerSecond: number | null;
  generationTokensPerSecond: number | null;
  inputTokens: number | null;
  requestInputTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  totalGeneratedTokens: number | null;
  effectiveGeneratedTokens: number | null;
  cacheHitPercent: number | null;
  cost: number | null;
};

export function mergeTimeIntervals(intervals: readonly (readonly [number, number])[]): Array<[number, number]> {
  if (intervals.length === 0) return [];

  const valid: Array<[number, number]> = [];
  for (const [start, end] of intervals) {
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
      valid.push([start, end]);
    }
  }

  valid.sort((a, b) => a[0] - b[0]);
  if (valid.length === 0) return [];

  const merged: Array<[number, number]> = [valid[0]];

  for (let i = 1; i < valid.length; i += 1) {
    const current = valid[i];
    const last = merged[merged.length - 1];

    if (current[0] <= last[1]) {
      last[1] = Math.max(last[1], current[1]);
    } else {
      merged.push(current);
    }
  }

  return merged;
}

export function sumIntervalsDuration(intervals: readonly (readonly [number, number])[]): number {
  return intervals.reduce((sum, [start, end]) => sum + (end - start), 0);
}

export const formatTelemetryDuration = (ms: number): string => {
  if (!Number.isFinite(ms) || ms <= 0) {
    return '0.0s';
  }
  if (ms < 50) {
    return '<0.1s';
  }
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) {
    return `${(ms / 1000).toFixed(1)}s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${seconds}s`;
};

export const formatCompactElapsed = (ms: number): string => {
  if (!Number.isFinite(ms) || ms <= 0) {
    return '0s';
  }
  const totalSeconds = Math.floor(ms / 1000);
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  if (totalSeconds < 3600) {
    return `${Math.floor(totalSeconds / 60)}m ${totalSeconds % 60}s`;
  }
  return `${Math.floor(totalSeconds / 3600)}h ${Math.floor((totalSeconds % 3600) / 60)}m`;
};

export const formatTelemetryTokens = (tokens: number): string => {
  if (!Number.isFinite(tokens) || tokens <= 0) {
    return '0';
  }
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    return `${(tokens / 1_000).toFixed(1)}K`;
  }
  return String(Math.round(tokens));
};

export const formatThroughputRate = (tps: number): string => {
  return `~${Math.round(tps)} tok/s`;
};

const nonnegative = (value: number | null | undefined): number | null =>
  value !== undefined && value !== null && Number.isFinite(value) && value >= 0 ? value : null;

const add = (left: number | null, right: number | null): number | null =>
  left === null || right === null ? null : nonnegative(left + right);

const MAX_PLAUSIBLE_TOKENS_PER_SECOND = 5_000;

const tokenRate = (tokens: number, durationMs: number): number | null => {
  if (durationMs <= 0) return null;
  const rate = nonnegative(tokens / (durationMs / 1000));
  return rate !== null && rate <= MAX_PLAUSIBLE_TOKENS_PER_SECOND ? rate : null;
};

function calculateResponseTokenRate(record: SessionMessageRecord): number | null {
  const { info, parts } = record;
  if (info.role !== 'assistant' || info.error || parts.some((part) => part.type === 'tool')) return null;
  const output = nonnegative(info.tokens?.output);
  const { created, completed } = info.time;
  if (output === null || completed === undefined || nonnegative(created) === null || nonnegative(completed) === null) return null;

  // external: #5465 Reloaded the host text uses step creation stamps, so response speed requires observed text timing.
  const intervals: Array<[number, number]> = [];
  for (const part of parts) {
    if (part.type !== 'text') continue;
    if (!part.text) continue;
    const start = part.time?.start;
    const end = part.time?.end;
    if (start === undefined || end === undefined || !Number.isFinite(start) || !Number.isFinite(end)
      || start <= created || end > completed || end <= start) return null;
    intervals.push([start, end]);
  }
  return tokenRate(output, sumIntervalsDuration(mergeTimeIntervals(intervals)));
}

const stepUsageOf = (info: AssistantMessage) => {
  const inputTokens = nonnegative(info.tokens?.input);
  const outputTokens = nonnegative(info.tokens?.output);
  const hasReasoningField = info.tokens !== undefined && Object.prototype.hasOwnProperty.call(info.tokens, 'reasoning') && info.tokens.reasoning !== undefined;
  const reasoningTokens = nonnegative(info.tokens?.reasoning);
  const generatedTokens = outputTokens !== null
    && (!hasReasoningField || (reasoningTokens !== null && reasoningTokens <= outputTokens))
    ? outputTokens
    : null;
  const cacheReadTokens = nonnegative(info.tokens?.cache?.read);
  const cacheWriteTokens = nonnegative(info.tokens?.cache?.write);
  const cost = nonnegative(info.cost);
  return {
    inputTokens,
    outputTokens,
    reasoningTokens,
    generatedTokens,
    cacheReadTokens,
    cacheWriteTokens,
    cost,
  };
};

const MAX_STEP_TOKENS_PER_SECOND = 3_000;

function calculateCompletedStepStats(
  record: SessionMessageRecord,
  nextStepStart: number,
  partsAvailable = true,
): CompletedStepStats | null {
  const { info, parts } = record;
  if (info.role !== 'assistant') return null;

  const { created, responseCompleted } = info.time;
  const completed = responseCompleted ?? info.time.completed;

  if (completed === undefined) return null;

  const validWindow = nonnegative(created) !== null && nonnegative(completed) !== null && completed >= created;
  const totalDurationMs = validWindow ? nonnegative(completed - created) : null;

  const rawToolIntervals: Array<[number, number]> = [];
  const toolWindowEnd = responseCompleted === undefined ? completed : nextStepStart;
  const tools = new Map<string, Extract<Part, { type: 'tool' }>>();
  if (partsAvailable) {
    for (const part of parts) {
      if (part.type !== 'tool') continue;
      const key = part.callID || part.id;
      const existing = tools.get(key);
      const terminal = part.state.status === 'completed' || part.state.status === 'error';
      const existingTerminal = existing !== undefined && (existing.state.status === 'completed' || existing.state.status === 'error');
      if (!existing || (!existingTerminal && terminal)) tools.set(key, part);
    }
  }
  const toolCallsCount = tools.size;
  let validTools = validWindow && partsAvailable;
  let hasIntervalTools = false;
  let hasMeasuredTools = false;
  const measuredDurations: number[] = [];
  for (const part of tools.values()) {
    if (part.state.status !== 'completed' && part.state.status !== 'error') {
      validTools = false;
      continue;
    }
    if (part.reportedDurationMs !== undefined) {
      hasMeasuredTools = true;
      const measured = nonnegative(part.reportedDurationMs);
      if (measured === null) {
        validTools = false;
        continue;
      }
      measuredDurations.push(measured);
      continue;
    }
    hasIntervalTools = true;
    const start = part.state.time?.start;
    const end = part.state.time?.end;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < created || end > toolWindowEnd || end < start) {
      validTools = false;
      continue;
    }
    rawToolIntervals.push([start, end]);
  }

  let toolDurationMinMs: number | null = null;
  let toolDurationMaxMs: number | null = null;
  if (validTools && !(hasIntervalTools && hasMeasuredTools)) {
    if (hasMeasuredTools) {
      let max = 0;
      let sum = 0;
      for (const duration of measuredDurations) {
        max = Math.max(max, duration);
        sum += duration;
      }
      toolDurationMinMs = nonnegative(max);
      toolDurationMaxMs = nonnegative(sum);
    } else {
      const exact = nonnegative(sumIntervalsDuration(mergeTimeIntervals(rawToolIntervals)));
      toolDurationMinMs = exact;
      toolDurationMaxMs = exact;
    }
  }
  const toolDurationMs = toolDurationMinMs;
  const toolDurationExact = validTools && !hasMeasuredTools;
  const adjustedLlmDurationMs = responseCompleted !== undefined ? totalDurationMs
    : totalDurationMs !== null && toolDurationMs !== null && toolDurationExact ? nonnegative(totalDurationMs - toolDurationMs) : null;

  let ttftMs: number | null = null;
  for (const part of parts) {
    if (part.type === 'text' || part.type === 'reasoning') {
      const partStart = part.time?.start;
      if (validWindow && partStart !== undefined && Number.isFinite(partStart) && partStart > created && partStart <= completed) {
        const delta = partStart - created;
        ttftMs = ttftMs === null ? delta : Math.min(ttftMs, delta);
      }
    }
  }

  const firstToken = info.time.firstToken;
  const hostFirstOutputMs = validWindow && firstToken !== undefined && Number.isFinite(firstToken)
    && firstToken >= created && firstToken <= completed
    ? firstToken - created
    : null;
  const firstOutputMs = hostFirstOutputMs ?? ttftMs;

  const usage = stepUsageOf(info);
  let reasoningTextLength: number | null = partsAvailable ? 0 : null;
  if (reasoningTextLength !== null) {
    for (const part of parts) {
      if (part.type === 'reasoning') reasoningTextLength += part.text.length;
    }
  }
  const hiddenReasoning = reasoningTextLength !== null
    && usage.reasoningTokens !== null
    && usage.reasoningTokens > reasoningTextLength;
  const reasoningWindowUnknown = !partsAvailable && (usage.reasoningTokens ?? 0) > 0;
  let generationDurationMs: number | null = null;
  if (!reasoningWindowUnknown && adjustedLlmDurationMs !== null) {
    const candidate = firstOutputMs !== null && firstOutputMs <= adjustedLlmDurationMs
      ? adjustedLlmDurationMs - firstOutputMs
      : null;
    const burst = candidate !== null
      && usage.outputTokens !== null
      && usage.outputTokens * 1000 > MAX_STEP_TOKENS_PER_SECOND * candidate;
    generationDurationMs = candidate !== null
      && candidate > 0
      && !hiddenReasoning
      && !burst
      ? candidate
      : adjustedLlmDurationMs;
  }

  return {
    toolDurationMs,
    toolDurationMinMs,
    toolDurationMaxMs,
    adjustedLlmDurationMs,
    generationDurationMs,
    ttftMs,
    firstOutputMs,
    toolCallsCount,
    ...usage,
  };
}

const lastConversationIndex = (records: readonly SessionMessageRecord[], end: number): number => {
  for (let i = end - 1; i >= 0; i -= 1) {
    if (isConversationRole(records[i].info.role)) return i;
  }
  return -1;
};

export function getLatestCompletedTurnStats(
  records: readonly SessionMessageRecord[] | null | undefined,
): CompletedTurnStats | null {
  if (!records || records.length === 0) return null;

  const newestIdx = lastConversationIndex(records, records.length);
  if (newestIdx < 0) return null;
  if (records[newestIdx].info.role === 'user') {
    const previousIdx = lastConversationIndex(records, newestIdx);
    return previousIdx < 0 ? null : calculateTurnStats(records, previousIdx, true);
  }
  return calculateTurnStats(records, newestIdx, false);
}

export type RunningTurnTelemetry = {
  activeStepStartMs: number | null;
  activeStepFirstTokenMs: number | null;
  completed: CompletedStepsSummary | null;
};

export function getRunningTurnTelemetry(
  messages: readonly Message[] | null | undefined,
  partsOf: (id: string) => readonly Part[] | undefined,
): RunningTurnTelemetry | null {
  if (!messages || messages.length === 0) return null;

  let turnStart = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'user') {
      turnStart = i + 1;
      break;
    }
  }
  if (turnStart < 0) return null;

  const assistantIndexes: number[] = [];
  for (let i = turnStart; i < messages.length; i += 1) {
    if (messages[i].role === 'assistant') assistantIndexes.push(i);
  }

  let activeStepStartMs: number | null = null;
  let activeStepFirstTokenMs: number | null = null;
  const completed: CompletedStepStats[] = [];

  for (let position = 0; position < assistantIndexes.length; position += 1) {
    const info = messages[assistantIndexes[position]];
    if (info.role !== 'assistant') continue;
    const responseEnd = info.time.responseCompleted ?? info.time.completed;
    if (position === assistantIndexes.length - 1 && responseEnd === undefined) {
      activeStepStartMs = nonnegative(info.time.created);
      activeStepFirstTokenMs = nonnegative(info.time.firstToken);
      continue;
    }
    if (responseEnd === undefined) continue;
    const nextMessage = position + 1 < assistantIndexes.length ? messages[assistantIndexes[position + 1]] : undefined;
    const nextCreated = nextMessage?.role === 'assistant' && Number.isFinite(nextMessage.time.created)
      ? nextMessage.time.created
      : responseEnd;
    const parts = partsOf(info.id);
    const stepStats = calculateCompletedStepStats({ info, parts: parts ?? [] }, nextCreated, parts !== undefined);
    if (stepStats) completed.push(stepStats);
  }

  return {
    activeStepStartMs,
    activeStepFirstTokenMs,
    completed: completed.length > 0 ? summarizeCompletedSteps(completed) : null,
  };
}

const sameCompletedSummary = (left: CompletedStepsSummary | null, right: CompletedStepsSummary | null): boolean => {
  if (left === right) return true;
  if (left === null || right === null) return false;
  return left.stepsCount === right.stepsCount
    && left.toolCallsCount === right.toolCallsCount
    && left.totalLlmDurationMs === right.totalLlmDurationMs
    && left.totalGenerationDurationMs === right.totalGenerationDurationMs
    && left.totalToolDurationMs === right.totalToolDurationMs
    && left.totalToolDurationMinMs === right.totalToolDurationMinMs
    && left.totalToolDurationMaxMs === right.totalToolDurationMaxMs
    && left.avgTtftMs === right.avgTtftMs
    && left.avgFirstOutputMs === right.avgFirstOutputMs
    && left.firstOutputSampleCount === right.firstOutputSampleCount
    && left.turnTtftMs === right.turnTtftMs
    && left.tokensPerSecond === right.tokensPerSecond
    && left.generationTokensPerSecond === right.generationTokensPerSecond
    && left.inputTokens === right.inputTokens
    && left.requestInputTokens === right.requestInputTokens
    && left.outputTokens === right.outputTokens
    && left.reasoningTokens === right.reasoningTokens
    && left.totalGeneratedTokens === right.totalGeneratedTokens
    && left.effectiveGeneratedTokens === right.effectiveGeneratedTokens
    && left.cacheHitPercent === right.cacheHitPercent
    && left.cost === right.cost;
};

export function isSameRunningTurnTelemetry(
  left: RunningTurnTelemetry | null,
  right: RunningTurnTelemetry | null,
): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  return left.activeStepStartMs === right.activeStepStartMs
    && left.activeStepFirstTokenMs === right.activeStepFirstTokenMs
    && sameCompletedSummary(left.completed, right.completed);
}

export type LoadedTurnsTimingSummary = {
  turns: number;
  steps: number;
  toolCalls: number;
  generatedTokens: number | null;
  llmDurationMs: number | null;
  toolDurationMs: number | null;
  elapsedDurationMs: number | null;
  avgTtftMs: number | null;
  avgFirstOutputMs: number | null;
  generationTokensPerSecond: number | null;
};

export function computeLoadedTurnsTimingSummary(
  records: readonly SessionMessageRecord[] | null | undefined,
): LoadedTurnsTimingSummary {
  const empty: LoadedTurnsTimingSummary = {
    turns: 0,
    steps: 0,
    toolCalls: 0,
    generatedTokens: null,
    llmDurationMs: null,
    toolDurationMs: null,
    elapsedDurationMs: null,
    avgTtftMs: null,
    avgFirstOutputMs: null,
    generationTokensPerSecond: null,
  };
  if (!records || records.length === 0) return empty;

  const turns: CompletedTurnStats[] = [];
  for (let start = 0; start < records.length; start += 1) {
    if (records[start].info.role !== 'user') continue;
    let end = records.length;
    for (let next = start + 1; next < records.length; next += 1) {
      if (records[next].info.role === 'user') {
        end = next;
        break;
      }
    }
    let lastAssistant = -1;
    for (let index = end - 1; index > start; index -= 1) {
      if (records[index].info.role === 'assistant') {
        lastAssistant = index;
        break;
      }
    }
    if (lastAssistant < 0) continue;
    const stats = calculateTurnStats(records, lastAssistant, false);
    if (stats) turns.push(stats);
  }
  if (turns.length === 0) return empty;

  let steps = 0;
  let toolCalls = 0;
  let generatedTokens: number | null = 0;
  let llmDurationMs: number | null = 0;
  let toolDurationMs: number | null = 0;
  let elapsedDurationMs: number | null = 0;
  let ttftSum = 0;
  let ttftCount = 0;
  let firstOutputSum = 0;
  let firstOutputCount = 0;
  for (const turn of turns) {
    steps += turn.stepsCount;
    toolCalls += turn.toolCallsCount;
    generatedTokens = add(generatedTokens, turn.totalGeneratedTokens);
    llmDurationMs = add(llmDurationMs, turn.totalLlmDurationMs);
    toolDurationMs = add(toolDurationMs, turn.totalToolDurationMs);
    elapsedDurationMs = add(elapsedDurationMs, turn.elapsedDurationMs);
    if (turn.avgTtftMs !== null) {
      ttftSum += turn.avgTtftMs;
      ttftCount += 1;
    }
    if (turn.avgFirstOutputMs !== null) {
      firstOutputSum += turn.avgFirstOutputMs;
      firstOutputCount += 1;
    }
  }

  return {
    turns: turns.length,
    steps,
    toolCalls,
    generatedTokens,
    llmDurationMs,
    toolDurationMs,
    elapsedDurationMs,
    avgTtftMs: ttftCount > 0 ? ttftSum / ttftCount : null,
    avgFirstOutputMs: firstOutputCount > 0 ? firstOutputSum / firstOutputCount : null,
    generationTokensPerSecond: generatedTokens !== null && llmDurationMs !== null
      ? tokenRate(generatedTokens, llmDurationMs)
      : null,
  };
}

function calculateTurnStats(
  records: readonly SessionMessageRecord[],
  lastCompletedAssistantIdx: number,
  previousTurn: boolean,
): CompletedTurnStats | null {
  const lastAssistantInfo = records[lastCompletedAssistantIdx].info;
  if (lastAssistantInfo.role !== 'assistant' || lastAssistantInfo.time.completed === undefined) return null;
  let turnStartIdx = -1;
  for (let i = lastCompletedAssistantIdx - 1; i >= 0; i -= 1) {
    const record = records[i];
    if (record.info.role === 'user') {
      turnStartIdx = i + 1;
      break;
    }
  }

  if (turnStartIdx === -1) return null;

  const turnStartMs = nonnegative(records[turnStartIdx - 1].info.time.created);
  const turnEndMs = nonnegative(lastAssistantInfo.time.completed);
  const elapsedDurationMs =
    turnStartMs !== null && turnEndMs !== null && turnEndMs >= turnStartMs
      ? turnEndMs - turnStartMs
      : null;

  const stepStatsList: CompletedStepStats[] = [];
  let nextStepStart = lastAssistantInfo.time.completed;
  for (let i = lastCompletedAssistantIdx; i >= turnStartIdx; i -= 1) {
    const record = records[i];
    if (record.info.role === 'assistant') {
      const stepStats = calculateCompletedStepStats(record, nextStepStart);
      if (!stepStats) return null;
      stepStatsList.push(stepStats);
      nextStepStart = record.info.time.created;
    }
  }

  if (stepStatsList.length === 0) return null;
  stepStatsList.reverse();

  const summary = summarizeCompletedSteps(stepStatsList);
  return {
    lastAssistantMessageId: records[lastCompletedAssistantIdx].info.id,
    previousTurn,
    elapsedDurationMs,
    responseTokensPerSecond: calculateResponseTokenRate(records[lastCompletedAssistantIdx]),
    ...summary,
  };
}

export type CompletedStepsSummary = Pick<CompletedTurnStats,
  | 'stepsCount'
  | 'toolCallsCount'
  | 'totalLlmDurationMs'
  | 'totalGenerationDurationMs'
  | 'totalToolDurationMs'
  | 'totalToolDurationMinMs'
  | 'totalToolDurationMaxMs'
  | 'avgTtftMs'
  | 'avgFirstOutputMs'
  | 'firstOutputSampleCount'
  | 'turnTtftMs'
  | 'tokensPerSecond'
  | 'generationTokensPerSecond'
  | 'inputTokens'
  | 'requestInputTokens'
  | 'outputTokens'
  | 'reasoningTokens'
  | 'totalGeneratedTokens'
  | 'effectiveGeneratedTokens'
  | 'cacheHitPercent'
  | 'cost'>;

function summarizeCompletedSteps(stepStatsList: readonly CompletedStepStats[]): CompletedStepsSummary {
  let totalLlmDurationMs: number | null = 0;
  let totalGenerationDurationMs: number | null = 0;
  let totalToolDurationMs: number | null = 0;
  let totalToolDurationMinMs: number | null = 0;
  let totalToolDurationMaxMs: number | null = 0;
  let toolCallsCount = 0;
  let totalInputTokens: number | null = 0;
  let totalOutputTokens: number | null = 0;
  let totalReasoningTokens: number | null = 0;
  let totalGeneratedTokens: number | null = 0;
  let totalCacheReadTokens: number | null = 0;
  let totalCacheWriteTokens: number | null = 0;
  let totalCost: number | null = 0;
  let totalTtft: number | null = 0;
  let totalFirstOutput = 0;
  let firstOutputSampleCount = 0;

  for (const step of stepStatsList) {
    if (step.firstOutputMs !== null) {
      totalFirstOutput += step.firstOutputMs;
      firstOutputSampleCount += 1;
    }
    toolCallsCount += step.toolCallsCount;
    totalLlmDurationMs = add(totalLlmDurationMs, step.adjustedLlmDurationMs);
    totalGenerationDurationMs = add(totalGenerationDurationMs, step.generationDurationMs);
    totalToolDurationMs = add(totalToolDurationMs, step.toolDurationMinMs);
    totalToolDurationMinMs = add(totalToolDurationMinMs, step.toolDurationMinMs);
    totalToolDurationMaxMs = add(totalToolDurationMaxMs, step.toolDurationMaxMs);
    totalInputTokens = add(totalInputTokens, step.inputTokens);
    totalOutputTokens = add(totalOutputTokens, step.outputTokens);
    totalReasoningTokens = add(totalReasoningTokens, step.reasoningTokens);
    totalGeneratedTokens = add(totalGeneratedTokens, step.generatedTokens);
    totalCacheReadTokens = add(totalCacheReadTokens, step.cacheReadTokens);
    totalCacheWriteTokens = add(totalCacheWriteTokens, step.cacheWriteTokens);
    totalCost = add(totalCost, step.cost);
    totalTtft = add(totalTtft, step.ttftMs);
  }

  const avgTtftMs = totalTtft === null ? null : totalTtft / stepStatsList.length;
  const avgFirstOutputMs = firstOutputSampleCount > 0 ? totalFirstOutput / firstOutputSampleCount : null;
  const turnTtftMs = avgFirstOutputMs;

  const requestInputTokens = totalInputTokens !== null && totalCacheReadTokens !== null && totalCacheWriteTokens !== null
    ? nonnegative(totalInputTokens + totalCacheReadTokens + totalCacheWriteTokens)
    : null;
  const tokensPerSecond = totalGeneratedTokens !== null && totalLlmDurationMs !== null
    ? tokenRate(totalGeneratedTokens, totalLlmDurationMs)
    : null;
  const generationTokensPerSecond = totalGeneratedTokens !== null && totalGenerationDurationMs !== null
    ? tokenRate(totalGeneratedTokens, totalGenerationDurationMs)
    : null;

  const cacheHit = totalInputTokens !== null && totalCacheReadTokens !== null && totalCacheWriteTokens !== null ? computeCacheHitRate({
    input: totalInputTokens,
    cache: { read: totalCacheReadTokens, write: totalCacheWriteTokens },
  }) : null;

  return {
    stepsCount: stepStatsList.length,
    toolCallsCount,
    totalLlmDurationMs,
    totalGenerationDurationMs,
    totalToolDurationMs,
    totalToolDurationMinMs,
    totalToolDurationMaxMs,
    avgTtftMs,
    avgFirstOutputMs,
    firstOutputSampleCount,
    turnTtftMs,
    tokensPerSecond,
    generationTokensPerSecond,
    inputTokens: totalInputTokens,
    requestInputTokens,
    outputTokens: totalOutputTokens,
    reasoningTokens: totalReasoningTokens,
    totalGeneratedTokens,
    effectiveGeneratedTokens: totalGeneratedTokens,
    cacheHitPercent: cacheHit?.hasInput ? cacheHit.percent : null,
    cost: totalCost,
  };
}
