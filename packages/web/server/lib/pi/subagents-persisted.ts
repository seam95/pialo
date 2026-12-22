import fs from 'node:fs';
import path from 'node:path';

import { SessionManager, type SessionEntry } from '@earendil-works/pi-coding-agent';
import type {
  SubagentExecutionResult,
  SubagentExecutionSummary,
  SubagentWorktreeInfo,
  WireSubagentSummary,
} from '@pialo/contracts';
import { z } from 'zod';

import { thinkingLevel } from './delegation-config.js';
import { boundSubagentReport, toolPreviewOf } from './subagent-handback.js';


const PERSISTED_SUBAGENT_CUSTOM_TYPE = 'pialo:subagent';
const SUBAGENT_EXECUTION_ENTRY_TYPE = 'pialo:subagent-execution';

const worktreeSchema = z.object({
  path: z.string(),
  branch: z.string().nullable(),
  baseCommit: z.string(),
  status: z.enum(['active', 'kept', 'cleaned']),
});

const persistedSummarySchema = z.object({
  childSessionId: z.string().min(1),
  role: z.string().min(1),
  model: z.object({ provider: z.string().min(1), id: z.string().min(1) }).optional(),
  thinking: thinkingLevel.optional(),
  description: z.string(),
  status: z.enum(['queued', 'running', 'completed', 'failed', 'stopped']),
  startedAt: z.number(),
  endedAt: z.number().optional(),
  cost: z.number().optional(),
  tokens: z.number().optional(),
  error: z.string().optional(),
  name: z.string().optional(),
  stoppedBy: z.enum(['agent', 'user', 'system']).optional(),
  toolUses: z.number().optional(),
  durationMs: z.number().optional(),
  contextMode: z.enum(['fresh', 'fork']).optional(),
  worktree: worktreeSchema.optional(),
});

const executionRecordSchema = z.object({
  version: z.literal(1),
  executionId: z.string().min(1),
  phase: z.enum(['started', 'settled']),
  status: z.enum(['queued', 'running', 'completed', 'failed', 'stopped']),
  startedAt: z.number(),
  endedAt: z.number().optional(),
  error: z.string().optional(),
  name: z.string().optional(),
  stoppedBy: z.enum(['agent', 'user', 'system']).optional(),
  toolUses: z.number().optional(),
  durationMs: z.number().optional(),
  contextMode: z.enum(['fresh', 'fork']).optional(),
  worktree: worktreeSchema.optional(),
});

export type PersistedSubagentExecution = z.infer<typeof executionRecordSchema>;

const usageSchema = z.object({
  totalTokens: z.number().optional(),
  cost: z.object({ total: z.number().optional() }).optional(),
});

const textBlockSchema = z.object({
  type: z.literal('text'),
  text: z.string(),
});

const userContentSchema = z.union([
  z.string(),
  z.array(z.union([textBlockSchema, z.object({ type: z.string() })])),
]);

export interface SafeSubagentFile {
  manager: SessionManager;
  mtimeMs: number;
}

export async function listSafeSubagentFiles(
  subagentDir: string,
  targetChildId?: string,
): Promise<SafeSubagentFile[]> {
  let realRoot: string;
  try {
    realRoot = await fs.promises.realpath(subagentDir);
  } catch {
    return [];
  }
  let names: string[];
  try {
    names = await fs.promises.readdir(realRoot);
  } catch {
    return [];
  }
  const suffix = targetChildId ? `_${targetChildId}.jsonl` : undefined;
  const loaded: SafeSubagentFile[] = [];
  for (const name of names) {
    if (!name.endsWith('.jsonl')) continue;
    if (targetChildId && name !== `${targetChildId}.jsonl` && (!suffix || !name.endsWith(suffix))) {
      continue;
    }
    let realFile: string;
    try {
      realFile = await fs.promises.realpath(path.join(realRoot, name));
    } catch {
      continue;
    }
    if (path.dirname(realFile) !== realRoot) continue;
    try {
      const manager = SessionManager.open(realFile);
      if (targetChildId && manager.getSessionId() !== targetChildId) continue;
      const stat = await fs.promises.stat(realFile);
      loaded.push({ manager, mtimeMs: stat.mtimeMs });
    } catch {
      continue;
    }
  }
  return loaded;
}

