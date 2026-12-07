import {
  buildSessionProjection,
  estimateTokens,
  type AgentSession,
  type SessionEntry,
  type ToolInfo,
} from '@earendil-works/pi-coding-agent';
import {
  contentText,
  getCurrentSystemMessage,
  getCurrentTools,
  getDeclaredTools,
  getSystemMessageText,
} from '@earendil-works/pi-ai';
import type { SystemMessage, Tool } from '@earendil-works/pi-ai';
import type {
  ContextBreakdownTrendFlag,
  ContextRequestItem,
  ContextRequestItemCategory,
  ContextRequestItemKind,
  ContextRequestStepRef,
  SessionContextRequestSnapshot,
  WireJson,
} from '@pialo/contracts';

import { scanBranchCacheMisses, type CacheMissDetail } from './context-cache-stats.js';
import { PiHostError } from './errors.js';
import { stripStructuredContentFromMessage } from './event-projection.js';
import type { ImageStore } from './image-store.js';
import {
  WIRE_FRAME_BUDGET_BYTES,
  WIRE_RPC_ENVELOPE_SLACK_BYTES,
  fitJsonToBudget,
  isWireRecord,
  limitJsonStrings,
  truncateUtf8Text,
  utf8Bytes,
} from './wire-frame-budget.js';

const DEFAULT_CONTEXT_WINDOW = 200_000;
const REQUEST_STEP_LIMIT = 120;
const ITEM_STRING_LIMIT = 64 * 1024;
const SPIKE_WINDOW_RATIO = 0.15;
const SPIKE_MIN_TOKENS = 20_000;
const TITLE_LIMIT = 80;

const PREFIX_CATEGORIES: ReadonlySet<ContextRequestItemCategory> = new Set(['system', 'tool_def']);

type AgentMessage = AgentSession['messages'][number];

interface ModelWindowRef {
  id: string;
  provider: string;
  contextWindow?: number;
}

export interface ContextRequestSessionInput {
  sessionId: string;
  model: ModelWindowRef | undefined;
  routedModel: { model: ModelWindowRef } | undefined;
  systemPrompt: string;
  resourceLoader: {
    getAgentsFiles(): { agentsFiles: Array<{ path: string; content: string }> };
  };
  sessionManager: {
    getBranch(): SessionEntry[];
    getLeafId(): string | null;
  };
  getAllTools(): Array<Pick<ToolInfo, 'name' | 'description' | 'parameters' | 'exposure'>>;
  getContextUsage(): { tokens: number | null; contextWindow: number; percent: number | null } | undefined;
}

interface TargetRequest {
  selectedStepId: string;
  targetLeafId: string | null;
  previousLeafId: string | null;
  totalTokens: number | null;
  compaction: boolean;
}

interface RequestStepBuild {
  steps: ContextRequestStepRef[];
  stepIndexByEntry: Map<string, number>;
}

function finiteTokens(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) ? Math.max(0, value) : 0;
}

function estimateTextTokens(text: string): number {
  return text.length > 0 ? Math.ceil(text.length / 4) : 0;
}

function promptTokensOf(usage: { input: number; cacheRead: number; cacheWrite: number }): number {
  return finiteTokens(usage.input) + finiteTokens(usage.cacheRead) + finiteTokens(usage.cacheWrite);
}

function isReportingAssistant(entry: SessionEntry): entry is Extract<SessionEntry, { type: 'message' }> & {
  message: { role: 'assistant' };
} {
  if (entry.type !== 'message' || entry.message.role !== 'assistant') return false;
  return entry.message.stopReason !== 'aborted' && entry.message.stopReason !== 'error';
}

function reportingAssistants(branch: readonly SessionEntry[]) {
  return branch.filter(isReportingAssistant);
}

