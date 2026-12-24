import fs from 'node:fs';

import type { AgentSession, SessionManager } from '@earendil-works/pi-coding-agent';
import type {
  AgentDefinitionsSnapshot,
  ResolvedDelegationConfig,
  SubagentProgress,
  SubagentExecutionResult,
  SubagentStoppedBy,
  TranscriptMessage,
  WireSubagentSummary,
} from '@pialo/contracts';

import { BUILTIN_AGENT_ROLES as BUILTIN_ROLES } from './agent-definitions.js';
import { PiHostError } from './errors.js';
import { assertPlanModeAllowsLiveSend, assertPlanModeAllowsResume, type HostReviewSettledOutcome } from './plan-mode/subagent-policy.js';
import { snapshotSubagentActivity, type SubagentActivityState } from './subagent-activity.js';
import { listSafeSubagentFiles, readPersistedSubagentSummary } from './subagents-persisted.js';
import type {
  ForegroundTicket,
  ResumeSubagentInput,
  SendSubagentInput,
  SubagentRun,
} from './subagents-tools.js';

const SAFE_ID = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,198}[A-Za-z0-9])?$/;
const PENDING_MESSAGE_LIMIT = 16;
const PROGRESS_STEP_LIMIT = 10;
const PROGRESS_STEP_MAX = 30;

export function applyLiveSubagentResult(result: SubagentExecutionResult, summary: WireSubagentSummary): void {
  if (summary.worktree !== undefined) result.worktree = summary.worktree;
  result.execution.status = summary.status;
  if (summary.endedAt !== undefined) result.execution.endedAt = summary.endedAt;
  if (summary.error !== undefined) result.execution.error = summary.error;
  if (summary.stoppedBy !== undefined) result.execution.stoppedBy = summary.stoppedBy;
  if (summary.toolUses !== undefined) result.execution.toolUses = summary.toolUses;
  if (result.execution.endedAt !== undefined) {
    result.execution.durationMs ??= Math.max(0, result.execution.endedAt - result.execution.startedAt);
  }
}

type ForegroundOutcome = 'settled' | 'backgrounded';

type ExecutionWaitOutcome = ForegroundOutcome | 'aborted';

interface ExecutionWaiter {
  sessionId: string;
  childSessionId: string;
  ticket: ForegroundTicket;
  finish: (outcome: ExecutionWaitOutcome) => void;
}

export interface SubagentRecord {
  summary: WireSubagentSummary;
  executionId: string;
  childSessionId: string;
  task: string;
  directory: string;
  background: boolean;
  config: ResolvedDelegationConfig;
  manager: SessionManager;
  child: AgentSession | null;
  abort: AbortController;
  entries: TranscriptMessage[];
  waitForSettle: (() => void) | null;
  completed: Promise<void> | null;
  delegationGeneration: number;
  executionSettled: boolean;
  claimRelease: (() => void) | null;
  prompted: boolean;
  toolUses: number;
  stoppedBy: SubagentStoppedBy | undefined;
  activeTools: Map<string, { name: string; preview: string; startedAt: number }>;
  recentSteps: string[];
  activity: SubagentActivityState;
  pendingMessages: { delivery: 'steer' | 'follow_up'; message: string }[];
  parentDirectory: string;
  worktree?: import('@pialo/contracts').SubagentWorktreeInfo | undefined;
  isPlanReviewOrigin?: boolean | undefined;
  onHostSettled?: ((outcome: HostReviewSettledOutcome) => void) | undefined;
}

export interface SubagentControlDependencies {
  recordsOf: (sessionId: string) => Map<string, SubagentRecord>;
  root: (sessionId: string) => string;
  blocked: (sessionId?: string) => boolean;
  isParentInPlanMode?: ((sessionId: string) => boolean) | undefined;
  resume: (input: ResumeSubagentInput) => Promise<SubagentRecord>;
  publish: (sessionId: string) => void;
  dataDir: string;
  agentDir: string;
}

function roleToolSummary(role: AgentDefinitionsSnapshot['definitions'][number]): string {
  const tools = role.tools?.slice().sort();
  return tools && tools.length > 0 ? `tools: ${tools.join(', ')}` : 'tools: inherited from this session';
}

export function roleCatalogOf(snapshot: AgentDefinitionsSnapshot): string {
  const roles = snapshot.definitions
    .filter((entry) => entry.effective)
    .slice()
    .sort((left, right) => left.name.localeCompare(right.name));
  return `Roles:\n${roles
    .map((role) => `- ${role.name}: ${role.description || role.name} (${roleToolSummary(role)})`)
    .join('\n')}`;
}

