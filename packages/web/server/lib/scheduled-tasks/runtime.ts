import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';

import { asNonEmptyString } from '../shared/guards.js';
import { discoverLoops } from './loops.js';
import { directoryReachability } from '../directory-reachability/index.js';
import { PialoControlError } from './errors.js';
import { computeNextRunAt } from './schedule-clock.js';
import { waitForTaskFolder } from './folder-wait.js';
import { createScheduledTaskExecutor, type ScheduledTaskSessionHost } from './pi-executor.js';
import type { ScheduledTaskExecutor } from './pi-executor.js';
import type { ScheduledWorktreeBridge } from './worktree-bridge.js';
import type { ScheduledTask, ScheduledTaskInput, ScheduledTaskStore, SessionProject } from '../projects/contracts.js';
import type { createChatsScope } from './chats-scope.js';

export interface ScheduledTasksDependencies {
  projectConfigRuntime: Pick<
    ScheduledTaskStore,
    | 'listScheduledTasks'
    | 'reconcileLoopTasks'
    | 'updateScheduledTaskStateIf'
    | 'listScheduledWorktreeCleanups'
    | 'saveScheduledWorktreeCleanup'
    | 'finishScheduledWorktreeCleanup'
  >;
  listProjects: () => Promise<SessionProject[]>;
  chatsScope?: ReturnType<typeof createChatsScope> | null;
  readSessionDirectory?: ((sessionID: string, projectPath: string) => Promise<string | null>) | null;
  isSessionArchived?: ((sessionID: string) => boolean | Promise<boolean>) | null;
  resolvePrimaryWorktreeRoot?: ((directory: string) => PromiseLike<{ root: string } | null>) | null;
  getPiHost?: (() => { generationId: number; host: ScheduledTaskSessionHost } | null) | null;
  resolveSessionDefaults?: ((projectID: string) => Promise<{
    providerID: string | null;
    modelID: string | null;
    variant: string | null;
  }>) | null;
  worktreeBridge?: Pick<ScheduledWorktreeBridge, 'create' | 'remove' | 'isGitRepository'> | null;
  publishScheduledTaskRan?: ((event: {
    projectId: string;
    taskId: string;
    ranAt: number;
    status: 'running' | 'sent' | 'success' | 'error';
    sessionId?: string;
  }) => void) | null;
  scheduledTaskRunTimeoutMs?: number;
  logger?: Pick<Console, 'warn'>;
}

export interface ScheduledTaskRunResult {
  ok: boolean;
  skipped?: boolean;
  running?: boolean;
  queued?: boolean;
  error?: unknown;
  statusCode?: unknown;
  status?: 'sent' | 'error';
  task?: ScheduledTask | null;
  sessionID?: string | undefined;
  directory?: string | undefined;
  persistError?: string;
  reason?: string;
}

export interface EligibleScheduledTarget {
  sessionId: string;
  directory: string;
}

const TARGET_SESSION_ID = /^[A-Za-z0-9_-]{4,128}$/;
const targetCandidateSchema = z.object({ sessionId: z.string().optional(), directory: z.string().optional() }).passthrough();

const samePath = (left: string, right: string) => path.resolve(left) === path.resolve(right);

