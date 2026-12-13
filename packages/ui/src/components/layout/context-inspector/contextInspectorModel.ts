import { z } from 'zod';

import type {
  ContextBreakdownEvent,
  ContextBreakdownEventKind,
  SessionContextBreakdown,
} from '@pialo/contracts';
import type { ContextBreakdownRow, ContextBreakdownView } from '@/components/chat/work-status/contextBreakdownView';
import type { AssistantMessage, JsonValue, Message, Part } from '@/lib/pi/model';
import { isShellTool, normalizeToolName, toolFileDiffs, toolInputPath } from '@/lib/pi/tools';
import { computeCacheHitRate } from '@/stores/utils/tokenUtils';
import {
  computeLoadedTurnsTimingSummary,
  type LoadedTurnsTimingSummary,
} from '@/components/chat/work-status/telemetry';

export type SessionMessageRecord = { info: Message; parts: Part[] };

export type InspectorUsage = {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  requestInput: number;
  output: number;
  reasoning: number | null;
  total: number;
  cacheHitPercent: number | null;
  cost: number | null;
};

export type FileActivityEntry = {
  path: string;
  name: string;
  directory: string;
  reads: number;
  edits: number;
  addedLines: number;
  removedLines: number;
  tokens: number;
};

export type CommandActivityEntry = {
  id: string;
  command: string;
  program: string;
  status: 'completed' | 'error' | 'running';
  exitCode: number | null;
  durationMs: number | null;
  outputTokens: number;
  toolCallId?: string;
  entryId?: string;
};

export type ProgramCount = { program: string; count: number };

export type CommandActivity = {
  entries: CommandActivityEntry[];
  programCounts: ProgramCount[];
};

export type InspectorEventKind = ContextBreakdownEventKind | 'skill_load' | 'spike';

export type InspectorEvent = {
  id: string;
  kind: InspectorEventKind;
  timestamp: number;
  entryId?: string;
  summary?: string;
  tokensBefore?: number;
  tokensAfter?: number;
  fromModel?: string;
  toModel?: string;
  label?: string;
};

export type SessionTelemetrySummary = {
  timing: LoadedTurnsTimingSummary;
  cost: number | null;
  loadedCount: number;
  isPartialTail: boolean;
};

const stringValue = z.string().catch('');

const toTokenCount = (value: number | undefined): number =>
  value !== undefined && Number.isFinite(value) && value > 0 ? value : 0;

const jsonChars = (value: JsonValue): number => JSON.stringify(value)?.length ?? 0;

const partOutputText = (part: Extract<Part, { type: 'tool' }>): string => {
  if (part.state.status === 'completed') return part.state.output;
  if (part.state.status === 'error') return part.state.error;
  if (part.state.status === 'running') return part.state.output ?? '';
  return '';
};

const readCacheRead = (tokens: AssistantMessage['tokens']): number => {
  if (!tokens) return 0;
  return toTokenCount(tokens.cacheRead ?? tokens.cache?.read);
};

export const readAssistantUsage = (info: AssistantMessage): InspectorUsage | null => {
  if (info.finish === 'error') return null;
  const tokens = info.tokens;
  if (!tokens) return null;
  const input = toTokenCount(tokens.input);
  const output = toTokenCount(tokens.output);
  const cacheRead = readCacheRead(tokens);
  const cacheWrite = toTokenCount(tokens.cacheWrite ?? tokens.cache?.write);
  const requestInput = input + cacheRead + cacheWrite;
  const total = toTokenCount(tokens.total) || requestInput + output;
  if (total <= 0 || requestInput <= 0) return null;
  const reasoning = tokens.reasoning === undefined ? null : toTokenCount(tokens.reasoning);
  const cacheHit = computeCacheHitRate({ input, cache: { read: cacheRead, write: cacheWrite } });
  return {
    input,
    cacheRead,
    cacheWrite,
    requestInput,
    output,
    reasoning,
    total,
    cacheHitPercent: cacheHit.hasInput ? cacheHit.percent : null,
    cost: info.cost !== undefined && Number.isFinite(info.cost) ? info.cost : null,
  };
};

const filePathOf = (input: Record<string, JsonValue>): string => {
  const path = toolInputPath(input);
  if (path) return path;
  return stringValue.parse(input.path) || stringValue.parse(input.directory);
};

