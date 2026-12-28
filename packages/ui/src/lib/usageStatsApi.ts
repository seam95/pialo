import { z } from 'zod';

import type { UsageStats, UsageStatsRequest, UsageTools } from '@pialo/contracts';

import { runtimeFetch } from '@/lib/runtime-fetch';

export class UsageStatsUnsupportedError extends Error {
  override readonly name = 'UsageStatsUnsupportedError';
}

const tokensSchema = z.object({
  input: z.number().nonnegative(),
  output: z.number().nonnegative(),
  reasoning: z.number().nonnegative(),
  reasoningReportedOutput: z.number().nonnegative(),
  cacheRead: z.number().nonnegative(),
  cacheWrite: z.number().nonnegative(),
  total: z.number().nonnegative(),
}).strict();

const modelSchema = z.object({
  providerID: z.string(),
  modelID: z.string(),
  variant: z.string().nullable(),
  steps: z.number().int().nonnegative(),
  tokens: tokensSchema,
  cost: z.number().nonnegative(),
}).strict();

const toolTotalsSchema = z.object({
  calls: z.number().int().nonnegative(),
  succeeded: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  unfinished: z.number().int().nonnegative(),
}).strict();

const toolUsageSchema = toolTotalsSchema.extend({
  name: z.string(),
  durationP50: z.number().nonnegative().nullable(),
}).strict();

const toolsSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('none') }).strict(),
  z.object({
    mode: z.literal('detail'),
    totals: toolTotalsSchema,
    usage: z.array(toolUsageSchema),
  }).strict(),
]);

const statsSchema = z.object({
  range: z.object({ from: z.number(), to: z.number() }).strict(),
  sessions: z.number().int().nonnegative(),
  subagents: z.number().int().nonnegative(),
  prompts: z.number().int().nonnegative(),
  steps: z.number().int().nonnegative(),
  tokens: tokensSchema,
  cost: z.number().nonnegative(),
  tools: toolsSchema,
  activeDays: z.number().int().nonnegative(),
  streak: z.number().int().nonnegative(),
  activity: z.array(z.object({
    date: z.string(),
    steps: z.number().int().nonnegative(),
    tokens: z.number().int().nonnegative().default(0),
    models: z.array(z.object({
      providerID: z.string(),
      modelID: z.string(),
      tokens: z.number().nonnegative(),
    }).strict()).optional(),
  }).strict()),
  models: z.array(modelSchema),
}).strict();

const errorSchema = z.object({
  error: z.object({
    code: z.string().optional(),
    message: z.string().optional(),
  }).optional(),
}).optional();

async function errorPayloadOf(response: Response): Promise<{ code?: string; message?: string }> {
  try {
    const parsed = errorSchema.safeParse(await response.json());
    if (parsed.success) return parsed.data?.error ?? {};
  } catch {
    return {};
  }
  return {};
}

async function requestStats(request: UsageStatsRequest, signal?: AbortSignal): Promise<UsageStats> {
  const response = await runtimeFetch('/api/pialo/usage-stats', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal,
  });
  if (!response.ok) {
    const error = await errorPayloadOf(response);
    if ((response.status === 404 || response.status === 405 || response.status === 501)
      && (error.code === undefined || !error.code.startsWith('USAGE_STATS_'))) {
      throw new UsageStatsUnsupportedError(error.message ?? 'The host does not support usage stats');
    }
    throw new Error(error.message ?? `Usage stats failed (${response.status})`);
  }
  try {
    return statsSchema.parse(await response.json());
  } catch {
    throw new Error('The host returned an unexpected usage stats report');
  }
}

export const fetchUsageStats = async (
  request: UsageStatsRequest,
  signal?: AbortSignal,
): Promise<UsageStats> => requestStats(request, signal);

export const fetchUsageTools = async (
  request: UsageStatsRequest,
  signal?: AbortSignal,
): Promise<UsageTools> => {
  const stats = await requestStats({ ...request, tools: 'detail' }, signal);
  return stats.tools;
};
