import type { InlineExtension, SessionEntry, SessionManager } from '@earendil-works/pi-coding-agent';
import {
  WS_CHANNELS,
  type ModelRef,
  type PlanApproveResult,
  type SessionPlanApproveParams,
  type SessionPlanReviewParams,
  type SessionPlanReviewStopParams,
  type SessionPlanState,
  type ThinkingLevel,
  type WsChannel,
  type WsPushData,
} from '@pialo/contracts';

import { isRecord, isString } from '../../shared/object-guards.js';
import { PiHostError } from '../errors.js';
import { sessionBusyReasonOf } from '../session-busy.js';
import type { PiSessionEntry } from '../session-lifecycle.js';
import { PLAN_EXECUTION_ENTRY_TYPE, executePlanApproval, removePlanSnapshot, type PlanApprovalDependencies } from './approve.js';
import { createPlanModeExtension } from './extension.js';
import { createPlanReviewCoordinator } from './review.js';
import {
  PLAN_FORK_RESET_ENTRY_TYPE,
  PLAN_MODE_ENTRY_TYPE,
  PLAN_REVIEW_ENTRY_TYPE,
  buildSessionPlanState,
  derivePlanBranchState,
} from './state.js';
import type { StartHostReviewSubagentFn } from './subagent-policy.js';

export interface PlanModeRuntimeDependencies {
  dataDir: string;
  isPluginEnabled: () => Promise<boolean>;
  getPlanDirectory: (directory: string) => Promise<string>;
  isToolAllowedToRestore: (toolName: string) => Promise<boolean>;
  getSessionEntry: (sessionId: string) => PiSessionEntry | undefined;
  ensureAttached?: (sessionId: string, directory: string) => Promise<void>;
  isDeleted: (sessionId: string) => boolean;
  isFrozen: (sessionId: string) => boolean;
  readColdBranch: (sessionId: string, directory: string) => Promise<readonly SessionEntry[] | null>;
  resolveDirectory: (sessionId: string, directory?: string) => Promise<string | null>;
  normalizeDirectory: (directory: string) => Promise<string>;
  hasBackgroundWork: (sessionId: string) => boolean;
  isBtwSession?: (sessionId: string) => boolean | Promise<boolean>;
  isHiddenSubagent?: (sessionId: string) => boolean;
  publish: (channel: WsChannel, data: WsPushData) => void;
  startHostReviewSubagent: StartHostReviewSubagentFn;
  stopHostReviewSubagent: (sessionId: string, childSessionId: string, expectedExecutionId?: string) => boolean;
  startExecutionTurn: PlanApprovalDependencies['startExecutionTurn'];
  createCleanSession: PlanApprovalDependencies['createCleanSession'];
  discardSession: PlanApprovalDependencies['discardSession'];
  inspectPlanWorktree: PlanApprovalDependencies['inspectPlanWorktree'];
  createPlanWorktree: PlanApprovalDependencies['createPlanWorktree'];
  cleanupPlanWorktree: PlanApprovalDependencies['cleanupPlanWorktree'];
  isCheckoutBusy: PlanApprovalDependencies['isCheckoutBusy'];
  carryChangesBack?: PlanApprovalDependencies['carryChangesBack'];
}

export interface PlanModeRuntime {
  getState: (input: { sessionId: string; directory?: string | undefined }) => Promise<SessionPlanState>;
  setMode: (input: { sessionId: string; directory?: string | undefined; enabled: boolean }) => Promise<SessionPlanState>;
  startReview: (input: SessionPlanReviewParams) => Promise<SessionPlanState>;
  stopReview: (input: SessionPlanReviewStopParams) => Promise<SessionPlanState>;
  approve: (input: SessionPlanApproveParams) => Promise<PlanApproveResult>;
  extensionFor: (sessionId: string, directory: string) => InlineExtension;
  isSessionInPlanMode: (sessionId: string) => boolean;
  assertCanInitializePlanSession: (input: { lineage?: unknown }) => Promise<void>;
  writeInitialPlanEntry: (manager: SessionManager) => void;
  appendForkResetIfNeeded: (manager: SessionManager) => void;
  onSessionDeleted: (sessionId: string) => void;
  dispose: () => void;
}

interface SessionModelInfo {
  model?: ModelRef;
  thinking?: ThinkingLevel;
}

const isRecordWithLineage = (value: unknown): value is { kind?: unknown } => isRecord(value);

