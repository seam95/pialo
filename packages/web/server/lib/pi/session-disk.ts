import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type {
  SessionEntry,
  CreateAgentSessionOptions,
  SessionInfo,
  SessionManager,
  PackageSource,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import type { Model } from '@earendil-works/pi-ai';
import { clampThinkingLevel, getSupportedThinkingLevels } from '@earendil-works/pi-ai/models';
import { SessionManager as PiSessionManager } from '@earendil-works/pi-coding-agent';
import type {
  SessionState,
  SessionStats,
  SessionSummary,
  ThinkingLevel,
  TranscriptMessage,
  WireJson,
  WireModel,
} from '@pialo/contracts';

import { isRecord, isString } from '../shared/object-guards.js';
import { PiHostError } from './errors.js';
import { stripStructuredContentFromMessage } from './event-projection.js';
import { readAssistantTimingEntry } from './assistant-timing.js';
import { readPromptDisplayEntry } from './prompt-display.js';
import { captureDeletionTranscript } from './session-deletion-journal.js';
import { repairDanglingToolCalls } from './session-repair.js';
import { lineageOfManager } from './session-lineage.js';
import { queueStateOf } from './session-queue.js';
import { discoverSessions, discoverSessionsThrottled, invalidateSessionDiscoveryCache } from './session-scan.js';
export { discoverSessions, discoverSessionsThrottled } from './session-scan.js';
import type { PiSessionEntry, SessionLifecycle } from './session-lifecycle.js';
import { stampListedSessions, stampOpenedSession, type SessionArchiveReader, type SessionMetadataReader } from './session-summary-state.js';
import type { PiRuntimeGeneration } from './runtime-generation.js';
import { computeSessionStatsOfManager, sumReportedReasoningTokens } from './session-usage.js';
import { fitJsonToBudget, WIRE_MESSAGE_BUDGET_BYTES } from './wire-frame-budget.js';

const PI_VIRTUAL_MODEL_API = 'pi-virtual';
const RENAMED_PROVIDERS = new Map([['azure-openai-responses', 'azure']]);
const THINKING_LEVELS: readonly ThinkingLevel[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

type DirectoryValidation =
  | { ok: true; directory: string }
  | { ok: false; error: string };

export interface SessionDiskDependencies {
  validateDirectoryPath: (candidate: string) => Promise<DirectoryValidation>;
  buildSettings: (
    cwd: string,
    projectTrusted: boolean,
    isPackageEnabled?: (declaration: PackageSource, scope: 'user' | 'project') => boolean,
  ) => SettingsManager;
  getGeneration: () => Promise<PiRuntimeGeneration>;
  lifecycle: SessionLifecycle;
  readState?: (sessionId: string) => SessionState | undefined;
  readPendingTask?: (sessionId: string) => string | undefined;
  readBriefOwed?: (sessionId: string) => boolean;
  readMetadata?: SessionMetadataReader;
  readProjectId?: (sessionId: string) => string | undefined;
  readArchivedSessions: SessionArchiveReader;
  interactiveToolNames?: () => ReadonlySet<string>;
}

export interface SavedModelRef {
  provider: string;
  id: string;
}

export interface OpenSessionManagerResult {
  manager: SessionManager;
  directory: string;
  model: Model<string> | undefined;
  unavailableSavedModel: SavedModelRef | undefined;
  sessionStartEvent: CreateAgentSessionOptions['sessionStartEvent'];
}

export interface ColdSessionData {
  summary: SessionSummary;
  transcript: TranscriptMessage[];
  filePath: string;
}

interface OpenedColdSession {
  manager: SessionManager;
  filePath: string;
  mtimeMs: number;
  model: Model<string> | undefined;
}

interface SessionHeader {
  id: string;
  cwd: string;
  parentSession: string | undefined;
}

function modelOrUndefinedOf(
  generation: PiRuntimeGeneration,
  provider: string,
  id: string,
): Model<string> | undefined {
  const exact = generation.runtime.getModel(provider, id);
  if (exact) return exact;
  const renamed = RENAMED_PROVIDERS.get(provider);
  return renamed === undefined ? undefined : generation.runtime.getModel(renamed, id);
}

function piBranchSelection(
  manager: SessionManager,
  generation: PiRuntimeGeneration,
): { ref: SavedModelRef } | undefined {
  let response: SavedModelRef | undefined;
  for (const entry of [...manager.getBranch()].reverse()) {
    if (entry.type === 'model_change') {
      const change = { provider: entry.provider, id: entry.modelId };
      const virtual = modelOrUndefinedOf(generation, change.provider, change.id)?.api === PI_VIRTUAL_MODEL_API;
      return !response || virtual ? { ref: change } : { ref: response };
    }
    if (
      response === undefined
      && entry.type === 'message'
      && entry.message.role === 'assistant'
      && entry.message.api !== PI_VIRTUAL_MODEL_API
      && isString(entry.message.provider)
      && isString(entry.message.model)
    ) {
      response = { provider: entry.message.provider, id: entry.message.model };
    }
  }
  return response === undefined ? undefined : { ref: response };
}

function sessionIdOf(manager: SessionManager): string {
  return manager.getSessionId();
}

function validationError(validation: DirectoryValidation): string {
  return validation.ok ? '' : validation.error;
}

async function readHeader(pathname: string): Promise<SessionHeader> {
  const input = fs.createReadStream(pathname, { encoding: 'utf8' });
  const lines = createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY });
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      let entry: WireJson;
      try {
        entry = JSON.parse(line);
      } catch {
        entry = null;
      }
      if (!isRecord(entry) || entry.type !== 'session' || !isString(entry.id)) {
        throw new Error(`Session header is missing: ${pathname}`);
      }
      return {
        id: entry.id,
        cwd: isString(entry.cwd) ? entry.cwd : '',
        parentSession: isString(entry.parentSession) ? entry.parentSession : undefined,
      };
    }
    throw new Error(`Session header is missing: ${pathname}`);
  } catch (error) {
    if (error instanceof Error) throw error;
    throw new Error(`Session transcript is unreadable: ${pathname}`);
  } finally {
    lines.close();
    input.destroy();
  }
}

