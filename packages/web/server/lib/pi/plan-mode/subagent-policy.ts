import type {
  DelegationToolCeiling,
  ModelRef,
  ResolvedDelegationConfig,
  SubagentExecutionRef,
  SubagentWorktreeInfo,
  ThinkingLevel,
} from '@pialo/contracts';
import type { Model } from '@earendil-works/pi-ai';
import { clampThinkingLevel } from '@earendil-works/pi-ai/models';

import { BUILTIN_AGENT_DEFINITIONS, READ_ONLY_ROLE_TOOLS } from '../agent-definitions.js';
import { PiHostError } from '../errors.js';

export interface HostReviewSettledOutcome {
  executionId: string;
  childSessionId: string;
  status: 'completed' | 'failed' | 'stopped';
  rawReport: string;
  error?: string;
}

export interface StartHostReviewSubagentInput {
  parentSessionId: string;
  directory: string;
  task: string;
  description: string;
  model?: ModelRef | undefined;
  thinking?: ThinkingLevel | undefined;
  onSettled: (outcome: HostReviewSettledOutcome) => void;
}

export type StartHostReviewSubagentFn = (input: StartHostReviewSubagentInput) => Promise<SubagentExecutionRef>;

export const PLAN_REVIEW_MAX_TURNS = 20;

export const emitHostReviewSettled = (
  onHostSettled: ((outcome: HostReviewSettledOutcome) => void) | undefined,
  executionId: string,
  childSessionId: string,
  status: string,
  rawReport: string,
  error?: string,
): void => {
  if (!onHostSettled) return;
  const normalized: HostReviewSettledOutcome['status'] = status === 'completed'
    ? 'completed'
    : status === 'stopped' ? 'stopped' : 'failed';
  const outcome: HostReviewSettledOutcome = { executionId, childSessionId, status: normalized, rawReport };
  if (error !== undefined) outcome.error = error;
  onHostSettled(outcome);
};

const READ_ONLY_TOOL_SET: ReadonlySet<string> = new Set(READ_ONLY_ROLE_TOOLS);

export const clampCeilingForPlanMode = (ceiling: DelegationToolCeiling): DelegationToolCeiling => {
  if (ceiling.kind === 'readOnly') {
    const allowed = ceiling.allowed.filter((name) => READ_ONLY_TOOL_SET.has(name));
    return { kind: 'readOnly', allowed };
  }
  const allowed = ceiling.names.filter((name) => READ_ONLY_TOOL_SET.has(name));
  return { kind: 'readOnly', allowed };
};

export const applyPlanModeToDelegationConfig = (
  config: ResolvedDelegationConfig,
  parentInPlanMode: boolean,
): ResolvedDelegationConfig => {
  if (!parentInPlanMode) return config;
  return {
    ...config,
    toolCeiling: clampCeilingForPlanMode(config.toolCeiling),
  };
};

export const assertPlanModeAllowsStart = (input: {
  parentInPlanMode: boolean;
  isolation?: 'worktree' | undefined;
}): void => {
  if (!input.parentInPlanMode) return;
  if (input.isolation === 'worktree') {
    throw new PiHostError('INVALID_PARAMS', 'Plan mode forbids creating worktree subagents.');
  }
};

export const assertPlanModeAllowsResume = (input: {
  parentInPlanMode: boolean;
  worktree?: SubagentWorktreeInfo | undefined;
  isPlanReviewOrigin?: boolean | undefined;
}): void => {
  if (input.isPlanReviewOrigin) {
    throw new PiHostError('INVALID_PARAMS', 'Manual plan review executions cannot be resumed or steered.');
  }
  if (!input.parentInPlanMode) return;
  if (input.worktree !== undefined && input.worktree.status !== 'cleaned') {
    throw new PiHostError('INVALID_PARAMS', 'Plan mode forbids resuming a subagent with an active or kept worktree.');
  }
};

export const assertPlanModeAllowsLiveSend = (input: {
  parentInPlanMode: boolean;
  toolCeiling: DelegationToolCeiling;
  isPlanReviewOrigin?: boolean | undefined;
}): void => {
  if (input.isPlanReviewOrigin) {
    throw new PiHostError('INVALID_PARAMS', 'Manual plan review executions cannot receive messages.');
  }
  if (!input.parentInPlanMode) return;
  if (input.toolCeiling.kind !== 'readOnly') {
    throw new PiHostError('INVALID_PARAMS', 'Plan mode forbids sending messages to a writable subagent.');
  }
};

export const resolveHostReviewConfig = (input: {
  models: readonly Model<string>[];
  parentModel: ModelRef;
  parentThinking: ThinkingLevel;
  model?: ModelRef | undefined;
  thinking?: ThinkingLevel | undefined;
  maxTurns: number;
}): ResolvedDelegationConfig => {
  const reviewer = BUILTIN_AGENT_DEFINITIONS.find((definition) => definition.name === 'reviewer');
  if (!reviewer) {
    throw new PiHostError('INTERNAL_ERROR', 'Built-in reviewer role is unavailable.');
  }
  const reference = input.model ?? input.parentModel;
  const resolvedModel = input.models.find(
    (candidate) => candidate.provider === reference.provider && candidate.id === reference.id,
  );
  if (!resolvedModel) {
    throw new PiHostError('MODEL_UNAVAILABLE', `Unknown or unavailable model: ${reference.provider}/${reference.id}`);
  }
  return {
    role: reviewer,
    model: { provider: resolvedModel.provider, id: resolvedModel.id },
    thinking: clampThinkingLevel(resolvedModel, input.thinking ?? input.parentThinking),
    toolCeiling: { kind: 'readOnly', allowed: [...READ_ONLY_ROLE_TOOLS] },
    maxTurns: input.maxTurns,
  };
};