export const createScheduledTasksRuntime = (deps: ScheduledTasksDependencies) => {
  const {
    projectConfigRuntime,
    listProjects,
    chatsScope = null,
    readSessionDirectory = null,
    isSessionArchived = null,
    resolvePrimaryWorktreeRoot = null,
    getPiHost = null,
    resolveSessionDefaults = null,
    worktreeBridge = null,
    publishScheduledTaskRan = null,
    scheduledTaskRunTimeoutMs,
    logger = console,
  } = deps;

  let started = false;
  const tasksByProject = new Map<string, ScheduledTask[]>();
  const projectPathByID = new Map<string, string>();

  const listScopes = async () => {
    const projects = await listProjects();
    if (!chatsScope || projects.some((project) => project?.id === chatsScope.id)) {
      return projects;
    }
    return [...projects, { id: chatsScope.id, path: chatsScope.root }];
  };

  const ensureProjectPath = async (projectID: string) => {
    if (projectPathByID.has(projectID)) return projectPathByID.get(projectID) ?? null;
    try {
      const project = (await listScopes()).find((item) => item?.id === projectID && item?.path);
      if (project?.path) {
        projectPathByID.set(projectID, project.path);
        return project.path;
      }
    } catch {
      void 0;
    }
    return null;
  };

  const executorOptions: Parameters<typeof createScheduledTaskExecutor>[0] | null = getPiHost && resolveSessionDefaults && worktreeBridge && publishScheduledTaskRan
    ? {
      projectConfigRuntime,
      getHost: getPiHost,
      listProjectIDs: async () => (await listScopes()).map((project) => project.id),
      readProjectPath: async (projectID) => (await listScopes()).find((project) => project.id === projectID)?.path ?? null,
      validateTarget: (projectID, sessionId) => validateTarget(projectID, sessionId),
      resolveSessionDefaults,
      chatsScope,
      worktreeBridge,
      publish: publishScheduledTaskRan,
      logger,
    }
    : null;
  if (executorOptions && scheduledTaskRunTimeoutMs !== undefined) executorOptions.runTimeoutMs = scheduledTaskRunTimeoutMs;
  const executor: ScheduledTaskExecutor | null = executorOptions ? createScheduledTaskExecutor(executorOptions) : null;

  const reconcileTasks = async (projectID: string, tasks: ScheduledTask[]) => {
    const nowMs = Date.now();
    const updatedStates = new Map<string, ScheduledTask['state']>();
    for (const task of tasks) {
      if (!task.enabled || task.state.nextRunAt !== undefined || task.state.lastStatus === 'running'
        || (task.schedule.kind === 'once' && task.state.lastScheduledFor !== undefined)) continue;
      const nextRunAt = computeNextRunAt(task.schedule, nowMs);
      if (nextRunAt === null) continue;
      const result = await projectConfigRuntime.updateScheduledTaskStateIf(
        projectID,
        task.id,
        (current) => current.enabled && current.state.nextRunAt === undefined && current.state.lastStatus !== 'running'
          && current.state.lastScheduledFor === task.state.lastScheduledFor && JSON.stringify(current.schedule) === JSON.stringify(task.schedule),
        { nextRunAt },
      );
      if (result.updated && result.task) updatedStates.set(task.id, result.task.state);
    }
    if (updatedStates.size === 0) return tasks;
    return tasks.map((task) => {
      const state = updatedStates.get(task.id);
      return state === undefined ? task : { ...task, state };
    });
  };

  const advanceStaleRunTimes = async () => {
    const nowMs = Date.now();
    for (const [projectID, tasks] of tasksByProject) {
      const updatedStates = new Map<string, ScheduledTask['state']>();
      for (const task of tasks) {
        if (!task.enabled || task.state.lastStatus === 'running' || task.state.nextRunAt === undefined) continue;
        if (task.state.nextRunAt > nowMs) continue;
        const nextRunAt = computeNextRunAt(task.schedule, nowMs) ?? undefined;
        const result = await projectConfigRuntime.updateScheduledTaskStateIf(
          projectID,
          task.id,
          (current) => current.enabled && current.state.nextRunAt === task.state.nextRunAt && current.state.lastStatus !== 'running'
            && JSON.stringify(current.schedule) === JSON.stringify(task.schedule),
          { nextRunAt },
        );
        if (result.updated && result.task) updatedStates.set(task.id, result.task.state);
      }
      if (updatedStates.size > 0) {
        tasksByProject.set(projectID, tasks.map((task) => {
          const state = updatedStates.get(task.id);
          return state === undefined ? task : { ...task, state };
        }));
      }
    }
  };

  const syncProject = async (projectID: string) => {
    const projectPath = await ensureProjectPath(projectID);
    let tasks: ScheduledTask[];
    if (projectPath && projectID !== chatsScope?.id) {
      const reachability = await directoryReachability.check(projectPath);
      if (reachability.state === 'unreachable') {
        tasks = await projectConfigRuntime.listScheduledTasks(projectID);
      } else {
        tasks = await projectConfigRuntime.reconcileLoopTasks(projectID, await discoverLoops(projectPath));
      }
    } else {
      tasks = await projectConfigRuntime.listScheduledTasks(projectID);
    }
    tasks = await reconcileTasks(projectID, tasks);
    tasksByProject.set(projectID, tasks);
    return tasks;
  };

  const syncAllProjects = async () => {
    projectPathByID.clear();
    const projects = await listScopes();
    const active = new Set<string>();
    for (const project of projects) {
      if (!project?.id || !project?.path) continue;
      active.add(project.id);
      projectPathByID.set(project.id, project.path);
    }
    for (const existing of [...tasksByProject.keys()]) {
      if (!active.has(existing)) tasksByProject.delete(existing);
    }
    for (const projectID of active) {
      try {
        await syncProject(projectID);
      } catch (error) {
        logger.warn?.(`[ScheduledTasks] failed to sync project ${projectID}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  };

  let tickTimer: ReturnType<typeof setInterval> | null = null;
  let ticking = false;
  let paused = false;
  let dispatchController = new AbortController();
  let nextRefreshAt = 0;
  let nextRecoveryAt = 0;
  const dispatches = new Set<Promise<unknown>>();
  const dispatch = (input: Parameters<ScheduledTaskExecutor['dispatch']>[0]) => {
    if (!executor) throw new Error('Scheduled task executor is unavailable');
    const pending = executor.dispatch(input).finally(() => { dispatches.delete(pending); });
    dispatches.add(pending);
    return pending;
  };

  const tick = async () => {
    if (!started || paused || ticking || !executor) return;
    ticking = true;
    const signal = dispatchController.signal;
    const halted = () => !started || paused || signal.aborted;
    try {
      if (Date.now() >= nextRecoveryAt) {
        nextRecoveryAt = Date.now() + 30_000;
        await executor.recover();
      }
      if (halted()) return;
      if (Date.now() >= nextRefreshAt) {
        nextRefreshAt = Date.now() + 5_000;
        await syncAllProjects();
      }
      if (halted()) return;
      for (const [projectID, tasks] of tasksByProject) {
        for (const task of tasks) {
          if (halted()) return;
          if (!task.enabled || task.loopApproval || task.state.lastStatus === 'running') continue;
          const dueAt = task.state.nextRunAt;
          if (dueAt === undefined) continue;
          const nowMs = Date.now();
          if (dueAt > nowMs) continue;
          const projectPath = projectID === chatsScope?.id ? null : await ensureProjectPath(projectID);
          if (projectPath && !await waitForTaskFolder(projectPath, {
            isReachable: async (directory) => (await directoryReachability.check(directory)).state !== 'unreachable',
            timeoutMs: 0,
            pollMs: 0,
            signal,
          })) {
            logger.warn?.(`[ScheduledTasks] project folder offline, keeping ${task.id} due: ${projectPath}`);
            continue;
          }
          try {
            const result = await dispatch({ projectID, taskID: task.id, expectedDueAt: dueAt, signal });
            if (halted()) return;
            if (result.ok) await syncProject(projectID);
            if (halted()) return;
          } catch (error) {
            logger.warn?.(`[ScheduledTasks] dispatch failed for ${task.id}: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
      }
    } catch (error) {
      logger.warn?.(`[ScheduledTasks] tick failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      ticking = false;
    }
  };

  const startTickLoop = () => {
    if (tickTimer) return;
    tickTimer = setInterval(() => {
      void tick();
    }, 1_000);
    tickTimer.unref?.();
  };

  const stopTickLoop = () => {
    if (!tickTimer) return;
    clearInterval(tickTimer);
    tickTimer = null;
  };

  const start = async () => {
    if (started) return;
    started = true;
    paused = true;
    await executor?.recover();
    await syncAllProjects();
    await advanceStaleRunTimes();
    dispatchController = new AbortController();
    paused = false;
    nextRefreshAt = Date.now() + 5_000;
    nextRecoveryAt = Date.now() + 30_000;
    startTickLoop();
  };

  const pause = async () => {
    paused = true;
    dispatchController.abort();
    stopTickLoop();
    if (dispatches.size) await Promise.race([Promise.allSettled(dispatches), delay(4_000, undefined, { ref: false })]);
  };

  const resume = async () => {
    if (!started) return;
    await executor?.recover();
    await syncAllProjects();
    await advanceStaleRunTimes();
    dispatchController = new AbortController();
    nextRefreshAt = Date.now() + 5_000;
    nextRecoveryAt = Date.now() + 30_000;
    paused = false;
    startTickLoop();
  };

  const stop = () => {
    started = false;
    paused = true;
    dispatchController.abort();
    stopTickLoop();
    executor?.stop();
    tasksByProject.clear();
    projectPathByID.clear();
  };

  const getStatus = () => {
    let enabledCount = 0;
    let runningCount = 0;
    for (const tasks of tasksByProject.values()) {
      for (const task of tasks) {
        if (task?.enabled) enabledCount += 1;
        if (task?.state?.lastStatus === 'running') runningCount += 1;
      }
    }
    return {
      hasEnabledScheduledTasks: enabledCount > 0,
      hasRunningScheduledTasks: runningCount > 0,
      enabledScheduledTasksCount: enabledCount,
      runningScheduledTasksCount: runningCount,
    };
  };

  const runNow = async (projectID: string, taskID: string): Promise<ScheduledTaskRunResult> => {
    if (!executor || paused) {
      return {
        ok: false,
        statusCode: 503,
        error: 'Scheduled task execution is paused until the Pi executor is available',
        reason: 'executor-unavailable',
      };
    }
    const result = await dispatch({ projectID, taskID, signal: dispatchController.signal });
    if (result.skipped) {
      return { ok: false, skipped: true, task: result.task ?? null, error: result.reason ?? 'Task not found or disabled' };
    }
    if (result.running) {
      return { ok: false, running: true, task: result.task ?? null, error: result.error ?? 'Task already running' };
    }
    const response: ScheduledTaskRunResult = {
      ok: result.ok,
      status: result.status,
      task: result.task ?? null,
    };
    if (result.sessionID !== undefined) response.sessionID = result.sessionID;
    if (result.queued !== undefined) response.queued = result.queued;
    if (result.directory !== undefined) response.directory = result.directory;
    if (result.error !== undefined) response.error = result.error;
    if (result.statusCode !== undefined) response.statusCode = result.statusCode;
    return response;
  };

  const ownsDirectory = async (project: SessionProject | undefined, directory: string) => {
    if (!project || !directory) return false;
    if (samePath(directory, project.path)) return true;
    if (!resolvePrimaryWorktreeRoot) return false;
    try {
      const owner = await resolvePrimaryWorktreeRoot(directory);
      if (!owner?.root) return false;
      return samePath(owner.root, project.path);
    } catch {
      return false;
    }
  };

  const projectForTarget = async (projectID: string) => {
    const scopeID = chatsScope ? chatsScope.toStorageID(projectID) : projectID;
    const projects = await listProjects();
    return { scopeID, projects, project: projects.find((entry) => entry.id === scopeID) };
  };

  const validateTarget = async (projectID: string, targetSessionId: ScheduledTaskInput['targetSessionId']) => {
    const parsed = z.string().regex(TARGET_SESSION_ID).safeParse(targetSessionId);
    if (!parsed.success) throw new PialoControlError('targetSessionId is invalid', 400);
    if (await isSessionArchived?.(parsed.data)) throw new PialoControlError('Scheduled target is archived', 409);

    const { scopeID, projects, project } = await projectForTarget(projectID);
    const projectPath = project?.path ?? (scopeID === chatsScope?.id ? chatsScope.root : '');
    const directory = readSessionDirectory && projectPath
      ? await readSessionDirectory(parsed.data, projectPath)
      : null;
    if (!directory) throw new PialoControlError('Scheduled target not found', 404);
    if (projects.some((entry) => entry.id !== scopeID && samePath(entry.path, directory))) {
      throw new PialoControlError('Scheduled target belongs to another project', 409);
    }
    const belongs = scopeID === chatsScope?.id
      ? Boolean(chatsScope?.contains(directory))
      : await ownsDirectory(project, directory);
    if (!belongs) throw new PialoControlError('Scheduled target is outside the task project', 409);
    return { directory };
  };

  const listEligibleTargets = async (projectID: string, candidates: unknown[]): Promise<EligibleScheduledTarget[]> => {
    const { scopeID, projects, project } = await projectForTarget(projectID);
    const eligible: EligibleScheduledTarget[] = [];
    for (const candidate of Array.isArray(candidates) ? candidates : []) {
      const parsed = targetCandidateSchema.safeParse(candidate);
      if (!parsed.success) continue;
      const sessionId = asNonEmptyString(parsed.data.sessionId);
      const directory = asNonEmptyString(parsed.data.directory);
      if (!sessionId || !directory) continue;
      if (await isSessionArchived?.(sessionId)) continue;
      if (projects.some((entry) => entry.id !== scopeID && samePath(entry.path, directory))) continue;
      const belongs = scopeID === chatsScope?.id
        ? Boolean(chatsScope?.contains(directory))
        : await ownsDirectory(project, directory);
      if (belongs) eligible.push({ sessionId, directory });
    }
    return eligible;
  };

  return {
    start,
    stop,
    pause,
    resume,
    syncAllProjects,
    syncProject,
    runNow,
    getStatus,
    validateTarget,
    listEligibleTargets,
  };
};
