import { z } from "zod"

import type {
  ContextBreakdownCacheWaste,
  ContextBreakdownEvent,
  ContextBreakdownMessageSplit,
  ContextBreakdownPromptSection,
  ContextBreakdownSystemTool,
  ContextBreakdownToolFootprint,
  ContextBreakdownTrendStep,
  ContextBreakdownCategory,
  ContextBreakdownMcpInstruction,
  ContextBreakdownMcpTool,
  ContextBreakdownMemoryFile,
  ContextBreakdownSkill,
  SessionContextBreakdown,
} from "@pialo/contracts"

const nonNegativeInt = z.number().int().nonnegative()

const categorySchema: z.ZodType<ContextBreakdownCategory> = z.object({
  id: z.enum([
    "system_prompt",
    "system_tools",
    "mcp_tools",
    "mcp_instructions",
    "mcp_tools_deferred",
    "system_tools_deferred",
    "memory_files",
    "skills",
    "messages",
    "free_space",
  ]),
  kind: z.enum(["used", "free", "deferred"]),
  tokens: nonNegativeInt,
})

const memoryFileSchema: z.ZodType<ContextBreakdownMemoryFile> = z.object({
  path: z.string(),
  scope: z.enum(["global", "project"]),
  tokens: nonNegativeInt,
})

const mcpToolSchema: z.ZodType<ContextBreakdownMcpTool> = z.object({
  name: z.string(),
  serverName: z.string(),
  toolName: z.string(),
  exposure: z.enum(["direct", "codemode", "deferred", "model-only"]),
  loaded: z.boolean(),
  tokens: nonNegativeInt,
})

const mcpInstructionSchema: z.ZodType<ContextBreakdownMcpInstruction> = z.object({
  serverName: z.string(),
  tokens: nonNegativeInt,
})

const skillSchema: z.ZodType<ContextBreakdownSkill> = z.object({
  name: z.string(),
  path: z.string(),
  scope: z.enum(["project", "builtin", "user", "alias"]),
  tokens: nonNegativeInt,
})

const toolFootprintSchema: z.ZodType<ContextBreakdownToolFootprint> = z.object({
  name: z.string(),
  calls: nonNegativeInt,
  tokens: nonNegativeInt,
})

const messageSplitSchema: z.ZodType<ContextBreakdownMessageSplit> = z.object({
  toolResults: nonNegativeInt,
  assistantTextAndCalls: nonNegativeInt,
  reasoning: nonNegativeInt,
  userAndAttachments: nonNegativeInt,
  topTools: z.array(toolFootprintSchema),
})

const eventSchema: z.ZodType<ContextBreakdownEvent> = z.object({
  id: z.string(),
  kind: z.enum(["compaction", "branch_summary", "model_switch", "cache_miss"]),
  timestamp: z.number(),
  summary: z.string().optional(),
  tokensBefore: nonNegativeInt.optional(),
  tokensAfter: nonNegativeInt.optional(),
  fromModel: z.string().optional(),
  toModel: z.string().optional(),
  entryId: z.string().optional(),
  missedTokens: nonNegativeInt.optional(),
  missedCost: z.number().finite().nonnegative().optional(),
  idleMs: nonNegativeInt.optional(),
  modelChanged: z.boolean().optional(),
})

const promptSectionSchema: z.ZodType<ContextBreakdownPromptSection> = z.object({
  name: z.string(),
  tokens: nonNegativeInt,
})

const systemToolSchema: z.ZodType<ContextBreakdownSystemTool> = z.object({
  name: z.string(),
  exposure: z.enum(["direct", "codemode", "deferred", "model-only"]),
  loaded: z.boolean(),
  tokens: nonNegativeInt,
})

const cacheWasteSchema: z.ZodType<ContextBreakdownCacheWaste> = z.object({
  missedTokens: nonNegativeInt,
  missedCost: z.number().finite().nonnegative(),
  missCount: nonNegativeInt,
})

const trendStepSchema: z.ZodType<ContextBreakdownTrendStep> = z.object({
  entryId: z.string(),
  index: nonNegativeInt,
  turn: nonNegativeInt,
  role: z.enum(["assistant", "compaction"]),
  label: z.string(),
  timestamp: z.number(),
  windowTokens: nonNegativeInt.nullable(),
  delta: nonNegativeInt.nullable(),
  prefixTokens: nonNegativeInt.nullable(),
  assistantTokens: nonNegativeInt.nullable(),
  toolResultTokens: nonNegativeInt.nullable(),
  cacheReadTokens: nonNegativeInt.nullable(),
  cacheWriteTokens: nonNegativeInt.nullable(),
  uncachedInputTokens: nonNegativeInt.nullable(),
  cacheHitPercent: z.number().finite().min(0).max(100).nullable(),
  durationMs: nonNegativeInt.nullable(),
  outputTokens: nonNegativeInt.nullable().optional(),
  cost: z.number().finite().nonnegative().nullable(),
  flag: z.enum(["compaction", "spike", "cache_miss"]).nullable(),
  missedTokens: nonNegativeInt.optional(),
  missedCost: z.number().finite().nonnegative().optional(),
})

export const sessionContextBreakdownSchema: z.ZodType<SessionContextBreakdown> = z.object({
  model: z.string().nullable(),
  contextWindow: nonNegativeInt,
  usedTokens: nonNegativeInt,
  compacted: z.boolean(),
  measured: z.boolean(),
  categories: z.array(categorySchema),
  memoryFiles: z.array(memoryFileSchema),
  mcpTools: z.array(mcpToolSchema),
  mcpInstructions: z.array(mcpInstructionSchema),
  skills: z.array(skillSchema),
  messageBreakdown: messageSplitSchema.optional(),
  events: z.array(eventSchema).optional(),
  systemPromptSections: z.array(promptSectionSchema).optional(),
  systemTools: z.array(systemToolSchema).optional(),
  cacheWaste: cacheWasteSchema.optional(),
  trendSteps: z.array(trendStepSchema).optional(),
})
