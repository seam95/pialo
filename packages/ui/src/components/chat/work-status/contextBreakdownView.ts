import type {
  ContextBreakdownCategoryId,
  ContextBreakdownCategoryKind,
  SessionContextBreakdown,
} from '@pialo/contracts';
import type { I18nKey } from '@/lib/i18n/messages/en';

export type ContextBreakdownSegmentId = ContextBreakdownCategoryId | 'other' | 'since_last_update';

export interface ContextBreakdownSegment {
  id: ContextBreakdownSegmentId;
  tokens: number;
  percent: number;
  color: string;
}

export interface ContextBreakdownRow {
  id: ContextBreakdownSegmentId;
  kind: ContextBreakdownCategoryKind;
  tokens: number;
  percent: number | null;
  color: string;
}

export interface ContextBreakdownView {
  totalTokens: number;
  contextWindow: number;
  percentUsed: number | null;
  compacted: boolean;
  measured: boolean;
  segments: ContextBreakdownSegment[];
  usedRows: ContextBreakdownRow[];
  freeRow: ContextBreakdownRow | null;
  deferredRows: ContextBreakdownRow[];
}

export const CONTEXT_BREAKDOWN_LABEL_KEYS = {
  messages: 'chat.workStatus.context.category.messages',
  skills: 'chat.workStatus.context.category.skills',
  system_prompt: 'chat.workStatus.context.category.systemPrompt',
  mcp_tools: 'chat.workStatus.context.category.mcpTools',
  memory_files: 'chat.workStatus.context.category.memoryFiles',
  system_tools: 'chat.workStatus.context.category.systemTools',
  mcp_instructions: 'chat.workStatus.context.category.mcpInstructions',
  other: 'chat.workStatus.context.category.other',
  since_last_update: 'chat.workStatus.context.category.sinceLastUpdate',
  free_space: 'chat.workStatus.context.category.freeSpace',
  mcp_tools_deferred: 'chat.workStatus.context.category.mcpToolsDeferred',
  system_tools_deferred: 'chat.workStatus.context.category.systemToolsDeferred',
} as const satisfies Record<ContextBreakdownSegmentId, I18nKey>;

const CHART_COLORS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
] as const;

const OVERFLOW_COLOR = 'var(--muted-foreground)';
const DELTA_COLOR = 'color-mix(in srgb, var(--foreground) 32%, transparent)';
const FREE_COLOR = 'color-mix(in srgb, var(--foreground) 12%, transparent)';
const DEFERRED_COLOR = 'color-mix(in srgb, var(--muted-foreground) 45%, transparent)';

export const formatPercentNumber = (percent: number): string => (
  Math.min(Math.max(0, percent), 999).toFixed(1)
);

const computePercent = (tokens: number, contextWindow: number): number | null => (
  contextWindow > 0 ? (tokens / contextWindow) * 100 : null
);

export const buildContextBreakdownView = (
  breakdown: SessionContextBreakdown,
  liveTotalTokens?: number | null,
): ContextBreakdownView => {
  const contextWindow = breakdown.contextWindow > 0 ? breakdown.contextWindow : 0;
  const usedCats = breakdown.categories
    .filter((category) => category.kind === 'used' && category.tokens > 0)
    .sort((left, right) => right.tokens - left.tokens);
  const freeCategory = breakdown.categories.find((category) => category.kind === 'free') ?? null;
  const deferredCats = breakdown.categories
    .filter((category) => category.kind === 'deferred' && category.tokens > 0)
    .sort((left, right) => right.tokens - left.tokens);

  const deltaTokens = !breakdown.compacted
    && liveTotalTokens != null
    && Number.isFinite(liveTotalTokens)
    && liveTotalTokens > breakdown.usedTokens
    ? Math.round(liveTotalTokens - breakdown.usedTokens)
    : 0;

  const totalTokens = breakdown.compacted ? breakdown.usedTokens : breakdown.usedTokens + deltaTokens;
  const percentUsed = breakdown.compacted ? null : computePercent(totalTokens, contextWindow);

  const usedRows: ContextBreakdownRow[] = usedCats.map((category, index) => ({
    id: category.id,
    kind: 'used',
    tokens: category.tokens,
    percent: computePercent(category.tokens, contextWindow),
    color: CHART_COLORS[index] ?? OVERFLOW_COLOR,
  }));

  if (deltaTokens > 0) {
    usedRows.push({
      id: 'since_last_update',
      kind: 'used',
      tokens: deltaTokens,
      percent: computePercent(deltaTokens, contextWindow),
      color: DELTA_COLOR,
    });
  }

  const segments: ContextBreakdownSegment[] = [];
  if (contextWindow > 0) {
    for (const [index, category] of usedCats.slice(0, CHART_COLORS.length).entries()) {
      const color = CHART_COLORS[index];
      if (!color) continue;
      segments.push({
        id: category.id,
        tokens: category.tokens,
        percent: (category.tokens / contextWindow) * 100,
        color,
      });
    }

    const overflowCats = usedCats.slice(CHART_COLORS.length);
    if (overflowCats.length > 0) {
      const overflowTokens = overflowCats.reduce((sum, category) => sum + category.tokens, 0);
      if (overflowTokens > 0) {
        segments.push({
          id: 'other',
          tokens: overflowTokens,
          percent: (overflowTokens / contextWindow) * 100,
          color: OVERFLOW_COLOR,
        });
      }
    }

    if (deltaTokens > 0) {
      segments.push({
        id: 'since_last_update',
        tokens: deltaTokens,
        percent: (deltaTokens / contextWindow) * 100,
        color: DELTA_COLOR,
      });
    }
  }

  const freeTokens = !breakdown.compacted && freeCategory !== null
    ? Math.max(0, freeCategory.tokens - deltaTokens)
    : null;
  const freeRow: ContextBreakdownRow | null = freeTokens !== null
    ? {
        id: 'free_space',
        kind: 'free',
        tokens: freeTokens,
        percent: computePercent(freeTokens, contextWindow),
        color: FREE_COLOR,
      }
    : null;

  const deferredRows: ContextBreakdownRow[] = deferredCats.map((category) => ({
    id: category.id,
    kind: 'deferred',
    tokens: category.tokens,
    percent: null,
    color: DEFERRED_COLOR,
  }));

  return {
    totalTokens,
    contextWindow,
    percentUsed,
    compacted: breakdown.compacted,
    measured: breakdown.measured,
    segments,
    usedRows,
    freeRow,
    deferredRows,
  };
};
