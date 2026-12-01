import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';

import type {
  ScheduledTask,
  ScheduledTaskExecution,
  ScheduledTaskInput,
} from '../../projects/contracts.js';
import type { createScheduledTaskService } from '../../scheduled-tasks/service.js';
import { MAX_TASK_NAME_LENGTH, MAX_TASK_PROMPT_LENGTH } from '../../projects/task-text-limits.js';
import { applyToolSettingGate, type ToolGateContext, type ToolGateEvent, type ToolLoadoutApi } from './tool-setting-gate.js';

export const SCHEDULE_TOOL = 'pialo_schedule';
const SCHEDULE_TOOLS_ENTRY = 'pialo-schedule-tools';

const scheduleSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('daily'), times: z.array(z.string()).min(1).max(16), timezone: z.string().min(1) }).strict(),
  z.object({
    kind: z.literal('weekly'),
    times: z.array(z.string()).min(1).max(16),
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    timezone: z.string().min(1),
  }).strict(),
  z.object({
    kind: z.literal('once'),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    timezone: z.string().min(1),
  }).strict(),
  z.object({
    kind: z.literal('cron'),
    cron: z.string().min(1).max(200),
    timezone: z.string().min(1),
  }).strict(),
]);

const taskSchema = z.object({
  name: z.string().trim().min(1).max(MAX_TASK_NAME_LENGTH).optional(),
  prompt: z.string().trim().min(1).max(MAX_TASK_PROMPT_LENGTH).optional(),
  schedule: scheduleSchema.optional(),
  enabled: z.boolean().optional(),
  providerID: z.string().min(1).max(200).optional(),
  modelID: z.string().min(1).max(200).optional(),
  variant: z.string().min(1).max(40).optional(),
  useDefaults: z.boolean().optional(),
  targetSessionId: z.string().min(4).max(128).optional(),
  runInWorktree: z.boolean().optional(),
  baseBranch: z.string().min(1).max(200).optional(),
  cleanupWorktree: z.boolean().optional(),
}).strict();

const parameters = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['list', 'create', 'update', 'delete', 'run'] },
    taskId: { type: 'string', minLength: 1, maxLength: 128 },
    task: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 1, maxLength: MAX_TASK_NAME_LENGTH },
        prompt: { type: 'string', minLength: 1, maxLength: MAX_TASK_PROMPT_LENGTH },
        schedule: {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: ['daily', 'weekly', 'once', 'cron'] },
            times: { type: 'array', maxItems: 16, items: { type: 'string' } },
            weekdays: { type: 'array', maxItems: 7, items: { type: 'number', minimum: 0, maximum: 6 } },
            date: { type: 'string' },
            time: { type: 'string' },
            cron: { type: 'string', maxLength: 200 },
            timezone: { type: 'string' },
          },
          required: ['kind', 'timezone'],
          additionalProperties: false,
        },
        enabled: { type: 'boolean' },
        providerID: { type: 'string' },
        modelID: { type: 'string' },
        variant: { type: 'string' },
        useDefaults: { type: 'boolean' },
        targetSessionId: { type: 'string' },
        runInWorktree: { type: 'boolean' },
        baseBranch: { type: 'string' },
        cleanupWorktree: { type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
  required: ['action'],
  additionalProperties: false,
};
// SAFETY: Pi validates tool arguments against this JSON Schema through TypeBox, whose schema type is structural.
const toolParameters = parameters as ToolDefinition['parameters'];

const argumentSchema = z.object({
  action: z.enum(['list', 'create', 'update', 'delete', 'run']),
  taskId: z.string().min(1).max(128).optional(),
  task: taskSchema.optional(),
}).strict();

export type ScheduleArguments = z.infer<typeof argumentSchema>;

interface ScheduleToolResult {
  content: Array<{ type: 'text'; text: string }>;
  details: unknown;
  isError?: true;
}

const textResult = <Details>(text: string, details: Details): ScheduleToolResult => ({
  content: [{ type: 'text' as const, text }],
  details,
});

const fail = (message: string): ScheduleToolResult => ({
  content: [{ type: 'text' as const, text: `pialo_schedule failed: ${message}` }],
  details: { error: message },
  isError: true,
});

const toInput = (task: ScheduledTask, patch: z.infer<typeof taskSchema>): ScheduledTaskInput => {
  const execution = { ...task.execution };
  if (patch.prompt !== undefined) execution.prompt = patch.prompt;
  if (patch.providerID !== undefined) execution.providerID = patch.providerID;
  if (patch.modelID !== undefined) execution.modelID = patch.modelID;
  if (patch.variant !== undefined) execution.variant = patch.variant;
  if (patch.useDefaults !== undefined) execution.useDefaults = patch.useDefaults;
  if ((patch.providerID !== undefined || patch.modelID !== undefined) && patch.useDefaults === undefined) {
    execution.useDefaults = false;
  }
  const input: ScheduledTaskInput = {
    id: task.id,
    name: patch.name ?? task.name,
    schedule: patch.schedule ?? task.schedule,
    enabled: patch.enabled ?? task.enabled,
    execution,
  };
  if (patch.targetSessionId !== undefined) input.targetSessionId = patch.targetSessionId;
  else if (task.targetSessionId) input.targetSessionId = task.targetSessionId;
  if (patch.runInWorktree !== undefined) input.runInWorktree = patch.runInWorktree;
  if (patch.baseBranch !== undefined) input.baseBranch = patch.baseBranch;
  if (patch.cleanupWorktree !== undefined) input.cleanupWorktree = patch.cleanupWorktree;
  return input;
};