function resolveTarget(
  branch: readonly SessionEntry[],
  leafId: string | null,
  requestedStepId: string,
): TargetRequest {
  const branchIds = new Set(branch.map((entry) => entry.id));
  const leafInBranch = (id: string | null): string | null => (id !== null && branchIds.has(id) ? id : null);

  if (requestedStepId === 'current') {
    const assistants = reportingAssistants(branch);
    const lastAssistant = assistants[assistants.length - 1];
    const previousLeafId = lastAssistant !== undefined && leafId === lastAssistant.id
      ? leafInBranch(lastAssistant.parentId)
      : (lastAssistant?.id ?? null);
    return {
      selectedStepId: 'current',
      targetLeafId: leafInBranch(leafId),
      previousLeafId,
      totalTokens: null,
      compaction: branch.some((entry) => entry.type === 'compaction'),
    };
  }

  const target = branch.find((entry) => entry.id === requestedStepId);
  if (target === undefined) {
    throw new PiHostError('ENTRY_NOT_FOUND', `Unknown context request step: ${requestedStepId}`);
  }

  if (target.type === 'compaction') {
    return {
      selectedStepId: requestedStepId,
      targetLeafId: target.id,
      previousLeafId: leafInBranch(target.parentId),
      totalTokens: Number.isFinite(target.tokensBefore) ? Math.max(0, target.tokensBefore) : null,
      compaction: true,
    };
  }

  if (target.type === 'message' && target.message.role === 'assistant') {
    const index = branch.findIndex((entry) => entry.id === target.id);
    const priorAssistants = reportingAssistants(branch.slice(0, Math.max(0, index)));
    const previous = priorAssistants[priorAssistants.length - 1];
    return {
      selectedStepId: requestedStepId,
      targetLeafId: leafInBranch(target.parentId),
      previousLeafId: previous !== undefined ? leafInBranch(previous.parentId) : null,
      totalTokens: promptTokensOf(target.message.usage),
      compaction: branch.some((entry) => entry.type === 'compaction'),
    };
  }

  throw new PiHostError('ENTRY_NOT_FOUND', `Step ${requestedStepId} is not an assistant or compaction entry`);
}

function buildRequestSteps(
  branch: readonly SessionEntry[],
  contextWindow: number,
  misses: ReadonlyMap<string, CacheMissDetail>,
): RequestStepBuild {
  const steps: ContextRequestStepRef[] = [];
  const stepIndexByEntry = new Map<string, number>();
  let turn = 0;
  let index = 0;
  let previousWindow: number | null = null;

  for (const entry of branch) {
    if (entry.type === 'message' && entry.message.role === 'user') {
      turn += 1;
    } else if (entry.type === 'compaction') {
      const parsed = Date.parse(entry.timestamp);
      const tokensBefore = Number.isFinite(entry.tokensBefore) ? Math.max(0, entry.tokensBefore) : null;
      steps.push({
        id: entry.id,
        index,
        turn,
        role: 'compaction',
        label: `Step ${index + 1}`,
        timestamp: Number.isFinite(parsed) ? parsed : 0,
        windowTokens: tokensBefore,
        delta: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        uncachedInputTokens: null,
        cacheHitPercent: null,
        durationMs: null,
        flag: 'compaction',
      });
      stepIndexByEntry.set(entry.id, index);
      previousWindow = null;
      index += 1;
    } else if (isReportingAssistant(entry)) {
      const usage = entry.message.usage;
      const windowTokens = promptTokensOf(usage);
      const cacheReadTokens = finiteTokens(usage.cacheRead);
      const cacheWriteTokens = finiteTokens(usage.cacheWrite);
      const uncachedInputTokens = finiteTokens(usage.input);
      const delta = previousWindow === null ? null : Math.max(0, windowTokens - previousWindow);
      const miss = misses.get(entry.id);
      const spike = delta !== null && delta > Math.max(SPIKE_MIN_TOKENS, contextWindow * SPIKE_WINDOW_RATIO);
      const parsed = Date.parse(entry.timestamp);
      const step: ContextRequestStepRef = {
        id: entry.id,
        index,
        turn,
        role: 'assistant',
        label: `Step ${index + 1}`,
        timestamp: Number.isFinite(parsed) ? parsed : 0,
        windowTokens,
        delta,
        cacheReadTokens,
        cacheWriteTokens,
        uncachedInputTokens,
        cacheHitPercent: windowTokens > 0 ? (cacheReadTokens / windowTokens) * 100 : null,
        durationMs: entry.message.durationMs !== undefined && Number.isFinite(entry.message.durationMs)
          ? Math.max(0, entry.message.durationMs)
          : null,
        flag: miss !== undefined ? 'cache_miss' : spike ? 'spike' : null,
      };
      if (miss !== undefined) {
        step.missedCost = miss.missedCost;
        step.idleMs = miss.idleMs;
      }
      steps.push(step);
      stepIndexByEntry.set(entry.id, index);
      previousWindow = windowTokens;
      index += 1;
    }
  }

  return {
    steps: steps.slice(-REQUEST_STEP_LIMIT),
    stepIndexByEntry,
  };
}

