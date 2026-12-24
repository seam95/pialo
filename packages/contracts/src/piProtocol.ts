export type { AgentEvent, AgentMessage, ThinkingLevel } from "@earendil-works/pi-agent-core";
export type {
  AssistantMessage,
  AssistantMessageEvent,
  ImageContent,
  Message,
  Model,
  StopReason,
  SystemMessage,
  TextContent,
  ThinkingContent,
  ToolCall,
  ToolResultMessage,
  Usage,
  UserMessage,
} from "@earendil-works/pi-ai";

import type { AgentEvent, AgentMessage, ThinkingLevel } from "@earendil-works/pi-agent-core";
import type {
  AssistantMessage,
  ImageContent,
  Model,
  StopReason,
  SystemMessage,
  TextContent,
  ToolResultMessage,
  UserMessage,
} from "@earendil-works/pi-ai";
import type { ProviderAuthKind, ProviderWarning, WireJson } from "./domain.js";

export interface WireModelAuth {
  kind: ProviderAuthKind;
  detail?: string;
}

export type WireModel = Pick<
  Model<string>,
  "id" | "name" | "provider" | "contextWindow" | "reasoning"
> & {
  thinkingLevels: ThinkingLevel[];
  cost?: { input: number; output: number };
  input?: Model<string>["input"];
  auth?: WireModelAuth;
};

export interface ModelRef {
  provider: string;
  id: string;
}

export interface RefreshedModels {
  models: WireModel[];
  complete: boolean;
}

export interface AgentSettlement {
  stopReason: StopReason;
  errorMessage?: string;
}

export type SessionInputKind = "tool-response" | "dialog";

export type SessionDialogRequest = Extract<
  ExtUiRequest,
  { kind: "select" | "confirm" | "input" | "editor" }
>;

export type SessionInputState =
  | { interactionId: string; kind: "tool-response"; toolCallId: string }
  | { interactionId: string; kind: "dialog"; request: SessionDialogRequest };

export type SessionCompletion =
  | { completionId: string; outcome: "succeeded" | "interrupted" | "cancelled" }
  | { completionId: string; outcome: "failed"; failure: "error" | "length" };

export interface SessionState {
  execution: "idle" | "running";
  runId: string | null;
  needsInput: SessionInputState | null;
  completion: SessionCompletion | null;
  completionUnread: boolean;
  queuedCount: number;
  backgroundWork: boolean;
}

type WithWireMessage<Event> = Event extends { message: AgentMessage }
  ? Omit<Event, "message" | "toolResults"> & { message: WireAgentMessage } & (Event extends {
        toolResults: unknown;
      }
        ? { toolResults: WireToolResultMessage[] }
        : unknown)
  : Event;

type WithNestedToolCallParent<Event> = Event extends {
  type: "tool_execution_start" | "tool_execution_update" | "tool_execution_end";
}
  ? Event & { parentToolCallId?: string }
  : Event;

type WithTurnEntryId<Event> = Event extends { type: "turn_end" } ? Event & { entryId?: string } : Event;

export type PiEvent =
  | WithTurnEntryId<WithNestedToolCallParent<WithWireMessage<Exclude<AgentEvent, { type: "agent_end" }>>>>
  | { type: "agent_end"; messages: WireAgentMessage[]; willRetry: boolean }
  | { type: "agent_settled"; terminal: AgentSettlement | null }
  | {
      type: "queue_update";
      steering: readonly string[];
      submittedSteering?: readonly string[];
      followUp: readonly string[];
      hasImages?: true;
      queueRevision: number;
    }
  | { type: "compaction_start"; reason: "manual" | "threshold" | "overflow" }
  | { type: "session_info_changed"; name: string | undefined }
  | { type: "session_model_changed"; model: WireModel; thinkingLevel: ThinkingLevel }
  | { type: "entry_appended"; entryType: string }
  | { type: "thinking_level_changed"; level: ThinkingLevel }
  | {
      type: "compaction_end";
      reason: "manual" | "threshold" | "overflow";
      result: CompactionEndResult | undefined;
      aborted: boolean;
      willRetry: boolean;
      errorMessage?: string;
      entryId?: string;
    }
  | {
      type: "auto_retry_start";
      attempt: number;
      maxAttempts: number;
      delayMs: number;
      errorMessage: string;
    }
  | { type: "auto_retry_end"; success: boolean; attempt: number; finalError?: string }
  | {
      type: "summarization_retry_scheduled";
      attempt: number;
      maxAttempts: number;
      delayMs: number;
      errorMessage: string;
    }
  | { type: "summarization_retry_attempt_start"; source: "branchSummary" }
  | {
      type: "summarization_retry_attempt_start";
      source: "compaction";
      reason: "manual" | "threshold" | "overflow";
    }
  | { type: "summarization_retry_finished" }
  | { type: "bash_execution_update"; id?: string; delta: string };

