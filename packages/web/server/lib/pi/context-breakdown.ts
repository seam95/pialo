import fs from 'node:fs';
import path from 'node:path';

import {
  calculateContextTokens,
  estimateTokens,
  getLatestCompactionEntry,
  type AgentSession,
  type ResourceLoader,
  type SessionEntry,
  type Skill,
  type ToolInfo,
} from '@earendil-works/pi-coding-agent';
import { getCurrentSystemMessage, getSystemMessageText } from '@earendil-works/pi-ai';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type {
  ContextBreakdownCategory,
  ContextBreakdownEvent,
  ContextBreakdownMcpInstruction,
  ContextBreakdownMcpTool,
  ContextBreakdownMcpToolExposure,
  ContextBreakdownMemoryFile,
  ContextBreakdownMessageSplit,
  ContextBreakdownPromptSection,
  ContextBreakdownSkill,
  ContextBreakdownSystemTool,
  ContextBreakdownToolFootprint,
  ContextBreakdownTrendStep,
  SessionContextBreakdown,
} from '@pialo/contracts';
import { scanBranchCacheMisses, type CacheMissDetail, type ModelPriceSource } from './context-cache-stats.js';

const DEFAULT_CONTEXT_WINDOW = 200_000;
const EVENT_SUMMARY_LIMIT = 160;
const EVENT_HISTORY_LIMIT = 30;
const CACHE_MISS_EVENT_LIMIT = 10;
const TREND_STEP_LIMIT = 60;
const SPIKE_WINDOW_RATIO = 0.15;
const SPIKE_MIN_TOKENS = 20_000;

const MCP_RESOURCE_TOOLS: ReadonlySet<string> = new Set([
  'list_mcp_resources',
  'list_mcp_resource_templates',
  'read_mcp_resource',
]);

const ALIAS_DIR_MARKERS = ['/.claude/skills/', '/.github/skills/', '/.gemini/skills/', '/.claude/'];

interface ModelWindowRef {
  id: string;
  provider: string;
  contextWindow?: number;
}

export interface ContextBreakdownSessionInput {
  model: ModelWindowRef | undefined;
  routedModel: { model: ModelWindowRef } | undefined;
  systemPrompt: string;
  messages: AgentSession['messages'];
  resourceLoader: Pick<ResourceLoader, 'getAgentsFiles' | 'getSkills'>;
  sessionManager: Pick<AgentSession['sessionManager'], 'buildSessionProjection' | 'getBranch'>;
  getAllTools: () => Pick<ToolInfo, 'name' | 'description' | 'parameters' | 'exposure' | 'namespace'>[];
  getActiveToolNames: () => string[];
  getContextUsage: AgentSession['getContextUsage'];
  modelRuntime?: ModelPriceSource;
}

function estimateTextTokens(text: string): number {
  return text.length > 0 ? Math.ceil(text.length / 4) : 0;
}

function estimateToolTokens(tool: Pick<ToolInfo, 'name' | 'description' | 'parameters'>): number {
  return estimateTextTokens(JSON.stringify({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters ?? {},
  }));
}

function normalizePathSafe(target: string): string {
  try {
    return fs.realpathSync(target);
  } catch {
    return path.resolve(target);
  }
}