function entryStepMap(branch: readonly SessionEntry[], stepIndexByEntry: ReadonlyMap<string, number>): Map<string, number> {
  const map = new Map<string, number>();
  let current = 0;
  for (const entry of branch) {
    const stepIndex = stepIndexByEntry.get(entry.id);
    if (stepIndex !== undefined) current = stepIndex;
    map.set(entry.id, current);
  }
  return map;
}

function mergeRuntimeTools(
  declared: readonly Tool[],
  runtime: readonly Pick<ToolInfo, 'name' | 'description' | 'parameters' | 'exposure'>[],
): Array<Pick<Tool, 'name' | 'description' | 'parameters'>> {
  const merged = new Map<string, Pick<Tool, 'name' | 'description' | 'parameters'>>();
  for (const tool of declared) {
    merged.set(tool.name, { name: tool.name, description: tool.description, parameters: tool.parameters });
  }
  for (const tool of runtime) {
    if (tool.exposure === 'hidden') continue;
    merged.set(tool.name, { name: tool.name, description: tool.description, parameters: tool.parameters });
  }
  return [...merged.values()];
}

function staticToolSchemas(tools: readonly Pick<Tool, 'name' | 'description' | 'parameters'>[]) {
  return Object.fromEntries(tools.map((tool) => [
    tool.name,
    {
      name: tool.name,
      description: tool.description,
      parameters: jsonSafe(tool.parameters),
    },
  ]));
}

type ToolParameters = Tool['parameters'];

function jsonSafe(value: ToolParameters | undefined): WireJson {
  if (value === undefined) return {};
  try {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) return {};
    // SAFETY: JSON round-trip produces only plain JSON values, which is exactly what WireJson models.
    return JSON.parse(serialized) as WireJson;
  } catch {
    return {};
  }
}

function boundedString(value: string) {
  if (utf8Bytes(value) <= ITEM_STRING_LIMIT) return { text: value, truncated: false };
  return { text: truncateUtf8Text(value, ITEM_STRING_LIMIT), truncated: true };
}

function titleOf(text: string, fallback: string): string {
  const single = text.replace(/\s+/g, ' ').trim();
  if (single.length === 0) return fallback;
  return single.length > TITLE_LIMIT ? `${single.slice(0, TITLE_LIMIT - 1)}…` : single;
}

const OPAQUE_MESSAGE_KEYS: ReadonlySet<string> = new Set([
  'thinkingSignature',
  'thoughtSignature',
  'structuredContent',
  'nestedCalls',
  'details',
]);

function dropOpaqueSignatures(value: WireJson): WireJson {
  if (Array.isArray(value)) return value.map((item) => dropOpaqueSignatures(item));
  if (!isWireRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !OPAQUE_MESSAGE_KEYS.has(key))
      .map(([key, item]) => [key, dropOpaqueSignatures(item)]),
  );
}

function projectRawMessage(message: AgentMessage, sessionId: string, images: ImageStore): WireJson {
  const projected = images.project(message, sessionId);
  return dropOpaqueSignatures(jsonSafe(stripStructuredContentFromMessage(projected)));
}

