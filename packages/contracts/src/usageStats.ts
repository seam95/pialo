export type UsageStatsToolsMode = 'none' | 'detail';

export interface UsageStatsRequest {
  from?: number;
  to?: number;
  projectId?: string;
  timezone: string;
  tools?: UsageStatsToolsMode;
}

export interface UsageTokens {
  input: number;
  output: number;
  reasoning: number;
  reasoningReportedOutput: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
}

export interface UsageModel {
  providerID: string;
  modelID: string;
  variant: string | null;
  steps: number;
  tokens: UsageTokens;
  cost: number;
}

export interface UsageToolTotals {
  calls: number;
  succeeded: number;
  failed: number;
  unfinished: number;
}

export interface UsageToolUsage extends UsageToolTotals {
  name: string;
  durationP50: number | null;
}

export type UsageTools =
  | { mode: 'none' }
  | { mode: 'detail'; totals: UsageToolTotals; usage: UsageToolUsage[] };

export interface UsageActivityModelTokens {
  providerID: string;
  modelID: string;
  tokens: number;
}

export interface UsageActivityDay {
  date: string;
  steps: number;
  tokens: number;
  models?: UsageActivityModelTokens[];
}

export interface UsageStats {
  range: { from: number; to: number };
  sessions: number;
  subagents: number;
  prompts: number;
  steps: number;
  tokens: UsageTokens;
  cost: number;
  tools: UsageTools;
  activeDays: number;
  streak: number;
  activity: UsageActivityDay[];
  models: UsageModel[];
}