function isUnderDirectory(parentDir: string, candidatePath: string): boolean {
  const relative = path.relative(parentDir, candidatePath);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function extractXmlTag(text: string, tag: string): string {
  const match = text.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return match?.[0] ?? '';
}

function allocateByWeight(total: number, weights: readonly number[]): number[] {
  if (weights.length === 0) return [];
  if (total <= 0) return weights.map(() => 0);
  const weightSum = weights.reduce((acc, w) => acc + Math.max(0, w), 0);
  const exact = weights.map((w) => (weightSum > 0 ? (Math.max(0, w) / weightSum) * total : total / weights.length));
  const floored = exact.map((val) => Math.floor(val));
  let remainder = total - floored.reduce((acc, val) => acc + val, 0);
  const order = [...exact.keys()].sort(
    (a, b) => ((exact[b] ?? 0) - (floored[b] ?? 0)) - ((exact[a] ?? 0) - (floored[a] ?? 0)),
  );
  for (const index of order) {
    if (remainder <= 0) break;
    floored[index] = (floored[index] ?? 0) + 1;
    remainder -= 1;
  }
  return floored;
}

function resolveSkillScope(skill: Skill, resolvedCwd: string): ContextBreakdownSkill['scope'] {
  const filePath = normalizePathSafe(skill.filePath);
  const posixPath = filePath.replace(/\\/g, '/');
  if (skill.sourceInfo?.source === 'builtin') return 'builtin';
  if (isUnderDirectory(resolvedCwd, filePath)) {
    if (ALIAS_DIR_MARKERS.some((marker) => posixPath.includes(marker))) return 'alias';
    return 'project';
  }
  return 'user';
}

const MCP_NAMESPACE_PREFIX = 'mcp__';

function isMcpTool(name: string): boolean {
  return name.startsWith(MCP_NAMESPACE_PREFIX) || MCP_RESOURCE_TOOLS.has(name);
}

interface McpToolIdentity {
  serverName: string;
  toolName: string;
}

function parseMcpToolIdentity(tool: Pick<ToolInfo, 'name' | 'namespace'>): McpToolIdentity {
  const name = tool.name;
  if (MCP_RESOURCE_TOOLS.has(name)) {
    return { serverName: 'mcp', toolName: name };
  }
  const parts = name.split('__');
  const alias = tool.namespace?.aliases?.find((entry) => entry.trim().length > 0)?.trim();
  const nsName = tool.namespace?.name;
  const serverFromNs = nsName
    ? (nsName.startsWith(MCP_NAMESPACE_PREFIX) ? nsName.slice(MCP_NAMESPACE_PREFIX.length) : nsName)
    : undefined;
  const serverName = alias || serverFromNs || (parts.length >= 3 ? (parts[1] || 'mcp') : 'mcp');
  const toolName = nsName && name.startsWith(`${nsName}__`)
    ? name.slice(nsName.length + 2)
    : (parts.length >= 3 ? parts.slice(2).join('__') : name);
  return { serverName, toolName };
}

function normalizeMcpExposure(exposure: ToolInfo['exposure']): ContextBreakdownMcpToolExposure {
  if (exposure === 'direct' || exposure === 'codemode' || exposure === 'deferred' || exposure === 'model-only') {
    return exposure;
  }
  return 'direct';
}

function serverNameOfNamespace(rawName: string, namespaceToServerName: ReadonlyMap<string, string>): string {
  return namespaceToServerName.get(rawName)
    ?? (rawName.startsWith(MCP_NAMESPACE_PREFIX) ? rawName.slice(MCP_NAMESPACE_PREFIX.length) : rawName);
}

function parseMcpInstructions(
  sectionText: string,
  namespaceToServerName: ReadonlyMap<string, string>,
): ContextBreakdownMcpInstruction[] {
  if (!sectionText.trim()) return [];
  const totalTokens = estimateTextTokens(sectionText);
  const lines = sectionText
    .split('\n')
    .map((line) => line.trim())
    .map((line) => {
      const match = line.match(/^- ([A-Za-z0-9_.-]+)\s+\((?:codemode|tool_search)\)(?::\s*(.*))?$/);
      if (!match) return null;
      const rawName = match[1];
      if (!rawName) return null;
      return { serverName: serverNameOfNamespace(rawName, namespaceToServerName), weight: line.length };
    })
    .filter((item): item is { serverName: string; weight: number } => item !== null);

  if (lines.length === 0) return [];
  const allocated = allocateByWeight(totalTokens, lines.map((item) => item.weight));
  return lines
    .map((item, index) => ({
      serverName: item.serverName,
      tokens: allocated[index] ?? 0,
    }));
}

interface CodemodeMcpInstructions {
  instructions: ContextBreakdownMcpInstruction[];
  otherTokens: number;
}

function isMcpNamespaceName(name: string): boolean {
  return name.startsWith(MCP_NAMESPACE_PREFIX) && !name.includes('__', MCP_NAMESPACE_PREFIX.length);
}

function parseCodemodeMcpInstructions(
  sectionText: string,
  namespaceToServerName: ReadonlyMap<string, string>,
): CodemodeMcpInstructions {
  if (!sectionText.trim()) return { instructions: [], otherTokens: 0 };
  const totalTokens = estimateTextTokens(sectionText);
  const serverLines: Array<{ serverName: string; weight: number }> = [];
  let otherWeight = 0;
  for (const line of sectionText.split('\n')) {
    const trimmed = line.trim();
    const rawName = trimmed.match(/^- ([A-Za-z0-9_.-]+)(?: \([^)]*\))?(?::\s*(.*))?$/)?.[1];
    if (rawName !== undefined && isMcpNamespaceName(rawName)) {
      serverLines.push({ serverName: serverNameOfNamespace(rawName, namespaceToServerName), weight: trimmed.length });
    } else {
      otherWeight += line.length;
    }
  }
  if (serverLines.length === 0) return { instructions: [], otherTokens: totalTokens };
  const allocated = allocateByWeight(totalTokens, [...serverLines.map((item) => item.weight), otherWeight]);
  return {
    instructions: serverLines.map((item, index) => ({
      serverName: item.serverName,
      tokens: allocated[index] ?? 0,
    })),
    otherTokens: allocated[serverLines.length] ?? 0,
  };
}

