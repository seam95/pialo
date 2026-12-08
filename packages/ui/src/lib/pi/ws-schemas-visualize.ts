import { z } from "zod"

export const visualizationWidgetStateSchema = z.object({
  modelContent: z.json(),
  privateContent: z.json(),
})

export const visualizationStateRecordSchema = z.object({
  sessionId: z.string().min(1),
  entryId: z.string().min(1),
  refIndex: z.number().int().nonnegative(),
  state: visualizationWidgetStateSchema,
  revision: z.number().int().nonnegative(),
  updatedAt: z.number(),
})
