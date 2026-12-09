import type { WireJson } from "./domain.js";

export interface SessionContextRequestScope {
  directory: string;
  sessionId: string;
  stepId?: string;
}

export type ContextRequestItemCategory =
  | "system"
  | "tool_def"
  | "user"
  | "assistant"
  | "tool_result";

export type ContextRequestItemKind =
  | "system_prompt"
  | "instruction_files"
  | "prompt_sections"
  | "tool_definitions"
  | "compaction_summary"
  | "branch_summary"
  | "user"
  | "assistant"
  | "tool_result"
  | "custom";

export type ContextRequestStepFlag = "compaction" | "spike" | "cache_miss";

export interface ContextRequestStepRef {
  id: string;
  index: number;
  turn: number;
  role: "assistant" | "compaction";
  label: string;
  timestamp: number;
  windowTokens: number | null;
  delta: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  uncachedInputTokens: number | null;
  cacheHitPercent: number | null;
  durationMs: number | null;
  flag: ContextRequestStepFlag | null;
  missedCost?: number;
  idleMs?: number;
}

export interface ContextRequestToolSchema {
  name: string;
  description: string;
  parameters: WireJson;
}

export interface ContextRequestItem {
  id: string;
  entryId?: string;
  toolCallId?: string;
  category: ContextRequestItemCategory;
  kind: ContextRequestItemKind;
  title: string;
  tokens: number;
  isNew: boolean;
  step: number;
  turn: number;
  timestamp: number;
  durationMs?: number;
  flag?: ContextRequestStepFlag;
  meta: Record<string, string>;
  content?: string;
  thinking?: string;
  toolName?: string;
  toolArgs?: WireJson;
  toolResult?: string;
  raw?: WireJson;
  truncated?: boolean;
}

export interface SessionContextRequestSnapshot {
  model: string | null;
  contextWindow: number;
  selectedStepId: string;
  totalTokens: number;
  compacted: boolean;
  truncated: boolean;
  steps: ContextRequestStepRef[];
  toolSchemas: Record<string, ContextRequestToolSchema>;
  items: ContextRequestItem[];
}
