import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';

import { applyToolSettingGate, type ToolGateContext, type ToolGateEvent, type ToolLoadoutApi } from './tool-setting-gate.js';
import type { SessionWaitsSnapshot, WireJson } from '@pialo/contracts';
import type { ScriptWaitArgs } from '../session-waits-runtime.js';

import { isRecord, isString } from '../../shared/object-guards.js';

export const SESSION_WAIT_TOOL = 'session_wait';
const WAITS_TOOLS_ENTRY = 'pialo-waits-tools';

const timerArgsSchema = z.object({ minutes: z.number().int().min(1).max(1440) }).strict();
const scriptArgsSchema = z.object({
  code: z.string().min(1).max(8_000),
  minutes: z.number().int().min(1).max(1440),
  hours: z.number().int().min(1).max(168).optional(),
}).strict();

const argumentSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('start'),
    source: z.enum(['timer', 'script']),
    args: z.unknown(),
    label: z.string().trim().min(1).max(200).optional(),
  }).strict(),
  z.object({ action: z.literal('list') }).strict(),
  z.object({ action: z.literal('stop'), wait_id: z.string().min(1).max(128).optional() }).strict(),
]);

export type SessionWaitArguments = z.infer<typeof argumentSchema>;

const parameters = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['start', 'list', 'stop'], description: 'start begins a wait, list shows the active waits, stop cancels one or all.' },
    source: { type: 'string', enum: ['timer', 'script'], description: 'timer waits the given minutes; script reruns a read-only check on an interval.' },
    args: {
      type: 'object',
      properties: {
        minutes: { type: 'integer', minimum: 1, maximum: 1440, description: 'timer: minutes to wait; script: interval between checks.' },
        hours: { type: 'integer', minimum: 1, maximum: 168, description: 'script: total check window, default 24.' },
        code: { type: 'string', maxLength: 8000, description: 'script: read-only check body run with state and tools (sessionList/sessionInfo/sessionRead/gitStatus/now); return a non-empty string or { wake } to finish the wait.' },
      },
      additionalProperties: false,
    },
    label: { type: 'string', description: 'A short label shown on the wait strip.' },
    wait_id: { type: 'string', description: 'stop: the wait id; omit to stop all waits of this session.' },
  },
  additionalProperties: false,
};
// SAFETY: Pi validates tool arguments against this JSON schema through TypeBox.
const toolParameters = parameters as ToolDefinition['parameters'];

interface WaitToolResult {
  content: Array<{ type: 'text'; text: string }>;
  details: WireJson;
  isError?: true;
}

const fail = (text: string): WaitToolResult => ({ content: [{ type: 'text', text }], details: {}, isError: true });
const ok = (text: string, details: WireJson = {}): WaitToolResult => ({ content: [{ type: 'text', text }], details });

export interface SessionWaitsRuntimePort {
  startWait: (input: { sessionId: string; directory: string; source: 'timer' | 'script'; args: Record<string, WireJson>; label?: string | undefined }) => Promise<{ id: string }>;
  listWaits: (sessionId: string) => Promise<SessionWaitsSnapshot>;
  stopWait: (sessionId: string, waitId: string | undefined) => Promise<SessionWaitsSnapshot>;
}

export interface SessionWaitsExtensionDependencies {
  sessionId: string;
  directory: string;
  isEnabled: () => Promise<boolean>;
  runtime: SessionWaitsRuntimePort;
  log?: { warn: (message: string, error?: Error) => void };
}

export interface SessionWaitsExtensionApi extends ToolLoadoutApi {
  registerTool: (tool: ToolDefinition) => void;
  on: (event: 'before_agent_start', handler: (event: ToolGateEvent, ctx: ToolGateContext) => Promise<void>) => void;
}

const buildScriptArgs = (code: string, minutes: number, hours: number | undefined): ScriptWaitArgs => {
  const args: ScriptWaitArgs = { code, minutes };
  if (hours !== undefined) args.hours = hours;
  return args;
};

const argsDescription = [
  'Ways to start a wait:',
  '- source "timer": args { minutes: 1..1440 } — wake this session once after the wait.',
  '- source "script": args { code: 1..8000 chars, minutes: 1..1440 interval, hours?: 1..168 window (default 24) } — the host reruns the read-only check on an interval and wakes this session when it returns a non-empty string or { wake }, fails, or expires.',
].join('\n');