function userMessageText(content: z.infer<typeof userContentSchema>): string {
  if (!Array.isArray(content)) return content;
  return content
    .flatMap((block) => ('text' in block ? [block.text] : []))
    .join('\n');
}

const LEGACY_ROLE_PROMPTS: ReadonlyArray<readonly [string, string]> = [
  ['scout', 'You are a read-only scout. Inspect the repository, gather facts, and report findings with file paths. Do not modify files.'],
  ['planner', 'You are a planner. Read the repository and produce a concrete implementation plan with files, risks, and verification steps. Do not modify files.'],
  ['worker', 'You are a worker. Complete the assigned implementation task in the repository. Keep changes focused and verify them.'],
];

function inferRole(firstUserText: string, builtinRoles: Readonly<Record<string, string>>): string {
  const trimmed = firstUserText.trimStart();
  const prompts: ReadonlyArray<readonly [string, string]> = [...Object.entries(builtinRoles), ...LEGACY_ROLE_PROMPTS];
  for (const [role, prompt] of prompts) {
    if (prompt && trimmed.startsWith(prompt)) return role;
  }
  return 'General-purpose';
}

function inferDescription(firstUserText: string, sessionName: string | undefined): string {
  const named = sessionName?.trim();
  if (named) return named;
  const marker = '\n\nTask:';
  const index = firstUserText.indexOf(marker);
  const taskBody = (index >= 0 ? firstUserText.slice(index + marker.length) : firstUserText).trim();
  const firstLine = taskBody.split('\n')[0]?.trim() ?? '';
  if (firstLine.length > 0) return firstLine.slice(0, 80);
  return 'Subagent';
}

function settledWorktree(info: SubagentWorktreeInfo | undefined): SubagentWorktreeInfo | undefined {
  if (info === undefined) return undefined;
  return info.status === 'active' ? { ...info, status: 'kept' } : info;
}

function entryTimestamp(entry: SessionEntry): number | undefined {
  const parsed = Date.parse(entry.timestamp);
  return Number.isFinite(parsed) ? parsed : undefined;
}

interface ExecutionRange {
  executionId: string;
  latest: PersistedSubagentExecution;
  startIndex: number;
  settledIndex: number | null;
}

function executionRange(entries: readonly SessionEntry[], requestedId?: string): ExecutionRange | null {
  let executionId = requestedId;
  if (executionId === undefined) {
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const entry = entries[index];
      if (entry?.type !== 'custom' || entry.customType !== SUBAGENT_EXECUTION_ENTRY_TYPE) continue;
      const parsed = executionRecordSchema.safeParse(entry.data);
      if (!parsed.success) continue;
      executionId = parsed.data.executionId;
      break;
    }
  }
  if (executionId === undefined) return null;

  let startIndex = -1;
  let settledIndex: number | null = null;
  let latest: PersistedSubagentExecution | null = null;
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (entry?.type !== 'custom' || entry.customType !== SUBAGENT_EXECUTION_ENTRY_TYPE) continue;
    const parsed = executionRecordSchema.safeParse(entry.data);
    if (!parsed.success || parsed.data.executionId !== executionId) continue;
    if (parsed.data.phase === 'started' && startIndex < 0) startIndex = index;
    if (parsed.data.phase === 'settled') settledIndex = index;
    latest = parsed.data;
  }
  if (!latest || startIndex < 0) return null;
  return { executionId, latest, startIndex, settledIndex };
}

type ContextEditReplacement = Extract<SessionEntry, { type: 'context_edit' }>['replacement'];
type AssistantMessageContent = Extract<
  Extract<SessionEntry, { type: 'message' }>['message'],
  { role: 'assistant' }
>['content'];
type AssistantReportContent = AssistantMessageContent | NonNullable<ContextEditReplacement>['content'];

function contextEditsOf(entries: readonly SessionEntry[]): Map<string, ContextEditReplacement> {
  const edits = new Map<string, ContextEditReplacement>();
  for (const entry of entries) {
    if (entry.type === 'context_edit') edits.set(entry.targetId, entry.replacement);
  }
  return edits;
}

