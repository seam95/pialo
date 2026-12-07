import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import type { Usage } from '@earendil-works/pi-ai';
import type { ContextBreakdownCacheWaste } from '@pialo/contracts';

export const CACHE_TTL_MS = 5 * 60 * 1000;
export const CACHE_MISS_NOISE_FLOOR_TOKENS = 1024;

const FORK_CUSTOM_TYPES: ReadonlySet<string> = new Set([
  'pialo:subsession-fork',
  'pialo:subagent-fork',
]);

const PRICE_PER_TOKEN = 1_000_000;

export interface ModelPriceSource {
  getModel(provider: string, modelId: string): { cost?: { cacheRead?: number } } | undefined;
}

export interface CacheMissDetail {
  entryId: string;
  timestamp: number;
  missedTokens: number;
  missedCost: number;
  idleMs: number;
  modelChanged: boolean;
}

export interface BranchCacheScanResult {
  totals: ContextBreakdownCacheWaste;
  missesByEntryId: ReadonlyMap<string, CacheMissDetail>;
  reportedCache: boolean;
}

interface PreviousRequest {
  promptTokens: number;
  timestamp: number;
  model: string;
}

function finite(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) ? value : 0;
}

function promptTokensOf(usage: Usage): number {
  return finite(usage.input) + finite(usage.cacheRead) + finite(usage.cacheWrite);
}

function modelKeyOf(provider: string, model: string): string {
  return `${provider}/${model}`;
}

export function scanBranchCacheMisses(
  branch: readonly SessionEntry[],
  models?: ModelPriceSource,
): BranchCacheScanResult {
  let totals: ContextBreakdownCacheWaste = { missedTokens: 0, missedCost: 0, missCount: 0 };
  let missesByEntryId = new Map<string, CacheMissDetail>();
  let reportedCache = false;
  let previous: PreviousRequest | null = null;

  for (const entry of branch) {
    const parsedTimestamp = Date.parse(entry.timestamp);
    const timestamp = Number.isFinite(parsedTimestamp) ? parsedTimestamp : 0;

    if (entry.type === 'custom' && FORK_CUSTOM_TYPES.has(entry.customType)) {
      previous = null;
      totals = { missedTokens: 0, missedCost: 0, missCount: 0 };
      missesByEntryId = new Map();
      continue;
    }

    if (entry.type === 'compaction' || entry.type === 'branch_summary') {
      previous = null;
      continue;
    }

    if (entry.type === 'usage') {
      if (entry.kind === 'cache_warm') {
        previous = {
          promptTokens: promptTokensOf(entry.usage),
          timestamp,
          model: modelKeyOf(entry.provider, entry.model),
        };
      }
      continue;
    }

    if (entry.type !== 'message' || entry.message.role !== 'assistant') continue;
    const message = entry.message;
    if (message.stopReason === 'aborted' || message.stopReason === 'error') continue;

    const usage = message.usage;
    const promptTokens = promptTokensOf(usage);
    const cacheRead = finite(usage.cacheRead);
    const cacheTraffic = cacheRead + finite(usage.cacheWrite);
    const model = modelKeyOf(message.provider, message.model);

    if (previous !== null) {
      const missedTokens = Math.min(previous.promptTokens, promptTokens) - cacheRead;
      if (missedTokens > CACHE_MISS_NOISE_FLOOR_TOKENS && (reportedCache || cacheTraffic > 0)) {
        const cacheReadPrice = finite(models?.getModel(message.provider, message.model)?.cost?.cacheRead);
        const missedCost = (missedTokens * cacheReadPrice) / PRICE_PER_TOKEN;
        missesByEntryId.set(entry.id, {
          entryId: entry.id,
          timestamp,
          missedTokens,
          missedCost,
          idleMs: Math.max(0, timestamp - previous.timestamp),
          modelChanged: previous.model !== model,
        });
        totals = {
          missedTokens: totals.missedTokens + missedTokens,
          missedCost: totals.missedCost + missedCost,
          missCount: totals.missCount + 1,
        };
      }
    }

    if (cacheTraffic > 0) reportedCache = true;
    previous = { promptTokens, timestamp, model };
  }

  return { totals, missesByEntryId, reportedCache };
}