function firstPromptOf(manager: SessionManager): string | undefined {
  for (const entry of manager.getEntries()) {
    if (entry.type !== 'message' || entry.message.role !== 'user') continue;
    const content = entry.message.content;
    const text = isString(content)
      ? content
      : content
          .flatMap((block) => (block.type === 'text' ? [block.text] : []))
          .join('\n');
    if (text.trim().length > 0) return text;
  }
  return undefined;
}

function displayedTitle(name: string | undefined): string {
  const trimmed = name?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : 'Untitled';
}

type ContextReplacement = Extract<SessionEntry, { type: 'context_edit' }>['replacement'];

function applyContextEdit(
  message: AgentMessage,
  replacement: NonNullable<ContextReplacement>,
): AgentMessage | null {
  if (
    message.role !== 'user'
    && message.role !== 'assistant'
    && message.role !== 'toolResult'
    && message.role !== 'custom'
  ) {
    return message;
  }
  const content = replacement.content;
  // SAFETY: the replacement content is the same JSON shape Pi stores for this message role.
  const projected = (message.role === 'assistant' || message.role === 'toolResult') && isString(content)
    ? [{ type: 'text' as const, text: content }]
    : content;
  // SAFETY: the role was checked above and projected content is valid for it.
  return { ...message, content: projected } as AgentMessage;
}