interface ItemDraft {
  id: string;
  category: ContextRequestItemCategory;
  kind: ContextRequestItemKind;
  title: string;
  content: string;
  tokens: number;
  isNew: boolean;
  timestamp: number;
  step: number;
  turn: number;
  entryId?: string;
  toolCallId?: string;
  toolName?: string;
  toolArgs?: WireJson;
  toolResult?: string;
  thinking?: string;
  durationMs?: number;
  flag?: ContextBreakdownTrendFlag;
  meta?: Record<string, string>;
}

function toItem(draft: ItemDraft, sessionId: string, images: ImageStore, raw?: AgentMessage): ContextRequestItem {
  const content = boundedString(draft.content);
  const thinking = draft.thinking !== undefined ? boundedString(draft.thinking) : undefined;
  const item: ContextRequestItem = {
    id: draft.id,
    category: draft.category,
    kind: draft.kind,
    title: draft.title,
    tokens: draft.tokens,
    isNew: draft.isNew,
    step: draft.step,
    turn: draft.turn,
    timestamp: draft.timestamp,
    meta: draft.meta ?? {},
  };
  if (draft.entryId !== undefined) item.entryId = draft.entryId;
  if (draft.toolCallId !== undefined) item.toolCallId = draft.toolCallId;
  if (draft.toolName !== undefined) item.toolName = draft.toolName;
  if (draft.toolArgs !== undefined) item.toolArgs = draft.toolArgs;
  if (draft.durationMs !== undefined) item.durationMs = draft.durationMs;
  if (draft.flag !== undefined) item.flag = draft.flag;
  if (content.text.length > 0 && draft.toolResult === undefined) item.content = content.text;
  if (thinking !== undefined && thinking.text.length > 0) item.thinking = thinking.text;
  if (draft.toolResult !== undefined) {
    const result = boundedString(draft.toolResult);
    if (result.text.length > 0) item.toolResult = result.text;
    if (result.truncated) item.truncated = true;
  }
  if (content.truncated || (thinking?.truncated ?? false)) item.truncated = true;
  if (raw !== undefined) {
    item.raw = limitJsonStrings(projectRawMessage(raw, sessionId, images), ITEM_STRING_LIMIT);
  }
  return item;
}

function collectToolCalls(
  branch: readonly SessionEntry[],
  sessionId: string,
  images: ImageStore,
): Map<string, { name: string; args: WireJson }> {
  const calls = new Map<string, { name: string; args: WireJson }>();
  for (const entry of branch) {
    if (entry.type !== 'message' || entry.message.role !== 'assistant') continue;
    for (const block of entry.message.content) {
      if (block.type !== 'toolCall') continue;
      const args = dropOpaqueSignatures(images.project(jsonSafe(block.arguments), sessionId));
      calls.set(block.id, { name: block.name, args });
    }
  }
  return calls;
}

interface PrefixItemInput {
  id: string;
  category: ContextRequestItemCategory;
  kind: ContextRequestItemKind;
  title: string;
  content: string;
  tokens: number;
  timestamp: number;
  meta?: Record<string, string>;
  toolName?: string;
}

function prefixItem(input: PrefixItemInput): ContextRequestItem {
  const content = boundedString(input.content);
  const item: ContextRequestItem = {
    id: input.id,
    category: input.category,
    kind: input.kind,
    title: input.title,
    tokens: input.tokens,
    isNew: false,
    step: 0,
    turn: 0,
    timestamp: input.timestamp,
    meta: input.meta ?? {},
    content: content.text,
  };
  if (content.truncated) item.truncated = true;
  if (input.toolName !== undefined) item.toolName = input.toolName;
  return item;
}

