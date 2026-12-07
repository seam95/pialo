import { z } from "zod"

import type {
  ContextRequestItem,
  ContextRequestStepRef,
  ContextRequestToolSchema,
  SessionContextRequestSnapshot,
} from "@pialo/contracts"

const nonNegativeInt = z.number().int().nonnegative()

const stepFlagSchema = z.enum(["compaction", "spike", "cache_miss"])

const stepRefSchema: z.ZodType<ContextRequestStepRef> = z.object({
  id: z.string(),
  index: nonNegativeInt,
  turn: nonNegativeInt,
  role: z.enum(["assistant", "compaction"]),
  label: z.string(),
  timestamp: z.number(),
  windowTokens: nonNegativeInt.nullable(),
  delta: nonNegativeInt.nullable(),
  cacheReadTokens: nonNegativeInt.nullable(),
  cacheWriteTokens: nonNegativeInt.nullable(),
  uncachedInputTokens: nonNegativeInt.nullable(),
  cacheHitPercent: z.number().finite().min(0).max(100).nullable(),
  durationMs: nonNegativeInt.nullable(),
  flag: stepFlagSchema.nullable(),
  missedCost: z.number().finite().nonnegative().optional(),
  idleMs: nonNegativeInt.optional(),
})

const toolSchema: z.ZodType<ContextRequestToolSchema> = z.object({
  name: z.string(),
  description: z.string(),
  parameters: z.json(),
})

const itemSchema: z.ZodType<ContextRequestItem> = z.object({
  id: z.string(),
  entryId: z.string().optional(),
  toolCallId: z.string().optional(),
  category: z.enum(["system", "tool_def", "user", "assistant", "tool_result"]),
  kind: z.enum([
    "system_prompt",
    "instruction_files",
    "prompt_sections",
    "tool_definitions",
    "compaction_summary",
    "branch_summary",
    "user",
    "assistant",
    "tool_result",
    "custom",
  ]),
  title: z.string(),
  tokens: nonNegativeInt,
  isNew: z.boolean(),
  step: nonNegativeInt,
  turn: nonNegativeInt,
  timestamp: z.number(),
  durationMs: nonNegativeInt.optional(),
  flag: stepFlagSchema.optional(),
  meta: z.record(z.string(), z.string()),
  content: z.string().optional(),
  thinking: z.string().optional(),
  toolName: z.string().optional(),
  toolArgs: z.json().optional(),
  toolResult: z.string().optional(),
  raw: z.json().optional(),
  truncated: z.boolean().optional(),
})

export const sessionContextRequestSnapshotSchema: z.ZodType<SessionContextRequestSnapshot> = z.object({
  model: z.string().nullable(),
  contextWindow: nonNegativeInt,
  selectedStepId: z.string(),
  totalTokens: nonNegativeInt,
  compacted: z.boolean(),
  truncated: z.boolean(),
  steps: z.array(stepRefSchema),
  toolSchemas: z.record(z.string(), toolSchema),
  items: z.array(itemSchema),
})
