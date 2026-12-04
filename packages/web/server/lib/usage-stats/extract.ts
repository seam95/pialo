import fs from 'node:fs';
import readline from 'node:readline';

import type { WireJson } from '@pialo/contracts';

import { isNumber, isString } from '../shared/object-guards.js';
import { SUBAGENT_FORK_ENTRY_TYPE } from '../pi/subagent-fork.js';
import { SUBSESSION_FORK_ENTRY_TYPE, SUBSESSION_FORK_TOOL_RESULT } from '../pi/session-fork-snapshot.js';

export interface UsageEventRecord {
  ts: number;
  kind: 'step' | 'other';
  providerID?: string;
  modelID?: string;
  variant: string | null;
  input: number;
  output: number;
  reasoning?: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
}

export interface ToolEventRecord {
  ts: number;
  name: string;
  status: 'succeeded' | 'failed' | 'unfinished';
  durationMs: number | null;
}

export interface ExtractedSessionUsage {
  kind: 'session' | 'subagent';
  sessionId: string;
  ownerSessionId: string | null;
  cwd: string;
  promptTimestamps: number[];
  usageEvents: UsageEventRecord[];
  toolEvents: ToolEventRecord[];
}

export interface ExtractUsageOptions {
  kind: 'session' | 'subagent';
  ownerSessionId: string | null;
  signal?: AbortSignal | undefined;
}

type JsonObject = { [key: string]: WireJson };

function isJsonObject(value: WireJson): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

interface SanitizedUsage {
  input: number;
  output: number;
  reasoning: number | undefined;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
}

interface ToolCallRecord {
  id: string;
  name: string;
}

interface ToolResultRecord {
  toolCallId: string;
  isError: boolean;
  durationMs: number | null;
  texts: string[];
}

interface LineRecord {
  index: number;
  type: string;
  id: string;
  parentId: string | null;
  timestamp: number | null;
  thinkingLevel?: string;
  customType?: string;
  customData?: WireJson;
  usage?: SanitizedUsage | null;
  usageEntry?: {
    providerID?: string | undefined;
    modelID?: string | undefined;
    usage: SanitizedUsage | null;
  };
  message?: {
    role: string;
    timestamp: number | null;
    usage: SanitizedUsage | null;
    providerID?: string | undefined;
    modelID?: string | undefined;
    thinkingLevel?: string | undefined;
    toolCalls: ToolCallRecord[];
    toolResult?: ToolResultRecord;
  };
}

interface SessionHeader {
  id: string;
  cwd: string;
  parentSession: string | undefined;
  timestamp: number | null;
}

function readNonNegative(record: JsonObject, key: string): number {
  const value = record[key];
  return isNumber(value) && value >= 0 ? value : 0;
}

function readReasoning(record: JsonObject): number | undefined {
  const value = record.reasoning;
  return isNumber(value) && value >= 0 ? value : undefined;
}