function prefixItems(
  session: ContextRequestSessionInput,
  systemMessage: SystemMessage | undefined,
  tools: readonly Pick<Tool, 'name' | 'description' | 'parameters'>[],
  allowRuntimeFallback: boolean,
): ContextRequestItem[] {
  const items: ContextRequestItem[] = [];
  const timestamp = Date.now();

  if (systemMessage !== undefined) {
    const promptText = getSystemMessageText({
      role: 'system',
      content: systemMessage.content,
      timestamp: systemMessage.timestamp,
    });
    if (promptText.length > 0) {
      items.push(prefixItem({
        id: 'prefix:system',
        category: 'system',
        kind: 'system_prompt',
        title: 'System prompt',
        content: promptText,
        tokens: estimateTextTokens(promptText),
        timestamp,
      }));
    }
    for (const [name, text] of Object.entries(systemMessage.sections ?? {})) {
      if (text === null || text.length === 0) continue;
      items.push(prefixItem({
        id: `prefix:section:${name}`,
        category: 'system',
        kind: 'prompt_sections',
        title: name,
        content: text,
        tokens: estimateTextTokens(text),
        timestamp,
        meta: { section: name },
      }));
    }
  } else if (allowRuntimeFallback && session.systemPrompt.length > 0) {
    items.push(prefixItem({
      id: 'prefix:system',
      category: 'system',
      kind: 'system_prompt',
      title: 'System prompt',
      content: session.systemPrompt,
      tokens: estimateTextTokens(session.systemPrompt),
      timestamp,
    }));
  }

  const agentFiles = session.resourceLoader.getAgentsFiles().agentsFiles;
  if (allowRuntimeFallback && agentFiles.length > 0) {
    const content = agentFiles.map((file) => `${file.path}\n\n${file.content}`).join('\n\n');
    items.push(prefixItem({
      id: 'prefix:instructions',
      category: 'system',
      kind: 'instruction_files',
      title: 'Instruction files',
      content,
      tokens: agentFiles.reduce((sum, file) => sum + estimateTextTokens(file.content), 0),
      timestamp,
      meta: { files: String(agentFiles.length) },
    }));
  }

  for (const tool of tools) {
    const tokens = estimateTextTokens(JSON.stringify({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters ?? {},
    }));
    items.push(prefixItem({
      id: `prefix:tool:${tool.name}`,
      category: 'tool_def',
      kind: 'tool_definitions',
      title: tool.name,
      content: tool.description,
      tokens,
      timestamp,
      toolName: tool.name,
    }));
  }

  return items;
}

