import { randomUUID } from 'node:crypto';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import type {
  ModelRef,
  PlanReviewSnapshot,
  PlanVersion,
  SessionPlanState,
  ThinkingLevel,
} from '@pialo/contracts';

import { isRecord, isString } from '../../shared/object-guards.js';
import { PiHostError } from '../errors.js';
import { buildPlanReviewPrompt, parsePlanReviewOutput } from './guidance.js';
import { PLAN_REVIEW_ENTRY_TYPE, derivePlanBranchState, readAndHashPlanFile } from './state.js';
import type { HostReviewSettledOutcome, StartHostReviewSubagentFn } from './subagent-policy.js';

interface ActivePlanReview {
  reviewId: string;
  sessionId: string;
  directory: string;
  branchEntryId: string;
  planPath: string;
  planHash: string;
  startedAt: number;
  model?: string | undefined;
  thinking?: string | undefined;
  childSessionId?: string | undefined;
  executionId?: string | undefined;
  stopping: boolean;
  settledPromise?: Promise<void> | undefined;
  resolveSettled?: (() => void) | undefined;
}

export interface PlanReviewSessionAccess {
  getBranch: (sessionId: string) => readonly SessionEntry[] | null;
  appendReviewEntry: (sessionId: string, snapshot: PlanReviewSnapshot) => boolean;
  isLive: (sessionId: string) => boolean;
  ensureLive?: (sessionId: string, directory: string) => Promise<void>;
  isDeleted: (sessionId: string) => boolean;
  isDisallowedSession: (sessionId: string) => boolean | Promise<boolean>;
  getBusyReason: (sessionId: string) => string | null;
  getModelInfo: (sessionId: string) => { model?: ModelRef; thinking?: ThinkingLevel };
  getPlanDirectory: (directory: string) => Promise<string>;
  isPluginEnabled: () => Promise<boolean>;
  publishState: (sessionId: string, directory: string) => Promise<SessionPlanState | null>;
  withSessionLock: <Value>(sessionId: string, fn: () => Promise<Value>) => Promise<Value>;
}

export interface PlanReviewCoordinatorDependencies {
  session: PlanReviewSessionAccess;
  startHostReviewSubagent: StartHostReviewSubagentFn;
  stopHostReviewSubagent: (sessionId: string, childSessionId: string, expectedExecutionId?: string) => boolean;
  isApprovalInFlight?: (sessionId: string) => boolean;
}

export interface StartPlanReviewInput {
  sessionId: string;
  directory: string;
  expected: PlanVersion;
  expectedLeafId: string;
  model?: ModelRef | undefined;
  thinking?: ThinkingLevel | undefined;
}

export interface StopPlanReviewInput {
  sessionId: string;
  directory: string;
  reviewId: string;
}

const MAX_CONTEXT_TEXT_CHARS = 12_000;
const MAX_DECISIONS = 12;

interface PlanScopeMaterial {
  request: string;
  decisions: string[];
}

type MessageContentBlock = { type: string; text?: string };

const textFromContent = (content: string | readonly MessageContentBlock[]): string => {
  if (isString(content)) return content.trim();
  const parts: string[] = [];
  for (const item of content) {
    if (isRecord(item) && item.type === 'text' && isString(item.text)) {
      parts.push(item.text);
    }
  }
  return parts.join('\n').trim();
};

const extractPlanScopeMaterial = (
  branch: readonly SessionEntry[],
  branchEntryId: string,
): PlanScopeMaterial => {
  const startIndex = branch.findIndex((entry) => entry.id === branchEntryId);
  const effectiveStart = startIndex >= 0 ? startIndex : 0;
  let request = '';
  const decisions: string[] = [];

  for (let index = effectiveStart; index < branch.length; index += 1) {
    const entry = branch[index];
    if (!entry || entry.type !== 'message') continue;
    if (entry.message.role === 'user') {
      const text = textFromContent(entry.message.content);
      if (text.length === 0) continue;
      if (request.length === 0) {
        request = text.slice(0, MAX_CONTEXT_TEXT_CHARS);
      } else if (decisions.length < MAX_DECISIONS) {
        decisions.push(text.slice(0, 1200));
      }
    } else if (entry.message.role === 'toolResult' && entry.message.toolName === 'ask_user_question') {
      const text = textFromContent(entry.message.content);
      if (text.length > 0 && decisions.length < MAX_DECISIONS) {
        decisions.push(`User answer: ${text.slice(0, 1200)}`);
      }
    }
  }

  if (request.length === 0 && startIndex > 0) {
    for (let index = startIndex - 1; index >= 0; index -= 1) {
      const entry = branch[index];
      if (!entry || entry.type !== 'message' || entry.message.role !== 'user') continue;
      const text = textFromContent(entry.message.content);
      if (text.length > 0) {
        request = text.slice(0, MAX_CONTEXT_TEXT_CHARS);
        break;
      }
    }
  }

  return { request, decisions };
};