export type PathParts = { name: string; directory: string };

const splitPath = (path: string): PathParts => {
  const normalized = path.replace(/\\/g, '/');
  const separator = normalized.lastIndexOf('/');
  if (separator < 0) return { name: normalized, directory: '' };
  return { name: normalized.slice(separator + 1), directory: normalized.slice(0, separator) };
};

export function aggregateFileActivity(records: readonly SessionMessageRecord[]): FileActivityEntry[] {
  const files = new Map<string, FileActivityEntry>();
  const ensure = (path: string): FileActivityEntry => {
    const existing = files.get(path);
    if (existing) return existing;
    const created: FileActivityEntry = {
      path,
      ...splitPath(path),
      reads: 0,
      edits: 0,
      addedLines: 0,
      removedLines: 0,
      tokens: 0,
    };
    files.set(path, created);
    return created;
  };
  for (const record of records) {
    for (const part of record.parts) {
      if (part.type !== 'tool') continue;
      const tool = normalizeToolName(part.tool);
      const path = filePathOf(part.state.input);
      if (!path) continue;
      const tokens = Math.ceil((jsonChars(part.state.input) + partOutputText(part).length) / 4);
      if (tool === 'read' || tool === 'grep' || tool === 'glob') {
        const entry = ensure(path);
        entry.reads += 1;
        entry.tokens += tokens;
        continue;
      }
      if (tool === 'edit' || tool === 'write' || tool === 'patch') {
        const entry = ensure(path);
        entry.edits += 1;
        entry.tokens += tokens;
        const metadata = part.state.status === 'pending' ? undefined : part.state.metadata;
        for (const diff of toolFileDiffs(metadata)) {
          entry.addedLines += diff.additions ?? 0;
          entry.removedLines += diff.deletions ?? 0;
        }
      }
    }
  }
  return [...files.values()].sort(
    (left, right) => right.tokens - left.tokens || left.path.localeCompare(right.path),
  );
}

const commandStatus = (status: 'pending' | 'running' | 'completed' | 'error'): CommandActivityEntry['status'] => {
  if (status === 'error') return 'error';
  if (status === 'running' || status === 'pending') return 'running';
  return 'completed';
};

export function aggregateCommandActivity(records: readonly SessionMessageRecord[]): CommandActivity {
  const entries: CommandActivityEntry[] = [];
  for (const record of records) {
    if (record.info.role === 'shell') {
      const shell = record.info;
      const command = shell.command.trim();
      if (!command) continue;
      const shellEntry: CommandActivityEntry = {
        id: shell.id,
        command,
        program: command.split(/\s+/)[0] ?? command,
        status: shell.status === 'exited' ? (shell.exit !== undefined && shell.exit !== 0 ? 'error' : 'completed') : shell.status === 'running' ? 'running' : 'error',
        exitCode: shell.exit ?? null,
        durationMs: shell.time.completed !== undefined ? shell.time.completed - shell.time.created : null,
        outputTokens: Math.ceil((shell.output?.output.length ?? 0) / 4),
        entryId: shell.entryID ?? shell.id,
      };
      entries.push(shellEntry);
      continue;
    }
    for (const part of record.parts) {
      if (part.type !== 'tool' || !isShellTool(part.tool)) continue;
      const command = stringValue.parse(part.state.input.command).trim();
      if (!command) continue;
      const duration = part.state.status === 'completed' || part.state.status === 'error'
        ? part.state.time.end - part.state.time.start
        : null;
      const toolEntry: CommandActivityEntry = {
        id: part.id,
        command,
        program: command.split(/\s+/)[0] ?? command,
        status: commandStatus(part.state.status),
        exitCode: null,
        durationMs: duration,
        outputTokens: Math.ceil(partOutputText(part).length / 4),
        toolCallId: part.callID,
      };
      if (record.info.entryID !== undefined) toolEntry.entryId = record.info.entryID;
      entries.push(toolEntry);
    }
  }
  const counts = new Map<string, number>();
  for (const entry of entries) {
    counts.set(entry.program, (counts.get(entry.program) ?? 0) + 1);
  }
  return {
    entries,
    programCounts: [...counts.entries()]
      .map(([program, count]) => ({ program, count }))
      .sort((left, right) => right.count - left.count || left.program.localeCompare(right.program)),
  };
}