function conversationItems(
  projection: ReturnType<typeof buildSessionProjection>,
  previousIds: ReadonlySet<string>,
  stepByEntry: ReadonlyMap<string, number>,
  session: ContextRequestSessionInput,
  images: ImageStore,
  toolCalls: ReadonlyMap<string, { name: string; args: WireJson }>,
  misses: ReadonlyMap<string, CacheMissDetail>,
): ContextRequestItem[] {
  const items: ContextRequestItem[] = [];
  let turn = 0;
  for (const projected of projection.entries) {
    const source = projected.sourceEntry;
    const parsed = Date.parse(source.timestamp);
    const timestamp = Number.isFinite(parsed) ? parsed : 0;
    const step = stepByEntry.get(source.id) ?? 0;
    const isNew = !previousIds.has(source.id);
    if (source.type === 'message' && source.message.role === 'user') turn += 1;

    if (source.type === 'compaction') {
      items.push(toItem({
        id: `compaction:${source.id}`,
        category: 'system',
        kind: 'compaction_summary',
        title: 'Compaction summary',
        content: source.summary,
        tokens: estimateTextTokens(source.summary),
        isNew,
        timestamp,
        step,
        turn: 0,
        entryId: source.id,
        flag: 'compaction',
      }, session.sessionId, images));
      continue;
    }

    if (source.type === 'branch_summary') {
      items.push(toItem({
        id: `branch:${source.id}`,
        category: 'system',
        kind: 'branch_summary',
        title: 'Branch summary',
        content: source.summary,
        tokens: estimateTextTokens(source.summary),
        isNew,
        timestamp,
        step,
        turn: 0,
        entryId: source.id,
      }, session.sessionId, images));
      continue;
    }

    for (const message of projected.messages) {
      if (message.role === 'system') continue;
      const base = {
        entryId: source.id,
        timestamp,
        step,
        turn,
      };

      if (message.role === 'user') {
        const text = contentText(message.content);
        items.push(toItem({
          ...base,
          id: `user:${source.id}`,
          category: 'user',
          kind: 'user',
          title: titleOf(text, 'User message'),
          content: text,
          tokens: estimateTokens(message),
          isNew,
        }, session.sessionId, images, message));
        continue;
      }

      if (message.role === 'assistant') {
        const text = message.content
          .filter((block) => block.type === 'text')
          .map((block) => block.text)
          .join('\n');
        const thinking = message.content
          .filter((block) => block.type === 'thinking')
          .map((block) => block.thinking)
          .join('\n');
        const miss = misses.get(source.id);
        const draft: ItemDraft = {
          ...base,
          id: `assistant:${source.id}`,
          category: 'assistant',
          kind: 'assistant',
          title: `Step ${step + 1}`,
          content: text,
          tokens: estimateTokens(message),
          isNew,
        };
        if (thinking.length > 0) draft.thinking = thinking;
        if (message.durationMs !== undefined && Number.isFinite(message.durationMs)) {
          draft.durationMs = Math.max(0, message.durationMs);
        }
        if (miss !== undefined) draft.flag = 'cache_miss';
        items.push(toItem(draft, session.sessionId, images, message));
        continue;
      }

      if (message.role === 'toolResult') {
        const text = contentText(message.content);
        const call = toolCalls.get(message.toolCallId);
        items.push(toItem({
          ...base,
          id: `tool:${source.id}`,
          category: 'tool_result',
          kind: 'tool_result',
          title: message.toolName,
          content: '',
          toolResult: text,
          tokens: estimateTokens(message),
          isNew,
          toolCallId: message.toolCallId,
          toolName: message.toolName,
          toolArgs: call?.args ?? {},
        }, session.sessionId, images, message));
        continue;
      }

      if (message.role === 'bashExecution') {
        if (message.excludeFromContext === true) continue;
        const text = [message.command, message.output].filter((part) => part.length > 0).join('\n');
        items.push(toItem({
          ...base,
          id: `bash:${source.id}`,
          category: 'user',
          kind: 'custom',
          title: titleOf(message.command, 'Command'),
          content: text,
          tokens: estimateTextTokens(text),
          isNew,
        }, session.sessionId, images, message));
        continue;
      }

      if (message.role === 'custom') {
        const text = contentText(message.content);
        items.push(toItem({
          ...base,
          id: `custom:${source.id}`,
          category: 'user',
          kind: 'custom',
          title: titleOf(text, message.customType),
          content: text,
          tokens: estimateTokens(message),
          isNew,
        }, session.sessionId, images, message));
      }
    }
  }
  return items;
}

function estimateMessagesTokens(messages: readonly AgentMessage[]): number {
  let total = 0;
  for (const message of messages) {
    if (message.role === 'system') continue;
    total += estimateTokens(message);
  }
  return total;
}