function assistantTextOf(content: AssistantReportContent): string {
  if (!Array.isArray(content)) return content.trim();
  return content
    .filter((block): block is Extract<typeof block, { type: 'text' }> => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
    .trim();
}

export function executionFailureOf(
  entries: readonly SessionEntry[],
  startIndex = 0,
  endIndex = entries.length,
): string | null {
  for (let index = endIndex - 1; index >= startIndex; index -= 1) {
    const entry = entries[index];
    if (entry?.type !== 'message' || entry.message.role !== 'assistant') continue;
    if (entry.message.stopReason !== 'error') return null;
    return entry.message.errorMessage ?? 'The model request failed.';
  }
  return null;
}

interface ExecutionUsage {
  cost: number;
  tokens: number;
  error: string | undefined;
}

function usageWithin(entries: readonly SessionEntry[], range: ExecutionRange): ExecutionUsage {
  const end = range.settledIndex ?? entries.length;
  let cost = 0;
  let tokens = 0;
  let hasUsage = false;
  for (let index = range.startIndex + 1; index < end; index += 1) {
    const entry = entries[index];
    if (entry?.type !== 'message' || entry.message.role !== 'assistant') continue;
    const parsedUsage = usageSchema.safeParse(entry.message.usage);
    if (parsedUsage.success) {
      if (parsedUsage.data.totalTokens !== undefined) {
        tokens += parsedUsage.data.totalTokens;
        hasUsage = true;
      }
      if (parsedUsage.data.cost?.total !== undefined) {
        cost += parsedUsage.data.cost.total;
        hasUsage = true;
      }
    }
  }
  const error = executionFailureOf(entries, range.startIndex + 1, end) ?? undefined;
  return { cost: hasUsage ? cost : 0, tokens: hasUsage ? tokens : 0, error };
}

interface ToolStep {
  name: string;
  preview: string;
  isError: boolean;
  detail: string;
}

function toolStepsWithin(entries: readonly SessionEntry[], range: ExecutionRange, redactions: readonly string[]): ToolStep[] {
  const names = new Map<string, string>();
  const previews = new Map<string, string>();
  const steps: ToolStep[] = [];
  const end = range.settledIndex ?? entries.length;
  const edits = contextEditsOf(entries);
  for (let index = range.startIndex + 1; index < end; index += 1) {
    const entry = entries[index];
    if (entry?.type !== 'message' || edits.get(entry.id) === null) continue;
    if (entry.message.role === 'assistant') {
      for (const block of entry.message.content) {
        if (block.type !== 'toolCall') continue;
        names.set(block.id, block.name);
        previews.set(block.id, toolPreviewOf(block.arguments, redactions));
      }
      continue;
    }
    if (entry.message.role !== 'toolResult') continue;
    let detail = entry.message.content
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join(' ')
      .trim();
    for (const redaction of redactions) {
      if (redaction.length > 1) detail = detail.split(redaction).join('<path>');
    }
    detail = detail.slice(0, 200);
    steps.push({
      name: names.get(entry.message.toolCallId) ?? 'tool',
      preview: previews.get(entry.message.toolCallId) ?? '',
      isError: entry.message.isError === true,
      detail,
    });
  }
  return steps;
}

function fallbackReport(execution: PersistedSubagentExecution, steps: readonly ToolStep[]): string {
  const lines = ['No assistant text was produced by this execution.', `status: ${execution.status}`];
  if (execution.error !== undefined) lines.push(`error: ${execution.error}`);
  if (execution.stoppedBy !== undefined) lines.push(`stopped_by: ${execution.stoppedBy}`);
  lines.push(`completed_tool_uses: ${steps.length}`);
  const recent = steps.slice(-8);
  if (recent.length > 0) {
    lines.push('recent steps:');
    for (const step of recent) {
      const preview = step.preview.length > 0 ? `: ${step.preview}` : '';
      const detail = step.detail.length > 0 ? ` (${step.detail})` : '';
      lines.push(`- ${step.name}${preview} [${step.isError ? 'failed' : 'ok'}]${detail}`);
    }
  }
  return lines.join('\n');
}

function reportWithin(entries: readonly SessionEntry[], range: ExecutionRange | null): string {
  const start = range?.startIndex ?? -1;
  const end = range?.settledIndex ?? entries.length;
  const edits = contextEditsOf(entries);
  for (let index = end - 1; index > start; index -= 1) {
    const entry = entries[index];
    if (entry?.type !== 'message' || entry.message.role !== 'assistant') continue;
    const replacement = edits.get(entry.id);
    if (replacement === null) continue;
    const text = assistantTextOf(replacement === undefined ? entry.message.content : replacement.content);
    if (text.length > 0) return text;
  }
  return '';
}

function executionSummaryOf(
  entries: readonly SessionEntry[],
  range: ExecutionRange,
  mtimeMs: number,
): SubagentExecutionSummary {
  const usage = usageWithin(entries, range);
  const stranded = range.latest.phase === 'started'
    || range.latest.status === 'running'
    || range.latest.status === 'queued';
  const summary: SubagentExecutionSummary = {
    executionId: range.executionId,
    status: stranded ? 'interrupted' : range.latest.status,
    startedAt: range.latest.startedAt,
  };
  if (stranded) summary.endedAt = range.latest.endedAt ?? mtimeMs;
  else if (range.latest.endedAt !== undefined) summary.endedAt = range.latest.endedAt;
  const error = range.latest.error ?? usage.error;
  if (error && summary.status === 'failed') summary.error = error;
  if (usage.cost > 0) summary.cost = usage.cost;
  if (usage.tokens > 0) summary.tokens = usage.tokens;
  if (range.latest.stoppedBy !== undefined) summary.stoppedBy = range.latest.stoppedBy;
  if (range.latest.toolUses !== undefined) summary.toolUses = range.latest.toolUses;
  const durationMs = range.latest.durationMs
    ?? (summary.endedAt !== undefined ? Math.max(0, summary.endedAt - range.latest.startedAt) : undefined);
  if (durationMs !== undefined) summary.durationMs = durationMs;
  return summary;
}

type DisplayMetadata = Pick<WireSubagentSummary, 'role' | 'description'> & Pick<WireSubagentSummary, 'model' | 'thinking'>;

function displayMetadata(
  entries: readonly SessionEntry[],
  manager: SessionManager,
  builtinRoles: Readonly<Record<string, string>>,
): DisplayMetadata {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry?.type !== 'custom' || entry.customType !== PERSISTED_SUBAGENT_CUSTOM_TYPE) continue;
    const parsed = persistedSummarySchema.safeParse(entry.data);
    if (!parsed.success) continue;
    const metadata: DisplayMetadata = { role: parsed.data.role, description: parsed.data.description };
    if (parsed.data.model !== undefined) metadata.model = parsed.data.model;
    if (parsed.data.thinking !== undefined) metadata.thinking = parsed.data.thinking;
    return metadata;
  }
  let firstUserText = '';
  for (const entry of entries) {
    if (entry.type !== 'message' || entry.message.role !== 'user' || firstUserText) continue;
    const parsedContent = userContentSchema.safeParse(entry.message.content);
    if (parsedContent.success) firstUserText = userMessageText(parsedContent.data);
  }
  return {
    role: inferRole(firstUserText, builtinRoles),
    description: inferDescription(firstUserText, manager.getSessionName()),
  };
}

