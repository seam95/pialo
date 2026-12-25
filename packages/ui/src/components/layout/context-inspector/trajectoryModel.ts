import { z } from 'zod';
import type { ContextBreakdownTrendStep } from '@pialo/contracts';
import type {
  AssistantMessage,
  CompactionMessage,
  JsonValue,
  Message,
  Part,
  ToolPart,
  UserMessage,
} from '@/lib/pi/model';
import { isExecuteTool } from '@/lib/pi/tools';
import type { SessionMessageRecord } from './contextInspectorModel';
import type {
  BuildTrajectoryInput,
  RequestInspectTarget,
  TrajectoryAssistantMetrics,
  TrajectoryAttachment,
  TrajectoryCell,
  TrajectoryCodeLanguage,
  TrajectoryCodeProgram,
  TrajectoryFocusResolution,
  TrajectoryGroupModel,
  TrajectoryLayout,
  TrajectoryRecordState,
  TrajectoryRequestInfo,
  TrajectorySourceBlock,
  TrajectoryUsage,
} from './trajectoryTypes';

const PREVIEW_CHAR_LIMIT = 140;
const TOOL_ARGS_SUMMARY_LIMIT = 240;
const PAGE_STEP = 50;

const nonEmptyTextSchema = z.string().trim().min(1);
const jsonRecordSchema = z.record(z.string(), z.json());
const codeLanguageSchema = z.enum(['typescript', 'python', 'javascript']);
const nestedCallItemSchema = z.object({
  tool: z.string(),
  status: z.string(),
  input: z.record(z.string(), z.json()).optional(),
  durationMs: z.number().finite().nonnegative().optional(),
  error: z.string().optional(),
});
const metadataToolCallsSchema = z.object({
  toolCalls: z.array(nestedCallItemSchema.nullable().catch(null)),
});

const finiteNumber = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value);

const firstLineOf = (text: string | undefined): string => {
  if (!text) return '';
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.length > 0) {
      return trimmed.length > PREVIEW_CHAR_LIMIT
        ? `${trimmed.slice(0, PREVIEW_CHAR_LIMIT - 1)}…`
        : trimmed;
    }
  }
  return '';
};

type SerializablePayload = JsonValue | Message | Part | readonly Part[] | SessionMessageRecord;

type ToolTiming = {
  startedAt: number | null;
  timeSeconds: number | null;
};

type ToolCallCounts = {
  toolCalls: number;
  subtoolCalls: number;
};

type MutableGroupBucket = {
  id: string;
  kind: TrajectoryGroupModel['kind'];
  stepNumber?: number;
  cells: TrajectoryCell[];
};

type MutableTurnBucket = {
  turn: number | null;
  sectionIndex: number;
  groups: MutableGroupBucket[];
};

const safeStringify = (value: SerializablePayload): string => {
  try {
    return JSON.stringify(value, null, 2) ?? '';
  } catch {
    return '';
  }
};

const formatCompactJsonValue = (value: JsonValue): string => {
  if (Array.isArray(value)) {
    return `[${value.map((item) => formatCompactJsonValue(item)).join(', ')}]`;
  }
  const parsedObject = jsonRecordSchema.safeParse(value);
  if (!parsedObject.success) return JSON.stringify(value) ?? '';
  const entries = Object.entries(parsedObject.data);
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}: ${formatCompactJsonValue(item)}`).join(', ')}}`;
};

const parseToolArgsSummary = (input: Record<string, JsonValue>): string => {
  if (Object.keys(input).length === 0) return '';
  const compact = formatCompactJsonValue(input);
  if (compact === '{}') return '';
  return compact.length > TOOL_ARGS_SUMMARY_LIMIT
    ? `${compact.slice(0, TOOL_ARGS_SUMMARY_LIMIT - 1)}…`
    : compact;
};

const parseCodeLanguage = (value: JsonValue): TrajectoryCodeLanguage => {
  const parsed = codeLanguageSchema.safeParse(value);
  return parsed.success ? parsed.data : 'typescript';
};

const resolveCodeProgram = (toolName: string, input: Record<string, JsonValue>): TrajectoryCodeProgram | undefined => {
  if (!isExecuteTool(toolName)) return undefined;
  const codeResult = z.string().min(1).safeParse(input.code);
  if (!codeResult.success) return undefined;
  const descriptionResult = nonEmptyTextSchema.safeParse(input.description);
  const description = descriptionResult.success ? descriptionResult.data : firstLineOf(codeResult.data);
  const language = input.language !== undefined ? parseCodeLanguage(input.language) : 'typescript';
  return {
    rawInput: safeStringify(input),
    source: codeResult.data,
    description,
    arguments: input,
    language,
  };
};