export function mergeContextEvents(
  serverEvents: readonly ContextBreakdownEvent[] | undefined,
  records: readonly SessionMessageRecord[],
): InspectorEvent[] {
  const events: InspectorEvent[] = [...(serverEvents ?? [])];
  for (const record of records) {
    const info = record.info;
    if (info.role === 'user' && info.skills) {
      for (const skill of info.skills) {
        events.push({
          id: `${info.id}:skill:${skill.id}`,
          kind: 'skill_load',
          timestamp: info.time.created,
          label: skill.name,
        });
      }
    }
    if (info.role === 'skill') {
      events.push({
        id: `${info.id}:skill`,
        kind: 'skill_load',
        timestamp: info.time.created,
        label: info.name,
      });
    }
  }
  return events.sort((left, right) => right.timestamp - left.timestamp || left.id.localeCompare(right.id));
}

export function computeSessionTelemetrySummary(
  records: readonly SessionMessageRecord[],
  totalSessionMessages: number | null | undefined,
): SessionTelemetrySummary {
  let cost: number | null = null;
  for (const record of records) {
    if (record.info.role !== 'assistant') continue;
    const usage = readAssistantUsage(record.info);
    if (!usage || usage.cost === null) continue;
    cost = (cost ?? 0) + usage.cost;
  }
  const loadedCount = records.length;
  return {
    timing: computeLoadedTurnsTimingSummary(records),
    cost,
    loadedCount,
    isPartialTail: totalSessionMessages !== null && totalSessionMessages !== undefined && totalSessionMessages > loadedCount,
  };
}

export type OverviewBreakdownGroupId = 'tool_results' | 'assistant' | 'system' | 'tool_defs' | 'user';

export type OverviewBreakdownItemKind =
  | 'top_tool'
  | 'message_split'
  | 'prompt_section'
  | 'instruction_file'
  | 'skill'
  | 'mcp_instruction'
  | 'system_tool'
  | 'mcp_server';

export type OverviewBreakdownItem = {
  id: string;
  kind: OverviewBreakdownItemKind;
  name: string;
  tokens: number;
  detail?: string;
  calls?: number;
  loaded?: boolean;
  scope?: 'global' | 'project' | 'builtin' | 'user' | 'alias';
};

export type OverviewBreakdownGroup = {
  id: OverviewBreakdownGroupId;
  color: string;
  tokens: number;
  percent: number | null;
  items: OverviewBreakdownItem[];
};

export type OverviewResourceGroupId =
  | 'loaded_mcp_tools'
  | 'memory_files'
  | 'skills'
  | 'deferred_mcp_tools'
  | 'deferred_system_tools';

type OverviewResourceEntry = {
  id: string;
  name: string;
  detail?: string;
  path?: string;
  scope?: 'global' | 'project' | 'builtin' | 'user' | 'alias';
  tokens: number;
  action: 'file' | 'mcp' | 'none';
};

export type OverviewResourceGroup = {
  id: OverviewResourceGroupId;
  count: number;
  tokens: number;
  items: OverviewResourceEntry[];
};

type OverviewBreakdownModel = {
  groups: OverviewBreakdownGroup[];
  freeRow: ContextBreakdownRow | null;
  deferredRows: ContextBreakdownRow[];
  resources: OverviewResourceGroup[];
  sinceLastUpdateTokens: number;
  loadedSkillCount: number;
  fallback: boolean;
  compacted: boolean;
};

const OVERVIEW_BREAKDOWN_COLORS = {
  tool_results: 'var(--chart-3)',
  assistant: 'var(--chart-1)',
  system: 'var(--muted-foreground)',
  tool_defs: 'var(--chart-5)',
  user: 'var(--chart-2)',
} satisfies Record<OverviewBreakdownGroupId, string>;

const categoryTokens = (view: ContextBreakdownView, ids: readonly string[]): number => {
  let total = 0;
  for (const row of view.usedRows) {
    if (!ids.includes(row.id)) continue;
    total += row.tokens;
  }
  return total;
};

