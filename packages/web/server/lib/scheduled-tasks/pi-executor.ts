import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

import type { ModelRef, ThinkingLevel } from '@pialo/contracts';
import { z } from 'zod';

import type {
  ScheduledTask,
  ScheduledTaskState,
  ScheduledTaskStatePatch,
  ScheduledTaskStore,
} from '../projects/contracts.js';
import type { createChatsScope } from './chats-scope.js';
import type { ScheduledWorktreeBridge } from './worktree-bridge.js';
import { discoverLoops, type DiscoveredLoop } from './loops.js';
import { directoryReachability } from '../directory-reachability/index.js';
import { readProcessInstance } from './process-instance.js';
import { computeNextRunAt } from './schedule-clock.js';
import { errorMessageOf } from '../pi/errors.js';
import type { PiSessionManager } from '../pi/session-manager.js';
import type { ScheduledPrompt } from '../pi/session-queue.js';

const PREALLOCATED_SESSION = /^ses_sched_[A-Za-z0-9]{8,64}$/;
const thinkingLevelSchema = z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
const DEFAULT_RUN_TIMEOUT_MS = 30 * 60_000;
const DEFAULT_POLL_MS = 1_000;

type SessionState = { execution: 'idle' | 'running' };
const localClaims = new Map<string, string>();

export interface ScheduledTaskSessionHost {
  stateStore: {
    get: (sessionId: string) => { state: SessionState } | undefined;
  };
  sessionManager: {
    create: (input: {
      id?: string;
      directory: string;
      projectId?: string;
      model?: ModelRef;
      thinkingLevel?: ThinkingLevel;
    }) => Promise<{ sessionId: string }>;
    rename: (input: { directory: string; sessionId: string; title: string }) => Promise<{ title: string }>;
    startScheduledPrompt: PiSessionManager['startScheduledPrompt'];
    setModel: PiSessionManager['setModel'];
    setThinkingLevel: PiSessionManager['setThinkingLevel'];
    ensureAttached: (sessionId: string, directory: string) => Promise<void>;
    stateList: (input: { directory?: string }) => Array<{ directory: string; state: SessionState }>;
    disposeDirectoryTree: (directory: string, options?: import('../pi/session-lifecycle.js').DisposeDirectoryOptions) => Promise<{ disposed: number }>;
  };
}

export interface ScheduledTaskRunDefaults {
  providerID: string | null;
  modelID: string | null;
  variant: string | null;
}

export interface ScheduledTaskExecutorDependencies {
  projectConfigRuntime: Pick<
    ScheduledTaskStore,
    | 'listScheduledTasks'
    | 'updateScheduledTaskStateIf'
    | 'saveScheduledWorktreeCleanup'
    | 'finishScheduledWorktreeCleanup'
    | 'listScheduledWorktreeCleanups'
    | 'reconcileLoopTasks'
  >;
  getHost: () => { generationId: number; host: ScheduledTaskSessionHost } | null;
  listProjectIDs: () => Promise<string[]>;
  readProjectPath: (projectID: string) => Promise<string | null>;
  validateTarget: (projectID: string, sessionId: string) => Promise<{ directory: string }>;
  resolveSessionDefaults: (projectID: string) => Promise<ScheduledTaskRunDefaults>;
  chatsScope?: ReturnType<typeof createChatsScope> | null;
  worktreeBridge: Pick<ScheduledWorktreeBridge, 'create' | 'remove' | 'isGitRepository'>;
  publish: (event: {
    projectId: string;
    taskId: string;
    ranAt: number;
    status: 'running' | 'sent' | 'success' | 'error';
    sessionId?: string;
  }) => void;
  logger?: Pick<Console, 'warn'>;
  now?: () => number;
  runTimeoutMs?: number;
  pollMs?: number;
}

export interface ScheduledTaskDispatchInput {
  projectID: string;
  taskID: string;
  expectedDueAt?: number;
  signal?: AbortSignal;
}

export interface ScheduledTaskDispatchResult {
  ok: boolean;
  skipped?: boolean;
  running?: boolean;
  queued?: boolean;
  status: 'sent' | 'error';
  task?: ScheduledTask | null;
  sessionID?: string;
  directory?: string;
  error?: string;
  statusCode?: number;
  reason?: string;
}

