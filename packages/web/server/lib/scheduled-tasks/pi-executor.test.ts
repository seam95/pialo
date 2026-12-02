import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, test, vi } from 'vitest';

import type { ScheduledTask, ScheduledTaskStatePatch, ScheduledWorktreeCleanup } from '../projects/contracts.js';
import type { SessionCompletion } from '@pialo/contracts';
import type { DisposeDirectoryOptions } from '../pi/session-lifecycle.js';
import {
  createScheduledTaskExecutor,
  type ScheduledTaskExecutorDependencies,
  type ScheduledTaskSessionHost,
} from './pi-executor.js';

const roots: string[] = [];

const makeDirectory = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-scheduled-executor-'));
  roots.push(root);
  return root;
};

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const task = (overrides: Partial<ScheduledTask> = {}): ScheduledTask => ({
  id: 'task-1',
  name: 'Daily digest',
  enabled: true,
  schedule: { kind: 'cron', cron: '0 9 * * *', timezone: 'UTC' },
  execution: { prompt: 'digest', providerID: 'openai', modelID: 'gpt-5' },
  state: { createdAt: 0, updatedAt: 0, lastStatus: 'idle', nextRunAt: Date.now() - 1_000 },
  ...overrides,
});

const createHarness = (options: {
  task?: ScheduledTask;
  host?: ScheduledTaskSessionHost;
  state?: { execution: 'idle' | 'running'; runId: string | null; completion: { outcome: 'succeeded' } | null };
  updated?: boolean;
} = {}) => {
  const projectDirectory = makeDirectory();
  const worktreeDirectory = makeDirectory();
  let currentTask = options.task ?? task();
  const order: string[] = [];
  const claims: Array<{ predicate: boolean; patch: ScheduledTaskStatePatch }> = [];
  const state = options.state ?? { execution: 'running', runId: 'run-1', completion: null };
  const completion = new Promise<SessionCompletion>(() => {});
  const cancelIfOwned = vi.fn(async () => undefined);
  const host: ScheduledTaskSessionHost = options.host ?? {
    stateStore: { get: () => ({ state }) },
    sessionManager: {
      create: vi.fn(async (input: Parameters<ScheduledTaskSessionHost['sessionManager']['create']>[0]) => {
        order.push('session.create');
        return { sessionId: input.id ?? 'ses_generated' };
      }),
      rename: vi.fn(async () => ({ title: currentTask.name })),
      startScheduledPrompt: vi.fn(async () => ({ completion, cancelIfOwned })),
      setModel: vi.fn(async () => { throw new Error('Unexpected model change'); }),
      setThinkingLevel: vi.fn(async () => ({ level: 'off' })),
      ensureAttached: vi.fn(async () => undefined),
      stateList: vi.fn(() => []),
      disposeDirectoryTree: vi.fn(async (_directory: string, options?: DisposeDirectoryOptions) => {
        order.push('disposeDirectoryTree');
        await options?.afterDispose?.([worktreeDirectory]);
        return { disposed: 1 };
      }),
    },
  };
  const projectConfigRuntime: ScheduledTaskExecutorDependencies['projectConfigRuntime'] = {
    listScheduledTasks: async () => [currentTask],
    updateScheduledTaskStateIf: async (_projectID, _taskID, predicate, patchInput) => {
      const accepts = await predicate(currentTask, {}, [currentTask]);
      const patch = patchInput instanceof Function ? patchInput(currentTask) : patchInput;
      claims.push({ predicate: accepts, patch });
      if (options.updated === false) {
        const current = { ...currentTask, state: { ...currentTask.state, lastStatus: 'running' as const } };
        return { task: current, tasks: [current], updated: false };
      }
      if (accepts) {
        // SAFETY: the production executor supplies normalized state values to the fixture store.
        const state = { ...currentTask.state, ...patch, updatedAt: Date.now() } as ScheduledTask['state'];
        currentTask = { ...currentTask, state };
      }
      return { task: currentTask, tasks: [currentTask], updated: accepts };
    },
    saveScheduledWorktreeCleanup: vi.fn(async (_projectID: string, record: Omit<ScheduledWorktreeCleanup, 'projectID'>) => {
      order.push('saveCleanup');
      return { projectID: 'project-1', ...record };
    }),
    finishScheduledWorktreeCleanup: vi.fn(async (
      _projectID: string,
      _sessionID: string,
      remove: ((record: ScheduledWorktreeCleanup, resumingRemoval: boolean) => Promise<void>) | null,
    ) => {
      if (remove) {
        const stats = fs.statSync(worktreeDirectory);
        await remove({
          projectID: 'project-1',
          projectDirectory,
          worktreeDirectory,
          directoryIdentity: `${stats.dev}:${stats.ino}:${stats.birthtimeMs}`,
          sessionID: 'ses_sched_abcdefgh',
          branch: 'pialo/scheduled',
          startedAt: 0,
          ownerPID: process.pid,
          phase: 'removing',
        }, false);
      }
      return true;
    }),
    listScheduledWorktreeCleanups: async () => [],
    reconcileLoopTasks: async () => [currentTask],
  };
  const executor = createScheduledTaskExecutor({
    projectConfigRuntime,
    getHost: () => ({ generationId: 1, host }),
    listProjectIDs: async () => ['project-1'],
    readProjectPath: async () => projectDirectory,
    validateTarget: async () => ({ directory: projectDirectory }),
    resolveSessionDefaults: async () => ({ providerID: 'openai', modelID: 'gpt-5', variant: null, agent: null }),
    worktreeBridge: {
      create: vi.fn(async () => {
        order.push('worktree.create');
        return { directory: worktreeDirectory, branch: 'pialo/scheduled', name: null };
      }),
      remove: vi.fn(async () => { order.push('worktree.remove'); }),
      isGitRepository: () => true,
    },
    publish: () => {},
    pollMs: 5,
  });
  return {
    executor,
    host,
    projectConfigRuntime,
    projectDirectory,
    worktreeDirectory,
    order,
    claims,
    cancelIfOwned,
  };
};