export const createSessionWaitsExtension = (dependencies: SessionWaitsExtensionDependencies) => (
  (pi: SessionWaitsExtensionApi): void => {
    pi.registerTool({
      name: SESSION_WAIT_TOOL,
      label: 'Wait and wake',
      description: `Schedule a wait that wakes this session without a model in the loop. ${argsDescription}`,
      parameters: toolParameters,
      executionMode: 'sequential',
      async execute(_toolCallId, rawArguments): Promise<WaitToolResult> {
        if (isRecord(rawArguments) && rawArguments.action === 'start' && !isString(rawArguments.source)) {
          return fail('start needs source: "timer" or "script"');
        }
        const parsed = argumentSchema.safeParse(rawArguments);
        if (!parsed.success) return fail(parsed.error.issues.map((issue) => issue.message).join('; '));
        const input = parsed.data;
        try {
          if (!(await dependencies.isEnabled())) return fail('The session wait tool is turned off in settings');
          if (input.action === 'list') {
            const snapshot = await dependencies.runtime.listWaits(dependencies.sessionId);
            const rows = snapshot.waits.length === 0
              ? 'No active waits.'
              : snapshot.waits.map((wait) => `- ${wait.waitId} [${wait.source}] "${wait.label}" ${wait.status}, next check ${new Date(wait.nextCheckAt).toISOString()}`).join('\n');
            const paused = snapshot.wakePausedReason === null ? '' : `\nAuto-wake is paused (${snapshot.wakePausedReason}); resume it with the banner button or a user message.`;
            return ok(`${rows}\n\n${argsDescription}${paused}`, { waits: snapshot.waits.length, wakePausedReason: snapshot.wakePausedReason });
          }
          if (input.action === 'stop') {
            const snapshot = await dependencies.runtime.stopWait(dependencies.sessionId, input.wait_id);
            return ok(input.wait_id === undefined ? 'Stopped all waits of this session.' : `Stopped wait ${input.wait_id}.`, { waits: snapshot.waits.length });
          }
          if (!isRecord(input.args)) return fail('start needs args');
          const raw = input.args;
          if (input.source === 'timer') {
            const parsedArgs = timerArgsSchema.safeParse(raw);
            if (!parsedArgs.success) return fail(`timer args must be { minutes: integer 1..1440 } (${parsedArgs.error.issues.map((issue) => issue.message).join('; ')})`);
            const wait = await dependencies.runtime.startWait({
              sessionId: dependencies.sessionId,
              directory: dependencies.directory,
              source: 'timer',
              args: { minutes: parsedArgs.data.minutes },
              label: input.label,
            });
            return ok(`Wait ${wait.id} started: this session wakes in ${parsedArgs.data.minutes} minute(s).`);
          }
          const parsedArgs = scriptArgsSchema.safeParse(raw);
          if (!parsedArgs.success) return fail(`script args must be { code: 1..8000 chars, minutes: 1..1440, hours?: 1..168 } (${parsedArgs.error.issues.map((issue) => issue.message).join('; ')})`);
          const wait = await dependencies.runtime.startWait({
            sessionId: dependencies.sessionId,
            directory: dependencies.directory,
            source: 'script',
            args: buildScriptArgs(parsedArgs.data.code, parsedArgs.data.minutes, parsedArgs.data.hours),
            label: input.label,
          });
          return ok(`Wait ${wait.id} started: the check runs every ${parsedArgs.data.minutes} minute(s) for up to ${parsedArgs.data.hours ?? 24} hour(s).`);
        } catch (error) {
          return fail(error instanceof Error ? error.message : String(error));
        }
      },
    });

    pi.on('before_agent_start', async (event, ctx): Promise<void> => {
      try {
        await applyToolSettingGate(pi, event, ctx, {
          enabled: dependencies.isEnabled(),
          toolNames: [SESSION_WAIT_TOOL],
          entryType: WAITS_TOOLS_ENTRY,
        });
      } catch (error) {
        dependencies.log?.warn('Session wait tool gate failed', error instanceof Error ? error : new Error(String(error)));
      }
    });
  }
);
