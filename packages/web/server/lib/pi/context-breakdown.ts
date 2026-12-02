import fs from 'node:fs';
import path from 'node:path';

import {
  calculateContextTokens,
  estimateTokens,
  getLatestCompactionEntry,
  type AgentSession,
  type ResourceLoader,
  type Skill,
  type ToolInfo,
} from '@earendil-works/pi-coding-agent';
import { getCurrentSystemMessage, getSystemMessageText } from '@earendil-works/pi-ai';
import type {
  ContextBreakdownCategory,
  ContextBreakdownMcpInstruction,
  ContextBreakdownMcpTool,
  ContextBreakdownMcpToolExposure,
  ContextBreakdownMemoryFile,
  ContextBreakdownSkill,
  SessionContextBreakdown,
} from '@pialo/contracts';

const DEFAULT_CONTEXT_WINDOW = 200_000;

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

function isMcpTool(name: string): boolean {
  return name.startsWith('mcp__') || MCP_RESOURCE_TOOLS.has(name);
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
    ? (nsName.startsWith('mcp__') ? nsName.slice('mcp__'.length) : nsName)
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
      const serverName = namespaceToServerName.get(rawName)
        ?? (rawName.startsWith('mcp__') ? rawName.slice('mcp__'.length) : rawName);
      return { serverName, weight: line.length };
    })
    .filter((item): item is { serverName: string; weight: number } => item !== null);

  if (lines.length === 0) return [];
  const allocated = allocateByWeight(totalTokens, lines.map((item) => item.weight));
  return lines
    .map((item, index) => ({
      serverName: item.serverName,
      tokens: allocated[index] ?? 0,
    }))
    .sort((a, b) => b.tokens - a.tokens || a.serverName.localeCompare(b.serverName));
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

export function computeSessionContextBreakdown(
  session: ContextBreakdownSessionInput,
  cwd: string,
): SessionContextBreakdown {
  const resolvedCwd = normalizePathSafe(cwd);

  const systemMessage = getCurrentSystemMessage(session.messages);
  let projectContextText = '';
  let skillsSectionText = '';
  let mcpServersSectionText = '';
  let systemPromptTokens = 0;

  if (systemMessage?.sections) {
    systemPromptTokens += estimateTextTokens(getSystemMessageText({
      role: 'system',
      content: systemMessage.content,
      timestamp: systemMessage.timestamp,
    }));
    for (const [name, text] of Object.entries(systemMessage.sections)) {
      if (!text) continue;
      if (name === 'project_context') projectContextText = text;
      else if (name === 'skills') skillsSectionText = text;
      else if (name === 'mcp_servers') mcpServersSectionText = text;
      else systemPromptTokens += estimateTextTokens(text);
    }
  } else {
    const fullPrompt = session.systemPrompt || '';
    projectContextText = extractXmlTag(fullPrompt, 'project_context');
    skillsSectionText = extractXmlTag(fullPrompt, 'skills');
    mcpServersSectionText = extractXmlTag(fullPrompt, 'mcp_servers');
    systemPromptTokens = Math.max(
      0,
      estimateTextTokens(fullPrompt)
        - estimateTextTokens(projectContextText)
        - estimateTextTokens(skillsSectionText)
        - estimateTextTokens(mcpServersSectionText),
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
    } else {
      systemToolsDeferredTokens += tokens;
    }
  }

  mcpTools.sort(
    (a, b) => Number(b.loaded) - Number(a.loaded) || b.tokens - a.tokens || a.name.localeCompare(b.name),
  );

  const mcpInstructions = parseMcpInstructions(mcpServersSectionText, namespaceToServerName);
  const mcpInstructionsTokens = mcpServersSectionText
    ? (mcpInstructions.length > 0
      ? mcpInstructions.reduce((sum, item) => sum + item.tokens, 0)
      : estimateTextTokens(mcpServersSectionText))
    : 0;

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
  const contextWindow = usage?.contextWindow ?? activeModel?.contextWindow ?? DEFAULT_CONTEXT_WINDOW;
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

  return {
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
}