const groupPercent = (tokens: number, contextWindow: number): number | null => (
  contextWindow > 0 ? (tokens / contextWindow) * 100 : null
);

const buildResourceGroups = (serverBreakdown: SessionContextBreakdown | null): OverviewResourceGroup[] => {
  if (serverBreakdown === null) return [];
  const groups: OverviewResourceGroup[] = [];

  const loadedMcp = serverBreakdown.mcpTools.filter((tool) => tool.loaded);
  if (loadedMcp.length > 0) {
    groups.push({
      id: 'loaded_mcp_tools',
      count: loadedMcp.length,
      tokens: loadedMcp.reduce((sum, tool) => sum + tool.tokens, 0),
      items: loadedMcp.map((tool) => ({
        id: `loaded-mcp:${tool.name}`,
        name: tool.toolName,
        detail: tool.serverName,
        tokens: tool.tokens,
        action: 'mcp',
      })),
    });
  }

  if (serverBreakdown.memoryFiles.length > 0) {
    groups.push({
      id: 'memory_files',
      count: serverBreakdown.memoryFiles.length,
      tokens: serverBreakdown.memoryFiles.reduce((sum, file) => sum + file.tokens, 0),
      items: serverBreakdown.memoryFiles.map((file) => {
        const parts = splitPath(file.path);
        return {
          id: `memory-file:${file.path}`,
          name: parts.name || file.path,
          detail: parts.directory || file.path,
          path: file.path,
          scope: file.scope,
          tokens: file.tokens,
          action: 'file',
        };
      }),
    });
  }

  if (serverBreakdown.skills.length > 0) {
    groups.push({
      id: 'skills',
      count: serverBreakdown.skills.length,
      tokens: serverBreakdown.skills.reduce((sum, skill) => sum + skill.tokens, 0),
      items: serverBreakdown.skills.map((skill) => ({
        id: `resource-skill:${skill.path}`,
        name: skill.name,
        detail: skill.path,
        path: skill.path,
        scope: skill.scope,
        tokens: skill.tokens,
        action: 'file',
      })),
    });
  }

  const deferredMcp = serverBreakdown.mcpTools.filter((tool) => !tool.loaded);
  if (deferredMcp.length > 0) {
    groups.push({
      id: 'deferred_mcp_tools',
      count: deferredMcp.length,
      tokens: deferredMcp.reduce((sum, tool) => sum + tool.tokens, 0),
      items: deferredMcp.map((tool) => ({
        id: `deferred-mcp:${tool.name}`,
        name: tool.toolName,
        detail: tool.serverName,
        tokens: tool.tokens,
        action: 'mcp',
      })),
    });
  }

  const deferredSystem = (serverBreakdown.systemTools ?? []).filter((tool) => !tool.loaded);
  if (deferredSystem.length > 0) {
    groups.push({
      id: 'deferred_system_tools',
      count: deferredSystem.length,
      tokens: deferredSystem.reduce((sum, tool) => sum + tool.tokens, 0),
      items: deferredSystem.map((tool) => ({
        id: `deferred-sys:${tool.name}`,
        name: tool.name,
        tokens: tool.tokens,
        action: 'none',
      })),
    });
  }

  return groups;
};

export function latestCompactionTimestamp(
  serverBreakdown: SessionContextBreakdown | null,
  records: readonly SessionMessageRecord[],
): number | null {
  let latest: number | null = null;
  for (const event of serverBreakdown?.events ?? []) {
    if (event.kind !== 'compaction' || !Number.isFinite(event.timestamp) || event.timestamp <= 0) continue;
    if (latest === null || event.timestamp > latest) latest = event.timestamp;
  }
  for (const record of records) {
    const info = record.info;
    if (info.role !== 'compaction' || info.status !== 'completed') continue;
    const timestamp = info.time.created;
    if (!Number.isFinite(timestamp) || timestamp <= 0) continue;
    if (latest === null || timestamp > latest) latest = timestamp;
  }
  return latest;
}

