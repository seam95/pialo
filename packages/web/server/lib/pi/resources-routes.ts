import { z } from 'zod';
import type { SessionResourcesSnapshot, WireJson, WsMethodName } from '@pialo/contracts';

import { InvalidLogReadParamsError } from './background-command-log.js';
import type { BackgroundCommandsRuntime } from './background-commands.js';
import { PiHostError, errorMessageOf } from './errors.js';
import type { SubagentsRuntime } from './subagents-host.js';
import type { SubsessionsRuntime } from './subsessions-host.js';

const sessionId = z.string().min(1);
const childSessionId = z.string().min(1);
const commandId = z.string().min(1);
const backgroundCommandOutputParams = z.object({
  sessionId,
  commandId,
  beforeLine: z.number().int().safe().min(1).optional(),
  fromLine: z.number().int().safe().min(1).optional(),
  limit: z.number().int().safe().min(1).max(2000).optional(),
  maxBytes: z.number().int().safe().min(256).max(65536).optional(),
  ifTotalBytesChanged: z.number().int().safe().min(0).optional(),
}).strict().refine(
  (value) => value.beforeLine === undefined || value.fromLine === undefined,
  { message: 'beforeLine and fromLine cannot be used together' },
);

export const RESOURCES_METHODS: ReadonlySet<WsMethodName> = new Set<WsMethodName>([
  'session.resources',
  'subagent.list',
  'subagent.transcript',
  'subagent.readTarget',
  'subagent.stop',
  'subagent.result',
  'subagent.resume',
  'subagent.promote',
  'backgroundCommand.output',
  'backgroundCommand.stop',
]);

function parse<Schema extends z.ZodType>(schema: Schema, params: WireJson): z.infer<Schema> {
  const parsed = schema.safeParse(params);
  if (!parsed.success) {
    throw new PiHostError('INVALID_PARAMS', parsed.error.issues.map((issue) => issue.message).join('; '));
  }
  return parsed.data;
}

function wire<Value>(value: Value): WireJson {
  // SAFETY: resource results are assembled from contract values and JSON primitives.
  return value as WireJson;
}

export interface SessionResourcesPublisherDependencies {
  subagents: SubagentsRuntime;
  background: BackgroundCommandsRuntime;
  refreshState: (sessionId: string) => void;
  pushResources: (sessionId: string, resources: SessionResourcesSnapshot) => void;
}

export function createSessionResourcesPublisher(
  dependencies: SessionResourcesPublisherDependencies,
): (sessionId: string) => void {
  const publishSeq = new Map<string, number>();
  return (sessionId: string): void => {
    const seq = (publishSeq.get(sessionId) ?? 0) + 1;
    publishSeq.set(sessionId, seq);
    dependencies.refreshState(sessionId);
    void dependencies.subagents.listAll(sessionId).then((subagents) => {
      if (publishSeq.get(sessionId) !== seq) return;
      dependencies.pushResources(sessionId, {
        sessionId,
        subagents,
        backgroundCommands: dependencies.background.snapshot(sessionId),
      });
    });
  };
}

export interface ResourcesRoutesDependencies {
  subagents: SubagentsRuntime;
  subsessions: Pick<SubsessionsRuntime, 'promoteSubagent'>;
  background: Pick<BackgroundCommandsRuntime, 'snapshot' | 'stop' | 'output'>;
}

export interface ResourcesRoutes {
  handles: (method: WsMethodName) => boolean;
  handleRequest: (method: WsMethodName, params: WireJson) => Promise<WireJson>;
}