describe('scheduled task Pi executor', () => {
  test('registers worktree cleanup before creating the isolated session', async () => {
    const harness = createHarness({ task: task({ runInWorktree: true, baseBranch: 'main' }) });
    const result = await harness.executor.dispatch({ projectID: 'project-1', taskID: 'task-1' });

    expect(result).toMatchObject({ ok: true, status: 'sent' });
    expect(harness.order.slice(0, 3)).toEqual(['worktree.create', 'saveCleanup', 'session.create']);
    expect(harness.host.sessionManager.create).toHaveBeenCalledWith(expect.objectContaining({
      directory: harness.worktreeDirectory,
      projectId: 'project-1',
      model: { provider: 'openai', id: 'gpt-5' },
    }));
    harness.executor.stop();
  });

  test('reports a task already running instead of claiming it again', async () => {
    const harness = createHarness({ updated: false });
    const result = await harness.executor.dispatch({ projectID: 'project-1', taskID: 'task-1' });
    expect(result).toMatchObject({ ok: false, running: true });
    harness.executor.stop();
  });

  test('startup recovery leaves a claim owned by a live process alone', async () => {
    const harness = createHarness();
    const run = await harness.executor.dispatch({ projectID: 'project-1', taskID: 'task-1' });
    expect(run.ok).toBe(true);
    const recovery = createScheduledTaskExecutor({
      projectConfigRuntime: harness.projectConfigRuntime,
      getHost: () => ({ generationId: 2, host: { ...harness.host, stateStore: { get: () => undefined } } }),
      listProjectIDs: async () => ['project-1'],
      readProjectPath: async () => harness.projectDirectory,
      validateTarget: async () => ({ directory: harness.projectDirectory }),
      resolveSessionDefaults: async () => ({ providerID: null, modelID: null, variant: null, agent: null }),
      worktreeBridge: { create: null, remove: async () => {}, isGitRepository: () => false },
      publish: () => {},
    });
    try {
      await recovery.recover();
      expect(harness.claims).toHaveLength(1);
    } finally {
      harness.executor.stop();
    }
  });

  test('keeps the worktree when a prompted session cannot be disposed', async () => {
    const harness = createHarness({ task: task({ runInWorktree: true }) });
    harness.host.sessionManager.startScheduledPrompt = async () => { throw new Error('Prompt rejected'); };
    harness.host.sessionManager.disposeDirectoryTree = async () => { throw new Error('Session is still live'); };
    const run = await harness.executor.dispatch({ projectID: 'project-1', taskID: 'task-1' });
    expect(run).toMatchObject({ ok: false, error: 'Prompt rejected' });
    expect(harness.order).not.toContain('worktree.remove');
  });

  test('keeps the cleanup record when a removed worktree cannot prove ownership of its branch', async () => {
    const harness = createHarness({ state: { execution: 'idle', runId: null, completion: null } });
    fs.rmdirSync(harness.worktreeDirectory);
    const record: ScheduledWorktreeCleanup = {
      projectID: 'project-1', projectDirectory: harness.projectDirectory, worktreeDirectory: harness.worktreeDirectory,
      directoryIdentity: '1:1:1', sessionID: 'ses_sched_recover', branch: 'pialo/scheduled', startedAt: 0, ownerPID: 0, phase: 'removing',
    };
    harness.projectConfigRuntime.listScheduledWorktreeCleanups = async () => [record];
    let discarded = false;
    harness.projectConfigRuntime.finishScheduledWorktreeCleanup = async (_projectID, _sessionID, remove) => {
      await remove?.(record, true);
      discarded = true;
      return true;
    };
    await harness.executor.recover();
    expect(discarded).toBe(false);
    expect(harness.order).toEqual([]);
  });

  test('refuses an unapproved repository loop before claiming', async () => {
    const loopTask = task({ loopFile: '/project/.agents/loops/daily.md', loopApproval: 'required' });
    const harness = createHarness({ task: loopTask });
    harness.projectConfigRuntime.reconcileLoopTasks = async () => [loopTask];
    const result = await harness.executor.dispatch({ projectID: 'project-1', taskID: 'task-1' });
    expect(result).toMatchObject({ statusCode: 409, reason: 'loop-approval-required' });
    expect(harness.claims).toEqual([]);
    harness.executor.stop();
  });

  test('cancels a scheduled prompt waiting on a busy session without claiming a user turn', async () => {
    const target = task({ targetSessionId: 'ses_target' });
    const state = { execution: 'running' as const, runId: 'user-run', completion: null };
    const harness = createHarness({ task: target, state });
    harness.host.sessionManager.startScheduledPrompt = vi.fn(async () => null);
    const controller = new AbortController();
    const result = await harness.executor.dispatch({ projectID: 'project-1', taskID: 'task-1', signal: controller.signal });
    expect(result).toMatchObject({ ok: true, status: 'sent', queued: true });
    controller.abort();

    await vi.waitFor(() => {
      expect(harness.claims.some((entry) => entry.patch.lastError === 'Scheduled prompt expired before starting')).toBe(true);
    });
    expect(harness.cancelIfOwned).not.toHaveBeenCalled();
    harness.executor.stop();
  });

  test('skips loop scanning and claiming when the project directory is unreachable', async () => {
    const { directoryReachability } = await import('../directory-reachability/index.js');
    const loopTask = task({ loopFile: '/offline/.agents/loops/daily.md' });
    const harness = createHarness({ task: loopTask });
    const checkSpy = vi.spyOn(directoryReachability, 'check').mockResolvedValueOnce({
      state: 'unreachable',
      detail: 'mount offline',
    });
    try {
      const result = await harness.executor.dispatch({ projectID: 'project-1', taskID: 'task-1' });
      expect(result).toMatchObject({ ok: false, skipped: true, status: 'error', reason: 'project-unreachable' });
      expect(harness.claims).toEqual([]);
    } finally {
      checkSpy.mockRestore();
      harness.executor.stop();
    }
  });
});
