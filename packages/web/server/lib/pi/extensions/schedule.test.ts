import type { CustomEntry, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { describe, expect, test, vi } from 'vitest';

import type { ScheduledTask } from '../../projects/contracts.js';
import { SCHEDULE_TOOL, createScheduleExtension, type ScheduleArguments, type ScheduleExtensionApi } from './schedule.js';
import type { ToolGateContext, ToolGateEvent } from './tool-setting-gate.js';

type Dependencies = Parameters<typeof createScheduleExtension>[0];

type HarnessOptions = Pick<Dependencies, 'isEnabled' | 'log'>;

let entrySequence = 0;

const entry = (customType: string, data: CustomEntry['data'] = {}): CustomEntry => ({
  type: 'custom',
  id: `entry-${entrySequence += 1}`,
  parentId: null,
  timestamp: new Date(0).toISOString(),
  customType,
  data,
});

const firstOf = <Value>(values: Value[]): Value => {
  const value = values[0];
  if (value === undefined) throw new Error('fixture is empty');
  return value;
};

const task = (overrides: Partial<ScheduledTask> = {}): ScheduledTask => ({
  id: 'task-1',
  name: 'Daily digest',
  enabled: true,
  schedule: { kind: 'cron', cron: '0 9 * * *', timezone: 'UTC' },
  execution: { prompt: 'digest', providerID: 'openai', modelID: 'gpt-5' },
  state: { createdAt: 0, updatedAt: 0, lastStatus: 'idle' },
  ...overrides,
});

const createHarness = (options: HarnessOptions = {}, initialTasks: ScheduledTask[] = [task()]) => {
  const tasks = initialTasks;
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const service: Dependencies['scheduledTaskService'] = {
    resolveProjectID: async (selector) => {
      calls.push({ method: 'resolveProjectID', args: [selector] });
      return 'project-1';
    },
    list: async () => {
      calls.push({ method: 'list', args: [] });
      return tasks;
    },
    upsert: async (...args) => {
      calls.push({ method: 'upsert', args });
      return { task: firstOf(tasks), tasks, created: true };
    },
    remove: async (...args) => {
      calls.push({ method: 'remove', args });
      return tasks;
    },
    run: async (...args) => {
      calls.push({ method: 'run', args });
      return { task: firstOf(tasks), sessionId: 'ses_target', directory: '/project' };
    },
  };
  let tool: ToolDefinition | undefined;
  let beforeAgentStart: ((event: ToolGateEvent, ctx: ToolGateContext) => Promise<void>) | undefined;
  let loadout = ['read', SCHEDULE_TOOL, 'write'];
  const branch: CustomEntry[] = [];
  const pi: ScheduleExtensionApi = {
    registerTool: (definition: ToolDefinition) => { tool = definition; },
    on: (event, handler) => {
      if (event === 'before_agent_start') beforeAgentStart = handler;
    },
    getActiveTools: () => [...loadout],
    getAllTools: () => [{ name: SCHEDULE_TOOL }],
    setActiveTools: (names) => { loadout = names; },
    // SAFETY: Pi appends the entry to the session branch, which is what a reopened session reads back.
    appendEntry: (customType, data) => { branch.push(entry(customType, data)); },
  };
  createScheduleExtension({ directory: '/project/worktree', scheduledTaskService: service, ...options })(pi);
  const execute = async (args: ScheduleArguments) => {
    if (!tool) throw new Error('tool was not registered');
    // SAFETY: the tests supply the arguments that the tool schema validates and no execution context is read.
    return tool.execute('call-1', args as never, undefined, undefined, undefined as never);
  };
  const start = async () => {
    if (!beforeAgentStart) throw new Error('before_agent_start was not registered');
    await beforeAgentStart({ systemPromptOptions: { selectedTools: [...loadout] } }, { sessionManager: { getBranch: () => branch } });
  };
  return { calls, execute, start, loadout: () => [...loadout], entries: () => branch.map((entry) => entry.data) };
};

const textOf = (result: Awaited<ReturnType<ReturnType<typeof createHarness>['execute']>>) => (
  result.content[0]?.type === 'text' ? result.content[0].text : ''
);

describe('pialo_schedule', () => {
  test('locks list to the current session directory project', async () => {
    const harness = createHarness();
    const result = await harness.execute({ action: 'list' });
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(textOf(result))[0].id).toBe('task-1');
    expect(harness.calls[0]).toEqual({ method: 'resolveProjectID', args: [{ directory: '/project/worktree' }] });
  });

  test('updates an existing task by merging its stored fields', async () => {
    const harness = createHarness();
    await harness.execute({
      action: 'update',
      taskId: 'task-1',
      task: { name: 'Renamed', schedule: { kind: 'daily', times: ['10:00'], timezone: 'UTC' } },
    });
    const upsert = harness.calls.find((call) => call.method === 'upsert');
    expect(upsert?.args[0]).toBe('project-1');
    expect(upsert?.args[1]).toMatchObject({
      id: 'task-1',
      name: 'Renamed',
      schedule: { kind: 'daily', times: ['10:00'], timezone: 'UTC' },
      execution: { prompt: 'digest', providerID: 'openai', modelID: 'gpt-5' },
    });
  });

  test('rejects an overlong task name after trimming', async () => {
    const harness = createHarness();
    const result = await harness.execute({
      action: 'create',
      task: { name: ` ${'n'.repeat(81)} `, prompt: 'work', schedule: { kind: 'once', date: '2026-12-01', time: '09:00', timezone: 'UTC' } },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('80');
    expect(harness.calls.some((call) => call.method === 'upsert')).toBe(false);
  });

  test('rejects an overlong prompt after trimming', async () => {
    const harness = createHarness();
    const result = await harness.execute({
      action: 'create',
      task: { name: 'Long prompt', prompt: `\n${'p'.repeat(20_001)}\n`, schedule: { kind: 'once', date: '2026-12-01', time: '09:00', timezone: 'UTC' } },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('20000');
    expect(harness.calls.some((call) => call.method === 'upsert')).toBe(false);
  });

  test('accepts a task name and prompt at the trim-length limit', async () => {
    const harness = createHarness();
    const result = await harness.execute({
      action: 'create',
      task: {
        name: ` ${'n'.repeat(80)} `,
        prompt: `\n${'p'.repeat(20_000)}\n`,
        schedule: { kind: 'once', date: '2026-12-01', time: '09:00', timezone: 'UTC' },
      },
    });
    expect(result.isError).toBeUndefined();
    const upsert = harness.calls.find((call) => call.method === 'upsert');
    expect(upsert?.args[1]).toMatchObject({
      name: 'n'.repeat(80),
      execution: { prompt: 'p'.repeat(20_000) },
    });
  });

  test('never creates a task from an update of a missing id', async () => {
    const harness = createHarness();
    const result = await harness.execute({ action: 'update', taskId: 'missing', task: { name: 'Ghost' } });
    expect(result.isError).toBe(true);
    expect(harness.calls.some((call) => call.method === 'upsert')).toBe(false);
  });

  test('refuses to edit a loop-managed task', async () => {
    const harness = createHarness({}, [task({ loopFile: '/project/.agents/loops/daily.md' })]);
    const result = await harness.execute({ action: 'delete', taskId: 'task-1' });
    expect(result.isError).toBe(true);
    expect(harness.calls.some((call) => call.method === 'remove')).toBe(false);
  });

  test('creates and runs tasks through the service', async () => {
    const harness = createHarness();
    await harness.execute({
      action: 'create',
      task: { name: 'New task', prompt: 'work', schedule: { kind: 'once', date: '2026-12-01', time: '09:00', timezone: 'UTC' } },
    });
    await harness.execute({ action: 'run', taskId: 'task-1' });
    const upsert = harness.calls.find((call) => call.method === 'upsert');
    expect(upsert?.args[1]).toMatchObject({
      name: 'New task',
      enabled: true,
      execution: { prompt: 'work' },
    });
    expect(harness.calls.some((call) => call.method === 'run')).toBe(true);
  });
});

describe('scheduled task tool setting', () => {
  test('removes the tool from the loadout while the setting is off and refuses direct calls', async () => {
    const harness = createHarness({ isEnabled: async () => false });

    await harness.start();
    expect(harness.loadout()).toEqual(['read', 'write']);
    expect(harness.entries()).toEqual([{ suppressed: [SCHEDULE_TOOL] }]);

    const result = await harness.execute({ action: 'list' });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('turned off in settings');
    expect(harness.calls).toEqual([]);
  });

  test('restores the tool when the setting is turned back on', async () => {
    let enabled = false;
    const harness = createHarness({ isEnabled: async () => enabled });
    await harness.start();
    expect(harness.loadout()).not.toContain(SCHEDULE_TOOL);

    enabled = true;
    await harness.start();
    expect(harness.loadout()).toContain(SCHEDULE_TOOL);
  });

  test('fails the call and warns when reading the setting throws', async () => {
    const warn = vi.fn();
    const harness = createHarness({ isEnabled: async () => { throw new Error('settings unreadable'); }, log: { warn } });

    await expect(harness.start()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith('Scheduled task tool gate failed', expect.any(Error));

    const result = await harness.execute({ action: 'list' });
    expect(result.isError).toBe(true);
    expect(harness.calls).toEqual([]);
  });

  test('serves calls when no setting reader is supplied', async () => {
    const harness = createHarness();
    await harness.start();
    expect(harness.loadout()).toContain(SCHEDULE_TOOL);
    expect((await harness.execute({ action: 'list' })).isError).toBeUndefined();
  });
});
