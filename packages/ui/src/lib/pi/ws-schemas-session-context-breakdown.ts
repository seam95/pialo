import { z } from "zod"

import type {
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
})
