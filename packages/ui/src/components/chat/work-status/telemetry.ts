import type { AssistantMessage, Message, Part } from '@/lib/pi/model';
import { isConversationRole } from '@/lib/pi/model';
import { computeCacheHitRate } from '@/stores/utils/tokenUtils';

type SessionMessageRecord = {
  info: Message;
  parts: Part[];
};

type CompletedStepStats = {
  toolDurationMs: number | null;
  adjustedLlmDurationMs: number | null;
  ttftMs: number | null;
  firstOutputMs: number | null;
  toolCallsCount: number;
  inputTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  effectiveGeneratedTokens: number | null;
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
  totalToolDurationMs: number | null;
  avgTtftMs: number | null;
  avgFirstOutputMs: number | null;
  turnTtftMs: number | null;
  tokensPerSecond: number | null;
  responseTokensPerSecond: number | null;
  generationTokensPerSecond: number | null;
  inputTokens: number | null;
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
  if (ms < 60_000) {
    return `${(ms / 1000).toFixed(1)}s`;
  }
  const totalSeconds = Math.round(ms / 1000);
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

const nonnegative = (value: number | undefined): number | null =>
  value !== undefined && Number.isFinite(value) && value >= 0 ? value : null;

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
  const effectiveGeneratedTokens = outputTokens !== null && (!hasReasoningField || reasoningTokens !== null)
    ? outputTokens + (reasoningTokens ?? 0)
    : null;
  const cacheReadTokens = nonnegative(info.tokens?.cache?.read);
  const cacheWriteTokens = nonnegative(info.tokens?.cache?.write);
  const cost = nonnegative(info.cost);
  return {
    inputTokens,
    outputTokens,
    reasoningTokens,
    effectiveGeneratedTokens,
    cacheReadTokens,
    cacheWriteTokens,
    cost,
  };
};

function calculateCompletedStepStats(record: SessionMessageRecord, nextStepStart: number): CompletedStepStats | null {
  const { info, parts } = record;
  if (info.role !== 'assistant') return null;

  const { created, responseCompleted } = info.time;
  const completed = responseCompleted ?? info.time.completed;

  if (completed === undefined) return null;

  const validWindow = nonnegative(created) !== null && nonnegative(completed) !== null && completed >= created;
  const totalDurationMs = validWindow ? nonnegative(completed - created) : null;

  const rawToolIntervals: Array<[number, number]> = [];
  const toolWindowEnd = responseCompleted === undefined ? completed : nextStepStart;
  let validTools = validWindow;
  let toolCallsCount = 0;
  for (const part of parts) {
    if (part.type !== 'tool') continue;
    toolCallsCount += 1;
    if (part.state.status !== 'completed' && part.state.status !== 'error') {
      validTools = false;
      continue;
    }
    const start = part.state.time?.start;
    const end = part.state.time?.end;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < created || end > toolWindowEnd || end < start) {
      validTools = false;
      continue;
    }
    rawToolIntervals.push([start, end]);
  }

  const toolDurationMs = validTools ? nonnegative(sumIntervalsDuration(mergeTimeIntervals(rawToolIntervals))) : null;
  const adjustedLlmDurationMs = responseCompleted !== undefined ? totalDurationMs
    : totalDurationMs !== null && toolDurationMs !== null ? nonnegative(totalDurationMs - toolDurationMs) : null;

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
  const firstOutputMs = validWindow && firstToken !== undefined && Number.isFinite(firstToken)
    && firstToken >= created && firstToken <= completed
    ? firstToken - created
    : null;

  return {
    toolDurationMs,
    adjustedLlmDurationMs,
    ttftMs,
    firstOutputMs,
    toolCallsCount,
    ...stepUsageOf(info),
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
    const created = nonnegative(info.time.created);
    if (created === null || responseEnd === undefined || responseEnd < created) continue;
    const firstToken = nonnegative(info.time.firstToken);
    const firstOutputMs = firstToken !== null && firstToken >= created && firstToken <= responseEnd
      ? firstToken - created
      : null;
    completed.push({
      toolDurationMs: null,
      adjustedLlmDurationMs: responseEnd - created,
      ttftMs: null,
      firstOutputMs,
      toolCallsCount: 0,
      ...stepUsageOf(info),
    });
  }

  return {
    activeStepStartMs,
    activeStepFirstTokenMs,
    completed: completed.length > 0 ? summarizeCompletedSteps(completed) : null,
  };
}

export function isSameRunningTurnTelemetry(
  left: RunningTurnTelemetry | null,
  right: RunningTurnTelemetry | null,
): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  return left.activeStepStartMs === right.activeStepStartMs
    && left.activeStepFirstTokenMs === right.activeStepFirstTokenMs
    && (left.completed === right.completed
      || (left.completed !== null
        && right.completed !== null
        && left.completed.stepsCount === right.completed.stepsCount
        && left.completed.turnTtftMs === right.completed.turnTtftMs
        && left.completed.generationTokensPerSecond === right.completed.generationTokensPerSecond));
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