interface BranchCompactionState {
  hasReportingAssistant: boolean;
  compactedWithoutReply: boolean;
}

function inspectBranchCompactionState(session: ContextBreakdownSessionInput): BranchCompactionState {
  const projection = session.sessionManager.buildSessionProjection();
  const branch = session.sessionManager.getBranch();
  const latestCompaction = getLatestCompactionEntry(branch);

  const reportingEntryIds = new Set(
    projection.entries.flatMap((entry) =>
      entry.messages.some(
        (message) =>
          message.role === 'assistant'
          && message.stopReason !== 'aborted'
          && message.stopReason !== 'error'
          && calculateContextTokens(message.usage) > 0,
      )
        ? [entry.sourceEntry.id]
        : [],
    ),
  );

  if (!latestCompaction) {
    return {
      hasReportingAssistant: reportingEntryIds.size > 0,
      compactedWithoutReply: false,
    };
  }
  const compactionIndex = branch.findIndex((entry) => entry.id === latestCompaction.id);
  const hasAfter = branch.slice(compactionIndex + 1).some((entry) => reportingEntryIds.has(entry.id));
  return {
    hasReportingAssistant: hasAfter,
    compactedWithoutReply: !hasAfter,
  };
}

function estimateConversationMessageTokens(messages: AgentSession['messages']): number {
  let total = 0;
  for (const message of messages) {
    if (message.role === 'system') continue;
    total += estimateTokens(message);
  }
  return total;
}

function estimateContentBlockTokens(block: AssistantMessage['content'][number]): number {
  if (block.type === 'text') return estimateTextTokens(block.text);
  if (block.type === 'thinking') return estimateTextTokens(block.thinking);
  if (block.type === 'toolCall') {
    return estimateTextTokens(block.name) + estimateTextTokens(JSON.stringify(block.arguments ?? {}));
  }
  return 0;
}