export function appendSubagentExecution(manager: SessionManager, record: PersistedSubagentExecution): void {
  manager.appendCustomEntry(SUBAGENT_EXECUTION_ENTRY_TYPE, record);
}

export type SubagentPromotionPhase = 'reserved' | 'done';

export interface SubagentPromotion {
  sessionId: string;
  phase: SubagentPromotionPhase;
}

export const SUBAGENT_PROMOTED_ENTRY_TYPE = 'pialo:subagent-promoted';

export function appendSubagentPromotion(manager: SessionManager, sessionId: string, phase: SubagentPromotionPhase): void {
  manager.appendCustomEntry(SUBAGENT_PROMOTED_ENTRY_TYPE, { version: 1, sessionId, phase });
}

export function isSubagentPromoted(entries: readonly SessionEntry[]): boolean {
  return readSubagentPromotion(entries)?.phase === 'done';
}

const promotionSchema = z.object({
  version: z.literal(1),
  sessionId: z.string().min(1),
  phase: z.enum(['reserved', 'done']),
});

export function readSubagentPromotion(entries: readonly SessionEntry[]): SubagentPromotion | null {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry?.type !== 'custom' || entry.customType !== SUBAGENT_PROMOTED_ENTRY_TYPE) continue;
    const parsed = promotionSchema.safeParse(entry.data);
    if (parsed.success) return { sessionId: parsed.data.sessionId, phase: parsed.data.phase };
  }
  return null;
}

