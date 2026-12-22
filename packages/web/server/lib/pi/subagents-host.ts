import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import {
  createAgentSession,
  DefaultResourceLoader,
  SessionManager,
  type AgentSession,
  type ExtensionAPI,
  type InlineExtension,
} from '@earendil-works/pi-coding-agent';
import type { Model, ToolResultMessage, Usage } from '@earendil-works/pi-ai';
import type {
  AgentDefinitionsSnapshot,
  ResolvedDelegationConfig,
  SessionSummary,
  SubagentExecutionRef,
  SubagentContextMode,
  SubagentExecutionResult,
  SubagentProgress,
  SubagentStatus,
  SubagentStoppedBy,
  SubagentTargetWindow,
  SubagentWorktreeInfo,
  TranscriptMessage,
  WireSubagentSummary,
} from '@pialo/contracts';

import { settleAllWithin, type BoundedSettleResult } from './bounded-settle.js';
import {
  createSubagentControl,
  roleCatalogOf,
  roleSignature,
  type ExecutionWaitOutcome,
  type ForegroundOutcome,
  type SubagentRecord,
} from './subagent-control.js';
import { applySubagentSessionEvent, createSubagentActivity, markSubagentRunning, pushActivityStep } from './subagent-activity.js';
import { stripStructuredContentFromMessage } from './event-projection.js';
import { fitTargetWindow, projectSubagentTranscript, targetWindowOf } from './subagent-transcript.js';
import {
  prepareSubagentWorktree,
  settleSubagentWorktree,
  subagentWorktreeBranch,
  type SubagentWorktreePort,
} from './subagent-worktree.js';
import { createDelegationSlots } from './delegation-slots.js';
import { promoteSubagentExecution, type PromoteSubagentInput } from './subagent-promotion.js';
import { PiHostError } from './errors.js';
import { oversizedImageGuard } from './image-guard.js';
import { createWriteDiffExtension } from './extensions/write-diff.js';
import {
  createDelegationRoleInstructions,
  createDelegationToolCeiling,
  createDelegationTurnLimit,
  type RoleAnnouncement,
} from './extensions/delegation.js';
import { appendDelegationConfig, hiddenToolCeiling, readDelegationConfig, resumeDelegationConfig } from './delegation-config.js';
import { BUILTIN_AGENT_ROLES as BUILTIN_ROLES } from './agent-definitions.js';
import {
  captureSubagentFork,
  displaySubagentTranscriptOf,
  writeSubagentFork,
  type SubagentForkSnapshot,
} from './subagent-fork.js';
import { cloneForkVisualizations } from './session-fork-snapshot.js';
import type { ImageStore } from './image-store.js';
import type { ProjectTrustRuntime } from './project-trust.js';
import type { VisualizationForkPort } from '../visualize/store.js';
import type { SettingsManager } from '@earendil-works/pi-coding-agent';
import { applyPlanModeToDelegationConfig, assertPlanModeAllowsResume, assertPlanModeAllowsStart, emitHostReviewSettled, PLAN_REVIEW_MAX_TURNS, resolveHostReviewConfig, type HostReviewSettledOutcome, type StartHostReviewSubagentFn } from './plan-mode/subagent-policy.js';
import {
  PERSISTED_SUBAGENT_CUSTOM_TYPE,
  appendSubagentExecution,
  executionFailureOf,
  isSubagentPromoted,
  listSafeSubagentFiles,
  readPersistedSubagentRawReport,
  readPersistedSubagentSummary,
  type PersistedSubagentExecution,
} from './subagents-persisted.js';
import {
  registerSubagentTools,
  type ForegroundTicket,
  type ResumeSubagentInput,
  type SendSubagentInput,
  type StartSubagentInput,
  type SubagentParent,
  type SubagentRun,
} from './subagents-tools.js';
import { createSubagentResultReader } from './subagent-results.js';

export type {
  ResumeSubagentInput,
  SendSubagentInput,
  StartSubagentInput,
  SubagentParent,
  SubagentRun,
} from './subagents-tools.js';

const MAX_CONCURRENT = 4, SHUTDOWN_TIMEOUT_MS = 5_000;
const SAFE_ID = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,198}[A-Za-z0-9])?$/;

export interface SubagentsDependencies {
  dataDir: string;
  agentDir: string;
  trust: ProjectTrustRuntime;
  images: ImageStore;
  getParent: (sessionId: string) => SubagentParent | undefined;
  buildSettings: (
    cwd: string,
    projectTrusted: boolean,
    isPackageEnabled?: (declaration: import('@earendil-works/pi-coding-agent').PackageSource, scope: 'user' | 'project') => boolean,
  ) => SettingsManager;
  isPackageEnabled?: (declaration: import('@earendil-works/pi-coding-agent').PackageSource, scope: 'user' | 'project') => boolean;
  publishResources: (sessionId: string) => void;
  sendCompletion: (sessionId: string, execution: SubagentExecutionResult) => void;
  acknowledgeCompletion?: (sessionId: string, executionId: string) => void;
  resolveOwnerDirectory: (ownerSessionId: string, directory: string) => Promise<string | null>;
  attachSession: (sessionId: string, directory: string) => Promise<void>;
  findSession: (sessionId: string, directory: string) => Promise<SessionSummary | null>;
  isSessionRemoved: (sessionId: string) => boolean;
  isDeletionFrozen: (sessionId: string) => boolean;
  publishCreated: (summary: SessionSummary) => void;
  isDelegationEnabled?: () => boolean;
  isParentInPlanMode?: (sessionId: string) => boolean;
  loadDefinitions: (directory: string) => Promise<AgentDefinitionsSnapshot>;
  rootSessionId: (sessionId: string) => string;
  worktree?: SubagentWorktreePort | undefined;
  visualizations?: VisualizationForkPort | undefined;
}
export interface SubagentReadTargetInput {
  ownerSessionId: string;
  ownerDirectory: string;
  childSessionId: string;
  entryId: string;
}