const toRunningSnapshot = (active: ActivePlanReview): PlanReviewSnapshot => {
  const snapshot: PlanReviewSnapshot = {
    reviewId: active.reviewId,
    branchEntryId: active.branchEntryId,
    status: 'running',
    startedAt: active.startedAt,
    planPath: active.planPath,
    planHash: active.planHash,
    findings: [],
  };
  if (active.childSessionId !== undefined) snapshot.childSessionId = active.childSessionId;
  if (active.executionId !== undefined) snapshot.executionId = active.executionId;
  if (active.model !== undefined) snapshot.model = active.model;
  if (active.thinking !== undefined) snapshot.thinking = active.thinking;
  return snapshot;
};

const sanitizeError = (message: string | undefined): string => {
  const text = (message ?? 'Plan review failed.').trim();
  return text.length > 0 ? text.slice(0, 500) : 'Plan review failed.';
};

export interface PlanReviewCoordinator {
  activeReviewOf: (sessionId: string) => PlanReviewSnapshot | null;
  hasActiveReview: (sessionId: string) => boolean;
  startReview: (input: StartPlanReviewInput) => Promise<SessionPlanState>;
  stopReview: (input: StopPlanReviewInput) => Promise<SessionPlanState>;
  onSessionDeleted: (sessionId: string) => void;
  dispose: () => void;
}