export function createResourcesRoutes(dependencies: ResourcesRoutesDependencies): ResourcesRoutes {
  return {
    handles: (method) => RESOURCES_METHODS.has(method),
    handleRequest: async (method, params) => {
      switch (method) {
        case 'session.resources': {
          const input = parse(z.object({ sessionId }), params);
          return wire({
            sessionId: input.sessionId,
            subagents: await dependencies.subagents.listAll(input.sessionId),
            backgroundCommands: dependencies.background.snapshot(input.sessionId),
          });
        }
        case 'subagent.list': {
          const input = parse(z.object({ sessionId }), params);
          return wire({ subagents: await dependencies.subagents.listAll(input.sessionId) });
        }
        case 'subagent.transcript': {
          const input = parse(z.object({ sessionId, childSessionId }), params);
          const transcript = await dependencies.subagents.transcript(input.sessionId, input.childSessionId);
          if (!transcript) throw new PiHostError('SESSION_NOT_FOUND', 'Unknown subagent');
          return wire(transcript);
        }
        case 'subagent.readTarget': {
          const input = parse(z.object({
            ownerSessionId: sessionId,
            ownerDirectory: z.string().min(1),
            childSessionId,
            entryId: z.string().min(1),
          }), params);
          const window = await dependencies.subagents.readTarget(input);
          if (!window) throw new PiHostError('SESSION_NOT_FOUND', 'Unknown subagent or target');
          return wire(window);
        }
        case 'subagent.stop': {
          const input = parse(z.object({
            sessionId,
            childSessionId,
            executionId: z.string().min(1).optional(),
          }), params);
          return wire({
            stopped: dependencies.subagents.stop(input.sessionId, input.childSessionId, input.executionId, 'user'),
          });
        }
        case 'subagent.result': {
          const input = parse(z.object({
            sessionId,
            childSessionId,
            executionId: z.string().min(1).optional(),
          }), params);
          const result = await dependencies.subagents.result(
            input.sessionId,
            input.childSessionId,
            input.executionId,
          );
          if (!result) throw new PiHostError('SESSION_NOT_FOUND', 'Unknown subagent or execution');
          return wire(result);
        }
        case 'subagent.resume': {
          const input = parse(z.object({
            sessionId,
            childSessionId,
            task: z.string().min(1),
            description: z.string().optional(),
            model: z.string().min(1).optional(),
            thinking: z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']).optional(),
            background: z.boolean().optional(),
          }), params);
          const execution = await dependencies.subagents.resumeSubagent({
            parentSessionId: input.sessionId,
            childSessionId: input.childSessionId,
            task: input.task,
            description: input.description,
            model: input.model,
            thinking: input.thinking,
            background: input.background,
          });
          return wire({ execution });
        }
        case 'subagent.promote': {
          const input = parse(z.object({ sessionId, directory: z.string().min(1), childSessionId }), params);
          const session = await dependencies.subsessions.promoteSubagent({
            ownerSessionId: input.sessionId,
            ownerDirectory: input.directory,
            childSessionId: input.childSessionId,
          });
          return wire({ session });
        }
        case 'backgroundCommand.output': {
          const input = parse(backgroundCommandOutputParams, params);
          const options: import('@pialo/contracts').BackgroundCommandOutputOptions = {};
          if (input.beforeLine !== undefined) options.beforeLine = input.beforeLine;
          if (input.fromLine !== undefined) options.fromLine = input.fromLine;
          if (input.limit !== undefined) options.limit = input.limit;
          if (input.maxBytes !== undefined) options.maxBytes = input.maxBytes;
          if (input.ifTotalBytesChanged !== undefined) options.ifTotalBytesChanged = input.ifTotalBytesChanged;
          let output: import('@pialo/contracts').BackgroundCommandOutputResult | null;
          try {
            output = await dependencies.background.output(
              input.sessionId,
              input.commandId,
              Object.keys(options).length > 0 ? options : undefined,
            );
          } catch (error) {
            if (error instanceof InvalidLogReadParamsError) {
              throw new PiHostError('INVALID_PARAMS', error.message);
            }
            throw new PiHostError('INTERNAL_ERROR', errorMessageOf(error));
          }
          if (!output) throw new PiHostError('SESSION_NOT_FOUND', 'Unknown background command');
          return wire(output);
        }
        case 'backgroundCommand.stop': {
          const input = parse(z.object({ sessionId, commandId }), params);
          try {
            return wire({ stopped: await dependencies.background.stop(input.sessionId, input.commandId) });
          } catch (error) {
            throw new PiHostError('SESSION_BUSY', errorMessageOf(error));
          }
        }
        default:
          throw new PiHostError('UNKNOWN_METHOD', `Unknown resources method: ${String(method)}`);
      }
    },
  };
}