export function buildOverviewBreakdownGroups(
  view: ContextBreakdownView | null,
  serverBreakdown: SessionContextBreakdown | null,
  loadedSkillCount: number,
): OverviewBreakdownModel {
  const resources = buildResourceGroups(serverBreakdown);
  if (view === null) {
    return {
      groups: [],
      freeRow: null,
      deferredRows: [],
      resources,
      sinceLastUpdateTokens: 0,
      loadedSkillCount,
      fallback: true,
      compacted: false,
    };
  }
  const sinceLastUpdateTokens = Math.max(0, view.usedRows.find((row) => row.id === 'since_last_update')?.tokens ?? 0);
  if (view.compacted) {
    return {
      groups: [],
      freeRow: view.freeRow,
      deferredRows: view.deferredRows,
      resources,
      sinceLastUpdateTokens,
      loadedSkillCount,
      fallback: serverBreakdown === null,
      compacted: true,
    };
  }
  if (serverBreakdown === null) {
    const systemTokens = categoryTokens(view, ['system_prompt', 'memory_files', 'skills', 'mcp_instructions']);
    const conversationTokens = categoryTokens(view, ['messages']);
    const toolTokens = categoryTokens(view, ['system_tools', 'mcp_tools']);
    const groups: OverviewBreakdownGroup[] = [
      {
        id: 'assistant',
        color: OVERVIEW_BREAKDOWN_COLORS.assistant,
        tokens: conversationTokens,
        percent: groupPercent(conversationTokens, view.contextWindow),
        items: [],
      },
      {
        id: 'system',
        color: OVERVIEW_BREAKDOWN_COLORS.system,
        tokens: systemTokens,
        percent: groupPercent(systemTokens, view.contextWindow),
        items: [],
      },
      {
        id: 'tool_defs',
        color: OVERVIEW_BREAKDOWN_COLORS.tool_defs,
        tokens: toolTokens,
        percent: groupPercent(toolTokens, view.contextWindow),
        items: [],
      },
    ];
    return {
      groups: groups.filter((group) => group.tokens > 0),
      freeRow: view.freeRow,
      deferredRows: view.deferredRows,
      resources,
      sinceLastUpdateTokens,
      loadedSkillCount,
      fallback: true,
      compacted: false,
    };
  }

  const split = serverBreakdown.messageBreakdown;
  const toolResultTokens = split?.toolResults ?? 0;
  const assistantTextTokens = split?.assistantTextAndCalls ?? 0;
  const reasoningTokens = split?.reasoning ?? 0;
  const userTokens = split?.userAndAttachments ?? 0;
  const systemTokens = categoryTokens(view, ['system_prompt', 'memory_files', 'skills', 'mcp_instructions']);
  const toolDefinitionTokens = categoryTokens(view, ['system_tools', 'mcp_tools']);

  const toolResultItems: OverviewBreakdownItem[] = (split?.topTools ?? []).map((tool) => ({
    id: `top-tool:${tool.name}`,
    kind: 'top_tool',
    name: tool.name,
    tokens: tool.tokens,
    calls: tool.calls,
  }));

  const assistantItems: OverviewBreakdownItem[] = [];
  if (assistantTextTokens > 0) {
    assistantItems.push({
      id: 'assistant:text-and-calls',
      kind: 'message_split',
      name: 'assistantTextAndCalls',
      tokens: assistantTextTokens,
    });
  }
  if (reasoningTokens > 0) {
    assistantItems.push({
      id: 'assistant:reasoning',
      kind: 'message_split',
      name: 'reasoning',
      tokens: reasoningTokens,
    });
  }

  const systemItems: OverviewBreakdownItem[] = [];
  for (const section of serverBreakdown.systemPromptSections ?? []) {
    systemItems.push({
      id: `prompt-section:${section.name}`,
      kind: 'prompt_section',
      name: section.name,
      tokens: section.tokens,
    });
  }
  for (const file of serverBreakdown.memoryFiles) {
    systemItems.push({
      id: `instruction-file:${file.path}`,
      kind: 'instruction_file',
      name: file.path,
      tokens: file.tokens,
      scope: file.scope,
    });
  }
  for (const skill of serverBreakdown.skills) {
    systemItems.push({
      id: `skill:${skill.path}`,
      kind: 'skill',
      name: skill.name,
      detail: skill.path,
      tokens: skill.tokens,
      scope: skill.scope,
    });
  }
  for (const instruction of serverBreakdown.mcpInstructions) {
    systemItems.push({
      id: `mcp-instruction:${instruction.serverName}`,
      kind: 'mcp_instruction',
      name: instruction.serverName,
      tokens: instruction.tokens,
    });
  }

  const toolDefinitionItems: OverviewBreakdownItem[] = [];
  for (const tool of serverBreakdown.systemTools ?? []) {
    toolDefinitionItems.push({
      id: `system-tool:${tool.name}`,
      kind: 'system_tool',
      name: tool.name,
      tokens: tool.tokens,
      loaded: tool.loaded,
    });
  }
  const mcpServers = new Map<string, { tokens: number; loaded: boolean }>();
  for (const tool of serverBreakdown.mcpTools) {
    const server = mcpServers.get(tool.serverName) ?? { tokens: 0, loaded: false };
    server.tokens += tool.tokens;
    server.loaded = server.loaded || tool.loaded;
    mcpServers.set(tool.serverName, server);
  }
  for (const [serverName, server] of mcpServers) {
    toolDefinitionItems.push({
      id: `mcp-server:${serverName}`,
      kind: 'mcp_server',
      name: serverName,
      tokens: server.tokens,
      loaded: server.loaded,
    });
  }

  const groups: OverviewBreakdownGroup[] = [
    {
      id: 'tool_results',
      color: OVERVIEW_BREAKDOWN_COLORS.tool_results,
      tokens: toolResultTokens,
      percent: groupPercent(toolResultTokens, view.contextWindow),
      items: toolResultItems,
    },
    {
      id: 'assistant',
      color: OVERVIEW_BREAKDOWN_COLORS.assistant,
      tokens: assistantTextTokens + reasoningTokens,
      percent: groupPercent(assistantTextTokens + reasoningTokens, view.contextWindow),
      items: assistantItems,
    },
    {
      id: 'system',
      color: OVERVIEW_BREAKDOWN_COLORS.system,
      tokens: systemTokens,
      percent: groupPercent(systemTokens, view.contextWindow),
      items: systemItems,
    },
    {
      id: 'tool_defs',
      color: OVERVIEW_BREAKDOWN_COLORS.tool_defs,
      tokens: toolDefinitionTokens,
      percent: groupPercent(toolDefinitionTokens, view.contextWindow),
      items: toolDefinitionItems,
    },
    {
      id: 'user',
      color: OVERVIEW_BREAKDOWN_COLORS.user,
      tokens: userTokens,
      percent: groupPercent(userTokens, view.contextWindow),
      items: [],
    },
  ];

  return {
    groups: groups.filter((group) => group.tokens > 0 || group.items.length > 0),
    freeRow: view.freeRow,
    deferredRows: view.deferredRows,
    resources,
    sinceLastUpdateTokens,
    loadedSkillCount,
    fallback: false,
    compacted: false,
  };
}