export const createPlanReviewCoordinator = (
  deps: PlanReviewCoordinatorDependencies,
): PlanReviewCoordinator => {
  const activeBySession = new Map<string, ActivePlanReview>();

  const activeReviewOf = (sessionId: string): PlanReviewSnapshot | null => {
    const active = activeBySession.get(sessionId);
    return active ? toRunningSnapshot(active) : null;
  };

  const settleReview = (active: ActivePlanReview, outcome: HostReviewSettledOutcome): void => {
    const current = activeBySession.get(active.sessionId);
    if (!current || current.reviewId !== active.reviewId) {
      active.resolveSettled?.();
      return;
    }
    if (outcome.executionId !== active.executionId) {
      active.resolveSettled?.();
      return;
    }
    activeBySession.delete(active.sessionId);
    if (deps.session.isDeleted(active.sessionId)) {
      active.resolveSettled?.();
      return;
    }
    const branch = deps.session.getBranch(active.sessionId);
    if (branch === null) {
      active.resolveSettled?.();
      return;
    }
    const derived = derivePlanBranchState(branch);
    if (derived.status !== 'planning' || derived.branchEntryId !== active.branchEntryId) {
      active.resolveSettled?.();
      return;
    }

    const finishedAt = Date.now();
    const base: PlanReviewSnapshot = {
      reviewId: active.reviewId,
      branchEntryId: active.branchEntryId,
      status: 'completed',
      startedAt: active.startedAt,
      finishedAt,
      planPath: active.planPath,
      planHash: active.planHash,
      findings: [],
    };
    if (active.childSessionId !== undefined) base.childSessionId = active.childSessionId;
    if (active.executionId !== undefined) base.executionId = active.executionId;
    if (active.model !== undefined) base.model = active.model;
    if (active.thinking !== undefined) base.thinking = active.thinking;

    if (active.stopping || outcome.status === 'stopped') {
      base.status = 'stopped';
    } else if (outcome.status === 'failed') {
      base.status = 'failed';
      base.error = sanitizeError(outcome.error);
    } else {
      const parsed = parsePlanReviewOutput(outcome.rawReport);
      if (!parsed.ok) {
        base.status = 'failed';
        base.error = parsed.error;
      } else {
        base.findings = parsed.findings;
        if (parsed.summary !== undefined) base.summary = parsed.summary;
        if (parsed.rawFallback !== undefined) base.rawFallback = parsed.rawFallback;
      }
    }

    deps.session.appendReviewEntry(active.sessionId, base);
    void deps.session.publishState(active.sessionId, active.directory).finally(() => {
      active.resolveSettled?.();
    });
  };

  const startReview = (input: StartPlanReviewInput): Promise<SessionPlanState> => (
    deps.session.withSessionLock(input.sessionId, async () => {
      if (!(await deps.session.isPluginEnabled())) {
        throw new PiHostError('INVALID_PARAMS', 'Plan mode plugin is disabled.');
      }
      if (deps.session.isDeleted(input.sessionId)) {
        throw new PiHostError('SESSION_NOT_FOUND', `Unknown or inactive session: ${input.sessionId}`);
      }
      if (await deps.session.isDisallowedSession(input.sessionId)) {
        throw new PiHostError('INVALID_PARAMS', 'Plan review is not available for /btw or hidden subagent sessions.');
      }
      if (!deps.session.isLive(input.sessionId)) {
        await deps.session.ensureLive?.(input.sessionId, input.directory);
      }
      if (deps.session.isDeleted(input.sessionId) || !deps.session.isLive(input.sessionId)) {
        throw new PiHostError('SESSION_NOT_FOUND', `Unknown or inactive session: ${input.sessionId}`);
      }
      if (activeBySession.has(input.sessionId)) {
        throw new PiHostError('SESSION_BUSY', 'A plan review is already running for this session.');
      }
      if (deps.isApprovalInFlight?.(input.sessionId) === true) {
        throw new PiHostError('SESSION_BUSY', 'Plan approval is already in progress.');
      }
      const busy = deps.session.getBusyReason(input.sessionId);
      if (busy !== null) {
        throw new PiHostError('SESSION_BUSY', busy);
      }
      const branch = deps.session.getBranch(input.sessionId);
      if (branch === null) {
        throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${input.sessionId}`);
      }
      const derived = derivePlanBranchState(branch);
      if (derived.status !== 'planning' || derived.branchEntryId === null || derived.planPath === null) {
        throw new PiHostError('SESSION_CONFLICT', 'This session does not have an active bound plan.');
      }
      if (derived.branchEntryId !== input.expected.branchEntryId || derived.planPath !== input.expected.planPath) {
        throw new PiHostError('SESSION_CONFLICT', 'The active plan changed. Refresh and try again.');
      }
      if (derived.leafId !== input.expectedLeafId) {
        throw new PiHostError('SESSION_CONFLICT', 'The session branch changed. Refresh and try again.');
      }
      const planDirectory = await deps.session.getPlanDirectory(input.directory);
      const file = readAndHashPlanFile(input.directory, planDirectory, derived.planPath);
      if (!file.ok) {
        throw new PiHostError('INVALID_PARAMS', file.error);
      }
      if (file.hash !== input.expected.planHash) {
        throw new PiHostError('SESSION_CONFLICT', 'The saved plan content changed. Refresh before reviewing.');
      }

      const scope = extractPlanScopeMaterial(branch, derived.branchEntryId);
      const prompt = buildPlanReviewPrompt({
        request: scope.request,
        decisions: scope.decisions,
        planPath: derived.planPath,
        planContent: file.content,
      });

      const parentModelInfo = deps.session.getModelInfo(input.sessionId);
      const resolvedModel = input.model ?? parentModelInfo.model;
      const resolvedThinking = input.thinking ?? parentModelInfo.thinking;

      let resolveSettled: (() => void) | undefined;
      const settledPromise = new Promise<void>((resolve) => {
        resolveSettled = resolve;
      });
      const active: ActivePlanReview = {
        reviewId: randomUUID(),
        sessionId: input.sessionId,
        directory: input.directory,
        branchEntryId: derived.branchEntryId,
        planPath: derived.planPath,
        planHash: file.hash,
        startedAt: Date.now(),
        model: resolvedModel ? `${resolvedModel.provider}/${resolvedModel.id}` : undefined,
        thinking: resolvedThinking,
        stopping: false,
        settledPromise,
        resolveSettled,
      };
      activeBySession.set(input.sessionId, active);

      try {
        const ref = await deps.startHostReviewSubagent({
          parentSessionId: input.sessionId,
          directory: input.directory,
          task: prompt,
          description: `Plan review: ${derived.planPath}`,
          model: input.model,
          thinking: input.thinking,
          onSettled: (outcome) => {
            settleReview(active, outcome);
          },
        });
        active.childSessionId = ref.childSessionId;
        active.executionId = ref.executionId;
      } catch (cause) {
        activeBySession.delete(input.sessionId);
        active.resolveSettled?.();
        throw cause;
      }

      const state = await deps.session.publishState(input.sessionId, input.directory);
      if (state === null) {
        throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${input.sessionId}`);
      }
      return state;
    })
  );

  const stopReview = async (input: StopPlanReviewInput): Promise<SessionPlanState> => {
    const active = activeBySession.get(input.sessionId);
    if (!active) {
      const state = await deps.session.publishState(input.sessionId, input.directory);
      if (state === null) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${input.sessionId}`);
      return state;
    }
    if (active.reviewId !== input.reviewId) {
      throw new PiHostError('SESSION_CONFLICT', 'A different plan review is currently running.');
    }
    if (!active.stopping) {
      active.stopping = true;
      if (active.childSessionId !== undefined) {
        deps.stopHostReviewSubagent(input.sessionId, active.childSessionId, active.executionId);
      }
    }
    await active.settledPromise;
    const state = await deps.session.publishState(input.sessionId, input.directory);
    if (state === null) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${input.sessionId}`);
    return state;
  };

  const onSessionDeleted = (sessionId: string): void => {
    const active = activeBySession.get(sessionId);
    if (!active) return;
    active.stopping = true;
    activeBySession.delete(sessionId);
    if (active.childSessionId !== undefined) {
      deps.stopHostReviewSubagent(sessionId, active.childSessionId, active.executionId);
    }
    active.resolveSettled?.();
  };

  const dispose = (): void => {
    for (const sessionId of [...activeBySession.keys()]) {
      onSessionDeleted(sessionId);
    }
  };

  return {
    activeReviewOf,
    hasActiveReview: (sessionId) => activeBySession.has(sessionId),
    startReview,
    stopReview,
    onSessionDeleted,
    dispose,
  };
};

export const PLAN_REVIEW_ENTRY_NAME = PLAN_REVIEW_ENTRY_TYPE;