export interface CompactionEndResult {
  tokensBefore: number;
  estimatedTokensAfter?: number;
  summary?: string;
}

export interface SessionEventPayload {
  sessionId: string;
  event: PiEvent;
}

export interface ContextUsage {
  tokens: number | null;
  contextWindow: number;
  percent: number | null;
}

export interface SessionStats {
  sessionId: string;
  totalMessages: number;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number; reasoning?: number; total: number };
  cost: number;
  contextUsage?: ContextUsage;
}

export type QueueLane = "steering" | "followUp";

export interface SessionQueueState {
  steering: readonly string[];
  submittedSteering?: readonly string[];
  followUp: readonly string[];
  hasImages?: true;
  queueRevision: number;
}

export interface PromptFileMention {
  name: string;
  path: string;
}

export interface PromptDisplay {
  text?: string;
  fileMentions?: readonly PromptFileMention[];
  imageNames?: readonly (string | null)[];
  textAttachmentNames?: readonly string[];
  textAttachmentPaths?: readonly (string | null)[];
  contextParts?: readonly { text?: string; metadata: Record<string, WireJson> }[];
}

export interface QueuedMessageContent {
  text: string;
  images?: readonly ImageContent[];
  inputDisplay?: PromptDisplay;
}

export interface SessionQueueContent {
  steering: readonly QueuedMessageContent[];
  followUp: readonly QueuedMessageContent[];
}

export interface RemovedQueuedMessage {
  removed: QueuedMessageContent | null;
  queue: SessionQueueState;
}

export type SubsessionNewTaskPrompt = "ask" | "here" | "new_session";

export interface SessionLineage {
  kind: "subsession";
  parentSessionId: string;
  sourceSubagentId?: string;
  wakeParentWhenDone?: boolean;
  worktreeBranch?: string;
  name?: string;
  sharedCheckout?: boolean;
  startedBy?: "user_asked" | "offer" | "own_initiative" | "hand_off" | "promoted";
  ownership?: "managed" | "collaborative";
  depth?: number;
}

export interface SessionLineageChangedPush {
  sessionId: string;
  directory: string;
  lineage: SessionLineage | null;
}

export interface SessionTarget {
  sessionId: string;
  directory: string;
}

export interface DeletePreviewSession extends SessionTarget {
  title: string;
  archived: boolean;
}

export interface DeletePreview {
  version: string;
  sessions: DeletePreviewSession[];
  subsessionCount: number;
}

export interface DeleteBatchResult {
  batchId: string;
  deletedIds: string[];
  pendingIds: string[];
}

export interface SessionSummary {
  sessionId: string;
  directory: string;
  projectId?: string;
  title: string;
  firstPrompt?: string;
  model: WireModel | null;
  thinkingLevel: ThinkingLevel;
  isStreaming: boolean;
  messageCount: number;
  updatedAt: number;
  live: boolean;
  lastSettlement?: AgentSettlement | null;
  queue?: SessionQueueState;
  state?: SessionState;
  archivedAt?: number;
  lineage?: SessionLineage;
  pendingTask?: string;
  briefOwed?: boolean;
  metadata?: Record<string, WireJson>;
  metadataUnavailable?: boolean;
}

