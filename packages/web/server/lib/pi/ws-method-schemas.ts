import { z } from 'zod';

import { promptMessageParams } from './prompt-display.js';

const thinkingLevel = z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
const queueLane = z.enum(['steering', 'followUp']);
const modelRef = z.object({ provider: z.string().min(1), id: z.string().min(1) });
const directoryParams = z.object({
  directory: z.string().min(1).optional(),
  directories: z.array(z.string().min(1)).max(64).optional(),
  projectId: z.string().optional(),
});
const sessionParams = z.object({ sessionId: z.string().min(1) });
export const schemas = {
  sessionList: directoryParams,
  sessionCreate: z.object({
    id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{2,126}[A-Za-z0-9]$/).optional(),
    directory: z.string().min(1),
    projectId: z.string().optional(),
    model: modelRef.optional(),
    thinkingLevel: thinkingLevel.optional(),
    planMode: z.boolean().optional(),
  }),
  sessionGetMessages: z.object({
    directory: z.string().min(1),
    sessionId: z.string().min(1),
    beforeEntryId: z.string().min(1).optional(),
    limit: z.number().int().min(1).max(2000).optional(),
    maxBytes: z.number().int().min(1024).max(8 * 1024 * 1024).optional(),
  }),
  sessionStateList: z.object({ directory: z.string().optional() }),
  sessionPrompt: promptMessageParams.extend({ expectedLeafId: z.string().min(1).nullable().optional() }),
  sessionSteer: promptMessageParams.extend({ submitted: z.literal(true).optional() }),
  sessionFollowUp: promptMessageParams,
  sessionClearQueue: z.object({ sessionId: z.string().min(1), requireTextOnly: z.boolean().optional() }),
  sessionRemoveQueued: z.object({
    sessionId: z.string().min(1),
    kind: queueLane,
    index: z.number().int().min(0),
    queueRevision: z.number().int().min(0).optional(),
    expectedText: z.string().optional(),
    submitted: z.boolean().optional(),
  }),
  sessionAbort: z.object({ sessionId: z.string().min(1), restoreQueue: z.boolean().optional() }),
  sessionRename: z.object({
    directory: z.string().min(1),
    sessionId: z.string().min(1),
    title: z.string(),
  }),
  sessionMove: z.object({
    sessionId: z.string().min(1),
    directory: z.string().min(1),
    sourceDirectory: z.string().min(1).optional(),
  }),
  sessionUpdateMetadata: z.object({
    sessionId: z.string().min(1),
    directory: z.string().min(1).optional(),
    patch: z.record(z.string(), z.json()),
    expectedMetadata: z.record(z.string(), z.json()).optional(),
  }),
  sessionDispose: sessionParams,
  sessionSetModel: modelRef.extend({ sessionId: z.string().min(1) }),
  sessionSetThinkingLevel: z.object({ sessionId: z.string().min(1), level: thinkingLevel }),
  sessionCompact: z.object({ sessionId: z.string().min(1), instructions: z.string().optional() }),
  sessionGetStats: z.object({ sessionId: z.string().min(1), directory: z.string().min(1).optional() }),
  sessionContextBreakdown: z.object({ directory: z.string().min(1), sessionId: z.string().min(1) }).strict(),
  sessionContextRequest: z.object({
    directory: z.string().min(1),
    sessionId: z.string().min(1),
    stepId: z.string().min(1).optional(),
  }).strict(),
  sessionAcknowledgeCompletion: z.object({
    sessionId: z.string().min(1),
    completionId: z.string().min(1),
  }),
  sessionReload: sessionParams,
} satisfies Record<string, z.ZodType>;