const directoryIdentityOf = async (directory: string): Promise<string | null> => {
  const stats = await fs.lstat(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!stats) return null;
  if (!stats.isDirectory()) throw new Error('Worktree is no longer a directory');
  return `${stats.dev}:${stats.ino}:${stats.birthtimeMs}`;
};

const thinkingLevelOf = (value: string | null | undefined): ThinkingLevel | undefined => {
  const parsed = thinkingLevelSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
};

export const createScheduledTaskExecutor = (dependencies: ScheduledTaskExecutorDependencies) => {
  const {
    projectConfigRuntime,
    getHost,
    listProjectIDs,
    readProjectPath,
    validateTarget,
    resolveSessionDefaults,
    chatsScope = null,
    worktreeBridge,
    publish,
    logger = console,
  } = dependencies;
  const now = dependencies.now ?? Date.now;
  const runTimeoutMs = dependencies.runTimeoutMs ?? DEFAULT_RUN_TIMEOUT_MS;
  const pollMs = dependencies.pollMs ?? DEFAULT_POLL_MS;
  const activeTargets = new Set<string>();
  const executorId = randomUUID();
  let cleanupController = new AbortController();

  const publicProjectID = (projectID: string) => chatsScope?.toPublicID(projectID) ?? projectID;

  const publishRun = (
    projectID: string,
    taskID: string,
    ranAt: number,
    status: 'running' | 'sent' | 'success' | 'error',
    sessionId?: string,
  ) => {
    const event: Parameters<ScheduledTaskExecutorDependencies['publish']>[0] = {
      projectId: publicProjectID(projectID),
      taskId: taskID,
      ranAt,
      status,
    };
    if (sessionId) event.sessionId = sessionId;
    publish(event);
  };

  const cleanupWorktree = (projectID: string, sessionId: string, generationId: number, canClaim?: () => boolean) => (
    projectConfigRuntime.finishScheduledWorktreeCleanup(projectID, sessionId, async (record, resumingRemoval) => {
      const current = getHost();
      if (!current || current.generationId !== generationId) throw new Error('Pi host changed during cleanup');
      const assertIdentity = async () => {
        const identity = await directoryIdentityOf(record.worktreeDirectory);
        if (identity !== null && identity !== record.directoryIdentity) throw new Error('Worktree directory identity changed before cleanup');
        return identity !== null;
      };
      if (!await assertIdentity()) {
        if (resumingRemoval && record.branch) throw new Error('Cannot verify the scheduled branch after worktree removal');
        return;
      }
      await current.host.sessionManager.disposeDirectoryTree(record.worktreeDirectory, {
        timeoutMs: 4_000,
        afterDispose: async () => {
          if (current.host.sessionManager.stateList({ directory: record.worktreeDirectory })
            .some((entry) => entry.state.execution === 'running')) throw new Error('Worktree still has running sessions');
          if (!await assertIdentity()) return;
          if (getHost()?.generationId !== generationId) throw new Error('Pi host changed during cleanup');
          await worktreeBridge.remove({ projectDirectory: record.projectDirectory, worktreeDirectory: record.worktreeDirectory, branch: record.branch });
        },
      });
    }, { signal: cleanupController.signal, canClaim: canClaim ?? (() => true) })
  );

  const settle = async ({
    projectID,
    task,
    sessionId,
    ranAt,
    status,
    error,
    cleanup,
    claim,
  }: {
    projectID: string;
    task: ScheduledTask;
    sessionId: string;
    ranAt: number;
    status: 'success' | 'error' | 'cancelled';
    error?: string;
    cleanup: boolean;
    claim: NonNullable<ScheduledTaskState['runClaim']>;
  }) => {
    const finishedAt = now();
    const { updated } = await projectConfigRuntime.updateScheduledTaskStateIf(
      projectID,
      task.id,
      (current) => current.state.runClaim?.id === claim.id && current.state.lastStatus === 'running',
      (current) => ({
        lastStatus: status,
        lastDurationMs: Math.max(0, finishedAt - ranAt),
        lastError: error,
        nextRunAt: current.enabled && current.state.nextRunAt !== undefined && current.state.nextRunAt <= finishedAt
          ? computeNextRunAt(current.schedule, finishedAt) ?? undefined
          : current.state.nextRunAt,
        runClaim: undefined,
      }),
    );
    if (updated) publishRun(projectID, task.id, finishedAt, status === 'success' ? 'success' : 'error', sessionId);
    if (cleanup) await cleanupWorktree(projectID, sessionId, claim.generationId).catch((cause) => {
      logger.warn?.(`[ScheduledTasks] worktree cleanup failed for ${task.id}: ${errorMessageOf(cause)}`);
    });
  };

  const watchRun = async (context: Omit<Parameters<typeof settle>[0], 'status' | 'error'>, start: () => Promise<ScheduledPrompt | null>, initial: ScheduledPrompt | null, signal: AbortSignal) => {
    let run = initial;
    const done = new AbortController();
    const deadline = AbortSignal.any([signal, done.signal]);
    try {
      while (!run) {
        await delay(pollMs, undefined, { signal, ref: false });
        run = await start();
      }
      const completion = await Promise.race([
        run.completion,
        delay(runTimeoutMs, null, { signal: deadline, ref: false }),
      ]);
      if (getHost()?.generationId !== context.claim.generationId) return;
      if (completion?.outcome === 'succeeded') {
        await settle({ ...context, status: 'success' });
      } else {
        if (!completion) void run.cancelIfOwned().catch((error) => logger.warn?.(errorMessageOf(error)));
        const error = completion?.outcome === 'failed' ? completion.failure : 'Scheduled turn did not finish independently';
        await settle({ ...context, status: completion?.outcome === 'cancelled' ? 'cancelled' : 'error', error });
      }
    } catch (cause) {
      if (getHost()?.generationId !== context.claim.generationId) return;
      if (run) void run.cancelIfOwned().catch((error) => logger.warn?.(errorMessageOf(error)));
      await settle({ ...context, status: 'error', error: signal.aborted
        ? run ? 'Scheduled run was interrupted or timed out' : 'Scheduled prompt expired before starting'
        : errorMessageOf(cause) });
    } finally {
      done.abort();
    }
  };

  const modelFor = async (projectID: string, task: ScheduledTask) => {
    const useDefaults = task.execution.useDefaults === true || !task.execution.providerID || !task.execution.modelID;
    const defaults = useDefaults ? await resolveSessionDefaults(projectID) : null;
    const providerID = useDefaults ? defaults?.providerID ?? null : task.execution.providerID ?? null;
    const modelID = useDefaults ? defaults?.modelID ?? null : task.execution.modelID ?? null;
    const variant = useDefaults ? defaults?.variant ?? null : task.execution.variant ?? null;
    return {
      model: providerID && modelID ? { provider: providerID, id: modelID } satisfies ModelRef : undefined,
      thinkingLevel: thinkingLevelOf(variant),
    };
  };

  const createSession = async ({
    projectID,
    directory,
    sessionId,
    task,
    host,
    assertCurrent,
  }: {
    projectID: string;
    directory: string;
    sessionId: string;
    task: ScheduledTask;
    host: ScheduledTaskSessionHost;
    assertCurrent: () => void;
  }) => {
    const resolved = await modelFor(projectID, task);
    assertCurrent();
    const createInput: Parameters<ScheduledTaskSessionHost['sessionManager']['create']>[0] = {
      id: sessionId,
      directory,
      projectId: projectID,
    };
    if (resolved.model) createInput.model = resolved.model;
    if (resolved.thinkingLevel) createInput.thinkingLevel = resolved.thinkingLevel;
    await host.sessionManager.create(createInput);
    assertCurrent();
    await host.sessionManager.rename({ directory, sessionId, title: task.name });
  };

  const dispatch = async ({ projectID, taskID, expectedDueAt, signal: dispatchSignal }: ScheduledTaskDispatchInput): Promise<ScheduledTaskDispatchResult> => {
    const signals = [cleanupController.signal, AbortSignal.timeout(runTimeoutMs)];
    if (dispatchSignal) signals.push(dispatchSignal);
    const signal = AbortSignal.any(signals);
    const hostRef = getHost();
    if (!hostRef) {
      return { ok: false, status: 'error', statusCode: 503, error: 'Pi host is not available', reason: 'host-unavailable' };
    }
    const assertCurrent = () => {
      signal.throwIfAborted();
      if (getHost()?.generationId !== hostRef.generationId) throw new Error('Pi host changed during dispatch');
    };
    const projectPath = await readProjectPath(projectID);
    if (!projectPath) {
      return { ok: false, status: 'error', statusCode: 404, error: 'Project not found', reason: 'project-not-found' };
    }
    let task = (await projectConfigRuntime.listScheduledTasks(projectID)).find((entry) => entry.id === taskID) ?? null;
    if (!task) return { ok: false, skipped: true, status: 'error', reason: 'task-not-found' };
    if (expectedDueAt !== undefined && !task.enabled) {
      return { ok: false, skipped: true, status: 'error', task, reason: 'task-disabled' };
    }
    let loop: DiscoveredLoop | undefined;
    if (task.loopFile) {
      if (projectID === chatsScope?.id) return { ok: false, status: 'error', statusCode: 409, error: 'Chats tasks cannot come from loop files' };
      const reachability = await directoryReachability.check(projectPath);
      if (reachability.state === 'unreachable') {
        return { ok: false, skipped: true, status: 'error', task, reason: 'project-unreachable' };
      }
      const loops = await discoverLoops(projectPath);
      loop = loops.find((entry) => entry.filePath === task?.loopFile);
      const reconciled = await projectConfigRuntime.reconcileLoopTasks(projectID, loops);
      task = reconciled.find((entry) => entry.id === taskID) ?? null;
      if (!task) return { ok: false, skipped: true, status: 'error', reason: 'task-not-found' };
      if (task.loopApproval) {
        return {
          ok: false,
          status: 'error',
          statusCode: 409,
          task,
          error: 'Scheduled task loop requires approval',
          reason: 'loop-approval-required',
        };
      }
    }
    const target = task.targetSessionId;
    if (target && activeTargets.has(target)) {
      return { ok: false, running: true, status: 'error', task, error: 'Target session is already running a scheduled task' };
    }
    const sessionId = target
      ?? `ses_sched_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
    if (!task.targetSessionId && !PREALLOCATED_SESSION.test(sessionId)) {
      return { ok: false, status: 'error', statusCode: 500, error: 'Could not allocate a scheduled session id', task };
    }
    if (target) activeTargets.add(target);
    let claimed;
    const ranAt = now();
    let claim: NonNullable<ScheduledTaskState['runClaim']>;
    const claimId = randomUUID();
    try {
      const ownerInstance = await readProcessInstance(process.pid);
      if (!ownerInstance) throw new Error('Cannot identify the scheduled run owner');
      assertCurrent();
      claim = { id: claimId, ownerPID: process.pid, ownerInstance, executorId, generationId: hostRef.generationId };
      if (target) claim.targetSessionId = target;
      localClaims.set(claim.id, sessionId);
      const expected = task;
      claimed = await projectConfigRuntime.updateScheduledTaskStateIf(projectID, taskID, async (current, approvals, tasks) => {
        if (signal.aborted || getHost()?.generationId !== hostRef.generationId) return false;
        if (target && tasks.some((entry) => entry.id !== taskID && entry.state.lastStatus === 'running'
          && (entry.state.runClaim?.targetSessionId ?? entry.targetSessionId) === target)) return false;
        if (current.targetSessionId !== target || current.loopFile !== expected.loopFile || current.state.lastStatus === 'running') return false;
        if (expectedDueAt !== undefined && (!current.enabled || current.state.nextRunAt !== expectedDueAt || current.state.lastScheduledFor === expectedDueAt)) return false;
        if (!current.loopFile) return true;
        const reachability = await directoryReachability.check(projectPath);
        if (reachability.state === 'unreachable') return false;
        const disk = (await discoverLoops(projectPath)).find((entry) => entry.filePath === current.loopFile);
        return Boolean(current.enabled && disk?.definition?.enabled && disk.fingerprint === loop?.fingerprint
          && (disk.scope === 'user' || approvals[disk.filePath] === disk.fingerprint)
          && JSON.stringify(current.execution) === JSON.stringify(expected.execution)
          && JSON.stringify(current.schedule) === JSON.stringify(expected.schedule));
      }, (current) => {
        const patch: ScheduledTaskStatePatch = { lastStatus: 'running', lastRunAt: ranAt, lastSessionId: sessionId, lastError: undefined, runClaim: claim };
        if (expectedDueAt !== undefined) {
          patch.lastScheduledFor = expectedDueAt;
          patch.nextRunAt = current.schedule.kind === 'once' ? undefined : computeNextRunAt(current.schedule, expectedDueAt) ?? undefined;
        }
        return patch;
      });
    } catch (error) {
      localClaims.delete(claimId);
      if (target) activeTargets.delete(target);
      throw error;
    }
    if (!claimed.updated || !claimed.task) {
      localClaims.delete(claim.id);
      if (target) activeTargets.delete(target);
      if (task.loopFile && claimed.task?.state.lastStatus !== 'running') {
        return { ok: false, status: 'error', statusCode: 409, task, error: 'Scheduled task loop changed or requires approval' };
      }
      return {
        ok: false,
        running: claimed.task?.state.lastStatus === 'running' || Boolean(target && claimed.tasks.some((entry) => entry.state.lastStatus === 'running'
          && (entry.state.runClaim?.targetSessionId ?? entry.targetSessionId) === target)),
        skipped: claimed.task === null,
        status: 'error',
        task: claimed.task,
        error: claimed.task === null ? 'Task not found' : 'Task is already running',
      };
    }
    task = claimed.task;
    const isolated = task.runInWorktree === true && (!chatsScope || projectID !== chatsScope.id);
    const cleanup = isolated && task.cleanupWorktree !== false;
    let directory = projectPath;
    let createdWorktree: Awaited<ReturnType<NonNullable<ScheduledWorktreeBridge['create']>>> | null = null;
    let directoryIdentity: string | null = null;
    let recordedCleanup = false;
    let creatingSession = false;

    try {
      assertCurrent();
      if (target) {
        const { directory: targetDirectory } = await validateTarget(projectID, target);
        assertCurrent();
        await hostRef.host.sessionManager.ensureAttached(target, targetDirectory);
        directory = targetDirectory;
      } else {
        if (isolated) {
          if (!await worktreeBridge.isGitRepository(projectPath)) throw new Error('Project is not a git repository');
          if (!worktreeBridge.create) throw new Error('Worktree creation is unavailable');
          assertCurrent();
          createdWorktree = await worktreeBridge.create({ projectDirectory: projectPath, baseBranch: task.baseBranch });
          directory = createdWorktree.directory;
          directoryIdentity = await directoryIdentityOf(directory);
          if (!directoryIdentity) throw new Error('Scheduled worktree disappeared before registration');
          if (cleanup) {
            await projectConfigRuntime.saveScheduledWorktreeCleanup(projectID, {
                projectDirectory: projectPath,
                worktreeDirectory: directory,
                directoryIdentity,
                sessionID: sessionId,
                branch: createdWorktree.branch,
                startedAt: ranAt,
                ownerPID: claim.ownerPID,
                ownerInstance: claim.ownerInstance,
                phase: 'waiting',
            });
            recordedCleanup = true;
          }
          await projectConfigRuntime.updateScheduledTaskStateIf(projectID, taskID,
            (current) => current.state.runClaim?.id === claim.id,
            { lastRunIsolated: true, lastRunBranch: createdWorktree.branch });
        } else if (chatsScope && projectID === chatsScope.id) {
          directory = await chatsScope.createChatDirectory();
        }
        assertCurrent();
        creatingSession = true;
        await createSession({ projectID, directory, sessionId, task, host: hostRef.host, assertCurrent });
      }
      const { sessionManager } = hostRef.host;
      const { execution } = task;
      const prepareTarget = async () => {
        const { directory: currentDirectory } = await validateTarget(projectID, sessionId);
        assertCurrent();
        if (currentDirectory !== directory) throw new Error('Scheduled target directory changed');
        if (!execution.useDefaults && execution.providerID && execution.modelID) {
          await sessionManager.setModel(sessionId, { provider: execution.providerID, id: execution.modelID });
        }
        const level = thinkingLevelOf(execution.variant);
        if (level !== undefined) await sessionManager.setThinkingLevel(sessionId, level);
      };
      const start = () => {
        assertCurrent();
        return sessionManager.startScheduledPrompt(sessionId, execution.prompt, signal, target ? prepareTarget : undefined);
      };
      const initial = await start();
      publishRun(projectID, task.id, ranAt, 'sent', sessionId);
      void watchRun({ projectID, task, sessionId, ranAt, claim, cleanup }, start, initial, signal)
        .catch((error) => logger.warn?.(`[ScheduledTasks] failed to settle ${taskID}: ${errorMessageOf(error)}`))
        .finally(() => {
          localClaims.delete(claim.id);
          if (target) activeTargets.delete(target);
        });
      return {
        ok: true,
        status: 'sent',
        task,
        queued: initial === null,
        sessionID: sessionId,
        directory,
      };
    } catch (error) {
      const message = errorMessageOf(error);
      if (createdWorktree && !recordedCleanup) {
        try {
          const { branch } = createdWorktree;
          await hostRef.host.sessionManager.disposeDirectoryTree(directory, { timeoutMs: 4_000, afterDispose: async () => {
            const identity = await directoryIdentityOf(directory);
            if (identity && identity === directoryIdentity) {
              await worktreeBridge.remove({ projectDirectory: projectPath, worktreeDirectory: directory, branch });
            }
          } });
        } catch (cause) {
          logger.warn?.(`[ScheduledTasks] worktree rollback failed: ${errorMessageOf(cause)}`);
        }
      } else if (!creatingSession && !target && chatsScope && projectID === chatsScope.id && directory !== projectPath) {
        await chatsScope.discardChatDirectory(directory);
      }
      await settle({
        projectID,
        task,
        sessionId,
        ranAt,
        status: 'error',
        error: message,
        cleanup: recordedCleanup,
        claim,
      }).catch((cause) => logger.warn?.(`[ScheduledTasks] failed to settle ${taskID}: ${errorMessageOf(cause)}`));
      localClaims.delete(claim.id);
      if (target) activeTargets.delete(target);
      return { ok: false, status: 'error', statusCode: 500, error: message, task };
    }
  };

  const recover = async () => {
    const hostRef = getHost();
    if (!hostRef) return;
    for (const record of await projectConfigRuntime.listScheduledWorktreeCleanups()) {
      if (hostRef.host.stateStore.get(record.sessionID)?.state.execution === 'running') continue;
      const canClaim = () => ![...localClaims.values()].includes(record.sessionID);
      if (!canClaim()) continue;
      await cleanupWorktree(record.projectID, record.sessionID, hostRef.generationId, canClaim).catch((error) => {
        logger.warn?.(`[ScheduledTasks] worktree cleanup recovery failed: ${errorMessageOf(error)}`);
      });
    }
    for (const projectID of await listProjectIDs()) {
      try {
        for (const task of await projectConfigRuntime.listScheduledTasks(projectID)) {
          if (task.state.lastStatus !== 'running') continue;
          const claim = task.state.runClaim;
          if (claim?.ownerPID === process.pid && localClaims.has(claim.id)
            && (claim.executorId !== executorId || claim.generationId === hostRef.generationId)) continue;
          if (claim && claim.ownerPID !== process.pid && await readProcessInstance(claim.ownerPID) === claim.ownerInstance) continue;
          const sessionId = task.state.lastSessionId;
          if (!claim && sessionId && hostRef.host.stateStore.get(sessionId)?.state.execution === 'running') continue;
          await projectConfigRuntime.updateScheduledTaskStateIf(
            projectID,
            task.id,
            (current) => current.state.lastStatus === 'running' && current.state.runClaim?.id === claim?.id
              && current.state.lastRunAt === task.state.lastRunAt && current.state.lastSessionId === sessionId,
            (current) => ({
              lastStatus: 'error', lastError: 'Interrupted by host restart', runClaim: undefined,
              nextRunAt: current.enabled ? computeNextRunAt(current.schedule, now()) ?? undefined : undefined,
            }),
          );
        }
      } catch (error) {
        logger.warn?.(`[ScheduledTasks] failed to recover ${projectID}: ${errorMessageOf(error)}`);
      }
    }
  };

  const stop = () => {
    cleanupController.abort();
    cleanupController = new AbortController();
  };

  return { dispatch, recover, stop };
};

export type ScheduledTaskExecutor = ReturnType<typeof createScheduledTaskExecutor>;