export type TrendStepFlag = 'compaction' | 'spike' | 'cache_miss';

export type TrendStepPoint = {
  id: string;
  stepId: string | null;
  index: number;
  turn: number;
  role: 'assistant' | 'compaction';
  timestamp: number;
  windowTokens: number | null;
  delta: number | null;
  prefixTokens: number | null;
  assistantTokens: number | null;
  toolResultTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  uncachedInputTokens: number | null;
  cacheHitPercent: number | null;
  durationMs: number | null;
  outputTokens: number | null;
  cost: number | null;
  flag: TrendStepFlag | null;
  missedCost?: number;
};

const trendDuration = (info: Message): number | null => {
  const responseCompleted = 'responseCompleted' in info.time ? info.time.responseCompleted : undefined;
  const completed = 'completed' in info.time ? info.time.completed : undefined;
  const created = info.time.created;
  const end = responseCompleted ?? completed;
  if (end === undefined || !Number.isFinite(end) || !Number.isFinite(created)) return null;
  return Math.max(0, end - created);
};

export function buildTrendSeries(
  records: readonly SessionMessageRecord[],
  serverBreakdown: SessionContextBreakdown | null,
): TrendStepPoint[] {
  const serverSteps = serverBreakdown?.trendSteps;
  if (serverSteps !== undefined && serverSteps.length > 0) {
    return serverSteps.map((step) => {
      const point: TrendStepPoint = {
        id: `step:${step.entryId}`,
        stepId: step.entryId,
        index: step.index,
        turn: step.turn,
        role: step.role,
        timestamp: step.timestamp,
        windowTokens: step.windowTokens,
        delta: step.delta,
        prefixTokens: step.prefixTokens,
        assistantTokens: step.assistantTokens,
        toolResultTokens: step.toolResultTokens,
        cacheReadTokens: step.cacheReadTokens,
        cacheWriteTokens: step.cacheWriteTokens,
        uncachedInputTokens: step.uncachedInputTokens,
        cacheHitPercent: step.cacheHitPercent,
        durationMs: step.durationMs,
        outputTokens: step.outputTokens ?? null,
        cost: step.cost,
        flag: step.flag,
      };
      if (step.missedCost !== undefined) point.missedCost = step.missedCost;
      return point;
    });
  }

  const points: TrendStepPoint[] = [];
  let turn = 0;
  let index = 0;
  let previousWindow: number | null = null;
  for (const record of records) {
    const info = record.info;
    if (info.role === 'user') {
      turn += 1;
      continue;
    }
    if (info.role === 'compaction') {
      if (info.status !== 'completed') continue;
      points.push({
        id: `step:${info.entryID ?? info.id}`,
        stepId: info.entryID ?? null,
        index,
        turn,
        role: 'compaction',
        timestamp: info.time.created,
        windowTokens: null,
        delta: null,
        prefixTokens: null,
        assistantTokens: null,
        toolResultTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        uncachedInputTokens: null,
        cacheHitPercent: null,
        durationMs: trendDuration(info),
        outputTokens: null,
        cost: null,
        flag: 'compaction',
      });
      previousWindow = null;
      index += 1;
      continue;
    }
    if (info.role !== 'assistant') continue;
    const usage = readAssistantUsage(info);
    const windowTokens = usage?.requestInput ?? null;
    const delta = usage !== null && previousWindow !== null ? Math.max(0, usage.requestInput - previousWindow) : null;
    points.push({
      id: `step:${info.entryID ?? info.id}`,
      stepId: info.entryID ?? null,
      index,
      turn,
      role: 'assistant',
      timestamp: info.time.created,
      windowTokens,
      delta,
      prefixTokens: null,
      assistantTokens: null,
      toolResultTokens: null,
      cacheReadTokens: usage?.cacheRead ?? null,
      cacheWriteTokens: usage?.cacheWrite ?? null,
      uncachedInputTokens: usage?.input ?? null,
      cacheHitPercent: usage?.cacheHitPercent ?? null,
      durationMs: trendDuration(info),
      outputTokens: usage?.output ?? null,
      cost: usage?.cost ?? null,
      flag: null,
    });
    if (windowTokens !== null) previousWindow = windowTokens;
    index += 1;
  }
  return points;
}