export interface SubagentsRuntime {
  factories: (sessionId: string, directory: string) => InlineExtension[];
  registerTools: (pi: ExtensionAPI, sessionId: string, directory: string) => void;
  beginTurn: (sessionId: string, directory: string, initialUserMessage?: boolean) => Promise<RoleAnnouncement>;
  startSubagent: (input: StartSubagentInput) => Promise<SubagentExecutionRef>;
  startHostReviewSubagent: StartHostReviewSubagentFn;
  stopHostReviewSubagent: (sessionId: string, childSessionId: string, expectedExecutionId?: string) => boolean;
  resumeSubagent: (input: ResumeSubagentInput) => Promise<SubagentExecutionRef>;
  promoteSubagent: (input: PromoteSubagentInput) => Promise<SessionSummary>;
  result: (sessionId: string, childSessionId: string, executionId?: string) => Promise<SubagentExecutionResult | null>;
  confirmResultReads: (sessionId: string, session: AgentSession, results: readonly ToolResultMessage[]) => void;
  progress: (
    sessionId: string,
    childSessionId: string,
    executionId?: string,
    tailSteps?: number,
  ) => SubagentProgress | null;
  resolve: (sessionId: string, target: string) => Promise<WireSubagentSummary | null>;
  send: (input: SendSubagentInput) => Promise<SubagentRun>;
  historyReadable: (sessionId: string) => Promise<boolean>;
  expectForeground: (sessionId: string) => ForegroundTicket;
  holdForeground: (
    sessionId: string,
    childSessionId: string,
    executionId: string,
    ticket: ForegroundTicket,
  ) => Promise<ForegroundOutcome>;
  waitForExecution: (
    sessionId: string,
    childSessionId: string,
    executionId: string,
    ticket: ForegroundTicket,
    signal?: AbortSignal,
  ) => Promise<ExecutionWaitOutcome>;
  releaseForeground: (executionId: string, ticket: ForegroundTicket) => void;
  backgroundForeground: (sessionId: string) => void;
  userMessageStarted: (sessionId: string, hasPendingInput: boolean) => void;
  stopActive: () => Promise<void>;
  list: (sessionId: string) => WireSubagentSummary[];
  listAll: (sessionId: string) => Promise<WireSubagentSummary[]>;
  transcript: (sessionId: string, childSessionId: string) => Promise<{ summary: WireSubagentSummary; messages: TranscriptMessage[] } | null>;
  readTarget: (input: SubagentReadTargetInput) => Promise<SubagentTargetWindow | null>;
  stop: (
    sessionId: string,
    childSessionId: string,
    expectedExecutionId?: string,
    stoppedBy?: SubagentStoppedBy,
  ) => boolean;
  stopAll: (sessionId: string) => Promise<void>;
  shutdownAll: (timeoutMs?: number) => Promise<BoundedSettleResult>;
  remove: (sessionId: string) => Promise<void>;
}

function subagentRoot(dataDir: string, parentSessionId: string): string {
  return path.join(dataDir, 'subagents', parentSessionId);
}

const statsOf = (stats: { tokens: { total: number }; cost: number }): TurnStats => ({
  totalTokens: stats.tokens.total,
  cost: stats.cost,
});

interface TurnStats {
  totalTokens: number;
  cost: number;
}

function usageDelta(before: TurnStats, after: TurnStats): Usage {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: Math.max(0, after.totalTokens - before.totalTokens),
    cost: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      total: Math.max(0, after.cost - before.cost),
    },
  };
}