const extractUsage = (message: AssistantMessage | CompactionMessage): TrajectoryUsage | undefined => {
  const tokens = message.tokens;
  if (!tokens) return undefined;
  const usage: TrajectoryUsage = {};
  if (finiteNumber(tokens.input)) usage.input = tokens.input;
  const cacheRead = tokens.cacheRead ?? tokens.cache?.read;
  if (finiteNumber(cacheRead)) usage.cacheRead = cacheRead;
  const cacheWrite = tokens.cacheWrite ?? tokens.cache?.write;
  if (finiteNumber(cacheWrite)) usage.cacheWrite = cacheWrite;
  if (finiteNumber(tokens.output)) usage.output = tokens.output;
  if (finiteNumber(tokens.reasoning)) usage.reasoning = tokens.reasoning;
  if (
    usage.input === undefined
    && usage.cacheRead === undefined
    && usage.cacheWrite === undefined
    && usage.output === undefined
    && usage.reasoning === undefined
  ) {
    return undefined;
  }
  return usage;
};

const addUsage = (total: TrajectoryUsage | undefined, next: TrajectoryUsage | undefined): TrajectoryUsage | undefined => {
  if (!next) return total;
  const merged: TrajectoryUsage = {};
  if (total?.input !== undefined || next.input !== undefined) {
    merged.input = (total?.input ?? 0) + (next.input ?? 0);
  }
  if (total?.cacheRead !== undefined || next.cacheRead !== undefined) {
    merged.cacheRead = (total?.cacheRead ?? 0) + (next.cacheRead ?? 0);
  }
  if (total?.cacheWrite !== undefined || next.cacheWrite !== undefined) {
    merged.cacheWrite = (total?.cacheWrite ?? 0) + (next.cacheWrite ?? 0);
  }
  if (total?.output !== undefined || next.output !== undefined) {
    merged.output = (total?.output ?? 0) + (next.output ?? 0);
  }
  if (total?.reasoning !== undefined || next.reasoning !== undefined) {
    merged.reasoning = (total?.reasoning ?? 0) + (next.reasoning ?? 0);
  }
  return merged;
};

const assistantStateOf = (info: AssistantMessage): TrajectoryRecordState => {
  if (info.finish === 'error' || Boolean(info.error)) return 'error';
  if (info.time.completed === undefined && info.time.responseCompleted === undefined && !info.finish) {
    return 'running';
  }
  return 'complete';
};

const compactionStateOf = (info: CompactionMessage): TrajectoryRecordState => {
  if (info.status === 'failed' || Boolean(info.error)) return 'error';
  if (info.status === 'running') return 'running';
  return 'complete';
};

const toolStateOf = (part: ToolPart): TrajectoryRecordState => {
  if (part.state.status === 'error') return 'error';
  if (part.state.status === 'pending' || part.state.status === 'running') return 'running';
  return 'complete';
};

const toolTimingOf = (part: ToolPart): ToolTiming => {
  const state = part.state;
  if (state.status === 'pending') {
    return { startedAt: null, timeSeconds: null };
  }
  if (state.status === 'running') {
    return { startedAt: finiteNumber(state.time.start) ? state.time.start : null, timeSeconds: null };
  }
  const reportedMs = part.reportedDurationMs;
  const startedAt = finiteNumber(state.time.start) ? state.time.start : null;
  if (reportedMs !== undefined && reportedMs !== null && Number.isFinite(reportedMs) && reportedMs >= 0) {
    return { startedAt, timeSeconds: reportedMs / 1_000 };
  }
  if (finiteNumber(state.time.start) && finiteNumber(state.time.end) && state.time.end >= state.time.start) {
    return { startedAt, timeSeconds: (state.time.end - state.time.start) / 1_000 };
  }
  return { startedAt, timeSeconds: null };
};

const isImageMime = (mime: string): boolean => mime.toLowerCase().startsWith('image/');

const attachmentFromPart = (part: Extract<Part, { type: 'file' }>): TrajectoryAttachment => ({
  name: part.filename ?? (isImageMime(part.mime) ? 'image' : 'file'),
  mime: part.mime,
  url: part.url,
  isImage: isImageMime(part.mime),
});

const parseNestedCalls = (part: ToolPart) => {
  if (part.state.status === 'pending') return [];
  const parsed = metadataToolCallsSchema.safeParse(part.state.metadata);
  if (!parsed.success) return [];
  return parsed.data.toolCalls.filter((entry): entry is NonNullable<typeof entry> => entry !== null);
};

const countSubtoolsForParts = (parts: readonly Part[]): ToolCallCounts => {
  let toolCalls = 0;
  let subtoolCalls = 0;
  for (const part of parts) {
    if (part.type !== 'tool') continue;
    toolCalls += 1;
    subtoolCalls += parseNestedCalls(part).length;
  }
  return { toolCalls, subtoolCalls };
};