function computeMessageSplit(
  messages: AgentSession['messages'],
  targetTokens: number,
): ContextBreakdownMessageSplit | undefined {
  if (targetTokens <= 0) return undefined;
  let toolResults = 0;
  let assistantTextAndCalls = 0;
  let reasoning = 0;
  let userAndAttachments = 0;
  const toolTotals = new Map<string, ContextBreakdownToolFootprint>();
  for (const message of messages) {
    if (message.role === 'system') continue;
    if (message.role === 'toolResult') {
      const tokens = estimateTokens(message);
      toolResults += tokens;
      const footprint = toolTotals.get(message.toolName) ?? { name: message.toolName, calls: 0, tokens: 0 };
      footprint.calls += 1;
      footprint.tokens += tokens;
      toolTotals.set(message.toolName, footprint);
      continue;
    }
    if (message.role === 'assistant') {
      for (const block of message.content) {
        if (block.type === 'thinking') reasoning += estimateContentBlockTokens(block);
        else assistantTextAndCalls += estimateContentBlockTokens(block);
      }
      continue;
    }
    userAndAttachments += estimateTokens(message);
  }
  const weights = [toolResults, assistantTextAndCalls, reasoning, userAndAttachments];
  if (weights.every((weight) => weight <= 0)) return undefined;
  const allocated = allocateByWeight(targetTokens, weights);
  const toolResultsTokens = allocated[0] ?? 0;
  const toolScale = toolResults > 0 ? toolResultsTokens / toolResults : 0;
  return {
    toolResults: toolResultsTokens,
    assistantTextAndCalls: allocated[1] ?? 0,
    reasoning: allocated[2] ?? 0,
    userAndAttachments: allocated[3] ?? 0,
    topTools: [...toolTotals.values()]
      .sort((left, right) => right.tokens - left.tokens || right.calls - left.calls || left.name.localeCompare(right.name))
      .slice(0, 5)
      .map((tool) => ({ ...tool, tokens: Math.round(tool.tokens * toolScale) })),
  };
}

function truncateEventSummary(summary: string | undefined): string | undefined {
  const trimmed = summary?.trim();
  if (!trimmed) return undefined;
  return trimmed.length > EVENT_SUMMARY_LIMIT
    ? `${trimmed.slice(0, EVENT_SUMMARY_LIMIT - 1)}…`
    : trimmed;
}

function extractBranchEvents(
  branch: ReturnType<AgentSession['sessionManager']['getBranch']>,
  misses: ReadonlyMap<string, CacheMissDetail>,
): ContextBreakdownEvent[] {
  const structural: Array<{ order: number; event: ContextBreakdownEvent }> = [];
  const cacheMisses: Array<{ order: number; event: ContextBreakdownEvent }> = [];
  const pendingCompactions: ContextBreakdownEvent[] = [];
  let order = 0;
  let previousModel: string | undefined;
  for (const entry of branch) {
    const miss = misses.get(entry.id);
    if (miss !== undefined) {
      cacheMisses.push({
        order: order++,
        event: {
          id: `cache_miss:${entry.id}`,
          kind: 'cache_miss',
          timestamp: miss.timestamp,
          entryId: entry.id,
          missedTokens: miss.missedTokens,
          missedCost: miss.missedCost,
          idleMs: miss.idleMs,
          modelChanged: miss.modelChanged,
        },
      });
    }
    const parsed = Date.parse(entry.timestamp);
    const timestamp = Number.isNaN(parsed) ? 0 : parsed;
    if (entry.type === 'model_change') {
      const model = `${entry.provider}/${entry.modelId}`;
      if (previousModel !== undefined && previousModel !== model) {
        structural.push({
          order: order++,
          event: {
            id: entry.id,
            kind: 'model_switch',
            timestamp,
            entryId: entry.id,
            fromModel: previousModel,
            toModel: model,
          },
        });
      }
      previousModel = model;
      continue;
    }
    if (entry.type === 'compaction') {
      const event: ContextBreakdownEvent = {
        id: entry.id,
        kind: 'compaction',
        timestamp,
        entryId: entry.id,
        tokensBefore: entry.tokensBefore,
      };
      const summary = truncateEventSummary(entry.summary);
      if (summary !== undefined) event.summary = summary;
      structural.push({ order: order++, event });
      pendingCompactions.push(event);
      continue;
    }
    if (entry.type === 'branch_summary') {
      const event: ContextBreakdownEvent = {
        id: entry.id,
        kind: 'branch_summary',
        timestamp,
        entryId: entry.id,
      };
      const summary = truncateEventSummary(entry.summary);
      if (summary !== undefined) event.summary = summary;
      structural.push({ order: order++, event });
      continue;
    }
    if (entry.type === 'message' && entry.message.role === 'assistant' && pendingCompactions.length > 0) {
      const message = entry.message;
      if (message.stopReason === 'aborted' || message.stopReason === 'error') continue;
      const usage = message.usage;
      const contextTokens = usage.input + usage.cacheRead + usage.cacheWrite;
      if (contextTokens > 0) {
        for (const event of pendingCompactions) event.tokensAfter = contextTokens;
        pendingCompactions.length = 0;
      }
    }
  }
  const kept = [
    ...structural.slice(-EVENT_HISTORY_LIMIT),
    ...cacheMisses.slice(-CACHE_MISS_EVENT_LIMIT),
  ];
  kept.sort((left, right) => left.order - right.order);
  return kept.map((item) => item.event);
}