export interface ExtUiDialogAnchor {
  toolCallId?: string;
  toolInput?: Record<string, WireJson>;
}

export type ExtUiDialogRequest =
  | { id: string; sessionId: string; kind: "select"; title: string; message?: string; options: string[]; anchor?: ExtUiDialogAnchor; purpose?: "approval" | "prompt" }
  | { id: string; sessionId: string; kind: "confirm"; title: string; message: string; anchor?: ExtUiDialogAnchor; purpose?: "approval" | "prompt" }
  | { id: string; sessionId: string; kind: "input"; title: string; placeholder?: string; anchor?: ExtUiDialogAnchor; purpose?: "approval" | "prompt" }
  | { id: string; sessionId: string; kind: "editor"; title: string; prefill?: string; anchor?: ExtUiDialogAnchor; purpose?: "approval" | "prompt" };

export type ExtUiRequest =
  | ExtUiDialogRequest
  | {
      id: string;
      sessionId: string;
      kind: "notify";
      message: string;
      level: "info" | "warning" | "error";
    }
  | { id: string; sessionId: string; kind: "setStatus"; key: string; text: string | null }
  | {
      id: string;
      sessionId: string;
      kind: "setWidget";
      key: string;
      content: string[] | null;
      placement?: "aboveEditor" | "belowEditor";
    }
  | { id: string; sessionId: string; kind: "setTitle"; title: string }
  | { id: string; sessionId: string; kind: "setEditorText" | "pasteToEditor"; text: string }
  | { id: string; sessionId: string; kind: "notice"; notice: ProviderWarning }
  | { id: string; sessionId: string; kind: "dismiss" };

export interface ExtUiResponse {
  id: string;
  value: string | boolean | null;
  reason?: string;
}

export interface ToolResponsePendingDetails {
  kind: "ack";
}

export interface ToolResponseDetails {
  toolCallId: string;
  response: WireJson;
}

export interface RefImage {
  type: "image";
  mimeType: string;
  ref: string;
  width?: number;
  height?: number;
}

export type WireImage = RefImage | ImageContent;

export type WireUserMessage = Omit<UserMessage, "content"> & {
  content: string | (TextContent | WireImage)[];
  inputDisplay?: PromptDisplay;
};

export interface WireNestedToolCall {
  id: string;
  name: string;
  arguments?: Record<string, WireJson>;
  argumentsBytes?: number;
  status: "ok" | "error" | "unfinished";
  durationMs?: number;
  error?: string;
}

export interface WireNestedCallsSummary {
  calls: WireNestedToolCall[];
  complete: boolean;
}

export type WireToolResultMessage = Omit<ToolResultMessage, "content" | "nestedCalls"> & {
  content: (TextContent | WireImage)[];
  nestedCalls?: WireNestedCallsSummary;
};

export type WireAssistantMessage = AssistantMessage & {
  firstTokenMs?: number;
};

export type WireMessage =
  | SystemMessage
  | WireUserMessage
  | WireAssistantMessage
  | WireToolResultMessage;

export interface WireCustomMessage<T = WireJson> {
  role: "custom";
  customType: string;
  content: string | (TextContent | WireImage)[];
  display: boolean;
  details?: T;
  timestamp: number;
}

export interface WireCompactionSummary {
  role: "compactionSummary";
  summary: string;
  tokensBefore: number;
  timestamp: number;
}

export interface WireBranchSummary {
  role: "branchSummary";
  summary: string;
  fromId: string | null;
  timestamp: number;
}

export type WireAgentMessage =
  | WireMessage
  | WireCustomMessage
  | WireCompactionSummary
  | WireBranchSummary
  | WireBashExecution;

export type TranscriptMessage = WireAgentMessage & { entryId: string };


export interface WireBashExecution {
  role: "bashExecution";
  command: string;
  output: string;
  exitCode: number | undefined;
  cancelled: boolean;
  truncated: boolean;
  fullOutputPath?: string;
  timestamp: number;
  excludeFromContext?: boolean;
}