function entryTimestamp(entry: SessionEntry): number {
  const parsed = Date.parse(entry.timestamp);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function displayTranscriptOf(manager: SessionManager): TranscriptMessage[] {
  const branch = manager.getBranch();
  const edits = new Map<string, ContextReplacement>();
  for (const entry of branch) {
    if (entry.type === 'context_edit') edits.set(entry.targetId, entry.replacement);
  }
  const messages: TranscriptMessage[] = [];
  for (const entry of branch) {
    if (entry.type === 'compaction') {
      messages.push({
        role: 'compactionSummary',
        summary: entry.summary,
        tokensBefore: entry.tokensBefore,
        timestamp: entryTimestamp(entry),
        entryId: entry.id,
      });
      continue;
    }
    if (entry.type === 'branch_summary') {
      messages.push({
        role: 'branchSummary',
        summary: entry.summary,
        fromId: entry.fromId,
        timestamp: entryTimestamp(entry),
        entryId: entry.id,
      });
      continue;
    }
    if (entry.type === 'custom_message') {
      messages.push(stripStructuredContentFromMessage({
        role: 'custom',
        customType: entry.customType,
        content: entry.content,
        display: entry.display,
        // SAFETY: custom message details are extension-written JSON, which the wire carries unchanged.
        details: entry.details as WireJson,
        timestamp: entryTimestamp(entry),
        entryId: entry.id,
      }));
      continue;
    }
    if (entry.type !== 'message') continue;
    const replacement = edits.get(entry.id);
    const projected = replacement === undefined
      ? entry.message
      : replacement === null
        ? null
        : applyContextEdit(entry.message, replacement);
    if (projected === null || projected.role === 'system') continue;
    const inputDisplay = projected.role === 'user' && replacement === undefined && entry.parentId
      ? readPromptDisplayEntry(manager.getEntry(entry.parentId), projected.timestamp)
      : undefined;
    const firstTokenMs = projected.role === 'assistant' && entry.parentId
      ? readAssistantTimingEntry(manager.getEntry(entry.parentId), projected.timestamp)
      : undefined;
    // SAFETY: projected is a non-system AgentMessage, and the transcript union covers every agent message role.
    const message = stripStructuredContentFromMessage({ ...(projected as TranscriptMessage), entryId: entry.id });
    if (message.role === 'user' && inputDisplay) message.inputDisplay = inputDisplay;
    if (message.role === 'assistant' && firstTokenMs !== undefined) message.firstTokenMs = firstTokenMs;
    messages.push(message);
  }
  return messages;
}

export interface MessagePage {
  messages: TranscriptMessage[];
  hasMore: boolean;
  oldestEntryId: string | null;
}

const DEFAULT_PAGE_BYTES = 8 * 1024 * 1024;
const MAX_PAGE_BYTES = 8 * 1024 * 1024;
const DEFAULT_PAGE_LIMIT = 500;
const MAX_PAGE_LIMIT = 2000;

export interface TranscriptPageInput {
  beforeEntryId?: string | undefined;
  limit?: number | undefined;
  maxBytes?: number | undefined;
  strictCursor?: boolean | undefined;
}

export interface ReadTranscriptPageInput extends TranscriptPageInput {
  directory: string;
  sessionId: string;
}

export function paginateTranscript(
  messages: readonly TranscriptMessage[],
  input: TranscriptPageInput,
  project?: (message: TranscriptMessage) => TranscriptMessage,
): MessagePage {
  const budget = Math.max(1024, Math.min(input.maxBytes ?? DEFAULT_PAGE_BYTES, MAX_PAGE_BYTES));
  const limit = Math.max(1, Math.min(input.limit ?? DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT));
  let end = messages.length;
  if (input.beforeEntryId !== undefined) {
    const index = messages.findIndex((message) => message.entryId === input.beforeEntryId);
    if (index < 0 && input.strictCursor === true) {
      throw new PiHostError(
        'INVALID_PARAMS',
        `before_entry_id "${input.beforeEntryId}" was not found in this session transcript. Omit before_entry_id to read the newest messages.`,
      );
    }
    end = index >= 0 ? index : messages.length;
  }
  const selected: TranscriptMessage[] = [];
  let bytes = 0;
  for (let index = end - 1; index >= 0;) {
    const message = messages[index];
    if (!message) break;
    if (selected.length >= limit) break;
    let first = index;
    if (message.role === 'toolResult') {
      while (messages[first - 1]?.role === 'toolResult') first -= 1;
      if (messages[first - 1]?.role === 'assistant') first -= 1;
    }
    const groupCount = index - first + 1;
    if (selected.length > 0 && selected.length + groupCount > limit) break;
    const group = messages
      .slice(first, index + 1)
      .map((item) => fitTranscriptMessageForWire(project ? project(item) : item));
    let size = group.reduce((total, item) => total + item.bytes, 0);
    if (selected.length > 0 && bytes + size > budget) break;
    let page = group;
    if (size > budget) {
      const fitted = fitJsonToBudget(
        group.map((item) => item.message),
        (value) => JSON.stringify(value),
        budget,
      );
      if (fitted.overflow) throw new PiHostError('INVALID_PARAMS', 'This transcript entry cannot fit in one transport page');
      page = fitted.value.map((message) => ({
        message,
        bytes: Buffer.byteLength(JSON.stringify(message), 'utf8') + 1,
      }));
      size = page.reduce((total, item) => total + item.bytes, 0);
    }
    selected.push(...page.map((item) => item.message).reverse());
    bytes += size;
    index = first - 1;
  }
  selected.reverse();
  const oldest = selected[0];
  return {
    messages: selected,
    hasMore: end - selected.length > 0,
    oldestEntryId: oldest === undefined ? null : oldest.entryId,
  };
}

interface FittedMessage {
  message: TranscriptMessage;
  bytes: number;
}

function fitTranscriptMessageForWire(message: TranscriptMessage): FittedMessage {
  const fitted = fitJsonToBudget(message, (value) => JSON.stringify(value), WIRE_MESSAGE_BUDGET_BYTES);
  return { message: fitted.value, bytes: fitted.bytes + 1 };
}

export function sessionSummaryOf(entry: PiSessionEntry): SessionSummary {
  const { session } = entry;
  const firstPrompt = firstPromptOf(session.sessionManager);
  const model = session.model && !entry.unavailableSavedModel
    ? wireModelOf(session.model, getSupportedThinkingLevels(session.model))
    : null;
  const summary: SessionSummary = {
    sessionId: session.sessionId,
    directory: entry.directory,
    title: displayedTitle(session.sessionName),
    model,
    thinkingLevel: session.thinkingLevel,
    isStreaming: session.isStreaming,
    messageCount: session.messages.length,
    updatedAt: entry.lastActivityAt,
    live: true,
    lastSettlement: entry.lastSettlement,
    queue: queueStateOf(entry),
  };
  if (entry.projectId !== undefined) summary.projectId = entry.projectId;
  if (firstPrompt !== undefined) summary.firstPrompt = firstPrompt;
  const lineage = lineageOfManager(session.sessionManager);
  if (lineage) summary.lineage = lineage;
  return summary;
}

export function wireModelOf(model: Model<string>, thinkingLevels: ThinkingLevel[] = []): WireModel {
  return {
    id: model.id,
    name: model.name,
    provider: model.provider,
    contextWindow: model.contextWindow,
    reasoning: model.reasoning,
    thinkingLevels,
    cost: { input: model.cost.input, output: model.cost.output },
    input: [...model.input],
  };
}

export function createSessionDisk(dependencies: SessionDiskDependencies) {
  const { lifecycle } = dependencies;

  const normalizeDirectory = async (candidate: string): Promise<string> => {
    const validation = await dependencies.validateDirectoryPath(candidate);
    if (!validation.ok) {
      throw new PiHostError('DIRECTORY_INVALID', validationError(validation));
    }
    return validation.directory;
  };

  const listInfos = async (directory: string): Promise<SessionInfo[]> => {
    const infos = await PiSessionManager.list(directory);
    return infos.filter((info) => info.cwd === directory);
  };

  const directoryOf = async (sessionId: string, directory?: string): Promise<string | null> => {
    if (lifecycle.isDeleted(sessionId) || lifecycle.pendingDeletion(sessionId)) return null;
    const live = lifecycle.get(sessionId);
    if (live) return directory === undefined || directory === live.directory ? live.directory : null;
    if (directory === undefined) {
      return (await discoverSessions()).find((entry) => entry.id === sessionId)?.cwd ?? null;
    }
    const file = PiSessionManager.findById(directory, sessionId);
    const header = file ? await readHeader(file) : null;
    return header?.id === sessionId && header.cwd === directory && !lifecycle.isDeleted(sessionId) ? directory : null;
  };

  const createManager = async (directory: string, sessionId?: string): Promise<SessionManager> => {
    if (sessionId === undefined) return PiSessionManager.create(directory);
    if (await directoryOf(sessionId)) {
      throw new PiHostError('SESSION_CONFLICT', `Session already exists: ${sessionId}`);
    }
    return PiSessionManager.create(directory, undefined, { id: sessionId });
  };

  const transcriptPathOf = async (sessionId: string, directory: string): Promise<string | null> => {
    const direct = PiSessionManager.findById(directory, sessionId);
    if (direct !== undefined) return direct;
    const info = (await listInfos(directory)).find((candidate) => candidate.id === sessionId);
    return info?.path ?? null;
  };

  const readSessionBranch = async (
    sessionId: string,
    directory: string,
  ): Promise<readonly SessionEntry[]> => {
    const filePath = await transcriptPathOf(sessionId, directory);
    if (filePath === null) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
    const header = await readHeader(filePath);
    if (header.id !== sessionId || header.cwd !== directory) {
      throw new PiHostError('SESSION_NOT_FOUND', `Session transcript scope mismatch: ${sessionId}`);
    }
    return PiSessionManager.open(filePath).getBranch();
  };

  const openManager = async (
    sessionId: string,
    directory: string,
  ): Promise<OpenSessionManagerResult> => {
    const filePath = await transcriptPathOf(sessionId, directory);
    if (filePath === null) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
    const header = await readHeader(filePath);
    if (header.id !== sessionId || header.cwd !== directory) {
      throw new PiHostError('SESSION_NOT_FOUND', `Session transcript scope mismatch: ${sessionId}`);
    }
    const manager = PiSessionManager.open(filePath);
    repairDanglingToolCalls(manager, new Set(), dependencies.interactiveToolNames?.() ?? new Set());
    const generation = await dependencies.getGeneration();
    const saved = savedModelOf(manager, generation);
    return {
      manager,
      directory,
      model: saved?.model,
      unavailableSavedModel: saved !== undefined && saved.model === undefined ? saved.ref : undefined,
      sessionStartEvent: header.parentSession
        ? { type: 'session_start', reason: 'fork', previousSessionFile: header.parentSession }
        : undefined,
    };
  };

  const savedModelOf = (
    manager: SessionManager,
    generation: PiRuntimeGeneration,
  ): { ref: SavedModelRef; model: Model<string> | undefined } | undefined => {
    const selection = piBranchSelection(manager, generation);
    if (!selection) return undefined;
    const { ref } = selection;
    const model = modelOrUndefinedOf(generation, ref.provider, ref.id);
    if (model) return { ref, model };
    if (ref.provider === '' || ref.id === '') {
      throw new PiHostError('SESSION_NOT_FOUND', `The chat's saved model is unavailable: ${sessionIdOf(manager)}`);
    }
    return { ref, model: undefined };
  };

  const coldTranscriptPath = async (sessionId: string, directory: string): Promise<string | null> => {
    if (lifecycle.isDeleted(sessionId) || lifecycle.pendingDeletion(sessionId)) return null;
    return transcriptPathOf(sessionId, directory);
  };

  const locateColdTranscriptFileSync = (sessionId: string, directory: string): string | null => {
    if (lifecycle.isDeleted(sessionId) || lifecycle.pendingDeletion(sessionId)) return null;
    const located = PiSessionManager.findById(directory, sessionId);
    return located !== undefined && fs.existsSync(located) ? located : null;
  };

  const openColdSession = async (sessionId: string, directory: string): Promise<OpenedColdSession | null> => {
    const filePath = await coldTranscriptPath(sessionId, directory);
    if (filePath === null) return null;
    try {
      const stats = await fs.promises.stat(filePath);
      const header = await readHeader(filePath);
      if (header.id !== sessionId || header.cwd !== directory) return null;
      const manager = PiSessionManager.open(filePath);
      if (manager.getSessionId() !== sessionId || manager.getCwd() !== directory) return null;
      const generation = await dependencies.getGeneration();
      return { manager, filePath, mtimeMs: stats.mtimeMs, model: savedModelOf(manager, generation)?.model };
    } catch (error) {
      if (isRecord(error) && error.code === 'ENOENT') return null;
      throw error;
    }
  };

  const coldThinkingLevelOf = (manager: SessionManager, model: Model<string> | undefined): ThinkingLevel => {
    let recorded: ThinkingLevel = 'medium';
    for (const entry of [...manager.getBranch()].reverse()) {
      if (entry.type !== 'thinking_level_change') continue;
      recorded = THINKING_LEVELS.find((level) => level === entry.thinkingLevel) ?? 'medium';
      break;
    }
    return model ? clampThinkingLevel(model, recorded) : 'off';
  };

  const readColdSession = async (sessionId: string, directory: string): Promise<ColdSessionData | null> => {
    const opened = await openColdSession(sessionId, directory);
    if (!opened) return null;
    const { manager, model } = opened;
    const summary: SessionSummary = {
      sessionId,
      directory,
      title: displayedTitle(manager.getSessionName()),
      model: model ? wireModelOf(model, getSupportedThinkingLevels(model)) : null,
      thinkingLevel: coldThinkingLevelOf(manager, model),
      isStreaming: false,
      messageCount: manager.buildSessionContext().messages.length,
      updatedAt: opened.mtimeMs,
      live: false,
      lastSettlement: null,
    };
    const projectId = dependencies.readProjectId?.(sessionId);
    if (projectId !== undefined) summary.projectId = projectId;
    const firstPrompt = firstPromptOf(manager);
    if (firstPrompt !== undefined) summary.firstPrompt = firstPrompt;
    const lineage = lineageOfManager(manager);
    if (lineage) summary.lineage = lineage;
    const transcript = displayTranscriptOf(manager);
    if (lifecycle.isDeleted(sessionId) || lifecycle.pendingDeletion(sessionId)) return null;
    return { summary, transcript, filePath: opened.filePath };
  };

  const readColdStats = async (sessionId: string, directory: string): Promise<SessionStats | null> => {
    const opened = await openColdSession(sessionId, directory);
    if (!opened) return null;
    const stats = computeSessionStatsOfManager(opened.manager, opened.model);
    const reasoning = sumReportedReasoningTokens(opened.manager);
    if (reasoning !== undefined) stats.tokens.reasoning = reasoning;
    if (lifecycle.isDeleted(sessionId) || lifecycle.pendingDeletion(sessionId)) return null;
    return stats;
  };

  const readState = dependencies.readState ?? (() => undefined);
  const presentSummary = (summary: SessionSummary): Promise<SessionSummary> =>
    stampOpenedSession(summary, readState, dependencies.readArchivedSessions, dependencies.readPendingTask, dependencies.readMetadata, dependencies.readBriefOwed);

  const listSessions = async (
    directories: readonly string[] | undefined,
    projectId?: string,
  ): Promise<SessionSummary[]> => {
    const pending = lifecycle.pendingDeletions();
    const live: SessionSummary[] = [];
    const liveIds = new Set<string>();
    for (const [sessionId, entry] of lifecycle.sessions) {
      if (directories !== undefined && !directories.includes(entry.directory)) continue;
      if (lifecycle.isDeleted(sessionId) || pending(sessionId)) continue;
      const summary = sessionSummaryOf(entry);
      if (summary.projectId === undefined && projectId !== undefined && directories?.length === 1) {
        summary.projectId = projectId;
      }
      live.push(summary);
      liveIds.add(sessionId);
    }
    const discovered = await discoverSessionsThrottled();
    const disk: SessionSummary[] = [];
    for (const session of discovered) {
      if (directories !== undefined && !directories.includes(session.cwd)) continue;
      if (liveIds.has(session.id) || lifecycle.isDeleted(session.id) || pending(session.id)) continue;
      const summary: SessionSummary = {
        sessionId: session.id,
        directory: session.cwd,
        title: displayedTitle(session.name),
        model: null,
        thinkingLevel: 'medium',
        isStreaming: false,
        messageCount: 0,
        updatedAt: session.mtimeMs,
        live: false,
      };
      if (
        projectId !== undefined
        && directories !== undefined
        && directories.length === 1
      ) {
        summary.projectId = projectId;
      }
      if (session.firstPrompt !== undefined) summary.firstPrompt = session.firstPrompt;
      if (session.lineage !== undefined) summary.lineage = session.lineage;
      disk.push(summary);
    }
    const listed = [...live, ...disk].sort((left, right) => right.updatedAt - left.updatedAt);
    return stampListedSessions(listed, readState, dependencies.readArchivedSessions, dependencies.readPendingTask, dependencies.readMetadata, dependencies.readBriefOwed);
  };

  const openTranscriptFor = async (sessionId: string, directory: string): Promise<TranscriptMessage[] | null> => {
    const normalized = await normalizeDirectory(directory);
    const live = lifecycle.get(sessionId);
    if (live) {
      if (live.directory !== normalized) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
      return displayTranscriptOf(live.session.sessionManager);
    }
    const filePath = await transcriptPathOf(sessionId, normalized);
    if (filePath === null) return null;
    const header = await readHeader(filePath);
    return header.id === sessionId && header.cwd === normalized ? displayTranscriptOf(PiSessionManager.open(filePath)) : null;
  };

  const readMessageByEntryId = async (directory: string, sessionId: string, entryId: string): Promise<TranscriptMessage | null> =>
    (await openTranscriptFor(sessionId, directory))?.find((message) => message.entryId === entryId) ?? null;

  const readTranscriptPage = async (input: ReadTranscriptPageInput): Promise<MessagePage> => {
    const messages = await openTranscriptFor(input.sessionId, input.directory);
    if (messages === null) {
      throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${input.sessionId}`);
    }
    return paginateTranscript(messages, input);
  };

  const readLastAssistantReply = async (
    directory: string,
    sessionId: string,
    maxLength = 0,
  ): Promise<{ text: string; messageId?: string }> => {
    const normalized = await normalizeDirectory(directory);
    const live = lifecycle.get(sessionId);
    let manager: SessionManager;
    if (live) {
      if (live.directory !== normalized) return { text: '' };
      manager = live.session.sessionManager;
    } else {
      const filePath = await transcriptPathOf(sessionId, normalized);
      if (filePath === null) return { text: '' };
      const header = await readHeader(filePath);
      if (header.id !== sessionId || header.cwd !== normalized) return { text: '' };
      manager = PiSessionManager.open(filePath);
    }
    const messages = displayTranscriptOf(manager);
    let latestAssistantId: string | undefined;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (!message) continue;
      if (message.role === 'user') break;
      if (message.role !== 'assistant') continue;
      if (latestAssistantId === undefined) {
        latestAssistantId = `pi:${sessionId}:${message.timestamp ?? 0}:assistant`;
      }
      if (!('content' in message)) continue;
      const content = message.content;
      if (!Array.isArray(content)) continue;
      const text = content
        .flatMap((part) => (part && part.type === 'text' && isString(part.text) ? [part.text] : []))
        .join('\n')
        .trim();
      if (text.length > 0) {
        return {
          text: maxLength > 0 && text.length > maxLength ? text.slice(0, maxLength) : text,
          messageId: latestAssistantId,
        };
      }
    }
    return latestAssistantId ? { text: '', messageId: latestAssistantId } : { text: '' };
  };

  const readLastAssistantText = async (
    directory: string,
    sessionId: string,
    maxLength = 0,
  ): Promise<string> => (await readLastAssistantReply(directory, sessionId, maxLength)).text;

  const transcriptForDeletion = async (
    sessionId: string,
    directory: string,
  ) => {
    const live = lifecycle.sessions.get(sessionId);
    let pathname: string | undefined;
    if (live) {
      if (live.directory !== directory) {
        throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
      }
      const manager = live.session.sessionManager;
      if (manager.getSessionId() !== sessionId || manager.getCwd() !== directory) {
        throw new PiHostError('SESSION_NOT_FOUND', `Session transcript scope mismatch: ${sessionId}`);
      }
      pathname = manager.getSessionFile();
      if (!pathname || !fs.lstatSync(pathname, { throwIfNoEntry: false })) return null;
    } else {
      const info = (await listInfos(directory)).find((candidate) => candidate.id === sessionId);
      pathname = info?.path;
    }
    if (!pathname) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
    const transcript = captureDeletionTranscript(pathname);
    const header = await readHeader(transcript.pathname);
    if (header.id !== sessionId || header.cwd !== directory) throw new PiHostError('SESSION_NOT_FOUND', `Session transcript scope mismatch: ${sessionId}`);
    return transcript;
  };

  const renameTranscript = async (
    sessionId: string,
    directory: string,
    title: string,
  ): Promise<boolean> => {
    if (lifecycle.isDeleted(sessionId) || lifecycle.pendingDeletion(sessionId)) {
      throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
    }
    const live = lifecycle.get(sessionId);
    if (live) {
      if (live.directory !== directory) {
        throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
      }
      live.session.setSessionName(title);
      return true;
    }
    const info = (await listInfos(directory)).find((candidate) => candidate.id === sessionId);
    if (!info || lifecycle.isDeleted(sessionId)) {
      throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
    }
    PiSessionManager.open(info.path).appendSessionInfo(title);
    return false;
  };

  const listSessionsUnderRoots = async (roots: string[]) => {
    const resolvedRoots = await Promise.all(roots.map(async (root) => {
      const resolved = path.resolve(root);
      return fs.promises.realpath(resolved).catch(() => resolved);
    }));
    const infos = await discoverSessions();
    const canonicalCwds = new Map(await Promise.all(infos.map(async (info) => [
      info.cwd,
      await fs.promises.realpath(info.cwd).catch(() => info.cwd),
    ] as const)));
    const underRoot = (candidate: string) => resolvedRoots.some((root) => {
      const relative = path.relative(root, candidate);
      return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
    });
    return infos
      .filter((info) => underRoot(info.cwd) || underRoot(canonicalCwds.get(info.cwd) ?? info.cwd))
      .map((info) => ({ sessionId: info.id, directory: info.cwd, path: info.path }));
  };

  const relocationRecord = (parentId: string | null, from: string, to: string) => JSON.stringify({
    type: 'custom',
    customType: 'pialo.session.directory-relocation',
    data: { from, to },
    id: randomUUID(),
    parentId,
    timestamp: new Date().toISOString(),
  });

  const lastEntryIdOf = (entriesText: string) => {
    const lines = entriesText.trimEnd().split('\n').filter((line) => line.trim().length > 0);
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      try {
        const line = lines[index];
        if (line === undefined) continue;
        const entry: unknown = JSON.parse(line);
        if (isRecord(entry) && isString(entry.id)) return entry.id;
      } catch {
        continue;
      }
    }
    return null;
  };

  const relocateSessionDirectory = async ({
    sessionId,
    sourceDirectory,
    destinationDirectory,
  }: {
    sessionId: string;
    sourceDirectory: string;
    destinationDirectory: string;
  }) => {
    const requestedSource = path.resolve(sourceDirectory);
    const canonicalSource = await fs.promises.realpath(requestedSource).catch(() => requestedSource);
    const sourceCandidates = requestedSource === canonicalSource ? [requestedSource] : [requestedSource, canonicalSource];
    let source = requestedSource;
    let sourceFile: string | undefined;
    for (const candidate of sourceCandidates) {
      const found = PiSessionManager.findById(candidate, sessionId);
      if (found) {
        source = candidate;
        sourceFile = found;
        break;
      }
    }
    if (!sourceFile) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
    const destination = await normalizeDirectory(destinationDirectory);

    const content = await fs.promises.readFile(sourceFile);
    const newline = content.indexOf(0x0a);
    const firstLineEnd = newline === -1 ? content.length : newline;
    const header: unknown = JSON.parse(content.subarray(0, firstLineEnd).toString('utf8'));
    if (!isRecord(header) || header.type !== 'session' || header.id !== sessionId || header.cwd !== source) {
      throw new PiHostError('SESSION_NOT_FOUND', `Session transcript scope mismatch: ${sessionId}`);
    }

    const rest = content.subarray(newline === -1 ? content.length : newline + 1).toString('utf8');
    const relocatedHeader = { ...header, cwd: destination };
    const body = [
      `${JSON.stringify(relocatedHeader)}\n`,
      rest.endsWith('\n') || rest.length === 0 ? rest : `${rest}\n`,
      `${relocationRecord(lastEntryIdOf(rest), source, destination)}\n`,
    ].join('');

    const targetDirectory = PiSessionManager.create(destination).getSessionDir();
    await fs.promises.mkdir(targetDirectory, { recursive: true, mode: 0o700 });
    const targetFile = path.join(targetDirectory, path.basename(sourceFile));
    const temporary = `${targetFile}.tmp-${process.pid}-${Date.now()}-${randomUUID()}`;
    try {
      const handle = await fs.promises.open(temporary, 'wx', 0o600);
      try {
        await handle.writeFile(body, 'utf8');
        await handle.datasync();
      } finally {
        await handle.close();
      }
      await fs.promises.rename(temporary, targetFile);
    } catch (error) {
      await fs.promises.rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }

    const verify = await readHeader(targetFile);
    if (verify.id !== sessionId || verify.cwd !== destination) {
      throw new PiHostError('SESSION_NOT_FOUND', `Relocated session transcript did not verify: ${sessionId}`);
    }
    if (targetFile !== sourceFile) {
      await fs.promises.unlink(sourceFile);
    }
    invalidateSessionDiscoveryCache();
    return { sessionId, from: source, to: destination, sessionFile: targetFile };
  };

  return {
    normalizeDirectory,
    listSessionsUnderRoots,
    relocateSessionDirectory,
    directoryOf,
    listInfos,
    listSessions,
    createManager,
    openManager,
    openColdSession,
    locateColdTranscriptFileSync,
    readColdSession,
    readColdStats,
    readSessionBranch,
    piBranchSelection,
    savedModelOf,
    transcriptForDeletion,
    renameTranscript,
    presentSummary,
    readMessageByEntryId,
    readTranscriptPage,
    readLastAssistantReply,
    readLastAssistantText,
    transcriptOf: displayTranscriptOf,
    firstPromptOf,
    buildSettings: dependencies.buildSettings,
    getGeneration: dependencies.getGeneration,
  };
}

export type SessionDisk = ReturnType<typeof createSessionDisk>;