export function createSubagentsRuntime(dependencies: SubagentsDependencies): SubagentsRuntime {
  const sessions = new Map<string, Map<string, SubagentRecord>>();
  const slots = createDelegationSlots(MAX_CONCURRENT);
  const claims = new Set<string>();
  let shutdown: Promise<BoundedSettleResult> | undefined;
  let delegationGeneration = 0;
  const blocked = (sessionId?: string): boolean => shutdown !== undefined || dependencies.isDelegationEnabled?.() === false
    || (sessionId !== undefined && dependencies.isDeletionFrozen(sessionId));
  const turnDefinitions = new Map<string, AgentDefinitionsSnapshot>();
  const definitionsOf = async (sessionId: string, directory: string): Promise<AgentDefinitionsSnapshot> => (
    turnDefinitions.get(sessionId) ?? dependencies.loadDefinitions(directory)
  );
  const beginTurn = async (sessionId: string, directory: string, initialUserMessage = true): Promise<RoleAnnouncement> => {
    control.beginForegroundTurn(sessionId, initialUserMessage);
    const definitions = await dependencies.loadDefinitions(directory);
    turnDefinitions.set(sessionId, definitions);
    const signature = Object.fromEntries(definitions.definitions
      .filter((entry) => entry.effective)
      .map((entry) => [entry.name, roleSignature(entry)]));
    return { catalog: roleCatalogOf(definitions), signature };
  };

  const recordsOf = (sessionId: string): Map<string, SubagentRecord> => {
    const existing = sessions.get(sessionId);
    if (existing) return existing;
    const created = new Map<string, SubagentRecord>();
    sessions.set(sessionId, created);
    return created;
  };

  const control = createSubagentControl({
    recordsOf,
    root: (sessionId) => subagentRoot(dependencies.dataDir, sessionId),
    blocked,
    isParentInPlanMode: dependencies.isParentInPlanMode,
    resume: (input) => resumeRecord(input),
    publish: dependencies.publishResources,
    dataDir: dependencies.dataDir,
    agentDir: dependencies.agentDir,
  });
  const resultReader = createSubagentResultReader({
    recordsOf,
    root: (sessionId) => subagentRoot(dependencies.dataDir, sessionId),
    dataDir: dependencies.dataDir,
    agentDir: dependencies.agentDir,
    generation: () => delegationGeneration,
    sendCompletion: dependencies.sendCompletion,
    acknowledgeCompletion: dependencies.acknowledgeCompletion,
  });

  const settleExecution = (record: SubagentRecord, status: SubagentStatus, error?: string): void => {
    if (record.executionSettled) return;
    record.executionSettled = true;
    record.summary.status = status;
    if (error !== undefined) record.summary.error = error;
    record.summary.endedAt ??= Date.now();
    record.summary.toolUses = record.toolUses;
    const execution: PersistedSubagentExecution = {
      version: 1,
      executionId: record.executionId,
      phase: 'settled',
      status: status === 'interrupted' ? 'stopped' : status,
      startedAt: record.summary.startedAt,
      toolUses: record.toolUses,
    };
    if (record.summary.endedAt !== undefined) {
      execution.endedAt = record.summary.endedAt;
      execution.durationMs = Math.max(0, record.summary.endedAt - record.summary.startedAt);
    }
    if (record.summary.error !== undefined) execution.error = record.summary.error;
    if (record.stoppedBy !== undefined) execution.stoppedBy = record.stoppedBy;
    if (record.summary.name !== undefined) execution.name = record.summary.name;
    if (record.summary.contextMode !== undefined) execution.contextMode = record.summary.contextMode;
    if (record.summary.worktree !== undefined) execution.worktree = record.summary.worktree;
    appendSubagentExecution(record.manager, execution);
    record.manager.appendCustomEntry(PERSISTED_SUBAGENT_CUSTOM_TYPE, { ...record.summary });
    control.settleForeground(record.executionId);
  };

  const flushPendingMessages = async (record: SubagentRecord, session: AgentSession): Promise<void> => {
    if (record.pendingMessages.length === 0) return;
    const pending = record.pendingMessages.splice(0);
    for (const item of pending) {
      try {
        if (item.delivery === 'follow_up') await session.followUp(item.message);
        else await session.steer(item.message);
      } catch (cause) {
        pushActivityStep(record, `queued message not accepted: ${cause instanceof Error ? cause.message : String(cause)}`);
      }
    }
  };

  const appendCancellationNotice = (record: SubagentRecord): void => {
    try {
      const entryId = record.manager.appendMessage({
        role: 'user',
        content: 'This subagent execution was stopped before it started.',
        timestamp: Date.now(),
      });
      record.manager.appendContextEdit(entryId, null);
    } catch (cause) {
      console.warn('[pi] the stopped subagent execution could not be persisted:', cause);
    }
  };

  const run = async (parentSessionId: string, record: SubagentRecord): Promise<void> => {
    const executionStartIndex = record.manager.getBranch().length;
    const rootKey = dependencies.rootSessionId(parentSessionId);
    let release: () => void;
    try {
      release = await slots.acquire(rootKey, record.abort.signal);
    } catch {
      settleExecution(record, 'stopped');
      record.claimRelease?.();
      record.claimRelease = null;
      dependencies.publishResources(parentSessionId);
      emitHostReviewSettled(record.onHostSettled, record.executionId, record.childSessionId, record.summary.status, readPersistedSubagentRawReport(record.manager, record.executionId), record.summary.error);
      await resultReader.notifyCompletion(parentSessionId, record, blocked(parentSessionId));
      return;
    }
    let session: AgentSession | null = null;
    try {
      const parent = dependencies.getParent(parentSessionId);
      if (record.summary.status === 'stopped') {
        settleExecution(record, 'stopped');
        return;
      }
      if (!parent) {
        settleExecution(record, 'failed', 'The parent session is no longer live.');
        return;
      }
      record.summary.status = 'running';
      record.config = applyPlanModeToDelegationConfig(record.config, dependencies.isParentInPlanMode?.(parentSessionId) === true);
      markSubagentRunning(record.activity);
      dependencies.publishResources(parentSessionId);
      const settings = dependencies.buildSettings(
        record.directory,
        dependencies.trust.isPiResourceTrusted(record.directory),
        dependencies.isPackageEnabled,
      );
      const factories: InlineExtension[] = [
        oversizedImageGuard,
        createWriteDiffExtension(),
      ];
      if (record.config.maxTurns !== undefined) factories.push(createDelegationTurnLimit(record.config.maxTurns));
      factories.push(
        createDelegationToolCeiling(hiddenToolCeiling(record.config.toolCeiling), { activation: 'exact' }),
        createDelegationRoleInstructions(record.config.role.prompt, () => true),
      );
      const loader = new DefaultResourceLoader({
        cwd: record.directory,
        agentDir: dependencies.agentDir,
        settingsManager: settings,
        noExtensions: true,
        noSkills: true,
        extensionFactories: factories,
      });
      await loader.reload();
      if (record.abort.signal.aborted) return;
      const reference = record.config.model;
      const model: Model<string> | undefined = parent.runtime.getAvailableSnapshot()
        .find((candidate) => candidate.provider === reference.provider && candidate.id === reference.id);
      if (!model) {
        settleExecution(
          record,
          'failed',
          `The model ${reference.provider}/${reference.id} is no longer available. Choose another model.`,
        );
        return;
      }
      const created = await createAgentSession({
        cwd: record.directory,
        sessionManager: record.manager,
        settingsManager: settings,
        modelRuntime: parent.runtime,
        model,
        thinkingLevel: record.config.thinking,
        resourceLoader: loader,
      });
      session = created.session;
      if (record.abort.signal.aborted) return;
      record.child = session;
      const activeSession = session;
      const settle = new Promise<void>((resolve) => {
        record.waitForSettle = resolve;
      });
      const refreshEntries = () => {
        record.entries = session ? displaySubagentTranscriptOf(session.sessionManager) : [];
      };
      activeSession.subscribe((event) => {
        const outcome = applySubagentSessionEvent(record, event, {
          redactions: [dependencies.dataDir, dependencies.agentDir],
        });
        if (outcome.flushPending) void flushPendingMessages(record, activeSession);
        if (outcome.refreshEntries) refreshEntries();
        if (outcome.publish) dependencies.publishResources(parentSessionId);
        if (outcome.settled) {
          record.waitForSettle?.();
          record.waitForSettle = null;
        }
      });
      const baseline = statsOf(session.getSessionStats());
      try {
        record.prompted = true;
        await session.prompt(record.task);
        if (record.abort.signal.aborted) return;
        await settle;
        if (record.abort.signal.aborted) return;
        const failure = executionFailureOf(record.manager.getBranch(), executionStartIndex);
        if (failure !== null) {
          record.summary.status = 'failed';
          record.summary.error = failure;
          return;
        }
        const usage = usageDelta(baseline, statsOf(session.getSessionStats()));
        const alreadyAttributed = parent.session.sessionManager.getEntries()
          .some((entry) => entry.type === 'usage' && entry.kind === 'subagent' && entry.note === record.executionId);
        if (!alreadyAttributed) {
          parent.session.sessionManager.appendUsage('subagent', model.provider, model.id, usage, record.executionId);
        }
        record.summary.cost = usage.cost?.total ?? 0;
        record.summary.tokens = usage.totalTokens;
        record.summary.status = 'completed';
      } catch (cause) {
        if (!record.abort.signal.aborted) {
          record.summary.status = 'failed';
          record.summary.error = cause instanceof Error ? cause.message : String(cause);
        }
      }
    } catch (cause) {
      if (!record.abort.signal.aborted) {
        record.summary.status = 'failed';
        record.summary.error = cause instanceof Error ? cause.message : String(cause);
      }
    } finally {
      record.summary.endedAt ??= Date.now();
      record.child = null;
      if (record.worktree !== undefined && dependencies.worktree !== undefined) {
        try {
          record.worktree = await settleSubagentWorktree({
            port: dependencies.worktree,
            projectDirectory: record.parentDirectory,
            worktree: record.worktree,
            writerStopped: true,
          });
        } catch {
          record.worktree = { ...record.worktree, status: 'kept' };
        }
        record.summary.worktree = record.worktree;
      }
      settleExecution(record, record.summary.status);
      session?.dispose();
      release();
      record.claimRelease?.();
      record.claimRelease = null;
      dependencies.publishResources(parentSessionId);
      emitHostReviewSettled(record.onHostSettled, record.executionId, record.childSessionId, record.summary.status, readPersistedSubagentRawReport(record.manager, record.executionId), record.summary.error);
      await resultReader.notifyCompletion(parentSessionId, record, blocked(parentSessionId));
    }
  };

  interface ExecutionRecordInput {
    parentSessionId: string;
    childSessionId: string;
    executionId: string;
    task: string;
    description: string;
    background: boolean;
    directory: string;
    config: ResolvedDelegationConfig;
    manager: SessionManager;
    claimRelease: (() => void) | null;
    name?: string | undefined;
    contextMode?: SubagentContextMode | undefined;
    parentDirectory: string;
    worktree?: SubagentWorktreeInfo | undefined;
    isPlanReviewOrigin?: boolean | undefined;
    onHostSettled?: ((outcome: HostReviewSettledOutcome) => void) | undefined;
  }

  const createRecord = (input: ExecutionRecordInput): SubagentRecord => {
    const startedAt = Date.now();
    const summary: WireSubagentSummary = {
      childSessionId: input.childSessionId,
      executionId: input.executionId,
      role: input.config.role.name,
      model: input.config.model,
      thinking: input.config.thinking,
      description: input.description,
      status: 'queued',
      startedAt,
    };
    if (input.name !== undefined) summary.name = input.name;
    if (input.contextMode !== undefined) summary.contextMode = input.contextMode;
    if (input.worktree !== undefined) summary.worktree = input.worktree;
    const record: SubagentRecord = {
      summary,
      executionId: input.executionId,
      childSessionId: input.childSessionId,
      task: input.task,
      directory: input.directory,
      background: input.background,
      config: input.config,
      manager: input.manager,
      child: null,
      abort: new AbortController(),
      entries: [],
      waitForSettle: null,
      completed: null,
      delegationGeneration,
      executionSettled: false,
      claimRelease: input.claimRelease,
      prompted: false,
      toolUses: 0,
      stoppedBy: undefined,
      activeTools: new Map(),
      recentSteps: [],
      activity: createSubagentActivity(startedAt),
      pendingMessages: [],
      parentDirectory: input.parentDirectory,
      worktree: input.worktree,
      isPlanReviewOrigin: input.isPlanReviewOrigin,
      onHostSettled: input.onHostSettled,
    };
    input.manager.appendCustomEntry(PERSISTED_SUBAGENT_CUSTOM_TYPE, { ...summary });
    const started: PersistedSubagentExecution = {
      version: 1,
      executionId: input.executionId,
      phase: 'started',
      status: 'queued',
      startedAt,
    };
    if (input.name !== undefined) started.name = input.name;
    if (input.contextMode !== undefined) started.contextMode = input.contextMode;
    if (input.worktree !== undefined) started.worktree = input.worktree;
    appendSubagentExecution(input.manager, started);
    recordsOf(input.parentSessionId).set(input.childSessionId, record);
    record.completed = run(input.parentSessionId, record).catch((error) => {
      console.warn('[pi] subagent execution could not settle:', error);
    });
    return record;
  };

  const start = async (input: StartSubagentInput): Promise<SubagentRecord> => {
    const parentInPlanMode = dependencies.isParentInPlanMode?.(input.parentSessionId) === true;
    assertPlanModeAllowsStart({ parentInPlanMode, isolation: input.isolation });
    const effectiveConfig = applyPlanModeToDelegationConfig(input.config, parentInPlanMode);
    if (input.name !== undefined) {
      const running = [...recordsOf(input.parentSessionId).values()].some((record) =>
        record.summary.name === input.name
        && (record.summary.status === 'queued' || record.summary.status === 'running'));
      if (running) {
        throw new PiHostError('SESSION_CONFLICT', `A subagent named ${input.name} is still running.`);
      }
    }
    const contextMode = input.contextMode ?? 'fresh';
    let worktree: SubagentWorktreeInfo | undefined;
    if (input.isolation === 'worktree') {
      const port = dependencies.worktree;
      if (!port) throw new PiHostError('INVALID_PARAMS', 'Worktree isolation is unavailable.');
      const branch = subagentWorktreeBranch(input.parentSessionId, input.toolCallId ?? randomUUID());
      worktree = await prepareSubagentWorktree({ port, projectDirectory: input.directory, branch });
    }
    let fork: SubagentForkSnapshot | null = null;
    if (contextMode === 'fork') {
      const parent = dependencies.getParent(input.parentSessionId);
      if (!parent || input.toolCallId === undefined) {
        throw new PiHostError('SESSION_CONFLICT', 'This dispatch point is no longer available.');
      }
      fork = captureSubagentFork(parent.session.sessionManager, input.toolCallId);
      if (!fork) {
        throw new PiHostError('SESSION_CONFLICT', 'The dispatch point is no longer in the active parent branch.');
      }
    }
    const directory = worktree?.path ?? input.directory;
    const childSessionId = randomUUID();
    const manager = SessionManager.create(
      directory,
      subagentRoot(dependencies.dataDir, input.parentSessionId),
      { id: childSessionId },
    );
    if (fork) {
      const entryIdRemap = writeSubagentFork(manager, fork);
      if (dependencies.visualizations) {
        await cloneForkVisualizations(dependencies.visualizations, fork.parentSessionId, childSessionId, entryIdRemap);
      }
    }
    const description = input.description || input.task.slice(0, 80);
    manager.appendSessionInfo(description);
    appendDelegationConfig(manager, input.config);
    return createRecord({
      parentSessionId: input.parentSessionId,
      childSessionId,
      executionId: randomUUID(),
      task: input.task,
      description,
      background: input.background,
      directory,
      config: effectiveConfig,
      manager,
      claimRelease: null,
      name: input.name,
      contextMode,
      parentDirectory: input.directory,
      worktree,
    });
  };

  const startHostReviewSubagent: StartHostReviewSubagentFn = async (input) => {
    if (shutdown !== undefined || dependencies.isDeletionFrozen(input.parentSessionId) || dependencies.isSessionRemoved(input.parentSessionId)) throw new PiHostError('SESSION_BUSY', 'Session cannot start a plan review right now.');
    const parent = dependencies.getParent(input.parentSessionId);
    if (!parent?.session.model) throw new PiHostError('SESSION_NOT_FOUND', 'The parent session is not live.');
    const config = resolveHostReviewConfig({ models: parent.runtime.getAvailableSnapshot(), parentModel: { provider: parent.session.model.provider, id: parent.session.model.id }, parentThinking: parent.session.thinkingLevel, model: input.model, thinking: input.thinking, maxTurns: PLAN_REVIEW_MAX_TURNS });
    const childSessionId = randomUUID(), manager = SessionManager.create(input.directory, subagentRoot(dependencies.dataDir, input.parentSessionId), { id: childSessionId });
    manager.appendSessionInfo(input.description); appendDelegationConfig(manager, config);
    const record = createRecord({ parentSessionId: input.parentSessionId, childSessionId, executionId: randomUUID(), task: input.task, description: input.description, background: false, directory: input.directory, config, manager, claimRelease: null, contextMode: 'fresh', parentDirectory: input.directory, isPlanReviewOrigin: true, onHostSettled: input.onSettled });
    return { kind: 'subagent', childSessionId: record.childSessionId, executionId: record.executionId, status: record.summary.status };
  };

  const startSubagent = async (input: StartSubagentInput): Promise<SubagentExecutionRef> => {
    if (blocked(input.parentSessionId)) throw new PiHostError('INVALID_PARAMS', 'Subagent delegation is unavailable.');
    const record = await start(input);
    return {
      kind: 'subagent',
      childSessionId: record.childSessionId,
      executionId: record.executionId,
      status: record.summary.status,
    };
  };

  const resumeRecord = async (input: ResumeSubagentInput): Promise<SubagentRecord> => {
    if (blocked(input.parentSessionId)) throw new PiHostError('INVALID_PARAMS', 'Subagent delegation is unavailable.');
    if (!SAFE_ID.test(input.parentSessionId) || !SAFE_ID.test(input.childSessionId)) {
      throw new PiHostError('INVALID_PARAMS', 'Unknown subagent');
    }
    const task = input.task.trim();
    if (task.length === 0) throw new PiHostError('INVALID_PARAMS', 'A task is required.');
    const parent = dependencies.getParent(input.parentSessionId);
    if (!parent) throw new PiHostError('SESSION_NOT_FOUND', 'The parent session is no longer live.');
    const claimKey = `${input.parentSessionId}/${input.childSessionId}`;
    if (claims.has(claimKey)) {
      throw new PiHostError('SESSION_CONFLICT', 'This subagent is running, resuming or being converted.');
    }
    claims.add(claimKey);
    let handedOff = false;
    try {
      const live = recordsOf(input.parentSessionId).get(input.childSessionId);
      if (live && (!live.executionSettled || live.summary.status === 'running' || live.summary.status === 'queued')) {
        throw new PiHostError('SESSION_CONFLICT', 'This subagent is still running.');
      }
      let manager = live?.manager;
      if (!manager) {
        const files = await listSafeSubagentFiles(
          subagentRoot(dependencies.dataDir, input.parentSessionId),
          input.childSessionId,
        );
        manager = files[0]?.manager;
      }
      if (!manager) throw new PiHostError('SESSION_NOT_FOUND', 'Unknown subagent');
      const entries = manager.getEntries();
      if (isSubagentPromoted(entries)) {
        throw new PiHostError('SESSION_CONFLICT', 'This subagent was converted to a subsession and cannot run again.');
      }
      const saved = readDelegationConfig(manager.getBranch());
      if (!saved) {
        throw new PiHostError('SESSION_CONFLICT', 'This subagent has no saved role configuration, so it cannot be resumed safely.');
      }
      const config = resumeDelegationConfig({
        saved,
        models: parent.runtime.getAvailableSnapshot(),
        parentActiveTools: parent.session.getActiveToolNames(),
        model: input.model,
        thinking: input.thinking,
      });
      const previous = readPersistedSubagentSummary(manager, Date.now(), BUILTIN_ROLES);
      const parentInPlanMode = dependencies.isParentInPlanMode?.(input.parentSessionId) === true;
      assertPlanModeAllowsResume({ parentInPlanMode, worktree: previous.worktree, isPlanReviewOrigin: live?.isPlanReviewOrigin });
      const effectiveConfig = applyPlanModeToDelegationConfig(config, parentInPlanMode);
      const parentDirectory = parent.session.sessionManager.getCwd();
      let worktree = previous.worktree;
      if (worktree !== undefined && worktree.status !== 'cleaned') {
        const port = dependencies.worktree;
        if (!port) throw new PiHostError('INVALID_PARAMS', 'Worktree isolation is unavailable.');
        try {
          worktree = await prepareSubagentWorktree({
            port,
            projectDirectory: parentDirectory,
            branch: worktree.branch ?? '',
            existing: worktree,
          });
        } catch (cause) {
          throw new PiHostError('SESSION_CONFLICT', cause instanceof Error ? cause.message : String(cause));
        }
      }
      const record = createRecord({
        parentSessionId: input.parentSessionId,
        childSessionId: input.childSessionId,
        executionId: randomUUID(),
        task,
        description: input.description?.trim() || previous.description,
        background: input.background === true,
        directory: worktree !== undefined && worktree.status !== 'cleaned' ? worktree.path : parentDirectory,
        config: effectiveConfig,
        manager,
        claimRelease: () => claims.delete(claimKey),
        name: previous.name,
        contextMode: previous.contextMode ?? 'fresh',
        parentDirectory,
        worktree,
      });
      handedOff = true;
      return record;
    } finally {
      if (!handedOff) claims.delete(claimKey);
    }
  };

  const promoteSubagent = async (input: PromoteSubagentInput): Promise<SessionSummary> => {
    const promoteDependencies: Parameters<typeof promoteSubagentExecution>[1] = {
      unavailable: () => dependencies.isDelegationEnabled?.() === false,
      isFrozen: () => shutdown !== undefined || dependencies.isDeletionFrozen(input.ownerSessionId),
      claims,
      isRemoved: dependencies.isSessionRemoved,
      recordOf: (owner, child) => {
        const record = recordsOf(owner).get(child);
        if (!record) return undefined;
        const directory = record.worktree !== undefined && record.worktree.status !== 'kept'
          ? record.parentDirectory
          : record.directory;
        return {
          manager: record.manager,
          summary: record.summary,
          executionSettled: record.executionSettled,
          directory,
        };
      },
      root: (owner) => subagentRoot(dependencies.dataDir, owner),
      findSession: dependencies.findSession,
      attachSession: dependencies.attachSession,
      publishCreated: dependencies.publishCreated,
    };
    if (dependencies.visualizations !== undefined) promoteDependencies.visualizations = dependencies.visualizations;
    const summary = await promoteSubagentExecution(input, promoteDependencies);
    dependencies.publishResources(input.ownerSessionId);
    return summary;
  };

  const resumeSubagent = async (input: ResumeSubagentInput): Promise<SubagentExecutionRef> => {
    const record = await resumeRecord(input);
    return {
      kind: 'subagent',
      childSessionId: record.childSessionId,
      executionId: record.executionId,
      status: record.summary.status,
    };
  };

  const registerTools = (pi: ExtensionAPI, parentSessionId: string, directory: string): void => {
    if (blocked()) return;
    const registeredGeneration = delegationGeneration;
    registerSubagentTools(pi, parentSessionId, directory, {
      disabled: () => blocked(parentSessionId) || registeredGeneration !== delegationGeneration,
      getParent: dependencies.getParent,
      loadDefinitions: definitionsOf,
      start,
      resume: resumeRecord,
      ...resultReader.readTools(
        parentSessionId,
        () => dependencies.getParent(parentSessionId)?.session,
        registeredGeneration,
      ),
      resolve: control.resolveTarget,
      listAll,
      progress: control.progressOf,
      historyReadable: control.historyReadable,
      send: control.send,
      expectForeground: control.expectForeground,
      holdForeground: control.holdForeground,
      waitForExecution: control.waitForExecution,
      releaseForeground: control.releaseForeground,
      stop: (sessionId, childSessionId, executionId, stoppedBy = 'agent') => {
        const record = recordsOf(sessionId).get(childSessionId);
        if (!record || (stoppedBy === 'agent' && record.isPlanReviewOrigin)) return false;
        return stopRecord(record, stoppedBy, executionId);
      },
      publishResources: dependencies.publishResources,
    });
  };

  const factories = (parentSessionId: string, directory: string): InlineExtension[] => [
    {
      name: 'pialo-subagents',
      hidden: true,
      factory: (pi: ExtensionAPI): void => registerTools(pi, parentSessionId, directory),
    },
  ];

  const listAll = async (sessionId: string): Promise<WireSubagentSummary[]> => {
    const byId = new Map<string, WireSubagentSummary>();
    for (const record of recordsOf(sessionId).values()) {
      byId.set(record.summary.childSessionId, record.summary);
    }
    if (SAFE_ID.test(sessionId)) {
      const files = await listSafeSubagentFiles(subagentRoot(dependencies.dataDir, sessionId));
      for (const { manager, mtimeMs } of files) {
        const childId = manager.getSessionId();
        if (byId.has(childId)) continue;
        byId.set(childId, readPersistedSubagentSummary(manager, mtimeMs, BUILTIN_ROLES));
      }
    }
    return [...byId.values()].sort((left, right) => right.startedAt - left.startedAt);
  };

  const transcriptOf = async (sessionId: string, childSessionId: string) => {
    if (!SAFE_ID.test(sessionId) || !SAFE_ID.test(childSessionId)) return null;
    const record = recordsOf(sessionId).get(childSessionId);
    if (record) {
      return projectSubagentTranscript(dependencies.images, sessionId, record.summary, record.entries);
    }
    const files = await listSafeSubagentFiles(subagentRoot(dependencies.dataDir, sessionId), childSessionId);
    for (const { manager, mtimeMs } of files) {
      const summary = readPersistedSubagentSummary(manager, mtimeMs, BUILTIN_ROLES);
      return projectSubagentTranscript(dependencies.images, sessionId, summary, displaySubagentTranscriptOf(manager));
    }
    return null;
  };

  const persistedTarget = async (
    input: SubagentReadTargetInput,
  ): Promise<SubagentTargetWindow | null> => {
    const files = await listSafeSubagentFiles(subagentRoot(dependencies.dataDir, input.ownerSessionId), input.childSessionId);
    for (const { manager } of files) {
      const messages = displaySubagentTranscriptOf(manager);
      const window = targetWindowOf(messages, input.entryId);
      if (!window) continue;
      const sessionName = manager.getSessionName()?.trim();
      const projected = dependencies.images.project(window.messages, input.ownerSessionId);
      const result: SubagentTargetWindow = {
        ...window,
        messages: projected,
        targetEntryId: input.entryId,
      };
      if (sessionName) result.title = sessionName;
      return fitTargetWindow(result);
    }
    return null;
  };

  const readTarget = async (input: SubagentReadTargetInput): Promise<SubagentTargetWindow | null> => {
    if (!SAFE_ID.test(input.ownerSessionId) || !SAFE_ID.test(input.childSessionId)) return null;
    if (!(await dependencies.resolveOwnerDirectory(input.ownerSessionId, input.ownerDirectory))) return null;
    const record = recordsOf(input.ownerSessionId).get(input.childSessionId);
    if (record) {
      const window = targetWindowOf(record.entries, input.entryId);
      if (window) {
        const projected = dependencies.images.project(window.messages, input.ownerSessionId);
        const description = record.summary.description.trim();
        const result: SubagentTargetWindow = {
          ...window,
          messages: projected.map((message) => stripStructuredContentFromMessage(message)),
          targetEntryId: input.entryId,
          agentRole: record.config.role.name,
        };
        if (description) result.title = description;
        return fitTargetWindow(result);
      }
    }
    return persistedTarget(input);
  };

  const stopRecord = (
    record: SubagentRecord,
    stoppedBy: SubagentStoppedBy,
    expectedExecutionId?: string,
  ): boolean => {
    if (expectedExecutionId !== undefined && expectedExecutionId !== record.executionId) {
      throw new PiHostError('SESSION_CONFLICT', 'The execution is no longer the current one.');
    }
    if (record.executionSettled) return false;
    if (record.summary.status !== 'running' && record.summary.status !== 'queued') return false;
    record.stoppedBy ??= stoppedBy;
    record.summary.stoppedBy ??= stoppedBy;
    if (!record.prompted) appendCancellationNotice(record);
    record.pendingMessages.length = 0;
    record.abort.abort();
    record.summary.status = 'stopped';
    record.summary.endedAt ??= Date.now();
    void record.child?.abort().catch((error) => console.warn('[pi] subagent abort failed:', error));
    record.waitForSettle?.();
    record.waitForSettle = null;
    return true;
  };
  const stopAll = async (sessionId: string) => {
    const records = [...(sessions.get(sessionId)?.values() ?? [])];
    records.forEach((record) => stopRecord(record, 'system'));
    await settleAllWithin(records.map((record) => record.completed ?? Promise.resolve()), SHUTDOWN_TIMEOUT_MS);
    sessions.delete(sessionId);
    control.forgetForegroundTurn(sessionId);
    turnDefinitions.delete(sessionId);
  };
  const stopActive = async (): Promise<void> => {
    delegationGeneration += 1;
    const tasks: Promise<void>[] = [];
    for (const [parentId, records] of sessions) {
      const unfinished = [...records.values()].filter(({ summary }) => summary.status === 'running' || summary.status === 'queued');
      if (unfinished.length === 0) continue;
      unfinished.forEach((record) => stopRecord(record, 'system'));
      dependencies.publishResources(parentId);
      for (const record of unfinished) if (record.completed) tasks.push(record.completed);
    }
    await settleAllWithin(tasks, SHUTDOWN_TIMEOUT_MS);
  };

  return {
    factories,
    registerTools,
    beginTurn,
    startSubagent,
    startHostReviewSubagent,
    stopHostReviewSubagent: (sessionId, childSessionId, expectedExecutionId) => { const record = recordsOf(sessionId).get(childSessionId); if (!record?.isPlanReviewOrigin) return false; const stopped = stopRecord(record, 'user', expectedExecutionId); if (stopped) dependencies.publishResources(sessionId); return stopped; },
    resumeSubagent,
    promoteSubagent,
    result: resultReader.result,
    confirmResultReads: resultReader.confirm,
    progress: control.progressOf,
    resolve: control.resolveTarget,
    send: control.send,
    historyReadable: control.historyReadable,
    expectForeground: control.expectForeground,
    holdForeground: control.holdForeground,
    waitForExecution: control.waitForExecution,
    releaseForeground: control.releaseForeground,
    backgroundForeground: control.backgroundForeground,
    userMessageStarted: control.userMessageStarted,
    stopActive,
    list: (sessionId) => [...recordsOf(sessionId).values()].map((record) => record.summary),
    listAll,
    transcript: transcriptOf,
    readTarget,
    stop: (sessionId, childSessionId, expectedExecutionId, stoppedBy = 'system') => {
      const record = recordsOf(sessionId).get(childSessionId);
      if (!record) return false;
      const stopped = stopRecord(record, stoppedBy, expectedExecutionId);
      if (stopped) dependencies.publishResources(sessionId);
      return stopped;
    },
    stopAll,
    shutdownAll: (timeoutMs = SHUTDOWN_TIMEOUT_MS): Promise<BoundedSettleResult> => {
      if (shutdown) return shutdown;
      const records = [...sessions.values()].flatMap((sessionRecords) => [...sessionRecords.values()]);
      records.forEach((record) => stopRecord(record, 'system'));
      shutdown = settleAllWithin(
        records.map((record) => record.completed ?? Promise.resolve()),
        timeoutMs,
      ).then((outcome) => {
        sessions.clear();
        return outcome;
      });
      return shutdown;
    },
    remove: async (sessionId) => {
      const root = subagentRoot(dependencies.dataDir, sessionId);
      const childSessionIds = new Set(sessions.get(sessionId)?.keys() ?? []);
      for (const file of await listSafeSubagentFiles(root)) childSessionIds.add(file.manager.getSessionId());
      await stopAll(sessionId);
      if (!/^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,198}[A-Za-z0-9])?$/.test(sessionId)) return;
      try {
        fs.rmSync(root, { recursive: true, force: true });
      } finally {
        for (const childSessionId of childSessionIds) {
          await dependencies.visualizations?.removeSession(childSessionId)
            .catch((error: Error) => console.warn(`[pi] could not remove the visualizations of ${childSessionId}`, error));
        }
      }
    },
  };
}