export function roleSignature(role: AgentDefinitionsSnapshot['definitions'][number]): string {
  return JSON.stringify([
    role.description,
    role.tools?.slice().sort() ?? null,
    role.model ?? null,
    role.thinking ?? null,
    role.maxTurns ?? null,
  ]);
}

export function roleChangeBlock(previous: Readonly<Record<string, string>>, current: Readonly<Record<string, string>>): string {
  const added = Object.keys(current).filter((name) => !Object.hasOwn(previous, name));
  const removed = Object.keys(previous).filter((name) => !Object.hasOwn(current, name));
  const changed = Object.keys(current).filter((name) => Object.hasOwn(previous, name) && previous[name] !== current[name]);
  if (added.length === 0 && removed.length === 0 && changed.length === 0) return '';
  const lines = ['Role changes since the last turn:'];
  if (added.length > 0) lines.push(`- added: ${added.join(', ')}`);
  if (removed.length > 0) lines.push(`- removed: ${removed.join(', ')}`);
  if (changed.length > 0) lines.push(`- changed: ${changed.join(', ')}`);
  lines.push('This is environment context. Do not repeat it unless the user asks.');
  return lines.join('\n');
}

export function createSubagentControl(dependencies: SubagentControlDependencies) {
  const foregroundWaiters = new Map<string, Set<ExecutionWaiter>>();
  const foregroundTickets = new Map<string, Set<ForegroundTicket>>();
  const pendingSteering = new Set<string>();
  const clearPendingSteering = (sessionId: string): void => {
    pendingSteering.delete(sessionId);
  };
  const initialMessagePending = new Set<string>();
  const forgetForegroundTurn = (sessionId: string): void => {
    clearPendingSteering(sessionId);
    initialMessagePending.delete(sessionId);
  };
  const beginForegroundTurn = (sessionId: string, initialUserMessage = true): void => {
    forgetForegroundTurn(sessionId);
    if (initialUserMessage) initialMessagePending.add(sessionId);
  };
  const userMessageStarted = (sessionId: string, hasPendingSteering = false): void => {
    if (!initialMessagePending.delete(sessionId) && !hasPendingSteering) clearPendingSteering(sessionId);
  };

  const expectForeground = (sessionId: string): ForegroundTicket => {
    const ticket: ForegroundTicket = { released: pendingSteering.has(sessionId), sessionId };
    const tickets = foregroundTickets.get(sessionId) ?? new Set<ForegroundTicket>();
    tickets.add(ticket);
    foregroundTickets.set(sessionId, tickets);
    return ticket;
  };

  const addWaiter = (
    sessionId: string,
    childSessionId: string,
    executionId: string,
    ticket: ForegroundTicket,
    resolve: (outcome: ExecutionWaitOutcome) => void,
    signal?: AbortSignal,
  ): void => {
    const waiter: ExecutionWaiter = {
      sessionId,
      childSessionId,
      ticket,
      finish: (outcome) => {
        const waiters = foregroundWaiters.get(executionId);
        if (waiters) {
          waiters.delete(waiter);
          if (waiters.size === 0) foregroundWaiters.delete(executionId);
        }
        if (signal !== undefined && onAbort !== undefined) signal.removeEventListener('abort', onAbort);
        resolve(outcome);
      },
    };
    const onAbort = signal === undefined ? undefined : (): void => waiter.finish('aborted');
    if (signal !== undefined && onAbort !== undefined) signal.addEventListener('abort', onAbort, { once: true });
    const waiters = foregroundWaiters.get(executionId) ?? new Set<ExecutionWaiter>();
    waiters.add(waiter);
    foregroundWaiters.set(executionId, waiters);
  };

  const holdForeground = (
    sessionId: string,
    childSessionId: string,
    executionId: string,
    ticket: ForegroundTicket,
  ): Promise<ForegroundOutcome> => {
    const record = dependencies.recordsOf(sessionId).get(childSessionId);
    if (!record || record.executionSettled || record.executionId !== executionId) {
      return Promise.resolve('settled');
    }
    if (ticket.released || record.background) {
      record.background = true;
      return Promise.resolve('backgrounded');
    }
    return new Promise((resolve) => {
      addWaiter(sessionId, childSessionId, executionId, ticket, (outcome) => {
        resolve(outcome === 'aborted' ? 'backgrounded' : outcome);
      });
    });
  };

  const waitForExecution = (
    sessionId: string,
    childSessionId: string,
    executionId: string,
    ticket: ForegroundTicket,
    signal?: AbortSignal,
  ): Promise<ExecutionWaitOutcome> => {
    const record = dependencies.recordsOf(sessionId).get(childSessionId);
    if (!record || record.executionSettled || record.executionId !== executionId) {
      return Promise.resolve('settled');
    }
    if (ticket.released) return Promise.resolve('backgrounded');
    if (signal?.aborted) return Promise.resolve('aborted');
    return new Promise((resolve) => {
      addWaiter(sessionId, childSessionId, executionId, ticket, resolve, signal);
    });
  };

  const releaseForeground = (executionId: string, ticket: ForegroundTicket): void => {
    if (executionId.length > 0) {
      for (const waiter of [...(foregroundWaiters.get(executionId) ?? [])]) {
        if (waiter.ticket !== ticket) continue;
        waiter.finish('backgrounded');
      }
    }
    const tickets = foregroundTickets.get(ticket.sessionId);
    tickets?.delete(ticket);
    if (tickets && tickets.size === 0) foregroundTickets.delete(ticket.sessionId);
  };

  const settleForeground = (executionId: string): void => {
    for (const waiter of [...(foregroundWaiters.get(executionId) ?? [])]) waiter.finish('settled');
  };

  const backgroundForeground = (sessionId: string): void => {
    pendingSteering.add(sessionId);
    for (const ticket of foregroundTickets.get(sessionId) ?? []) ticket.released = true;
    let affected = false;
    for (const record of dependencies.recordsOf(sessionId).values()) {
      if (record.executionSettled) continue;
      if (record.summary.status !== 'queued' && record.summary.status !== 'running') continue;
      record.background = true;
      affected = true;
    }
    for (const [executionId, waiters] of foregroundWaiters) {
      for (const waiter of [...waiters]) {
        if (waiter.sessionId !== sessionId) continue;
        const record = dependencies.recordsOf(sessionId).get(waiter.childSessionId);
        if (!record || record.executionSettled || record.executionId !== executionId) {
          waiter.finish('settled');
          continue;
        }
        record.background = true;
        waiter.finish('backgrounded');
      }
    }
    if (affected) dependencies.publish(sessionId);
  };

  const progressOf = (
    sessionId: string,
    childSessionId: string,
    executionId?: string,
    tailSteps = PROGRESS_STEP_LIMIT,
  ): SubagentProgress | null => {
    const record = dependencies.recordsOf(sessionId).get(childSessionId);
    if (!record) return null;
    if (executionId !== undefined && executionId !== record.executionId) return null;
    const now = Date.now();
    const elapsedMs = Math.max(0, (record.summary.endedAt ?? now) - record.summary.startedAt);
    const limit = Math.max(1, Math.min(PROGRESS_STEP_MAX, Math.trunc(tailSteps)));
    return {
      summary: record.summary,
      elapsedMs,
      toolUses: record.toolUses,
      activeTools: [...record.activeTools.values()].map((tool) => ({
        name: tool.name,
        preview: tool.preview,
        elapsedMs: Math.max(0, now - tool.startedAt),
      })),
      recentSteps: record.recentSteps.slice(-limit),
      activity: snapshotSubagentActivity(record.activity, now),
      steps: record.activity.steps.slice(-limit),
    };
  };

  const resolveTarget = async (sessionId: string, target: string): Promise<WireSubagentSummary | null> => {
    const trimmed = target.trim();
    if (trimmed.length === 0) return null;
    const live = dependencies.recordsOf(sessionId).get(trimmed);
    if (live) return live.summary;
    if (SAFE_ID.test(sessionId) && SAFE_ID.test(trimmed)) {
      const files = await listSafeSubagentFiles(dependencies.root(sessionId), trimmed);
      const file = files[0];
      if (file) return readPersistedSubagentSummary(file.manager, file.mtimeMs, BUILTIN_ROLES);
    }
    const all = [...dependencies.recordsOf(sessionId).values()].map((record) => record.summary);
    if (SAFE_ID.test(sessionId)) {
      const files = await listSafeSubagentFiles(dependencies.root(sessionId));
      for (const { manager, mtimeMs } of files) {
        const childId = manager.getSessionId();
        if (all.some((item) => item.childSessionId === childId)) continue;
        all.push(readPersistedSubagentSummary(manager, mtimeMs, BUILTIN_ROLES));
      }
    }
    const named = all
      .filter((item) => item.name === trimmed)
      .sort((left, right) => right.startedAt - left.startedAt);
    return named[0] ?? null;
  };

  const historyReadable = async (sessionId: string): Promise<boolean> => {
    if (!SAFE_ID.test(sessionId)) return false;
    try {
      const root = await fs.promises.realpath(dependencies.root(sessionId));
      await fs.promises.readdir(root);
      return true;
    } catch (cause) {
      // SAFETY: fs.realpath and readdir report a missing directory with an errno code.
      return (cause as NodeJS.ErrnoException).code === 'ENOENT';
    }
  };

  const deliver = async (
    record: SubagentRecord,
    message: string,
    delivery: 'steer' | 'follow_up' | undefined,
  ): Promise<SubagentRun> => {
    const mode = delivery ?? 'steer';
    const run: SubagentRun = {
      childSessionId: record.childSessionId,
      executionId: record.executionId,
      summary: record.summary,
      entries: record.entries,
      completed: record.completed,
    };
    if (!record.child) {
      if (record.pendingMessages.length >= PENDING_MESSAGE_LIMIT) {
        throw new PiHostError('INVALID_PARAMS', `This subagent already has ${PENDING_MESSAGE_LIMIT} queued messages.`);
      }
      record.pendingMessages.push({ delivery: mode, message });
      return { ...run, delivery: 'queued' };
    }
    const executionId = record.executionId;
    const disposition = mode === 'follow_up'
      ? await record.child.followUp(message)
      : await record.child.steer(message);
    if (record.executionId !== executionId || record.executionSettled) {
      throw new PiHostError('SESSION_CONFLICT', 'The subagent execution changed before the message was accepted.');
    }
    if (disposition !== 'queued') {
      throw new PiHostError('INVALID_PARAMS', 'The subagent did not accept this message.');
    }
    return { ...run, delivery: mode === 'follow_up' ? 'queued' : 'active' };
  };

  const send = async (input: SendSubagentInput): Promise<SubagentRun> => {
    if (dependencies.blocked(input.parentSessionId)) {
      throw new PiHostError('INVALID_PARAMS', 'Subagent delegation is unavailable.');
    }
    const message = input.message.trim();
    if (message.length === 0) throw new PiHostError('INVALID_PARAMS', 'A message is required.');
    const target = await resolveTarget(input.parentSessionId, input.target);
    if (!target) throw new PiHostError('SESSION_NOT_FOUND', 'Unknown subagent');
    const live = dependencies.recordsOf(input.parentSessionId).get(target.childSessionId);
    if (live && (live.summary.status === 'queued' || live.summary.status === 'running')) {
      assertPlanModeAllowsLiveSend({
        parentInPlanMode: dependencies.isParentInPlanMode?.(input.parentSessionId) === true,
        toolCeiling: live.config.toolCeiling,
        isPlanReviewOrigin: live.isPlanReviewOrigin,
      });
      if (input.model !== undefined || input.thinking !== undefined || input.background === false) {
        throw new PiHostError('INVALID_PARAMS', 'A running subagent keeps its model and cannot be awaited.');
      }
      return deliver(live, message, input.delivery);
    }
    if (live?.isPlanReviewOrigin) {
      assertPlanModeAllowsResume({
        parentInPlanMode: dependencies.isParentInPlanMode?.(input.parentSessionId) === true,
        isPlanReviewOrigin: true,
      });
    }
    const record = await dependencies.resume({
      parentSessionId: input.parentSessionId,
      childSessionId: target.childSessionId,
      task: message,
      model: input.model,
      thinking: input.thinking,
      background: input.background !== false,
    });
    const resumed: SubagentRun = {
      childSessionId: record.childSessionId,
      executionId: record.executionId,
      summary: record.summary,
      entries: record.entries,
      completed: record.completed,
    };
    return record.background ? { ...resumed, delivery: 'resumed_background' } : resumed;
  };

  return {
    beginForegroundTurn,
    forgetForegroundTurn,
    clearPendingSteering,
    userMessageStarted,
    expectForeground,
    holdForeground,
    waitForExecution,
    releaseForeground,
    settleForeground,
    backgroundForeground,
    progressOf,
    resolveTarget,
    historyReadable,
    send,
  };
}
