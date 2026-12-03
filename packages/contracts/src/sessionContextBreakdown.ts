export type ContextBreakdownCategoryId =
  | "system_prompt"
  | "system_tools"
  | "mcp_tools"
  | "mcp_instructions"
  | "mcp_tools_deferred"
  | "system_tools_deferred"
  | "memory_files"
  | "skills"
  | "messages"
  | "free_space";

export type ContextBreakdownCategoryKind = "used" | "free" | "deferred";

export interface ContextBreakdownCategory {
  id: ContextBreakdownCategoryId;
  kind: ContextBreakdownCategoryKind;
  tokens: number;
}

export interface ContextBreakdownMemoryFile {
  path: string;
  scope: "global" | "project";
  tokens: number;
}

export type ContextBreakdownMcpToolExposure = "direct" | "codemode" | "deferred" | "model-only";

export interface ContextBreakdownMcpTool {
  name: string;
  serverName: string;
  toolName: string;
  exposure: ContextBreakdownMcpToolExposure;
  loaded: boolean;
  tokens: number;
}

export interface ContextBreakdownMcpInstruction {
  serverName: string;
  tokens: number;
}

export interface ContextBreakdownSkill {
  name: string;
  path: string;
  scope: "project" | "builtin" | "user" | "alias";
  tokens: number;
}

export interface ContextBreakdownToolFootprint {
  name: string;
  calls: number;
  tokens: number;
}

export interface ContextBreakdownMessageSplit {
  toolResults: number;
  assistantTextAndCalls: number;
  reasoning: number;
  userAndAttachments: number;
  topTools: ContextBreakdownToolFootprint[];
}

export type ContextBreakdownEventKind = "compaction" | "branch_summary" | "model_switch";

export interface ContextBreakdownEvent {
  id: string;
  kind: ContextBreakdownEventKind;
  timestamp: number;
  summary?: string;
  tokensBefore?: number;
  tokensAfter?: number;
  fromModel?: string;
  toModel?: string;
}

export interface SessionContextBreakdownScope {
  directory: string;
  sessionId: string;
}

export interface SessionContextBreakdown {
  model: string | null;
  contextWindow: number;
  usedTokens: number;
  compacted: boolean;
  measured: boolean;
  categories: ContextBreakdownCategory[];
  memoryFiles: ContextBreakdownMemoryFile[];
  mcpTools: ContextBreakdownMcpTool[];
  mcpInstructions: ContextBreakdownMcpInstruction[];
  skills: ContextBreakdownSkill[];
  messageBreakdown?: ContextBreakdownMessageSplit;
  events?: ContextBreakdownEvent[];
}