type LoadedStepsTimingSummary = {
  totalDurationMs: number | null;
  avgTokensPerSecond: number | null;
  stepCount: number;
};

export function summarizeLoadedStepsTiming(steps: readonly TrendStepPoint[]): LoadedStepsTimingSummary {
  let totalDurationMs = 0;
  let timedSteps = 0;
  let rateDurationMs = 0;
  let rateOutputTokens = 0;
  for (const step of steps) {
    if (step.role !== 'assistant') continue;
    if (step.durationMs !== null && step.durationMs > 0) {
      totalDurationMs += step.durationMs;
      timedSteps += 1;
      if (step.outputTokens !== null && step.outputTokens > 0) {
        rateDurationMs += step.durationMs;
        rateOutputTokens += step.outputTokens;
      }
    }
  }
  return {
    totalDurationMs: timedSteps > 0 ? totalDurationMs : null,
    avgTokensPerSecond: rateDurationMs > 0 ? Math.round((rateOutputTokens / rateDurationMs) * 1_000) : null,
    stepCount: steps.filter((step) => step.role === 'assistant').length,
  };
}

export {
  filterAndSortRequestItems,
  isRequestPrefixItem,
  resolveRequestTargetFocus,
  summarizeRequestItemPreview,
  type RequestInspectTarget,
  type RequestItemFilter,
  type RequestItemSort,
} from './contextRequestModel';