const assistantMetricsOf = (info: AssistantMessage): TrajectoryAssistantMetrics => {
  const stepStartTime = finiteNumber(info.time.created) ? info.time.created : null;
  const firstTokenTime = finiteNumber(info.time.firstToken) ? info.time.firstToken : null;
  const completedCandidate = info.time.responseCompleted ?? info.time.completed;
  const completedTime = finiteNumber(completedCandidate) ? completedCandidate : null;
  const outputTokens = finiteNumber(info.tokens?.output) ? info.tokens.output : null;
  return {
    timingRecorded: stepStartTime !== null && (firstTokenTime !== null || completedTime !== null),
    stepStartTime,
    firstTokenTime,
    completedTime,
    usageProvided: info.tokens !== undefined,
    outputTokens,
  };
};

const buildUserBlocksAndAttachments = (parts: readonly Part[]) => {
  const textParts: string[] = [];
  const attachments: TrajectoryAttachment[] = [];
  const sourceBlocks: TrajectorySourceBlock[] = [];
  let imageCount = 0;
  let fileCount = 0;

  for (const part of parts) {
    if (part.type === 'text') {
      textParts.push(part.text);
      sourceBlocks.push({ type: 'text', content: part.text });
    } else if (part.type === 'file') {
      const attachment = attachmentFromPart(part);
      attachments.push(attachment);
      if (attachment.isImage) imageCount += 1;
      else fileCount += 1;
      sourceBlocks.push({
        type: attachment.isImage ? 'image' : 'file',
        content: safeStringify(part),
        attachment,
      });
    }
  }
  return {
    text: textParts.join('\n\n'),
    attachments,
    sourceBlocks,
    imageCount,
    fileCount,
  };
};

const buildRequestIndex = (
  records: readonly SessionMessageRecord[],
  trendStepsByEntryId: ReadonlyMap<string, ContextBreakdownTrendStep>,
) => {
  const requests: TrajectoryRequestInfo[] = [];
  const requestByMessageId = new Map<string, TrajectoryRequestInfo>();
  let cumulativeUsage: TrajectoryUsage | undefined;
  let currentTurn: number | null = null;
  let stepInTurn = 0;
  let requestNumber = 0;

  for (const record of records) {
    const info = record.info;
    if (info.role === 'user') {
      currentTurn = currentTurn === null ? 1 : currentTurn + 1;
      stepInTurn = 0;
      continue;
    }
    if (info.role === 'assistant') {
      if (currentTurn === null) currentTurn = 1;
      stepInTurn += 1;
      requestNumber += 1;
      const usage = extractUsage(info);
      cumulativeUsage = addUsage(cumulativeUsage, usage);
      const { toolCalls, subtoolCalls } = countSubtoolsForParts(record.parts);
      const completedCandidate = info.time.responseCompleted ?? info.time.completed;
      const trend = info.entryID !== undefined ? trendStepsByEntryId.get(info.entryID) : undefined;
      const request: TrajectoryRequestInfo = {
        id: `req:${info.id}`,
        number: requestNumber,
        purpose: 'assistant',
        turn: currentTurn,
        stepNumber: stepInTurn,
        targetRecordId: `assistant:${info.id}`,
        status: assistantStateOf(info),
        provider: info.providerID,
        model: info.modelID,
        toolCallCount: toolCalls,
        subtoolCallCount: subtoolCalls,
        startedAt: finiteNumber(info.time.created) ? info.time.created : null,
        completedAt: finiteNumber(completedCandidate) ? completedCandidate : null,
      };
      if (info.entryID !== undefined) request.entryId = info.entryID;
      if (info.variant !== undefined) request.variant = info.variant;
      if (info.retry !== undefined) {
        request.retryAttempt = info.retry.attempt;
        request.retryError = info.retry.error.message;
      }
      if (info.error !== undefined) request.errorMessage = info.error.message;
      if (usage !== undefined) request.usage = usage;
      if (cumulativeUsage !== undefined) request.cumulativeUsage = cumulativeUsage;
      if (trend?.cost !== undefined && trend.cost !== null) request.cost = trend.cost;
      else if (finiteNumber(info.cost) && info.cost > 0) request.cost = info.cost;
      if (trend?.flag !== undefined) request.flag = trend.flag;
      requests.push(request);
      requestByMessageId.set(info.id, request);
      continue;
    }
    if (info.role === 'compaction') {
      requestNumber += 1;
      const usage = extractUsage(info);
      cumulativeUsage = addUsage(cumulativeUsage, usage);
      const trend = info.entryID !== undefined ? trendStepsByEntryId.get(info.entryID) : undefined;
      const request: TrajectoryRequestInfo = {
        id: `req:compaction:${info.id}`,
        number: requestNumber,
        purpose: 'compaction',
        turn: null,
        stepNumber: 0,
        targetRecordId: `compacted:${info.id}`,
        status: compactionStateOf(info),
        toolCallCount: 0,
        subtoolCallCount: 0,
        startedAt: finiteNumber(info.time.created) ? info.time.created : null,
        completedAt: null,
      };
      if (info.entryID !== undefined) request.entryId = info.entryID;
      if (info.model !== undefined) {
        request.provider = info.model.providerID;
        request.model = info.model.id;
      }
      if (info.error !== undefined) request.errorMessage = info.error.message;
      if (usage !== undefined) request.usage = usage;
      if (cumulativeUsage !== undefined) request.cumulativeUsage = cumulativeUsage;
      if (trend?.cost !== undefined && trend.cost !== null) request.cost = trend.cost;
      else if (finiteNumber(info.cost) && info.cost > 0) request.cost = info.cost;
      if (trend?.flag !== undefined) request.flag = trend.flag;
      requests.push(request);
      requestByMessageId.set(info.id, request);
    }
  }

  return { requests, requestByMessageId };
};