export interface ScheduleExtensionDependencies {
  directory: string;
  scheduledTaskService: Pick<
    ReturnType<typeof createScheduledTaskService>,
    'resolveProjectID' | 'list' | 'upsert' | 'remove' | 'run'
  >;
  isEnabled?: () => Promise<boolean>;
  log?: { warn: (message: string, error?: Error) => void };
}

export interface ScheduleExtensionApi extends ToolLoadoutApi {
  registerTool: (tool: ToolDefinition) => void;
  on: (event: 'before_agent_start', handler: (event: ToolGateEvent, ctx: ToolGateContext) => Promise<void>) => void;
}

export const createScheduleExtension = (dependencies: ScheduleExtensionDependencies) => (
  (pi: ScheduleExtensionApi): void => {
    const isEnabled = () => dependencies.isEnabled?.() ?? Promise.resolve(true);
    const projectID = async () => {
      try {
        return await dependencies.scheduledTaskService.resolveProjectID({ directory: dependencies.directory });
      } catch (error) {
        throw new Error(error instanceof Error ? error.message : 'This session directory does not belong to a project');
      }
    };

    pi.registerTool({
      name: SCHEDULE_TOOL,
      label: 'Scheduled tasks',
      description:
        'List, create, update, delete or run this project\'s scheduled tasks. Work is locked to the project of the current session directory.',
      parameters: toolParameters,
      executionMode: 'sequential',
      async execute(_toolCallId, rawArguments): Promise<ScheduleToolResult> {
        const parsed = argumentSchema.safeParse(rawArguments);
        if (!parsed.success) return fail(parsed.error.issues.map((issue) => issue.message).join('; '));
        const input = parsed.data;
        try {
          if (!(await isEnabled())) return fail('The scheduled tasks tool is turned off in settings');
          const owner = await projectID();
          if (input.action === 'list') {
            const tasks = await dependencies.scheduledTaskService.list(owner);
            return textResult(JSON.stringify(tasks, null, 2), { tasks });
          }
          if (input.action === 'create') {
            if (!input.task) return fail('create needs task');
            const { name, prompt, schedule } = input.task;
            if (!name || !prompt || !schedule) return fail('create needs name, prompt and schedule');
            const execution: ScheduledTaskExecution = { prompt };
            if (input.task.providerID !== undefined) execution.providerID = input.task.providerID;
            if (input.task.modelID !== undefined) execution.modelID = input.task.modelID;
            if (input.task.variant !== undefined) execution.variant = input.task.variant;
            if (input.task.useDefaults !== undefined) execution.useDefaults = input.task.useDefaults;
          if (!input.task.targetSessionId && execution.useDefaults === undefined && execution.providerID === undefined && execution.modelID === undefined) {
              execution.useDefaults = true;
            }
            const createInput: ScheduledTaskInput = {
              name,
              schedule,
              enabled: input.task.enabled ?? true,
              execution,
            };
            if (input.task.targetSessionId !== undefined) createInput.targetSessionId = input.task.targetSessionId;
            if (input.task.runInWorktree !== undefined) createInput.runInWorktree = input.task.runInWorktree;
            if (input.task.baseBranch !== undefined) createInput.baseBranch = input.task.baseBranch;
            if (input.task.cleanupWorktree !== undefined) createInput.cleanupWorktree = input.task.cleanupWorktree;
            const result = await dependencies.scheduledTaskService.upsert(owner, createInput);
            return textResult(JSON.stringify({ task: result.task }, null, 2), result);
          }
          if (!input.taskId) return fail(`${input.action} needs taskId`);
          if (input.action === 'run') {
            const result = await dependencies.scheduledTaskService.run(owner, input.taskId);
            return textResult(JSON.stringify(result), result);
          }
          const tasks = await dependencies.scheduledTaskService.list(owner);
          const existing = tasks.find((task) => task.id === input.taskId);
          if (!existing) return fail(`Task not found: ${input.taskId}`);
          if (existing.loopFile) return fail('Loop tasks are managed by their .agents/loops markdown file');
          if (input.action === 'delete') {
            const remaining = await dependencies.scheduledTaskService.remove(owner, input.taskId);
            return textResult(JSON.stringify({ removed: input.taskId, tasks: remaining }), { tasks: remaining });
          }
          if (!input.task) return fail('update needs task');
           const result = await dependencies.scheduledTaskService.upsert(owner, toInput(existing, input.task), existing);
          return textResult(JSON.stringify({ task: result.task }, null, 2), result);
        } catch (error) {
          return fail(error instanceof Error ? error.message : String(error));
        }
      },
    });

    pi.on('before_agent_start', async (event, ctx): Promise<void> => {
      try {
        await applyToolSettingGate(pi, event, ctx, {
          enabled: isEnabled(),
          toolNames: [SCHEDULE_TOOL],
          entryType: SCHEDULE_TOOLS_ENTRY,
        });
      } catch (error) {
        dependencies.log?.warn('Scheduled task tool gate failed', error instanceof Error ? error : new Error(String(error)));
      }
    });
  }
);
