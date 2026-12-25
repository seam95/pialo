import type {
  ContextBreakdownTrendFlag,
  SessionContextBreakdown,
} from '@pialo/contracts';
import type { JsonValue } from '@/lib/pi/model';
import type { SessionMessageRecord } from './contextInspectorModel';

export type TrajectoryRecordKind =
  | 'system'
  | 'user'
  | 'context'
  | 'compacted'
  | 'message'
  | 'tool'
  | 'subtool';

export type TrajectoryRecordState = 'complete' | 'running' | 'error';

export type TrajectoryTimelineMode = 'sequence' | 'duration';

export type TrajectoryTimeRange = {
  readonly start: number;
  readonly end: number;
};

export type TrajectoryUsage = {
  input?: number;
  cacheRead?: number;
  cacheWrite?: number;
  output?: number;
  reasoning?: number;
};

export type TrajectoryAssistantMetrics = {
  timingRecorded: boolean;
  stepStartTime: number | null;
  firstTokenTime: number | null;
  completedTime: number | null;
  usageProvided: boolean;
  outputTokens: number | null;
};

export type TrajectoryAttachment = {
  name: string;
  mime: string;
  url?: string;
  isImage: boolean;
};

export type TrajectorySourceBlock = {
  type: 'text' | 'thinking' | 'tool-call' | 'file' | 'image' | 'tool-result' | 'other';
  content: string;
  callId?: string;
  toolName?: string;
  attachment?: TrajectoryAttachment;
};

export type TrajectoryCodeLanguage = 'typescript' | 'python' | 'javascript' | 'text';

export type TrajectoryCodeProgram = {
  rawInput: string;
  source: string;
  description: string;
  arguments: Record<string, JsonValue>;
  language: TrajectoryCodeLanguage;
};

export type TrajectoryCell = {
  index: number;
  recordId: string;
  entryId?: string;
  kind: TrajectoryRecordKind;
  state: TrajectoryRecordState;
  text: string;
  turn: number | null;
  group: string;
  stepNumber?: number;
  requestId?: string;
  parentMessageId?: string;
  parentToolId?: string;
  callId?: string;
  toolName?: string;
  toolArgsSummary?: string;
  inputDetail?: string;
  outputDetail?: string;
  resultSummary?: string;
  thinkingDetail?: string;
  sourceBlocks?: readonly TrajectorySourceBlock[];
  outputBlocks?: readonly TrajectorySourceBlock[];
  attachments?: readonly TrajectoryAttachment[];
  imageCount?: number;
  fileCount?: number;
  codeProgram?: TrajectoryCodeProgram;
  assistantMetrics?: TrajectoryAssistantMetrics;
  isError?: boolean;
  errorMessage?: string;
  startedAt: number | null;
  timeSeconds: number | null;
  input?: number;
  cacheRead?: number;
  cacheWrite?: number;
  output?: number;
  think?: number;
  rawJson?: string;
  sourceLabel?: string;
  isInitialSystem?: boolean;
};

export type TrajectoryRequestInfo = {
  id: string;
  number: number;
  purpose: 'assistant' | 'compaction';
  turn: number | null;
  stepNumber: number;
  entryId?: string;
  targetRecordId: string;
  status: TrajectoryRecordState;
  provider?: string;
  model?: string;
  variant?: string;
  toolCallCount: number;
  subtoolCallCount: number;
  startedAt: number | null;
  completedAt: number | null;
  retryAttempt?: number;
  retryError?: string;
  errorMessage?: string;
  usage?: TrajectoryUsage;
  cumulativeUsage?: TrajectoryUsage;
  cost?: number;
  flag?: ContextBreakdownTrendFlag | null;
};

export type TrajectoryGroupModel = {
  id: string;
  stepNumber?: number;
  kind: 'message' | 'step' | 'compaction';
  cells: readonly TrajectoryCell[];
};

export type TrajectoryTurnModel = {
  turn: number | null;
  sectionIndex: number;
  groups: readonly TrajectoryGroupModel[];
};

export type TrajectoryLayout = {
  turns: readonly TrajectoryTurnModel[];
  requests: readonly TrajectoryRequestInfo[];
  cellsById: ReadonlyMap<string, TrajectoryCell>;
  cellsByIndex: ReadonlyMap<number, TrajectoryCell>;
  requestsById: ReadonlyMap<string, TrajectoryRequestInfo>;
  totalRecordsCount: number;
  hiddenPrefixCount: number;
};

export type TrajectoryTimelineSpan = {
  start: number;
  end: number;
  index: number;
  recordId: string;
  isError: boolean;
  isRunning: boolean;
  kind: TrajectoryRecordKind;
  label: string;
  lane: 0 | 1 | 2;
  startedAt: number | null;
  durationMs: number | null;
  ttftMs: number | null;
  decodingMs: number | null;
};

export type TrajectoryTimelineTurnBoundary = {
  turn: number;
  time: number;
};

export type TrajectoryTimelineModel = {
  start: number;
  end: number;
  spans: readonly TrajectoryTimelineSpan[];
  turnBoundaries: readonly TrajectoryTimelineTurnBoundary[];
};

export type RequestInspectTarget = {
  entryId?: string;
  stepId?: string;
  toolCallId?: string;
  toolName?: string;
  category?: 'system' | 'tool_def' | 'tool_result' | 'assistant' | 'user';
  latestCacheMiss?: boolean;
};

export type TrajectoryFocusResolution = {
  recordId?: string;
  requestId?: string;
  turn: number | null;
  assistantRecordId?: string;
  toolRecordId?: string;
  requiredTailLimit?: number;
};

export type BuildTrajectoryInput = {
  records: readonly SessionMessageRecord[];
  serverBreakdown: SessionContextBreakdown | null;
  sessionModel: { providerName: string; modelName: string } | null;
  systemPrompt: string;
  visibleTailLimit: number;
};