export function readPersistedSubagentRawReport(
  manager: SessionManager,
  executionId?: string,
): string {
  const entries = manager.getEntries();
  const range = executionRange(entries, executionId);
  return reportWithin(entries, range);
}

export function readPersistedSubagentResult(
  manager: SessionManager,
  mtimeMs: number,
  builtinRoles: Readonly<Record<string, string>>,
  executionId?: string,
  redactions: readonly string[] = [],
): SubagentExecutionResult | null {
  const entries = manager.getEntries();
  const metadata = displayMetadata(entries, manager, builtinRoles);
  const range = executionRange(entries, executionId);
  if (range) {
    const report = reportWithin(entries, range);
    const execution = executionSummaryOf(entries, range, mtimeMs);
    const result: SubagentExecutionResult = {
      childSessionId: manager.getSessionId(),
      role: metadata.role,
      description: metadata.description,
      execution,
      report: boundSubagentReport(report.length > 0 ? report : fallbackReport(range.latest, toolStepsWithin(entries, range, redactions))),
    };
    if (range.latest.name !== undefined) result.name = range.latest.name;
    const worktree = settledWorktree(range.latest.worktree);
    if (worktree !== undefined) result.worktree = worktree;
    return result;
  }
  if (executionId !== undefined) return null;
  const summary = readPersistedSubagentSummary(manager, mtimeMs, builtinRoles);
  const execution: SubagentExecutionSummary = {
    status: summary.status,
    startedAt: summary.startedAt,
  };
  if (summary.endedAt !== undefined) execution.endedAt = summary.endedAt;
  if (summary.cost !== undefined) execution.cost = summary.cost;
  if (summary.tokens !== undefined) execution.tokens = summary.tokens;
  if (summary.error !== undefined) execution.error = summary.error;
  return {
    childSessionId: summary.childSessionId,
    role: summary.role,
    description: summary.description,
    execution,
    report: boundSubagentReport(reportWithin(entries, null)),
  };
}

export function readPersistedSubagentSummary(
  manager: SessionManager,
  mtimeMs: number,
  builtinRoles: Readonly<Record<string, string>>,
): WireSubagentSummary {
  const summary = summarizePersistedSubagent(manager, mtimeMs, builtinRoles);
  const promotion = readSubagentPromotion(manager.getEntries());
  if (promotion?.phase === 'done') summary.promotedSessionId = promotion.sessionId;
  return summary;
}

