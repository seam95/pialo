import { z } from 'zod';
import {
  WS_METHODS,
  type PlanApproveResult,
  type SessionPlanApproveParams,
  type SessionPlanReviewParams,
  type SessionPlanReviewStopParams,
  type SessionPlanState,
  type WireJson,
  type WsMethodName,
} from '@pialo/contracts';

import { PiHostError } from '../errors.js';
import type { PlanModeRuntime } from './runtime.js';

const thinkingLevel = z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
const modelRef = z.object({ provider: z.string().min(1), id: z.string().min(1) }).strict();
const planVersion = z.object({
  branchEntryId: z.string().min(1),
  planPath: z.string().min(1),
  planHash: z.string().min(1),
}).strict();

const planGetSchema = z.object({
  sessionId: z.string().min(1),
  directory: z.string().min(1).optional(),
}).strict();

const planSetModeSchema = z.object({
  sessionId: z.string().min(1),
  directory: z.string().min(1).optional(),
  enabled: z.boolean(),
}).strict();

const planReviewSchema = z.object({
  sessionId: z.string().min(1),
  directory: z.string().min(1).optional(),
  expected: planVersion,
  expectedLeafId: z.string().min(1),
  model: modelRef.optional(),
  thinking: thinkingLevel.optional(),
}).strict();

const planReviewStopSchema = z.object({
  sessionId: z.string().min(1),
  directory: z.string().min(1).optional(),
  reviewId: z.string().min(1),
}).strict();

const planApproveSchema = z.object({
  sessionId: z.string().min(1),
  directory: z.string().min(1).optional(),
  expected: planVersion,
  expectedLeafId: z.string().min(1),
  mode: z.enum(['current', 'fresh', 'worktree']),
  branchName: z.string().min(1).optional(),
  dirtyPolicy: z.enum(['plan_only', 'carry_all']).optional(),
}).strict();

export const PLAN_MODE_METHODS: ReadonlySet<WsMethodName> = new Set<WsMethodName>([
  WS_METHODS.sessionPlanGet,
  WS_METHODS.sessionPlanSetMode,
  WS_METHODS.sessionPlanReview,
  WS_METHODS.sessionPlanReviewStop,
  WS_METHODS.sessionPlanApprove,
]);

export interface PlanModeRoutes {
  handles: (method: WsMethodName) => boolean;
  handleRequest: (method: WsMethodName, params: WireJson) => Promise<WireJson>;
}

const parseStrict = <Schema extends z.ZodType>(schema: Schema, params: WireJson): z.infer<Schema> => {
  const parsed = schema.safeParse(params);
  if (!parsed.success) {
    throw new PiHostError('INVALID_PARAMS', parsed.error.issues.map((issue) => issue.message).join('; '));
  }
  return parsed.data;
};

// SAFETY: Plan state and approval results contain only JSON-serializable contract fields.
const toWire = (value: SessionPlanState | PlanApproveResult): WireJson => JSON.parse(JSON.stringify(value)) as WireJson;

export const createPlanModeRoutes = (runtime: PlanModeRuntime): PlanModeRoutes => ({
  handles: (method) => PLAN_MODE_METHODS.has(method),
  handleRequest: async (method, params) => {
    switch (method) {
      case WS_METHODS.sessionPlanGet: {
        const input = parseStrict(planGetSchema, params);
        return toWire(await runtime.getState(input));
      }
      case WS_METHODS.sessionPlanSetMode: {
        const input = parseStrict(planSetModeSchema, params);
        return toWire(await runtime.setMode(input));
      }
      case WS_METHODS.sessionPlanReview: {
        const input = parseStrict(planReviewSchema, params);
        const reviewParams: SessionPlanReviewParams = {
          sessionId: input.sessionId,
          expected: input.expected,
          expectedLeafId: input.expectedLeafId,
        };
        if (input.directory !== undefined) reviewParams.directory = input.directory;
        if (input.model !== undefined) reviewParams.model = input.model;
        if (input.thinking !== undefined) reviewParams.thinking = input.thinking;
        return toWire(await runtime.startReview(reviewParams));
      }
      case WS_METHODS.sessionPlanReviewStop: {
        const input = parseStrict(planReviewStopSchema, params);
        const stopParams: SessionPlanReviewStopParams = {
          sessionId: input.sessionId,
          reviewId: input.reviewId,
        };
        if (input.directory !== undefined) stopParams.directory = input.directory;
        return toWire(await runtime.stopReview(stopParams));
      }
      case WS_METHODS.sessionPlanApprove: {
        const input = parseStrict(planApproveSchema, params);
        const approveParams: SessionPlanApproveParams = {
          sessionId: input.sessionId,
          expected: input.expected,
          expectedLeafId: input.expectedLeafId,
          mode: input.mode,
        };
        if (input.directory !== undefined) approveParams.directory = input.directory;
        if (input.branchName !== undefined) approveParams.branchName = input.branchName;
        if (input.dirtyPolicy !== undefined) approveParams.dirtyPolicy = input.dirtyPolicy;
        return toWire(await runtime.approve(approveParams));
      }
      default:
        throw new PiHostError('UNKNOWN_METHOD', `Unknown plan mode method: ${String(method)}`);
    }
  },
});