function conversationSplit(assistantTokens: number, toolResultTokens: number, available: number) {
  const total = assistantTokens + toolResultTokens;
  if (total <= 0 || available <= 0) return { assistant: 0, toolResult: 0 };
  const assistant = Math.round((assistantTokens / total) * available);
  return { assistant, toolResult: Math.max(0, available - assistant) };
}

function buildTrendSteps(
  branch: readonly SessionEntry[],
  contextWindow: number,
  staticPrefixTokens: number,
  misses: ReadonlyMap<string, CacheMissDetail>,
): ContextBreakdownTrendStep[] {
  const steps: ContextBreakdownTrendStep[] = [];
  let turn = 0;
  let index = 0;
  let previousWindow: number | null = null;
  let assistantEstimate = 0;
  let toolResultEstimate = 0;
  for (const entry of branch) {
    if (entry.type === 'compaction') {
      const parsedTimestamp = Date.parse(entry.timestamp);
      const tokensBefore = Number.isFinite(entry.tokensBefore) ? Math.max(0, entry.tokensBefore) : null;
      const usageCost = entry.usage?.cost?.total;
      steps.push({
        entryId: entry.id,
        index,
        turn,
        role: 'compaction',
        label: `Step ${index + 1}`,
        timestamp: Number.isFinite(parsedTimestamp) ? parsedTimestamp : 0,
        windowTokens: tokensBefore,
        delta: null,
        prefixTokens: null,
        assistantTokens: null,
        toolResultTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        uncachedInputTokens: null,
        cacheHitPercent: null,
        durationMs: null,
        outputTokens: null,
        cost: usageCost !== undefined && Number.isFinite(usageCost) ? usageCost : null,
        flag: 'compaction',
      });
      previousWindow = null;
      assistantEstimate = 0;
      toolResultEstimate = 0;
      index += 1;
      continue;
    }
    if (entry.type !== 'message') continue;
    const message = entry.message;
    if (message.role === 'user') {
      turn += 1;
      continue;
    }
    if (message.role === 'toolResult') {
      toolResultEstimate += estimateTokens(message);
      continue;
    }
    if (message.role !== 'assistant') continue;
    if (message.stopReason === 'aborted' || message.stopReason === 'error') continue;
    assistantEstimate += estimateTokens(message);
    const usage = message.usage;
    const uncachedInputTokens = finiteToken(usage.input);
    const cacheReadTokens = finiteToken(usage.cacheRead);
    const cacheWriteTokens = finiteToken(usage.cacheWrite);
    const windowTokens = uncachedInputTokens + cacheReadTokens + cacheWriteTokens;
    const delta = previousWindow === null ? null : Math.max(0, windowTokens - previousWindow);
    const prefixTokens = Math.min(windowTokens, staticPrefixTokens);
    const split = conversationSplit(assistantEstimate, toolResultEstimate, windowTokens - prefixTokens);
    const miss = misses.get(entry.id);
    const spike = delta !== null
      && delta > Math.max(SPIKE_MIN_TOKENS, contextWindow * SPIKE_WINDOW_RATIO);
    const cost = Number.isFinite(usage.cost?.total) ? usage.cost.total : null;
    const durationMs = message.durationMs !== undefined && Number.isFinite(message.durationMs)
      ? Math.max(0, message.durationMs)
      : null;
    const step: ContextBreakdownTrendStep = {
      entryId: entry.id,
      index,
      turn,
      role: 'assistant',
      label: `Step ${index + 1}`,
      timestamp: Number.isFinite(Date.parse(entry.timestamp)) ? Date.parse(entry.timestamp) : 0,
      windowTokens,
      delta,
      prefixTokens,
      assistantTokens: split.assistant,
      toolResultTokens: split.toolResult,
      cacheReadTokens,
      cacheWriteTokens,
      uncachedInputTokens,
      cacheHitPercent: windowTokens > 0 ? (cacheReadTokens / windowTokens) * 100 : null,
      durationMs,
      outputTokens: finiteToken(usage.output),
      cost,
      flag: miss !== undefined ? 'cache_miss' : spike ? 'spike' : null,
    };
    if (miss !== undefined) {
      step.missedTokens = miss.missedTokens;
      step.missedCost = miss.missedCost;
    }
    steps.push(step);
    previousWindow = windowTokens;
    index += 1;
  }
  return steps.slice(-TREND_STEP_LIMIT);
}