function summarizePersistedSubagent(
  manager: SessionManager,
  mtimeMs: number,
  builtinRoles: Readonly<Record<string, string>>,
): WireSubagentSummary {
  const entries = manager.getEntries();
  const metadata = displayMetadata(entries, manager, builtinRoles);

  const range = executionRange(entries);
  if (range) {
    const execution = executionSummaryOf(entries, range, mtimeMs);
    const summary: WireSubagentSummary = {
      childSessionId: manager.getSessionId(),
      executionId: range.executionId,
      role: metadata.role,
      description: metadata.description,
      status: execution.status,
      startedAt: execution.startedAt,
    };
    if (execution.endedAt !== undefined) summary.endedAt = execution.endedAt;
    if (metadata.model !== undefined) summary.model = metadata.model;
    if (metadata.thinking !== undefined) summary.thinking = metadata.thinking;
    if (execution.cost !== undefined) summary.cost = execution.cost;
    if (execution.tokens !== undefined) summary.tokens = execution.tokens;
    if (execution.error !== undefined) summary.error = execution.error;
    if (range.latest.name !== undefined) summary.name = range.latest.name;
    if (range.latest.stoppedBy !== undefined) summary.stoppedBy = range.latest.stoppedBy;
    if (range.latest.toolUses !== undefined) summary.toolUses = range.latest.toolUses;
    if (range.latest.durationMs !== undefined) summary.durationMs = range.latest.durationMs;
    if (range.latest.contextMode !== undefined) summary.contextMode = range.latest.contextMode;
    const worktree = settledWorktree(range.latest.worktree);
    if (worktree !== undefined) summary.worktree = worktree;
    return summary;
  }

  let customSummary: WireSubagentSummary | null = null;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry?.type !== 'custom' || entry.customType !== PERSISTED_SUBAGENT_CUSTOM_TYPE) continue;
    const parsed = persistedSummarySchema.safeParse(entry.data);
    if (parsed.success) {
      const data = parsed.data;
      const summary: WireSubagentSummary = {
        childSessionId: data.childSessionId,
        role: data.role,
        description: data.description,
        status: data.status === 'running' || data.status === 'queued' ? 'stopped' : data.status,
        startedAt: data.startedAt,
      };
      if (summary.status === 'stopped') summary.endedAt = data.endedAt ?? mtimeMs;
      else if (data.endedAt !== undefined) summary.endedAt = data.endedAt;
      if (data.cost !== undefined) summary.cost = data.cost;
      if (data.tokens !== undefined) summary.tokens = data.tokens;
      if (data.model !== undefined) summary.model = data.model;
      if (data.thinking !== undefined) summary.thinking = data.thinking;
      if (data.error !== undefined) summary.error = data.error;
      if (data.name !== undefined) summary.name = data.name;
      if (data.stoppedBy !== undefined) summary.stoppedBy = data.stoppedBy;
      if (data.toolUses !== undefined) summary.toolUses = data.toolUses;
      if (data.durationMs !== undefined) summary.durationMs = data.durationMs;
      if (data.contextMode !== undefined) summary.contextMode = data.contextMode;
      const worktree = settledWorktree(data.worktree);
      if (worktree !== undefined) summary.worktree = worktree;
      customSummary = summary;
      break;
    }
  }
  if (customSummary) return customSummary;

  let firstUserText = '';
  let firstEntryAt: number | undefined;
  let lastMessageAt: number | undefined;
  let lastStopReason: string | undefined;
  let lastErrorMessage: string | undefined;
  let totalCost = 0;
  let totalTokens = 0;
  let hasUsage = false;

  for (const entry of entries) {
    const stamp = entryTimestamp(entry);
    if (firstEntryAt === undefined && stamp !== undefined) firstEntryAt = stamp;
    if (entry.type !== 'message') continue;
    if (stamp !== undefined) lastMessageAt = stamp;
    if (entry.message.role === 'user' && !firstUserText) {
      const parsedContent = userContentSchema.safeParse(entry.message.content);
      if (parsedContent.success) firstUserText = userMessageText(parsedContent.data);
    }
    if (entry.message.role === 'assistant') {
      lastStopReason = entry.message.stopReason;
      lastErrorMessage = entry.message.errorMessage;
      const parsedUsage = usageSchema.safeParse(entry.message.usage);
      if (parsedUsage.success) {
        if (parsedUsage.data.totalTokens !== undefined) {
          totalTokens += parsedUsage.data.totalTokens;
          hasUsage = true;
        }
        if (parsedUsage.data.cost?.total !== undefined) {
          totalCost += parsedUsage.data.cost.total;
          hasUsage = true;
        }
      }
    }
  }

  const headerTimestamp = Date.parse(manager.getHeader()?.timestamp ?? '');
  const startedAt = Number.isFinite(headerTimestamp) ? headerTimestamp : (firstEntryAt ?? mtimeMs);
  const status: WireSubagentSummary['status'] = lastStopReason === 'error'
    ? 'failed'
    : lastStopReason === 'aborted'
      ? 'stopped'
      : lastStopReason !== undefined
        ? 'completed'
        : 'stopped';

  const summary: WireSubagentSummary = {
    childSessionId: manager.getSessionId(),
    role: inferRole(firstUserText, builtinRoles),
    description: inferDescription(firstUserText, manager.getSessionName()),
    status,
    startedAt,
  };
  if (lastMessageAt !== undefined) summary.endedAt = lastMessageAt;
  if (hasUsage) {
    summary.tokens = totalTokens;
    summary.cost = totalCost;
  }
  if (status === 'failed' && lastErrorMessage) summary.error = lastErrorMessage;
  return summary;
}

export { PERSISTED_SUBAGENT_CUSTOM_TYPE, SUBAGENT_EXECUTION_ENTRY_TYPE };