export const createPlanModeRuntime = (deps: PlanModeRuntimeDependencies): PlanModeRuntime => {
  const revisions = new Map<string, number>();
  const locks = new Map<string, Promise<unknown>>();
  const executionTokens = new Set<string>();
  const activeExecutionTurns = new Set<string>();
  const approvalsInFlight = new Set<string>();

  const nextRevision = (sessionId: string): number => {
    const next = (revisions.get(sessionId) ?? 0) + 1;
    revisions.set(sessionId, next);
    return next;
  };

  const withSessionLock = async <Value>(sessionId: string, fn: () => Promise<Value>): Promise<Value> => {
    const previous = locks.get(sessionId) ?? Promise.resolve();
    const run = previous.then(fn, fn);
    locks.set(sessionId, run.then(() => undefined, () => undefined));
    try {
      return await run;
    } finally {
      if (locks.get(sessionId) === run) locks.delete(sessionId);
    }
  };

  const isDisallowedSession = async (sessionId: string): Promise<boolean> => (
    (await deps.isBtwSession?.(sessionId)) === true || deps.isHiddenSubagent?.(sessionId) === true
  );

  const getLiveBranch = (sessionId: string): readonly SessionEntry[] | null => {
    const entry = deps.getSessionEntry(sessionId);
    return entry && !entry.disposed ? entry.session.sessionManager.getBranch() : null;
  };

  const ensureLiveSession = async (sessionId: string, directory: string): Promise<PiSessionEntry> => {
    let entry = deps.getSessionEntry(sessionId);
    if ((!entry || entry.disposed) && deps.ensureAttached) {
      await deps.ensureAttached(sessionId, directory);
      entry = deps.getSessionEntry(sessionId);
    }
    if (!entry || entry.disposed) {
      throw new PiHostError('SESSION_NOT_FOUND', `Session is not active: ${sessionId}`);
    }
    return entry;
  };

  const getModelInfo = (sessionId: string): SessionModelInfo => {
    const entry = deps.getSessionEntry(sessionId);
    if (!entry || entry.disposed) return {};
    const info: SessionModelInfo = { thinking: entry.session.thinkingLevel };
    if (entry.session.model) {
      info.model = { provider: entry.session.model.provider, id: entry.session.model.id };
    }
    return info;
  };

  const getBusyReason = (sessionId: string): string | null => {
    if (deps.isFrozen(sessionId)) return 'Session deletion is in progress';
    const entry = deps.getSessionEntry(sessionId);
    if (!entry || entry.disposed) return null;
    if (entry.toolResponses.hasPending() || entry.webUi.pending() !== null) {
      return 'Waiting for user response';
    }
    return sessionBusyReasonOf(entry, deps.hasBackgroundWork);
  };

  const buildAndPublish = (
    sessionId: string,
    directory: string,
    branch: readonly SessionEntry[],
    planDirectory: string,
    activeReview: ReturnType<typeof reviews.activeReviewOf>,
  ): SessionPlanState => {
    const state = buildSessionPlanState({
      sessionId,
      directory,
      planDirectory,
      branch,
      activeReview,
      revision: nextRevision(sessionId),
    });
    deps.publish(WS_CHANNELS.sessionPlanChanged, state);
    return state;
  };

  const publishLiveStateSync = (sessionId: string, directory: string, branch: readonly SessionEntry[]): void => {
    void deps.getPlanDirectory(directory).then((planDirectory) => {
      if (deps.isDeleted(sessionId)) return;
      const latestBranch = getLiveBranch(sessionId) ?? branch;
      buildAndPublish(sessionId, directory, latestBranch, planDirectory, reviews.activeReviewOf(sessionId));
    }).catch(() => undefined);
  };

  const reviews = createPlanReviewCoordinator({
    session: {
      getBranch: getLiveBranch,
      appendReviewEntry: (sessionId, snapshot) => {
        const entry = deps.getSessionEntry(sessionId);
        if (!entry || entry.disposed) return false;
        entry.session.sessionManager.appendCustomEntry(PLAN_REVIEW_ENTRY_TYPE, snapshot);
        return true;
      },
      isLive: (sessionId) => {
        const entry = deps.getSessionEntry(sessionId);
        return entry !== undefined && !entry.disposed;
      },
      ensureLive: async (sessionId, directory) => {
        await ensureLiveSession(sessionId, directory);
      },
      isDeleted: deps.isDeleted,
      isDisallowedSession,
      getBusyReason,
      getModelInfo,
      getPlanDirectory: deps.getPlanDirectory,
      isPluginEnabled: deps.isPluginEnabled,
      publishState: async (sessionId, directory) => {
        const branch = getLiveBranch(sessionId);
        if (!branch) return null;
        const planDirectory = await deps.getPlanDirectory(directory);
        const latest = getLiveBranch(sessionId) ?? branch;
        return buildAndPublish(sessionId, directory, latest, planDirectory, reviews.activeReviewOf(sessionId));
      },
      withSessionLock,
    },
    startHostReviewSubagent: deps.startHostReviewSubagent,
    stopHostReviewSubagent: deps.stopHostReviewSubagent,
    isApprovalInFlight: (sessionId) => approvalsInFlight.has(sessionId),
  });

  const resolveScope = async (sessionId: string, directoryHint?: string): Promise<string> => {
    if (deps.isDeleted(sessionId)) {
      throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
    }
    const live = deps.getSessionEntry(sessionId);
    if (live && !live.disposed) {
      return live.directory;
    }
    const normalizedHint = directoryHint !== undefined && directoryHint.trim().length > 0
      ? await deps.normalizeDirectory(directoryHint)
      : undefined;
    const resolved = await deps.resolveDirectory(sessionId, normalizedHint);
    if (!resolved) {
      throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
    }
    return resolved;
  };

  const getState: PlanModeRuntime['getState'] = async ({ sessionId, directory }) => {
    const resolvedDir = await resolveScope(sessionId, directory);
    const liveBranch = getLiveBranch(sessionId);
    const branch = liveBranch ?? await deps.readColdBranch(sessionId, resolvedDir);
    if (!branch) {
      throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${sessionId}`);
    }
    const planDirectory = await deps.getPlanDirectory(resolvedDir);
    return buildSessionPlanState({
      sessionId,
      directory: resolvedDir,
      planDirectory,
      branch,
      activeReview: reviews.activeReviewOf(sessionId),
      revision: revisions.get(sessionId) ?? 0,
    });
  };

  const setMode: PlanModeRuntime['setMode'] = ({ sessionId, directory, enabled }) => (
    withSessionLock(sessionId, async () => {
      const resolvedDir = await resolveScope(sessionId, directory);
      if (enabled) {
        if (!(await deps.isPluginEnabled())) {
          throw new PiHostError('INVALID_PARAMS', 'Plan mode plugin is disabled.');
        }
        if (await isDisallowedSession(sessionId)) {
          throw new PiHostError('INVALID_PARAMS', 'Plan mode is not available for /btw or hidden subagent sessions.');
        }
      }
      if (reviews.hasActiveReview(sessionId)) {
        throw new PiHostError('SESSION_BUSY', 'Stop the running plan review before changing Plan mode.');
      }
      if (approvalsInFlight.has(sessionId)) {
        throw new PiHostError('SESSION_BUSY', 'Plan approval is already in progress.');
      }
      const entry = await ensureLiveSession(sessionId, resolvedDir);
      const busy = getBusyReason(sessionId);
      if (busy !== null) {
        throw new PiHostError('SESSION_BUSY', busy);
      }

      const branch = entry.session.sessionManager.getBranch();
      const derived = derivePlanBranchState(branch);
      const planDirectory = await deps.getPlanDirectory(resolvedDir);

      if (enabled && derived.status === 'planning') {
        return buildSessionPlanState({
          sessionId,
          directory: resolvedDir,
          planDirectory,
          branch,
          activeReview: reviews.activeReviewOf(sessionId),
          revision: revisions.get(sessionId) ?? 0,
        });
      }
      if (!enabled && derived.status !== 'planning') {
        return buildSessionPlanState({
          sessionId,
          directory: resolvedDir,
          planDirectory,
          branch,
          activeReview: reviews.activeReviewOf(sessionId),
          revision: revisions.get(sessionId) ?? 0,
        });
      }

      const now = Date.now();
      if (enabled) {
        entry.session.sessionManager.appendCustomEntry(PLAN_MODE_ENTRY_TYPE, {
          status: 'planning',
          branchEntryId: null,
          planPath: null,
          planRevision: 0,
          updatedAt: now,
        });
      } else {
        entry.session.sessionManager.appendCustomEntry(PLAN_MODE_ENTRY_TYPE, {
          status: 'off',
          branchEntryId: derived.branchEntryId,
          planPath: null,
          planRevision: derived.planRevision,
          updatedAt: now,
        });
      }
      return buildAndPublish(
        sessionId,
        resolvedDir,
        entry.session.sessionManager.getBranch(),
        planDirectory,
        reviews.activeReviewOf(sessionId),
      );
    })
  );

  const startReview: PlanModeRuntime['startReview'] = async (input) => {
    const resolvedDir = await resolveScope(input.sessionId, input.directory);
    return reviews.startReview({
      sessionId: input.sessionId,
      directory: resolvedDir,
      expected: input.expected,
      expectedLeafId: input.expectedLeafId,
      model: input.model,
      thinking: input.thinking,
    });
  };

  const stopReview: PlanModeRuntime['stopReview'] = async (input) => {
    const resolvedDir = await resolveScope(input.sessionId, input.directory);
    return reviews.stopReview({
      sessionId: input.sessionId,
      directory: resolvedDir,
      reviewId: input.reviewId,
    });
  };

  const approvalDeps: PlanApprovalDependencies = {
    dataDir: deps.dataDir,
    getBranch: getLiveBranch,
    readTargetBranch: async (targetSessionId, targetDirectory) => {
      const live = getLiveBranch(targetSessionId);
      if (live) return live;
      return deps.readColdBranch(targetSessionId, targetDirectory);
    },
    appendApprovedEntry: (sessionId, record) => {
      const entry = deps.getSessionEntry(sessionId);
      if (!entry || entry.disposed) return false;
      entry.session.sessionManager.appendCustomEntry(PLAN_MODE_ENTRY_TYPE, {
        status: 'approved',
        branchEntryId: record.branchEntryId,
        planPath: record.planPath,
        planRevision: derivePlanBranchState(entry.session.sessionManager.getBranch()).planRevision,
        updatedAt: record.approvedAt,
        approvalId: record.approvalId,
        approvedAt: record.approvedAt,
        approvedPlanPath: record.planPath,
        approvedPlanHash: record.planHash,
        approvedPlanContent: record.approvedPlanContent,
        approvedSnapshotPath: record.approvedSnapshotPath,
        targetSessionId: record.targetSessionId,
        targetDirectory: record.targetDirectory,
      });
      return true;
    },
    appendExecutionMarker: (sessionId, approvalId) => {
      const entry = deps.getSessionEntry(sessionId);
      if (!entry || entry.disposed) return false;
      entry.session.sessionManager.appendCustomEntry(PLAN_EXECUTION_ENTRY_TYPE, { approvalId });
      return true;
    },
    isLive: (sessionId) => {
      const entry = deps.getSessionEntry(sessionId);
      return entry !== undefined && !entry.disposed;
    },
    ensureLive: async (sessionId, directory) => {
      await ensureLiveSession(sessionId, directory);
    },
    isDeleted: deps.isDeleted,
    isDisallowedSession,
    getBusyReason,
    hasActiveReview: reviews.hasActiveReview,
    getPlanDirectory: deps.getPlanDirectory,
    isPluginEnabled: deps.isPluginEnabled,
    getModelInfo,
    publishState: async (sessionId, directory) => {
      const branch = getLiveBranch(sessionId);
      if (!branch) return null;
      const planDirectory = await deps.getPlanDirectory(directory);
      const latest = getLiveBranch(sessionId) ?? branch;
      return buildAndPublish(sessionId, directory, latest, planDirectory, reviews.activeReviewOf(sessionId));
    },
    withSessionLock,
    authorizeExecutionTurn: (sessionId) => {
      executionTokens.add(sessionId);
      activeExecutionTurns.add(sessionId);
    },
    rollbackExecutionTurn: (sessionId) => {
      executionTokens.delete(sessionId);
      activeExecutionTurns.delete(sessionId);
    },
    startExecutionTurn: deps.startExecutionTurn,
    createCleanSession: deps.createCleanSession,
    discardSession: deps.discardSession,
    inspectPlanWorktree: deps.inspectPlanWorktree,
    createPlanWorktree: deps.createPlanWorktree,
    cleanupPlanWorktree: deps.cleanupPlanWorktree,
    isCheckoutBusy: deps.isCheckoutBusy,
    onInFlightChanged: (sessionId, active) => {
      if (active) approvalsInFlight.add(sessionId);
      else approvalsInFlight.delete(sessionId);
    },
  };
  if (deps.carryChangesBack !== undefined) approvalDeps.carryChangesBack = deps.carryChangesBack;

  const approve: PlanModeRuntime['approve'] = async (input) => {
    const resolvedDir = await resolveScope(input.sessionId, input.directory);
    return executePlanApproval(approvalDeps, {
      sessionId: input.sessionId,
      directory: resolvedDir,
      expected: input.expected,
      expectedLeafId: input.expectedLeafId,
      mode: input.mode,
      branchName: input.branchName,
      dirtyPolicy: input.dirtyPolicy,
    });
  };

  const isSessionInPlanMode = (sessionId: string): boolean => {
    if (activeExecutionTurns.has(sessionId)) return false;
    const branch = getLiveBranch(sessionId);
    if (!branch) return false;
    return derivePlanBranchState(branch).status === 'planning';
  };

  const extensionFor: PlanModeRuntime['extensionFor'] = (sessionId, directory) => createPlanModeExtension({
    sessionId,
    getDirectory: () => deps.getSessionEntry(sessionId)?.directory ?? directory,
    getPlanDirectory: () => deps.getPlanDirectory(deps.getSessionEntry(sessionId)?.directory ?? directory),
    isPluginEnabled: deps.isPluginEnabled,
    isToolAllowedToRestore: deps.isToolAllowedToRestore,
    consumePendingExecutionTurn: (sid) => {
      if (!executionTokens.has(sid)) return false;
      executionTokens.delete(sid);
      return true;
    },
    isExecutionTurnActive: (sid) => activeExecutionTurns.has(sid),
    onStateChanged: (sid, branch) => {
      if (derivePlanBranchState(branch).status !== 'planning') activeExecutionTurns.delete(sid);
      const currentDir = deps.getSessionEntry(sid)?.directory ?? directory;
      publishLiveStateSync(sid, currentDir, branch);
    },
    onAgentEnd: (sid, branch) => {
      activeExecutionTurns.delete(sid);
      const currentDir = deps.getSessionEntry(sid)?.directory ?? directory;
      publishLiveStateSync(sid, currentDir, branch);
    },
  });

  const assertCanInitializePlanSession: PlanModeRuntime['assertCanInitializePlanSession'] = async ({ lineage }) => {
    if (!(await deps.isPluginEnabled())) {
      throw new PiHostError('INVALID_PARAMS', 'Plan mode plugin is disabled.');
    }
    if (isRecordWithLineage(lineage) && isString(lineage.kind) && lineage.kind === 'subagent') {
      throw new PiHostError('INVALID_PARAMS', 'Hidden subagents cannot enable Plan mode.');
    }
  };

  const writeInitialPlanEntry: PlanModeRuntime['writeInitialPlanEntry'] = (manager) => {
    manager.appendCustomEntry(PLAN_MODE_ENTRY_TYPE, {
      status: 'planning',
      branchEntryId: null,
      planPath: null,
      planRevision: 0,
      updatedAt: Date.now(),
    });
  };

  const appendForkResetIfNeeded: PlanModeRuntime['appendForkResetIfNeeded'] = (manager) => {
    const derived = derivePlanBranchState(manager.getBranch());
    if (derived.status !== 'off' || derived.branchEntryId !== null || derived.suppressedTools.length > 0) {
      manager.appendCustomEntry(PLAN_FORK_RESET_ENTRY_TYPE, { reset: true });
    }
  };

  const onSessionDeleted = (sessionId: string): void => {
    reviews.onSessionDeleted(sessionId);
    const branch = getLiveBranch(sessionId);
    if (branch) {
      const derived = derivePlanBranchState(branch);
      if (derived.approvalId) removePlanSnapshot(deps.dataDir, derived.approvalId);
    }
    revisions.delete(sessionId);
    executionTokens.delete(sessionId);
    activeExecutionTurns.delete(sessionId);
    approvalsInFlight.delete(sessionId);
  };

  return {
    getState,
    setMode,
    startReview,
    stopReview,
    approve,
    extensionFor,
    isSessionInPlanMode,
    assertCanInitializePlanSession,
    writeInitialPlanEntry,
    appendForkResetIfNeeded,
    onSessionDeleted,
    dispose: () => reviews.dispose(),
  };
};
