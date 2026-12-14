import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { directoryReachability } from '../directory-reachability/index.js';
import { createScheduledTasksRuntime } from './runtime.js';

const tempDirs = [];
const makeProject = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-scheduled-runtime-'));
  tempDirs.push(root);
  return root;
};

afterEach(() => {
  for (const root of tempDirs.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const task = (overrides = {}) => ({
  id: 'task-1',
  name: 'Daily digest',
  enabled: true,
  schedule: { kind: 'cron', cron: '0 9 * * *', timezone: 'UTC' },
  execution: { prompt: 'digest', providerID: 'openai', modelID: 'gpt-5' },
  state: { createdAt: 0, updatedAt: 0, lastStatus: 'idle' },
  ...overrides,
});

const createRuntime = (overrides = {}) => {
  const projectPath = overrides.projectPath ?? makeProject();
  const projectConfigRuntime = {
    listScheduledTasks: vi.fn(async () => [task()]),
    reconcileLoopTasks: vi.fn(async (_projectID, loops) => loops.map((loop) => task({ id: `loop:${loop.filePath}` }))),
    updateScheduledTaskStateIf: vi.fn(async () => ({ task: null, tasks: [task()], updated: false })),
    ...(overrides.projectConfigRuntime ?? {}),
  };
  const runtime = createScheduledTasksRuntime({
    projectConfigRuntime,
    listProjects: async () => [{ id: 'project-1', path: projectPath }],
    chatsScope: overrides.chatsScope ?? null,
    readSessionDirectory: overrides.readSessionDirectory ?? (async () => projectPath),
    isSessionArchived: overrides.isSessionArchived ?? (async () => false),
    resolvePrimaryWorktreeRoot: overrides.resolvePrimaryWorktreeRoot ?? null,
    ...overrides.executorOptions,
    logger: { warn: vi.fn() },
  });
  return { runtime, projectConfigRuntime, projectPath };
};

describe('scheduled task config runtime', () => {
  it('syncs a project through loop discovery without starting an executor', async () => {
    const { runtime, projectConfigRuntime, projectPath } = createRuntime();
    fs.mkdirSync(path.join(projectPath, '.agents', 'loops'), { recursive: true });
    fs.writeFileSync(path.join(projectPath, '.agents', 'loops', 'daily.md'), `---
name: daily
schedule: "0 9 * * *"
model: openai/gpt-5
enabled: true
---

Run it.
`);

    const tasks = await runtime.syncProject('project-1');
    expect(projectConfigRuntime.reconcileLoopTasks).toHaveBeenCalledWith(
      'project-1',
      expect.arrayContaining([expect.objectContaining({ filePath: path.join(projectPath, '.agents', 'loops', 'daily.md') })]),
    );
    expect(tasks).toHaveLength(1);
    expect(runtime.getStatus()).toMatchObject({
      hasEnabledScheduledTasks: true,
      hasRunningScheduledTasks: false,
      enabledScheduledTasksCount: 1,
      runningScheduledTasksCount: 0,
    });
  });

  it('lists JSON-configured tasks for the chats scope', async () => {
    const chatsScope = { id: 'chats-id', root: '/chats', contains: () => true, toStorageID: (id) => id };
    const { runtime } = createRuntime({ chatsScope });
    await expect(runtime.syncProject('chats-id')).resolves.toEqual([task()]);
  });

  it('returns a stable 503 for a manual run', async () => {
    const { runtime } = createRuntime();
    await expect(runtime.runNow('project-1', 'task-1')).resolves.toMatchObject({
      ok: false,
      statusCode: 503,
      reason: 'executor-unavailable',
    });
  });

  it('refuses manual dispatch while the scheduler is paused with a Pi host available', async () => {
    const { runtime, projectConfigRuntime } = createRuntime({
      executorOptions: {
        getPiHost: () => ({ generationId: 1, host: {} }),
        resolveSessionDefaults: async () => ({}),
        worktreeBridge: {},
        publishScheduledTaskRan: () => {},
      },
    });
    await runtime.pause();
    await expect(runtime.runNow('project-1', 'task-1')).resolves.toMatchObject({ ok: false, statusCode: 503 });
    expect(projectConfigRuntime.updateScheduledTaskStateIf).not.toHaveBeenCalled();
  });

  it('start syncs configured projects and stop clears them', async () => {
    const { runtime } = createRuntime({
      projectConfigRuntime: { reconcileLoopTasks: async () => [task()] },
    });
    await runtime.start();
    expect(runtime.getStatus().enabledScheduledTasksCount).toBe(1);
    runtime.stop();
    expect(runtime.getStatus().enabledScheduledTasksCount).toBe(0);
  });

  it('validates a targeted session inside the project', async () => {
    const projectPath = makeProject();
    const { runtime } = createRuntime({ projectPath, readSessionDirectory: async () => projectPath });
    await expect(runtime.validateTarget('project-1', 'ses_1234')).resolves.toEqual({ directory: projectPath });
  });

  it('rejects an archived, missing or foreign target', async () => {
    const projectPath = makeProject();
    const { runtime } = createRuntime({
      projectPath,
      readSessionDirectory: async () => '/other',
      isSessionArchived: async (sessionId) => sessionId === 'ses_archived',
    });
    await expect(runtime.validateTarget('project-1', 'bad id')).rejects.toMatchObject({ statusCode: 400 });
    await expect(runtime.validateTarget('project-1', 'ses_archived')).rejects.toMatchObject({ statusCode: 409 });
    await expect(runtime.validateTarget('project-1', 'ses_foreign')).rejects.toMatchObject({ statusCode: 409 });
  });

  it('filters eligible targets to the task project', async () => {
    const projectPath = makeProject();
    const { runtime } = createRuntime({ projectPath });
    await expect(runtime.listEligibleTargets('project-1', [
      { sessionId: 'ses_keep', directory: projectPath },
      { sessionId: 'ses_drop', directory: '/other' },
      { sessionId: '', directory: projectPath },
    ])).resolves.toEqual([{ sessionId: 'ses_keep', directory: projectPath }]);
  });

  it('runs a scheduled task on time after the wall clock jumps forward from sleep', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    const reachabilitySpy = vi.spyOn(directoryReachability, 'check').mockResolvedValue({ state: 'reachable' });
    try {
      vi.setSystemTime(Date.UTC(2026, 0, 1, 18, 45, 0));
      const projectPath = makeProject();
      const scheduledFor = Date.UTC(2026, 0, 2, 10, 0, 0);
      let stored = task({
        schedule: { kind: 'once', date: '2026-01-02', time: '10:00', timezone: 'UTC' },
        state: { createdAt: 0, updatedAt: 0, lastStatus: 'idle', nextRunAt: scheduledFor },
      });
      const promptTimes = [];
      const host = {
        stateStore: {
          get: () => ({ state: { execution: 'idle' } }),
        },
        sessionManager: {
          create: vi.fn(async () => ({ sessionId: 'ses_wake_1' })),
          rename: vi.fn(async ({ title }) => ({ title })),
          startScheduledPrompt: vi.fn(async () => {
            promptTimes.push(Date.now());
            return {
              completion: Promise.resolve({ outcome: 'succeeded' }),
              cancelIfOwned: async () => false,
            };
          }),
          setModel: vi.fn(async () => {}),
          setThinkingLevel: vi.fn(async () => {}),
          ensureAttached: vi.fn(async () => {}),
          stateList: vi.fn(() => []),
          disposeDirectoryTree: vi.fn(async () => ({ disposed: 0 })),
        },
      };
      const { runtime } = createRuntime({
        projectPath,
        projectConfigRuntime: {
          listScheduledTasks: vi.fn(async () => [stored]),
          reconcileLoopTasks: vi.fn(async () => [stored]),
          updateScheduledTaskStateIf: vi.fn(async (_projectID, _taskID, predicate, patch) => {
            if (!await predicate(stored, {}, [stored])) return { task: stored, tasks: [stored], updated: false };
            const resolvedPatch = typeof patch === 'function' ? patch(stored) : patch;
            stored = { ...stored, state: { ...stored.state, ...resolvedPatch } };
            return { task: stored, tasks: [stored], updated: true };
          }),
          listScheduledWorktreeCleanups: vi.fn(async () => []),
          saveScheduledWorktreeCleanup: vi.fn(async () => {}),
          finishScheduledWorktreeCleanup: vi.fn(async () => {}),
        },
        executorOptions: {
          getPiHost: () => ({ generationId: 1, host }),
          resolveSessionDefaults: async () => ({ providerID: 'openai', modelID: 'gpt-5', variant: null }),
          worktreeBridge: {
            create: vi.fn(),
            remove: vi.fn(),
            isGitRepository: vi.fn(async () => false),
          },
          publishScheduledTaskRan: vi.fn(),
        },
      });

      await runtime.start();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(promptTimes).toEqual([]);

      vi.setSystemTime(Date.UTC(2026, 0, 2, 9, 42, 0));
      await vi.advanceTimersByTimeAsync(18 * 60_000);
      await vi.waitFor(() => expect(promptTimes).toHaveLength(1));

      expect(promptTimes[0]).toBeGreaterThanOrEqual(scheduledFor);
      expect(promptTimes[0]).toBeLessThanOrEqual(scheduledFor + 3_000);
      runtime.stop();
    } finally {
      reachabilitySpy.mockRestore();
      vi.useRealTimers();
    }
  });
});