export function buildTrajectoryLayout(input: BuildTrajectoryInput): TrajectoryLayout {
  const { records, serverBreakdown, sessionModel, systemPrompt, visibleTailLimit } = input;
  const trendStepsByEntryId = new Map<string, ContextBreakdownTrendStep>();
  for (const step of serverBreakdown?.trendSteps ?? []) {
    trendStepsByEntryId.set(step.entryId, step);
  }

  const { requests, requestByMessageId } = buildRequestIndex(records, trendStepsByEntryId);
  const requestsById = new Map<string, TrajectoryRequestInfo>();
  for (const req of requests) requestsById.set(req.id, req);

  const safeLimit = Number.isFinite(visibleTailLimit) && visibleTailLimit > 0 ? visibleTailLimit : records.length;
  const hiddenPrefixCount = Math.max(0, records.length - safeLimit);
  const visibleRecords = hiddenPrefixCount > 0 ? records.slice(hiddenPrefixCount) : records;

  const turnByMessageId = new Map<string, number | null>();
  {
    let trackedTurn: number | null = null;
    for (const record of records) {
      if (record.info.role === 'user') {
        trackedTurn = trackedTurn === null ? 1 : trackedTurn + 1;
        turnByMessageId.set(record.info.id, trackedTurn);
      } else if (record.info.role === 'compaction') {
        turnByMessageId.set(record.info.id, null);
      } else if (record.info.role === 'system' && trackedTurn === null) {
        turnByMessageId.set(record.info.id, null);
      } else {
        turnByMessageId.set(record.info.id, trackedTurn ?? 1);
      }
    }
  }

  const turns: MutableTurnBucket[] = [];
  const cellsById = new Map<string, TrajectoryCell>();
  const cellsByIndex = new Map<number, TrajectoryCell>();
  let nextIndex = 1;
  let sectionSeq = 0;

  const ensureTurnBucket = (turn: number | null): MutableTurnBucket => {
    const last = turns[turns.length - 1];
    if (last && last.turn === turn) return last;
    const bucket: MutableTurnBucket = {
      turn,
      sectionIndex: sectionSeq++,
      groups: [],
    };
    turns.push(bucket);
    return bucket;
  };

  const pushCell = (
    bucket: MutableTurnBucket,
    groupId: string,
    groupKind: TrajectoryGroupModel['kind'],
    stepNumber: number | undefined,
    cell: Omit<TrajectoryCell, 'index'>,
  ): TrajectoryCell => {
    const indexed: TrajectoryCell = { ...cell, index: nextIndex++ };
    cellsById.set(indexed.recordId, indexed);
    cellsByIndex.set(indexed.index, indexed);
    const lastGroup = bucket.groups[bucket.groups.length - 1];
    if (lastGroup && lastGroup.id === groupId) {
      lastGroup.cells.push(indexed);
    } else {
      const nextGroup: MutableGroupBucket = {
        id: groupId,
        kind: groupKind,
        cells: [indexed],
      };
      if (stepNumber !== undefined) nextGroup.stepNumber = stepNumber;
      bucket.groups.push(nextGroup);
    }
    return indexed;
  };

  const hasExplicitSystem = records.some((record) => record.info.role === 'system');
  if (!hasExplicitSystem && (systemPrompt.length > 0 || serverBreakdown !== null)) {
    const firstRecord = visibleRecords[0];
    const bucket = ensureTurnBucket(null);
    const initialCell: Omit<TrajectoryCell, 'index'> = {
      recordId: 'system:initial',
      kind: 'system',
      state: 'complete',
      text: firstLineOf(systemPrompt),
      turn: null,
      group: 'system:initial',
      isInitialSystem: true,
      startedAt: firstRecord?.info.time?.created ?? null,
      timeSeconds: null,
    };
    if (systemPrompt.length > 0) initialCell.inputDetail = systemPrompt;
    pushCell(bucket, 'system:initial', 'message', undefined, initialCell);
  }

  for (const record of visibleRecords) {
    const info = record.info;
    const turn = turnByMessageId.get(info.id) ?? null;

    if (info.role === 'user') {
      const userInfo: UserMessage = info;
      const bucket = ensureTurnBucket(turn);
      const parsed = buildUserBlocksAndAttachments(record.parts);
      const cell: Omit<TrajectoryCell, 'index'> = {
        recordId: `user:${userInfo.id}`,
        kind: 'user',
        state: 'complete',
        text: firstLineOf(parsed.text),
        turn,
        group: `message:${userInfo.id}`,
        inputDetail: parsed.text,
        sourceBlocks: parsed.sourceBlocks,
        attachments: parsed.attachments,
        imageCount: parsed.imageCount,
        fileCount: parsed.fileCount,
        sourceLabel: 'user',
        startedAt: finiteNumber(userInfo.time.created) ? userInfo.time.created : null,
        timeSeconds: null,
        rawJson: safeStringify(record),
      };
      if (userInfo.entryID !== undefined) cell.entryId = userInfo.entryID;
      pushCell(bucket, `message:${userInfo.id}`, 'message', undefined, cell);
      continue;
    }

    if (info.role === 'system') {
      const bucket = ensureTurnBucket(turn);
      const cell: Omit<TrajectoryCell, 'index'> = {
        recordId: `system:${info.id}`,
        kind: 'system',
        state: 'complete',
        text: info.description || firstLineOf(info.text),
        turn,
        group: `system:${info.id}`,
        inputDetail: info.text,
        sourceLabel: info.description || 'system',
        startedAt: finiteNumber(info.time.created) ? info.time.created : null,
        timeSeconds: null,
        rawJson: safeStringify(info),
      };
      if (info.entryID !== undefined) cell.entryId = info.entryID;
      pushCell(bucket, `system:${info.id}`, 'message', undefined, cell);
      continue;
    }

    if (info.role === 'model-switched') {
      const bucket = ensureTurnBucket(turn);
      const nextModel = `${info.model.providerID}/${info.model.id}`;
      const previousModel = info.previous ? `${info.previous.providerID}/${info.previous.id}` : '';
      const summary = previousModel ? `${previousModel} → ${nextModel}` : nextModel;
      const cell: Omit<TrajectoryCell, 'index'> = {
        recordId: `system:model:${info.id}`,
        kind: 'system',
        state: 'complete',
        text: summary,
        turn,
        group: `system:model:${info.id}`,
        inputDetail: summary,
        sourceLabel: 'model-switched',
        startedAt: finiteNumber(info.time.created) ? info.time.created : null,
        timeSeconds: null,
        rawJson: safeStringify(info),
      };
      if (info.entryID !== undefined) cell.entryId = info.entryID;
      pushCell(bucket, `system:model:${info.id}`, 'message', undefined, cell);
      continue;
    }

    if (info.role === 'agent-switched' || info.role === 'location-switched' || info.role === 'skill' || info.role === 'synthetic' || info.role === 'shell') {
      const bucket = ensureTurnBucket(turn);
      const textValue = info.role === 'agent-switched'
        ? info.agent
        : info.role === 'location-switched'
          ? info.directory
          : info.role === 'skill'
            ? info.name
            : info.role === 'synthetic'
              ? info.text
              : info.command;
      const detailValue = info.role === 'shell'
        ? info.output?.output ?? ''
        : info.role === 'skill' || info.role === 'synthetic'
          ? info.text
          : textValue;
      const shellState = info.role === 'shell' && info.status === 'running'
        ? 'running'
        : info.role === 'shell' && (info.status === 'timeout' || info.status === 'killed' || (info.exit !== undefined && info.exit !== 0))
          ? 'error'
          : 'complete';
      const cell: Omit<TrajectoryCell, 'index'> = {
        recordId: `context:${info.id}`,
        kind: 'context',
        state: shellState,
        text: firstLineOf(textValue),
        turn,
        group: `context:${info.id}`,
        inputDetail: textValue,
        sourceLabel: info.role,
        startedAt: finiteNumber(info.time.created) ? info.time.created : null,
        timeSeconds: shellState !== 'running' && info.role === 'shell' && finiteNumber(info.time.completed) && finiteNumber(info.time.created)
          ? Math.max(0, (info.time.completed - info.time.created) / 1_000)
          : null,
        rawJson: safeStringify(info),
      };
      if (detailValue.length > 0 && info.role === 'shell') cell.outputDetail = detailValue;
      if (info.entryID !== undefined) cell.entryId = info.entryID;
      pushCell(bucket, `context:${info.id}`, 'message', undefined, cell);
      continue;
    }

    if (info.role === 'compaction') {
      const bucket = ensureTurnBucket(null);
      const req = requestByMessageId.get(info.id);
      const state = compactionStateOf(info);
      const cell: Omit<TrajectoryCell, 'index'> = {
        recordId: `compacted:${info.id}`,
        kind: 'compacted',
        state,
        text: info.summary ? firstLineOf(info.summary) : info.reason,
        turn: null,
        group: `compaction:${info.id}`,
        outputDetail: info.summary,
        isError: state === 'error',
        startedAt: finiteNumber(info.time.created) ? info.time.created : null,
        timeSeconds: null,
        rawJson: safeStringify(info),
      };
      if (info.entryID !== undefined) cell.entryId = info.entryID;
      if (req !== undefined) cell.requestId = req.id;
      if (info.error !== undefined) cell.errorMessage = info.error.message;
      pushCell(bucket, `compaction:${info.id}`, 'compaction', undefined, cell);
      continue;
    }

    if (info.role === 'assistant') {
      const bucket = ensureTurnBucket(turn);
      const req = requestByMessageId.get(info.id);
      const stepNumber = req?.stepNumber ?? 1;
      const groupId = `step:${turn ?? 0}:${stepNumber}:${info.id}`;
      const state = assistantStateOf(info);
      const metrics = assistantMetricsOf(info);
      const usage = extractUsage(info);

      const textParts: string[] = [];
      const thinkingParts: string[] = [];
      const sourceBlocks: TrajectorySourceBlock[] = [];
      const attachments: TrajectoryAttachment[] = [];
      const toolParts: ToolPart[] = [];

      for (const part of record.parts) {
        if (part.type === 'text') {
          textParts.push(part.text);
          sourceBlocks.push({ type: 'text', content: part.text });
        } else if (part.type === 'reasoning') {
          thinkingParts.push(part.text);
          sourceBlocks.push({ type: 'thinking', content: part.text });
        } else if (part.type === 'tool') {
          toolParts.push(part);
          const summary = parseToolArgsSummary(part.state.input);
          sourceBlocks.push({
            type: 'tool-call',
            content: summary || safeStringify(part.state.input),
            callId: part.callID,
            toolName: part.tool,
          });
        } else if (part.type === 'file') {
          const attachment = attachmentFromPart(part);
          attachments.push(attachment);
          sourceBlocks.push({
            type: attachment.isImage ? 'image' : 'file',
            content: safeStringify(part),
            attachment,
          });
        }
      }

      const fullText = textParts.join('\n\n');
      const fullThinking = thinkingParts.join('\n\n');
      const completedCandidate = info.time.responseCompleted ?? info.time.completed;
      const durationSeconds = state !== 'running'
        && finiteNumber(info.time.created)
        && finiteNumber(completedCandidate)
        && completedCandidate >= info.time.created
        ? (completedCandidate - info.time.created) / 1_000
        : null;

      const assistantRecordId = `assistant:${info.id}`;
      const assistantCell: Omit<TrajectoryCell, 'index'> = {
        recordId: assistantRecordId,
        kind: 'message',
        state,
        text: firstLineOf(fullText),
        turn,
        group: groupId,
        stepNumber,
        sourceBlocks,
        attachments,
        assistantMetrics: metrics,
        isError: state === 'error',
        startedAt: metrics.stepStartTime,
        timeSeconds: durationSeconds,
        sourceLabel: sessionModel ? `${sessionModel.providerName} / ${sessionModel.modelName}` : `${info.providerID}/${info.modelID}`,
        rawJson: safeStringify(record),
      };
      if (info.entryID !== undefined) assistantCell.entryId = info.entryID;
      if (req !== undefined) assistantCell.requestId = req.id;
      if (fullText.length > 0) assistantCell.outputDetail = fullText;
      if (fullThinking.length > 0) assistantCell.thinkingDetail = fullThinking;
      if (info.error !== undefined) assistantCell.errorMessage = info.error.message;
      if (usage?.input !== undefined) assistantCell.input = usage.input;
      if (usage?.cacheRead !== undefined) assistantCell.cacheRead = usage.cacheRead;
      if (usage?.cacheWrite !== undefined) assistantCell.cacheWrite = usage.cacheWrite;
      if (usage?.output !== undefined) assistantCell.output = usage.output;
      if (usage?.reasoning !== undefined) assistantCell.think = usage.reasoning;
      pushCell(bucket, groupId, 'step', stepNumber, assistantCell);

      for (const toolPart of toolParts) {
        const tState = toolStateOf(toolPart);
        const timing = toolTimingOf(toolPart);
        const argsSummary = parseToolArgsSummary(toolPart.state.input);
        const codeProgram = resolveCodeProgram(toolPart.tool, toolPart.state.input);
        const rawOutput = toolPart.state.status === 'error'
          ? (toolPart.state.output && toolPart.state.output.trim().length > 0
            ? toolPart.state.output
            : toolPart.state.error)
          : toolPart.state.status === 'completed' || toolPart.state.status === 'running'
            ? toolPart.state.output ?? ''
            : '';

        const outputBlocks: TrajectorySourceBlock[] = [];
        const toolAttachments: TrajectoryAttachment[] = [];
        if (rawOutput.length > 0) {
          outputBlocks.push({ type: 'tool-result', content: rawOutput });
        }
        if (toolPart.state.status !== 'pending' && toolPart.state.attachments) {
          for (const filePart of toolPart.state.attachments) {
            const attachment = attachmentFromPart(filePart);
            toolAttachments.push(attachment);
            outputBlocks.push({
              type: attachment.isImage ? 'image' : 'file',
              content: safeStringify(filePart),
              attachment,
            });
          }
        }

        const toolRecordId = `tool:${toolPart.callID}`;
        const toolCell: Omit<TrajectoryCell, 'index'> = {
          recordId: toolRecordId,
          kind: 'tool',
          state: tState,
          text: codeProgram ? codeProgram.description : (argsSummary || toolPart.tool),
          turn,
          group: groupId,
          stepNumber,
          parentMessageId: assistantRecordId,
          callId: toolPart.callID,
          toolName: toolPart.tool,
          toolArgsSummary: argsSummary,
          inputDetail: safeStringify(toolPart.state.input),
          outputDetail: rawOutput,
          resultSummary: firstLineOf(rawOutput),
          outputBlocks,
          attachments: toolAttachments,
          isError: tState === 'error',
          startedAt: timing.startedAt,
          timeSeconds: timing.timeSeconds,
          rawJson: safeStringify(toolPart),
        };
        if (toolPart.entryID !== undefined) toolCell.entryId = toolPart.entryID;
        if (req !== undefined) toolCell.requestId = req.id;
        if (codeProgram !== undefined) toolCell.codeProgram = codeProgram;
        if (toolPart.state.status === 'error') toolCell.errorMessage = toolPart.state.error;
        pushCell(bucket, groupId, 'step', stepNumber, toolCell);

        const nestedCalls = parseNestedCalls(toolPart);
        for (const [subIndex, nested] of nestedCalls.entries()) {
          const parsedInput = jsonRecordSchema.safeParse(nested.input);
          const nestedInput = parsedInput.success ? parsedInput.data : {};
          const subArgsSummary = parseToolArgsSummary(nestedInput);
          const subState: TrajectoryRecordState = nested.status === 'error'
            ? 'error'
            : nested.status === 'running' || nested.status === 'pending'
              ? 'running'
              : 'complete';
          const subOutput = nested.error ?? '';
          const subCell: Omit<TrajectoryCell, 'index'> = {
            recordId: `subtool:${toolPart.callID}:${subIndex}`,
            kind: 'subtool',
            state: subState,
            text: subArgsSummary || nested.tool,
            turn,
            group: groupId,
            stepNumber,
            parentMessageId: assistantRecordId,
            parentToolId: toolRecordId,
            callId: `${toolPart.callID}:${subIndex}`,
            toolName: nested.tool,
            toolArgsSummary: subArgsSummary,
            inputDetail: safeStringify(nestedInput),
            outputDetail: subOutput,
            resultSummary: firstLineOf(subOutput),
            isError: subState === 'error',
            startedAt: timing.startedAt,
            timeSeconds: subState !== 'running' && nested.durationMs !== undefined ? nested.durationMs / 1_000 : null,
            rawJson: safeStringify(nested),
          };
          if (req !== undefined) subCell.requestId = req.id;
          if (nested.error !== undefined) subCell.errorMessage = nested.error;
          pushCell(bucket, groupId, 'step', stepNumber, subCell);
        }
      }
    }
  }

  return {
    turns,
    requests,
    cellsById,
    cellsByIndex,
    requestsById,
    totalRecordsCount: records.length,
    hiddenPrefixCount,
  };
}