function fitSnapshot(snapshot: SessionContextRequestSnapshot): SessionContextRequestSnapshot {
  const budget = WIRE_FRAME_BUDGET_BYTES - WIRE_RPC_ENVELOPE_SLACK_BYTES;
  const serialize = (value: SessionContextRequestSnapshot): string => JSON.stringify(value);
  const finish = (value: SessionContextRequestSnapshot, truncated: boolean): SessionContextRequestSnapshot => {
    const result = { ...value };
    if (truncated) result.truncated = true;
    return result;
  };

  const first = fitJsonToBudget(snapshot, serialize, budget);
  if (!first.overflow) return finish(first.value, first.truncated);

  const withoutRaw: SessionContextRequestSnapshot = {
    ...snapshot,
    truncated: true,
    items: snapshot.items.map(({ raw, ...rest }) => {
      void raw;
      return rest;
    }),
  };
  const second = fitJsonToBudget(withoutRaw, serialize, budget);
  if (!second.overflow) return finish(second.value, true);

  const prefix = withoutRaw.items.filter((item) => PREFIX_CATEGORIES.has(item.category));
  let conversation = withoutRaw.items.filter((item) => !PREFIX_CATEGORIES.has(item.category));
  while (conversation.length > 0) {
    conversation = conversation.slice(Math.ceil(conversation.length / 2));
    const candidate: SessionContextRequestSnapshot = {
      ...withoutRaw,
      truncated: true,
      items: [...prefix, ...conversation],
    };
    const attempt = fitJsonToBudget(candidate, serialize, budget);
    if (!attempt.overflow) return finish(attempt.value, true);
  }

  const metadataOnly: SessionContextRequestSnapshot = {
    ...snapshot,
    truncated: true,
    items: [],
    toolSchemas: {},
  };
  const last = fitJsonToBudget(metadataOnly, serialize, budget);
  return finish(last.value, true);
}

export function buildSessionContextRequest(
  session: ContextRequestSessionInput,
  _cwd: string,
  images: ImageStore,
  stepId?: string,
): SessionContextRequestSnapshot {
  const branch = session.sessionManager.getBranch();
  const requestedStepId = stepId?.trim() || 'current';
  const cacheScan = scanBranchCacheMisses(branch);
  const activeModel = session.routedModel?.model ?? session.model;
  const usage = session.getContextUsage();
  const usageWindow = usage?.contextWindow ?? 0;
  const modelWindow = activeModel?.contextWindow ?? 0;
  const contextWindow = usageWindow > 0
    ? usageWindow
    : modelWindow > 0
      ? modelWindow
      : DEFAULT_CONTEXT_WINDOW;

  const target = resolveTarget(branch, session.sessionManager.getLeafId(), requestedStepId);
  const stepBuild = buildRequestSteps(branch, contextWindow, cacheScan.missesByEntryId);
  const stepByEntry = entryStepMap(branch, stepBuild.stepIndexByEntry);
  const projection = buildSessionProjection(branch, target.targetLeafId);
  const previousProjection = buildSessionProjection(branch, target.previousLeafId);
  const previousIds = new Set(previousProjection.entries.map((entry) => entry.sourceEntry.id));

  // SAFETY: AgentMessage includes transcript-only roles; Pi's transcript helpers accept the same array and ignore them.
  const transcriptMessages = projection.messages as never;
  const systemMessage = getCurrentSystemMessage(transcriptMessages);
  const declaredTools = getDeclaredTools(transcriptMessages);
  const currentTools = getCurrentTools(transcriptMessages);
  const declaredBase = currentTools.length > 0 ? currentTools : declaredTools;
  const tools = requestedStepId === 'current'
    ? mergeRuntimeTools(declaredBase, session.getAllTools())
    : (declaredBase.length > 0
      ? declaredBase
      : session.getAllTools().filter((tool) => tool.exposure !== 'hidden'));

  const toolSchemas = staticToolSchemas(tools);
  const toolCalls = collectToolCalls(branch, session.sessionId, images);
  const items = [
    ...prefixItems(session, systemMessage, tools, requestedStepId === 'current'),
    ...conversationItems(projection, previousIds, stepByEntry, session, images, toolCalls, cacheScan.missesByEntryId),
  ];

  const totalTokens = target.totalTokens
    ?? (requestedStepId === 'current'
      ? (usage?.tokens ?? estimateMessagesTokens(projection.messages))
      : 0);

  return fitSnapshot({
    model: activeModel !== undefined ? `${activeModel.provider}/${activeModel.id}` : null,
    contextWindow,
    selectedStepId: target.selectedStepId,
    totalTokens,
    compacted: target.compaction,
    truncated: false,
    steps: stepBuild.steps,
    toolSchemas,
    items,
  });
}
