import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AgentSession, SessionEntry, SessionManager, SessionProjection } from '@earendil-works/pi-coding-agent';
import { calculateContextTokens, estimateTokens, getLatestCompactionEntry } from '@earendil-works/pi-coding-agent';
import type { Model } from '@earendil-works/pi-ai';
import { getCurrentSystemMessage } from '@earendil-works/pi-ai';
import type { ContextUsage, SessionStats } from '@pialo/contracts';

type UsageSource = { reasoning?: number } | undefined;

type Usage = NonNullable<Parameters<typeof calculateContextTokens>[0]>;

interface UsageTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
}

function managerOf(source: SessionManager | Pick<AgentSession, 'sessionManager'>): SessionManager {
  return 'sessionManager' in source ? source.sessionManager : source;
}

function isReportingAssistant(message: AgentMessage | undefined): message is AgentMessage & { usage: Usage } {
  return message?.role === 'assistant'
    && message.stopReason !== 'aborted'
    && message.stopReason !== 'error'
    && calculateContextTokens(message.usage) > 0;
}

function addUsage(totals: UsageTotals, usage: Usage | undefined): void {
  if (!usage) return;
  totals.input += usage.input;
  totals.output += usage.output;
  totals.cacheRead += usage.cacheRead;
  totals.cacheWrite += usage.cacheWrite;
  totals.cost += usage.cost.total;
}

export function sumReportedReasoningTokens(
  source: SessionManager | Pick<AgentSession, 'sessionManager'>,
): number | undefined {
  let total = 0;
  let reported = false;
  const add = (usage: UsageSource): void => {
    if (usage?.reasoning === undefined) return;
    reported = true;
    total += usage.reasoning;
  };
  for (const entry of managerOf(source).getEntries()) {
    if (entry.type === 'usage') {
      add(entry.usage);
    } else if ((entry.type === 'branch_summary' || entry.type === 'compaction') && entry.usage) {
      add(entry.usage);
    }
    if (entry.type !== 'message') continue;
    const message = entry.message;
    if (message.role === 'toolResult') add(message.usage);
    else if (message.role === 'assistant') add(message.usage);
  }
  return reported ? total : undefined;
}

function projectedContextTokensOf(projection: SessionProjection, branch: readonly SessionEntry[]): number {
  const { messages } = projection;
  let usageIndex = -1;
  let usageMessage: (AgentMessage & { usage: Usage }) | undefined;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (isReportingAssistant(message)) {
      usageIndex = index;
      usageMessage = message;
      break;
    }
  }
  if (usageIndex >= 0) {
    let messageIndex = 0;
    let usageEntryId: string | undefined;
    for (const entry of projection.entries) {
      const next = messageIndex + entry.messages.length;
      if (usageIndex < next) {
        usageEntryId = entry.sourceEntry.id;
        break;
      }
      messageIndex = next;
    }
    const usageEntryIndex = usageEntryId === undefined ? -1 : branch.findIndex((entry) => entry.id === usageEntryId);
    let latestInvalidatingIndex = -1;
    for (let index = branch.length - 1; index >= 0; index -= 1) {
      const entry = branch[index];
      if (entry?.type === 'context_edit' || entry?.type === 'compaction') {
        latestInvalidatingIndex = index;
        break;
      }
    }
    if (usageMessage && usageEntryIndex > latestInvalidatingIndex) {
      let trailing = 0;
      for (let index = usageIndex + 1; index < messages.length; index += 1) {
        const message = messages[index];
        if (message) trailing += estimateTokens(message);
      }
      return calculateContextTokens(usageMessage.usage) + trailing;
    }
  }
  const system = getCurrentSystemMessage(messages);
  let tokens = system ? estimateTokens(system) : 0;
  for (const message of messages) {
    if (message.role !== 'system') tokens += estimateTokens(message);
  }
  return tokens;
}

export function computeContextUsageOfManager(manager: SessionManager, model: Model<string> | undefined): ContextUsage | undefined {
  const contextWindow = model?.contextWindow ?? 0;
  if (!model || contextWindow <= 0) return undefined;
  const projection = manager.buildSessionProjection();
  const branch = manager.getBranch();
  const latestCompaction = getLatestCompactionEntry(branch);
  if (latestCompaction) {
    const reportingEntryIds = new Set(projection.entries.flatMap((entry) => (
      entry.messages.some(isReportingAssistant) ? [entry.sourceEntry.id] : []
    )));
    const compactionIndex = branch.findIndex((entry) => entry.id === latestCompaction.id);
    const hasPostCompactionUsage = branch.slice(compactionIndex + 1).some((entry) => reportingEntryIds.has(entry.id));
    if (!hasPostCompactionUsage) return { tokens: null, contextWindow, percent: null };
  }
  const tokens = projectedContextTokensOf(projection, branch);
  return { tokens, contextWindow, percent: (tokens / contextWindow) * 100 };
}

export function computeSessionStatsOfManager(manager: SessionManager, model: Model<string> | undefined): SessionStats {
  let totalMessages = 0;
  const totals: UsageTotals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
  for (const entry of manager.getEntries()) {
    if (entry.type === 'usage') {
      addUsage(totals, entry.usage);
    } else if ((entry.type === 'branch_summary' || entry.type === 'compaction') && entry.usage) {
      addUsage(totals, entry.usage);
    }
    if (entry.type !== 'message') continue;
    totalMessages += 1;
    const message = entry.message;
    if (message.role === 'toolResult') addUsage(totals, message.usage);
    else if (message.role === 'assistant') addUsage(totals, message.usage);
  }
  const stats: SessionStats = {
    sessionId: manager.getSessionId(),
    totalMessages,
    tokens: {
      input: totals.input,
      output: totals.output,
      cacheRead: totals.cacheRead,
      cacheWrite: totals.cacheWrite,
      total: totals.input + totals.output + totals.cacheRead + totals.cacheWrite,
    },
    cost: totals.cost,
  };
  const contextUsage = computeContextUsageOfManager(manager, model);
  if (contextUsage !== undefined) stats.contextUsage = contextUsage;
  return stats;
}