const tailLimitForRecordIndex = (totalLength: number, recordIndex: number): number => {
  const needed = totalLength - recordIndex;
  return Math.max(PAGE_STEP, Math.ceil(needed / PAGE_STEP) * PAGE_STEP);
};

export function resolveTrajectoryFocusTarget(
  layout: TrajectoryLayout,
  records: readonly SessionMessageRecord[],
  target: RequestInspectTarget,
): TrajectoryFocusResolution | null {
  if (target.toolCallId !== undefined) {
    const id = `tool:${target.toolCallId}`;
    const cell = layout.cellsById.get(id);
    if (cell) {
      return {
        recordId: cell.recordId,
        turn: cell.turn,
        assistantRecordId: cell.parentMessageId,
      };
    }
    const recIndex = records.findIndex((record) =>
      record.parts.some((part) => part.type === 'tool' && part.callID === target.toolCallId),
    );
    if (recIndex >= 0) {
      return {
        recordId: id,
        turn: null,
        requiredTailLimit: tailLimitForRecordIndex(records.length, recIndex),
      };
    }
  }

  if (target.latestCacheMiss) {
    for (let index = layout.requests.length - 1; index >= 0; index -= 1) {
      const req = layout.requests[index];
      if (req?.flag === 'cache_miss') {
        const targetCell = layout.cellsById.get(req.targetRecordId);
        if (!targetCell && req.entryId !== undefined) {
          const recIndex = records.findIndex((record) => record.info.entryID === req.entryId);
          if (recIndex >= 0) {
            return {
              requestId: req.id,
              turn: req.turn,
              requiredTailLimit: tailLimitForRecordIndex(records.length, recIndex),
            };
          }
        }
        return { requestId: req.id, turn: req.turn };
      }
    }
  }

  const lookupEntryId = target.stepId ?? target.entryId;
  if (lookupEntryId !== undefined) {
    const req = layout.requests.find((candidate) => candidate.entryId === lookupEntryId);
    if (req) {
      const cell = layout.cellsById.get(req.targetRecordId);
      if (!cell) {
        const recIndex = records.findIndex((record) => record.info.entryID === lookupEntryId);
        if (recIndex >= 0) {
          return {
            requestId: req.id,
            turn: req.turn,
            requiredTailLimit: tailLimitForRecordIndex(records.length, recIndex),
          };
        }
      }
      return { requestId: req.id, turn: req.turn };
    }
    for (const cell of layout.cellsById.values()) {
      if (cell.entryId === lookupEntryId) {
        return {
          recordId: cell.recordId,
          turn: cell.turn,
          assistantRecordId: cell.parentMessageId,
          toolRecordId: cell.parentToolId,
        };
      }
    }
    const recIndex = records.findIndex((record) => record.info.entryID === lookupEntryId);
    if (recIndex >= 0) {
      const rec = records[recIndex];
      const kindPrefix = rec?.info.role === 'user'
        ? 'user'
        : rec?.info.role === 'compaction'
          ? 'compacted'
          : rec?.info.role === 'assistant'
            ? 'assistant'
            : rec?.info.role === 'system'
              ? 'system'
              : rec?.info.role === 'model-switched'
                ? 'system:model'
                : 'context';
      return {
        recordId: `${kindPrefix}:${rec?.info.id ?? ''}`,
        turn: null,
        requiredTailLimit: tailLimitForRecordIndex(records.length, recIndex),
      };
    }
  }

  if (target.toolName !== undefined) {
    let matchCell: TrajectoryCell | undefined;
    for (const cell of layout.cellsById.values()) {
      if ((cell.kind === 'tool' || cell.kind === 'subtool') && cell.toolName === target.toolName) {
        matchCell = cell;
      }
    }
    if (matchCell) {
      return {
        recordId: matchCell.recordId,
        turn: matchCell.turn,
        assistantRecordId: matchCell.parentMessageId,
        toolRecordId: matchCell.parentToolId,
      };
    }
    for (let recIndex = records.length - 1; recIndex >= 0; recIndex -= 1) {
      const parts = records[recIndex]?.parts ?? [];
      for (const part of parts) {
        if (part.type !== 'tool') continue;
        if (part.tool === target.toolName) {
          return {
            recordId: `tool:${part.callID}`,
            turn: null,
            requiredTailLimit: tailLimitForRecordIndex(records.length, recIndex),
          };
        }
        const nestedIndex = parseNestedCalls(part).findIndex((entry) => entry.tool === target.toolName);
        if (nestedIndex >= 0) {
          return {
            recordId: `subtool:${part.callID}:${nestedIndex}`,
            turn: null,
            requiredTailLimit: tailLimitForRecordIndex(records.length, recIndex),
          };
        }
      }
    }
  }

  if (target.category === 'user') {
    let lastUser: TrajectoryCell | undefined;
    for (const cell of layout.cellsById.values()) {
      if (cell.kind === 'user') lastUser = cell;
    }
    if (lastUser) return { recordId: lastUser.recordId, turn: lastUser.turn };
  }

  return null;
}