function finiteToken(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) ? Math.max(0, value) : 0;
}

export function computeSessionContextBreakdown(
  session: ContextBreakdownSessionInput,
  cwd: string,
): SessionContextBreakdown {
  const resolvedCwd = normalizePathSafe(cwd);

  const systemMessage = getCurrentSystemMessage(session.messages);
  let projectContextText = '';
  let skillsSectionText = '';
  let mcpServersSectionText = '';
  let codemodeSectionText = '';
  let systemPromptTokens = 0;
  let basePromptTokens = 0;
  const namedSectionTokens = new Map<string, number>();

  if (systemMessage?.sections) {
    basePromptTokens = estimateTextTokens(getSystemMessageText({
      role: 'system',
      content: systemMessage.content,
      timestamp: systemMessage.timestamp,
    }));
    systemPromptTokens += basePromptTokens;
    for (const [name, text] of Object.entries(systemMessage.sections)) {
      if (!text) continue;
      if (name === 'project_context') projectContextText = text;
      else if (name === 'skills') skillsSectionText = text;
      else if (name === 'mcp_servers') mcpServersSectionText = text;
      else if (name === 'codemode') codemodeSectionText = text;
      else {
        const tokens = estimateTextTokens(text);
        systemPromptTokens += tokens;
        namedSectionTokens.set(name, (namedSectionTokens.get(name) ?? 0) + tokens);
      }
    }
  } else {
    const fullPrompt = session.systemPrompt || '';
    projectContextText = extractXmlTag(fullPrompt, 'project_context');
    skillsSectionText = extractXmlTag(fullPrompt, 'skills');
    const outsideInstructionFiles = fullPrompt.replace(projectContextText, '').replace(skillsSectionText, '');
    mcpServersSectionText = extractXmlTag(outsideInstructionFiles, 'mcp_servers');
    codemodeSectionText = extractXmlTag(outsideInstructionFiles, 'codemode');
    systemPromptTokens = Math.max(
      0,
      estimateTextTokens(fullPrompt)
        - estimateTextTokens(projectContextText)
        - estimateTextTokens(skillsSectionText)
        - estimateTextTokens(mcpServersSectionText)
        - estimateTextTokens(codemodeSectionText),
    );
  }

  const rawAgentsFiles = session.resourceLoader.getAgentsFiles().agentsFiles;
  const memoryFiles: ContextBreakdownMemoryFile[] = rawAgentsFiles
    .map((file) => {
      const normalized = normalizePathSafe(file.path);
      const scope: ContextBreakdownMemoryFile['scope'] = isUnderDirectory(resolvedCwd, normalized)
        ? 'project'
        : 'global';
      return {
        path: file.path,
        scope,
        tokens: estimateTextTokens(file.content),
      };
    })
    .sort((a, b) => b.tokens - a.tokens || a.path.localeCompare(b.path));
  const memoryFilesTokens = memoryFiles.reduce((sum, file) => sum + file.tokens, 0);

  const activeNames = new Set(session.getActiveToolNames());
  const allTools = session.getAllTools();
  const mcpTools: ContextBreakdownMcpTool[] = [];
  const systemTools: ContextBreakdownSystemTool[] = [];
  const namespaceToServerName = new Map<string, string>();
  let systemToolsTokens = 0;
  let systemToolsDeferredTokens = 0;
  let mcpToolsTokens = 0;
  let mcpToolsDeferredTokens = 0;

  for (const tool of allTools) {
    if (tool.exposure === 'hidden') continue;
    const tokens = estimateToolTokens(tool);
    const loaded = activeNames.has(tool.name);
    if (isMcpTool(tool.name)) {
      const { serverName, toolName } = parseMcpToolIdentity(tool);
      if (tool.namespace?.name) {
        namespaceToServerName.set(tool.namespace.name, serverName);
      }
      mcpTools.push({
        name: tool.name,
        serverName,
        toolName,
        exposure: normalizeMcpExposure(tool.exposure),
        loaded,
        tokens,
      });
      if (loaded) mcpToolsTokens += tokens;
      else mcpToolsDeferredTokens += tokens;
    } else if (loaded) {
      systemToolsTokens += tokens;
      systemTools.push({ name: tool.name, exposure: normalizeMcpExposure(tool.exposure), loaded, tokens });
    } else {
      systemToolsDeferredTokens += tokens;
      systemTools.push({ name: tool.name, exposure: normalizeMcpExposure(tool.exposure), loaded, tokens });
    }
  }

  systemTools.sort(
    (a, b) => Number(b.loaded) - Number(a.loaded) || b.tokens - a.tokens || a.name.localeCompare(b.name),
  );

  mcpTools.sort(
    (a, b) => Number(b.loaded) - Number(a.loaded) || b.tokens - a.tokens || a.name.localeCompare(b.name),
  );

  const serverInstructions = parseMcpInstructions(mcpServersSectionText, namespaceToServerName);
  const mcpServersTokens = mcpServersSectionText
    ? (serverInstructions.length > 0
      ? serverInstructions.reduce((sum, item) => sum + item.tokens, 0)
      : estimateTextTokens(mcpServersSectionText))
    : 0;
  const codemodeMcp = parseCodemodeMcpInstructions(codemodeSectionText, namespaceToServerName);
  const instructionTokens = new Map<string, number>();
  for (const item of [...serverInstructions, ...codemodeMcp.instructions]) {
    instructionTokens.set(item.serverName, (instructionTokens.get(item.serverName) ?? 0) + item.tokens);
  }
  const mcpInstructions = [...instructionTokens]
    .map(([serverName, tokens]) => ({ serverName, tokens }))
    .sort((a, b) => b.tokens - a.tokens || a.serverName.localeCompare(b.serverName));
  const mcpInstructionsTokens = mcpServersTokens
    + codemodeMcp.instructions.reduce((sum, item) => sum + item.tokens, 0);
  if (codemodeMcp.otherTokens > 0) {
    systemPromptTokens += codemodeMcp.otherTokens;
    namedSectionTokens.set('codemode', codemodeMcp.otherTokens);
  }

  const systemPromptSections: ContextBreakdownPromptSection[] = [];
  if (systemMessage?.sections) {
    if (basePromptTokens > 0) systemPromptSections.push({ name: 'base', tokens: basePromptTokens });
    for (const [name, tokens] of namedSectionTokens) {
      if (tokens <= 0) continue;
      const existing = systemPromptSections.find((section) => section.name === name);
      if (existing !== undefined) existing.tokens += tokens;
      else systemPromptSections.push({ name, tokens });
    }
    systemPromptSections.sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
  } else if (systemPromptTokens > 0) {
    systemPromptSections.push({ name: 'base', tokens: systemPromptTokens });
  }

  const visibleSkills = session.resourceLoader.getSkills().skills.filter((skill) => !skill.disableModelInvocation);
  const skillsTokens = skillsSectionText ? estimateTextTokens(skillsSectionText) : 0;
  let skills: ContextBreakdownSkill[] = [];
  if (skillsTokens > 0 && visibleSkills.length > 0) {
    const weights = visibleSkills.map(
      (skill) => skill.name.length + skill.description.length + skill.filePath.length + 64,
    );
    const allocated = allocateByWeight(skillsTokens, weights);
    skills = visibleSkills
      .map((skill, index) => ({
        name: skill.name,
        path: skill.filePath,
        scope: resolveSkillScope(skill, resolvedCwd),
        tokens: allocated[index] ?? 0,
      }))
      .sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
  }

  const usage = session.getContextUsage();
  const activeModel = session.routedModel?.model ?? session.model;
  const usageWindow = usage?.contextWindow ?? 0;
  const modelWindow = activeModel?.contextWindow ?? 0;
  const contextWindow = usageWindow > 0
    ? usageWindow
    : modelWindow > 0
      ? modelWindow
      : DEFAULT_CONTEXT_WINDOW;
  const branchState = inspectBranchCompactionState(session);
  const compacted = branchState.compactedWithoutReply || (usage !== undefined && usage.tokens === null);
  const hasReporting = branchState.hasReportingAssistant;

  const staticUsed =
    systemPromptTokens
    + systemToolsTokens
    + mcpToolsTokens
    + mcpInstructionsTokens
    + memoryFilesTokens
    + skillsTokens;

  let measured = false;
  let messagesTokens = 0;
  if (!compacted) {
    if (hasReporting && usage?.tokens != null) {
      measured = true;
      messagesTokens = Math.max(0, usage.tokens - staticUsed);
    } else {
      messagesTokens = estimateConversationMessageTokens(session.messages);
    }
  }

  const usedTokens = staticUsed + messagesTokens;

  const categories: ContextBreakdownCategory[] = [];
  const usedEntries: Array<[ContextBreakdownCategory['id'], number]> = [
    ['messages', messagesTokens],
    ['skills', skillsTokens],
    ['system_prompt', systemPromptTokens],
    ['mcp_tools', mcpToolsTokens],
    ['memory_files', memoryFilesTokens],
    ['system_tools', systemToolsTokens],
    ['mcp_instructions', mcpInstructionsTokens],
  ];
  for (const [id, tokens] of usedEntries) {
    if (tokens > 0) categories.push({ id, kind: 'used', tokens });
  }
  if (!compacted && contextWindow > 0) {
    categories.push({ id: 'free_space', kind: 'free', tokens: Math.max(0, contextWindow - usedTokens) });
  }
  if (mcpToolsDeferredTokens > 0) {
    categories.push({ id: 'mcp_tools_deferred', kind: 'deferred', tokens: mcpToolsDeferredTokens });
  }
  if (systemToolsDeferredTokens > 0) {
    categories.push({ id: 'system_tools_deferred', kind: 'deferred', tokens: systemToolsDeferredTokens });
  }

  const messageBreakdown = !compacted && messagesTokens > 0
    ? computeMessageSplit(session.messages, messagesTokens)
    : undefined;

  const breakdown: SessionContextBreakdown = {
    model: activeModel ? `${activeModel.provider}/${activeModel.id}` : null,
    contextWindow,
    usedTokens,
    compacted,
    measured,
    categories,
    memoryFiles,
    mcpTools,
    mcpInstructions,
    skills,
  };
  if (messageBreakdown !== undefined) breakdown.messageBreakdown = messageBreakdown;
  if (systemPromptSections.length > 0) breakdown.systemPromptSections = systemPromptSections;
  if (systemTools.length > 0) breakdown.systemTools = systemTools;
  const branch = session.sessionManager.getBranch();
  const cacheScan = scanBranchCacheMisses(branch, session.modelRuntime);
  if (cacheScan.reportedCache) breakdown.cacheWaste = cacheScan.totals;
  const trendSteps = buildTrendSteps(branch, contextWindow, staticUsed, cacheScan.missesByEntryId);
  if (trendSteps.length > 0) breakdown.trendSteps = trendSteps;
  const events = extractBranchEvents(branch, cacheScan.missesByEntryId);
  if (events.length > 0) breakdown.events = events;
  return breakdown;
}