type CompletedStepsSummary = Pick<CompletedTurnStats,
  | 'stepsCount'
  | 'toolCallsCount'
  | 'totalLlmDurationMs'
  | 'totalToolDurationMs'
  | 'avgTtftMs'
  | 'avgFirstOutputMs'
  | 'turnTtftMs'
  | 'tokensPerSecond'
  | 'generationTokensPerSecond'
  | 'inputTokens'
  | 'outputTokens'
  | 'reasoningTokens'
  | 'totalGeneratedTokens'
  | 'effectiveGeneratedTokens'
  | 'cacheHitPercent'
  | 'cost'>;

function summarizeCompletedSteps(stepStatsList: readonly CompletedStepStats[]): CompletedStepsSummary {
  let totalLlmDurationMs: number | null = 0;
  let totalDecodeDurationMs: number | null = 0;
  let totalToolDurationMs: number | null = 0;
  let toolCallsCount = 0;
  let totalInputTokens: number | null = 0;
  let totalOutputTokens: number | null = 0;
  let totalReasoningTokens: number | null = 0;
  let totalEffectiveGeneratedTokens: number | null = 0;
  let totalCacheReadTokens: number | null = 0;
  let totalCacheWriteTokens: number | null = 0;
  let totalCost: number | null = 0;
  let totalTtft: number | null = 0;
  let totalFirstOutput: number | null = 0;
  let turnTtftSum = 0;
  let turnTtftCount = 0;

  for (const step of stepStatsList) {
    const stepTtft = step.firstOutputMs ?? step.ttftMs;
    if (stepTtft !== null) {
      turnTtftSum += stepTtft;
      turnTtftCount += 1;
    }
    const stepDecodeMs = step.adjustedLlmDurationMs !== null && stepTtft !== null && step.adjustedLlmDurationMs >= stepTtft
      ? step.adjustedLlmDurationMs - stepTtft
      : null;
    totalDecodeDurationMs = add(totalDecodeDurationMs, stepDecodeMs);
    toolCallsCount += step.toolCallsCount;
    totalFirstOutput = add(totalFirstOutput, step.firstOutputMs);
    totalLlmDurationMs = add(totalLlmDurationMs, step.adjustedLlmDurationMs);
    totalToolDurationMs = add(totalToolDurationMs, step.toolDurationMs);
    totalInputTokens = add(totalInputTokens, step.inputTokens);
    totalOutputTokens = add(totalOutputTokens, step.outputTokens);
    totalReasoningTokens = add(totalReasoningTokens, step.reasoningTokens);
    totalEffectiveGeneratedTokens = add(totalEffectiveGeneratedTokens, step.effectiveGeneratedTokens);
    totalCacheReadTokens = add(totalCacheReadTokens, step.cacheReadTokens);
    totalCacheWriteTokens = add(totalCacheWriteTokens, step.cacheWriteTokens);
    totalCost = add(totalCost, step.cost);
    totalTtft = add(totalTtft, step.ttftMs);
  }

  const avgTtftMs = totalTtft === null ? null : totalTtft / stepStatsList.length;
  const avgFirstOutputMs = totalFirstOutput === null ? null : totalFirstOutput / stepStatsList.length;
  const turnTtftMs = turnTtftCount > 0 ? turnTtftSum / turnTtftCount : null;

  const totalGeneratedTokens = add(totalOutputTokens, totalReasoningTokens);
  const tokensPerSecond = totalGeneratedTokens !== null && totalLlmDurationMs !== null
    ? tokenRate(totalGeneratedTokens, totalLlmDurationMs)
    : null;
  const decodeTokensPerSecond = totalEffectiveGeneratedTokens !== null && totalDecodeDurationMs !== null
    ? tokenRate(totalEffectiveGeneratedTokens, totalDecodeDurationMs)
    : null;
  const wholeTurnEffectiveRate = totalEffectiveGeneratedTokens !== null && totalLlmDurationMs !== null
    ? tokenRate(totalEffectiveGeneratedTokens, totalLlmDurationMs)
    : null;
  const generationTokensPerSecond = decodeTokensPerSecond ?? wholeTurnEffectiveRate ?? tokensPerSecond;

  const cacheHit = totalInputTokens !== null && totalCacheReadTokens !== null && totalCacheWriteTokens !== null ? computeCacheHitRate({
    input: totalInputTokens,
    cache: { read: totalCacheReadTokens, write: totalCacheWriteTokens },
  }) : null;

  return {
    stepsCount: stepStatsList.length,
    toolCallsCount,
    totalLlmDurationMs,
    totalToolDurationMs,
    avgTtftMs,
    avgFirstOutputMs,
    turnTtftMs,
    tokensPerSecond,
    generationTokensPerSecond,
    inputTokens: totalInputTokens,
    outputTokens: totalOutputTokens,
    reasoningTokens: totalReasoningTokens,
    totalGeneratedTokens,
    effectiveGeneratedTokens: totalEffectiveGeneratedTokens,
    cacheHitPercent: cacheHit?.hasInput ? Math.round(cacheHit.percent) : null,
    cost: totalCost,
  };
}