function readTimestamp(record: JsonObject, key: string): number | null {
  const value = record[key];
  if (!isString(value)) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseUsage(value: JsonObject | null): SanitizedUsage | null {
  if (value === null) return null;
  const cost = isJsonObject(value.cost) ? value.cost : null;
  return {
    input: readNonNegative(value, 'input'),
    output: readNonNegative(value, 'output'),
    reasoning: readReasoning(value),
    cacheRead: readNonNegative(value, 'cacheRead'),
    cacheWrite: readNonNegative(value, 'cacheWrite'),
    cost: cost === null ? 0 : readNonNegative(cost, 'total'),
  };
}

function parseToolCalls(message: JsonObject): ToolCallRecord[] {
  const content = message.content;
  if (!Array.isArray(content)) return [];
  const calls: ToolCallRecord[] = [];
  for (const block of content) {
    if (!isJsonObject(block) || block.type !== 'toolCall') continue;
    const id = block.id;
    const name = block.name;
    if (isString(id) && isString(name)) calls.push({ id, name });
  }
  return calls;
}

function parseToolResult(message: JsonObject, timestamp: number | null): ToolResultRecord | null {
  const toolCallId = message.toolCallId;
  if (!isString(toolCallId) || timestamp === null) return null;
  const content = message.content;
  const texts = Array.isArray(content)
    ? content.flatMap((block) => (isJsonObject(block) && block.type === 'text' && isString(block.text) ? [block.text] : []))
    : [];
  const duration = message.durationMs;
  return {
    toolCallId,
    isError: message.isError === true,
    durationMs: isNumber(duration) && duration >= 0 ? duration : null,
    texts,
  };
}

function normalizeThinkingLevel(value: string): string | null {
  return value === 'off' ? null : value;
}

function parseMessage(record: LineRecord, message: JsonObject): void {
  const role = message.role;
  if (!isString(role)) return;
  const rawTimestamp = message.timestamp;
  const timestamp = isNumber(rawTimestamp) && rawTimestamp >= 0 ? rawTimestamp : record.timestamp;
  const usage = message.usage;
  const provider = message.provider;
  const model = message.model;
  const responseModel = message.responseModel;
  const thinking = message.thinkingLevel;
  record.message = {
    role,
    timestamp,
    usage: parseUsage(isJsonObject(usage) ? usage : null),
    providerID: isString(provider) ? provider : undefined,
    modelID: isString(model) ? model : isString(responseModel) ? responseModel : undefined,
    thinkingLevel: isString(thinking) ? thinking : undefined,
    toolCalls: parseToolCalls(message),
  };
  if (role === 'toolResult') {
    const result = parseToolResult(message, timestamp);
    if (result) record.message.toolResult = result;
  }
}

function parseLine(value: JsonObject, index: number): LineRecord | null {
  const type = value.type;
  const id = value.id;
  if (!isString(type) || !isString(id)) return null;
  const parentId = value.parentId;
  const record: LineRecord = {
    index,
    type,
    id,
    parentId: isString(parentId) ? parentId : null,
    timestamp: readTimestamp(value, 'timestamp'),
  };
  switch (type) {
    case 'thinking_level_change': {
      const level = value.thinkingLevel;
      if (isString(level)) record.thinkingLevel = level;
      return record;
    }
    case 'custom': {
      const customType = value.customType;
      if (isString(customType)) record.customType = customType;
      record.customData = value.data;
      return record;
    }
    case 'usage': {
      const provider = value.provider;
      const model = value.model;
      const usage = value.usage;
      record.usageEntry = {
        providerID: isString(provider) ? provider : undefined,
        modelID: isString(model) ? model : undefined,
        usage: parseUsage(isJsonObject(usage) ? usage : null),
      };
      return record;
    }
    case 'compaction':
    case 'branch_summary': {
      const usage = value.usage;
      record.usage = parseUsage(isJsonObject(usage) ? usage : null);
      return record;
    }
    case 'message': {
      const message = value.message;
      if (isJsonObject(message)) parseMessage(record, message);
      return record;
    }
    default:
      return record;
  }
}

function headerOf(entry: JsonObject): SessionHeader | null {
  if (entry.type !== 'session' || !isString(entry.id)) return null;
  const cwd = entry.cwd;
  const parentSession = entry.parentSession;
  return {
    id: entry.id,
    cwd: isString(cwd) ? cwd : '',
    parentSession: isString(parentSession) ? parentSession : undefined,
    timestamp: readTimestamp(entry, 'timestamp'),
  };
}

function boundaryOf(records: readonly LineRecord[], header: SessionHeader): number {
  let boundary = -1;
  let lineageBoundary = -1;
  for (const record of records) {
    if (record.type !== 'custom' || record.customType === undefined) continue;
    if (record.customType === SUBAGENT_FORK_ENTRY_TYPE || record.customType === SUBSESSION_FORK_ENTRY_TYPE) {
      boundary = Math.max(boundary, record.index);
    } else if (record.customType === 'pialo:session-lineage'
      && record.customData !== undefined
      && isJsonObject(record.customData)
      && record.customData.kind === 'subsession') {
      lineageBoundary = Math.max(lineageBoundary, record.index);
    }
  }
  boundary = Math.max(boundary, lineageBoundary);
  if (boundary < 0) {
    for (const record of records) {
      if (record.message?.toolResult?.texts.includes(SUBSESSION_FORK_TOOL_RESULT)) {
        boundary = Math.max(boundary, record.index);
      }
    }
  }
  if (header.parentSession !== undefined && header.timestamp !== null) {
    let prefix = 0;
    while (prefix < records.length) {
      const at = records[prefix]?.timestamp;
      if (at === null || at === undefined || at > header.timestamp) break;
      prefix += 1;
    }
    if (prefix > 0) boundary = Math.max(boundary, prefix - 1);
  }
  return boundary;
}

function resolveThinkingLevel(
  entry: LineRecord,
  levels: ReadonlyMap<string, string | null>,
  parents: ReadonlyMap<string, string | null>,
): string | null {
  const direct = entry.message?.thinkingLevel;
  if (direct !== undefined) return normalizeThinkingLevel(direct);
  let current: string | null = entry.parentId;
  const visited = new Set<string>();
  while (current !== null && !visited.has(current)) {
    visited.add(current);
    const level = levels.get(current);
    if (level !== undefined) return level;
    current = parents.get(current) ?? null;
  }
  return null;
}

function eventOf(record: LineRecord, variant: string | null): UsageEventRecord | null {
  const message = record.message;
  let usage: SanitizedUsage | null;
  let kind: 'step' | 'other';
  let providerID: string | undefined;
  let modelID: string | undefined;
  if (message !== undefined) {
    usage = message.usage;
    kind = message.role === 'assistant' ? 'step' : 'other';
    providerID = message.providerID;
    modelID = message.modelID;
    if (message.role !== 'assistant' && usage === null) return null;
  } else if (record.usageEntry !== undefined) {
    usage = record.usageEntry.usage;
    kind = 'other';
    providerID = record.usageEntry.providerID;
    modelID = record.usageEntry.modelID;
    if (usage === null) return null;
  } else if (record.usage !== undefined && record.usage !== null) {
    usage = record.usage;
    kind = 'other';
  } else {
    return null;
  }
  const at = message?.timestamp ?? record.timestamp;
  if (at === null) return null;
  const event: UsageEventRecord = {
    ts: at,
    kind,
    variant,
    input: usage?.input ?? 0,
    output: usage?.output ?? 0,
    cacheRead: usage?.cacheRead ?? 0,
    cacheWrite: usage?.cacheWrite ?? 0,
    cost: usage?.cost ?? 0,
  };
  if (providerID !== undefined) event.providerID = providerID;
  if (modelID !== undefined) event.modelID = modelID;
  if (usage !== null && usage.reasoning !== undefined) event.reasoning = usage.reasoning;
  return event;
}

export async function extractUsageFromFile(
  filePath: string,
  options: ExtractUsageOptions,
): Promise<ExtractedSessionUsage | null> {
  const stream = fs.createReadStream(filePath, { encoding: 'utf8' });
  const lines = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let header: SessionHeader | null = null;
  const records: LineRecord[] = [];
  try {
    for await (const line of lines) {
      options.signal?.throwIfAborted();
      if (line.trim().length === 0) continue;
      let parsed: WireJson;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      if (!isJsonObject(parsed)) continue;
      if (header === null) {
        header = headerOf(parsed);
        if (header === null) return null;
        continue;
      }
      const record = parseLine(parsed, records.length);
      if (record !== null) records.push(record);
    }
  } finally {
    lines.close();
    stream.destroy();
  }
  if (header === null) return null;

  const boundary = boundaryOf(records, header);
  const levels = new Map<string, string | null>();
  const parents = new Map<string, string | null>();
  for (const record of records) {
    parents.set(record.id, record.parentId);
    if (record.type === 'thinking_level_change' && record.thinkingLevel !== undefined) {
      levels.set(record.id, normalizeThinkingLevel(record.thinkingLevel));
    }
  }

  const extracted: ExtractedSessionUsage = {
    kind: options.kind,
    sessionId: header.id,
    ownerSessionId: options.ownerSessionId,
    cwd: header.cwd,
    promptTimestamps: [],
    usageEvents: [],
    toolEvents: [],
  };
  const results = new Map<string, ToolResultRecord>();
  const pendingCalls: Array<{ ts: number; call: ToolCallRecord }> = [];

  for (const record of records) {
    if (record.index <= boundary) continue;
    const message = record.message;
    if (message !== undefined) {
      if (message.role === 'user') {
        if (message.timestamp !== null) extracted.promptTimestamps.push(message.timestamp);
        continue;
      }
      if (message.role === 'assistant') {
        const variant = resolveThinkingLevel(record, levels, parents);
        const event = eventOf(record, variant);
        if (event !== null) extracted.usageEvents.push(event);
        for (const call of message.toolCalls) {
          if (message.timestamp !== null) pendingCalls.push({ ts: message.timestamp, call });
        }
        continue;
      }
      if (message.role === 'toolResult') {
        const result = message.toolResult;
        if (result && !result.texts.includes(SUBSESSION_FORK_TOOL_RESULT) && !results.has(result.toolCallId)) {
          results.set(result.toolCallId, result);
        }
        const event = eventOf(record, null);
        if (event !== null) extracted.usageEvents.push(event);
      }
      continue;
    }
    const event = eventOf(record, null);
    if (event !== null) extracted.usageEvents.push(event);
  }

  for (const { ts, call } of pendingCalls) {
    const result = results.get(call.id);
    extracted.toolEvents.push({
      ts,
      name: call.name,
      status: result === undefined ? 'unfinished' : result.isError ? 'failed' : 'succeeded',
      durationMs: result?.durationMs ?? null,
    });
  }
  return extracted;
}
