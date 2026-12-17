import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';

import type { ExtensionAPI, InlineExtension, ToolDefinition } from '@earendil-works/pi-coding-agent';
import type { BackgroundCommandStatus, WireBackgroundCommand, WireJson } from '@pialo/contracts';

import { isString } from '../shared/object-guards.js';
import { signalProcessTree, type ProcessTreeSpawn } from '../shared/terminate-process-tree.js';
import { applyToolSettingGate } from './extensions/tool-setting-gate.js';
import type { BoundedSettleResult } from './bounded-settle.js';
import type { TurnOrigin } from './prompt-display.js';

export const BACKGROUND_COMMAND_TOOL = 'background_command';
const BACKGROUND_COMMANDS_TOOLS_ENTRY = 'pialo-background-commands-tools';
const USER_STOP_GUIDANCE = 'Do not restart it unless the user explicitly asks you to.';

const MAX_RUNNING = 8;
const MAX_FINISHED = 20;
const TAIL_BYTES = 4096;
const TAIL_LINES = 40;
const KILL_GRACE_MS = 2_000;
const SHUTDOWN_TIMEOUT_MS = 5_000;
const SESSION_DISPOSE_TIMEOUT_MS = 1_500;
const SIGKILL_CONFIRM_MS = 1_000;
const PIPE_DRAIN_MS = 1_000;
const GROUP_POLL_MS = 25;
const STOP_SLACK_MS = 250;

export type BackgroundCommandSpawnOptions = SpawnOptions & {
  detached: boolean;
  shell: boolean;
  stdio: ['ignore', 'pipe', 'pipe'];
};

export interface BackgroundCommandTimings {
  killGraceMs: number;
  sigkillConfirmMs: number;
  pipeDrainMs: number;
  pollMs: number;
}

const DEFAULT_TIMINGS: BackgroundCommandTimings = {
  killGraceMs: KILL_GRACE_MS,
  sigkillConfirmMs: SIGKILL_CONFIRM_MS,
  pipeDrainMs: PIPE_DRAIN_MS,
  pollMs: GROUP_POLL_MS,
};

type StopSource = 'user' | 'agent';

interface CommandSession {
  records: Map<string, CommandRecord>;
  userStoppedCommands: Set<string>;
}

interface CommandRecord {
  id: string;
  sessionId: string;
  directory: string;
  command: string;
  child: ChildProcess | null;
  status: BackgroundCommandStatus;
  startedAt: number;
  endedAt?: number;
  exitCode?: number;
  tail: string;
  truncated: boolean;
  spawned: boolean;
  exited: boolean;
  settled: boolean;
  settledSeq?: number;
  requestedStop?: StopSource | 'system';
  pipesClosed: boolean;
  abandoned: boolean;
  startupError: string | undefined;
  groupTimer: NodeJS.Timeout | undefined;
  drainTimer: NodeJS.Timeout | undefined;
  termination: Promise<boolean> | undefined;
}

export interface BackgroundCommandsDependencies {
  publishResources: (sessionId: string) => void;
  sendCompletion: (
    sessionId: string,
    text: string,
    details: WireJson,
    options?: { wakeIfIdle?: boolean },
  ) => void;
  spawn?: (command: string, options: BackgroundCommandSpawnOptions) => ChildProcess;
  kill?: (pid: number, signal: NodeJS.Signals) => boolean;
  spawnProcessTree?: ProcessTreeSpawn;
  timings?: Partial<BackgroundCommandTimings>;
  isEnabled?: () => Promise<boolean>;
  log?: { warn: (message: string, error?: Error) => void };
}

export interface BackgroundCommandsRuntime {
  factories: (sessionId: string, directory: string) => InlineExtension[];
  snapshot: (sessionId: string) => WireBackgroundCommand[];
  output: (sessionId: string, commandId: string) => { command: WireBackgroundCommand; output: string } | null;
  stop: (sessionId: string, commandId: string) => Promise<boolean>;
  onUserMessageStarted: (sessionId: string, origin: TurnOrigin) => void;
  dispose: (sessionId: string) => Promise<BoundedSettleResult>;
  shutdownAll: (timeoutMs?: number) => Promise<BoundedSettleResult>;
}

const parameters = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['start', 'list', 'output', 'stop'] },
    command: { type: 'string' },
    commandId: { type: 'string' },
  },
  required: ['action'],
  additionalProperties: false,
};
// SAFETY: Pi validates tool arguments against this JSON schema through TypeBox.
const toolParameters = parameters as ToolDefinition['parameters'];

function viewOf(record: CommandRecord): WireBackgroundCommand {
  const view: WireBackgroundCommand = {
    id: record.id,
    command: record.command,
    status: record.status,
    startedAt: record.startedAt,
    truncated: record.truncated,
    directory: record.directory,
  };
  if (record.endedAt !== undefined) view.endedAt = record.endedAt;
  if (record.exitCode !== undefined) view.exitCode = record.exitCode;
  return view;
}

function trimTail(text: string) {
  let tail = text;
  let truncated = false;
  if (Buffer.byteLength(tail, 'utf8') > TAIL_BYTES) {
    const bytes = Buffer.from(tail, 'utf8');
    let start = bytes.length - TAIL_BYTES;
    while (start < bytes.length && ((bytes[start] ?? 0) & 0xc0) === 0x80) start += 1;
    tail = bytes.subarray(start).toString('utf8');
    truncated = true;
  }
  const lines = tail.split('\n');
  if (lines.length > TAIL_LINES) {
    tail = lines.slice(-TAIL_LINES).join('\n');
    truncated = true;
  }
  return { tail, truncated };
}

function appendTail(record: CommandRecord, chunk: string): void {
  if (chunk.length === 0) return;
  const next = trimTail(record.tail + chunk);
  record.tail = next.tail;
  if (next.truncated) record.truncated = true;
}

export function createBackgroundCommandsRuntime(
  dependencies: BackgroundCommandsDependencies,
): BackgroundCommandsRuntime {
  const sessions = new Map<string, CommandSession>();
  const disposals = new Map<string, Promise<BoundedSettleResult>>();
  const timings: BackgroundCommandTimings = { ...DEFAULT_TIMINGS, ...dependencies.timings };
  const spawnChild = dependencies.spawn ?? spawn;
  const spawnProcessTree = dependencies.spawnProcessTree ?? spawn;
  const kill = dependencies.kill ?? ((pid: number, signal: NodeJS.Signals): boolean => {
    try {
      process.kill(pid, signal);
      return true;
    } catch {
      return false;
    }
  });
  let shutdown: Promise<BoundedSettleResult> | undefined;
  let settleSequence = 0;

  const sessionOf = (sessionId: string): CommandSession => {
    const existing = sessions.get(sessionId);
    if (existing) return existing;
    const created: CommandSession = { records: new Map(), userStoppedCommands: new Set() };
    sessions.set(sessionId, created);
    return created;
  };

  const isQuiet = (sessionId: string): boolean => shutdown !== undefined || disposals.has(sessionId);

  const runningCount = (records: Map<string, CommandRecord>): number => {
    let running = 0;
    for (const record of records.values()) if (!record.settled) running += 1;
    return running;
  };

  const trimFinished = (records: Map<string, CommandRecord>): void => {
    const finished = [...records.values()]
      .filter((record) => record.settled && !record.abandoned)
      .sort((left, right) => (left.settledSeq ?? 0) - (right.settledSeq ?? 0));
    while (finished.length > MAX_FINISHED) {
      const oldest = finished.shift();
      if (oldest) records.delete(oldest.id);
    }
  };

  const groupAlive = (record: CommandRecord): boolean => {
    const child = record.child;
    if (child === null || child.pid === undefined) return false;
    if (process.platform === 'win32') return !record.exited;
    try {
      process.kill(-child.pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  const signalTree = (record: CommandRecord, signal: 'SIGTERM' | 'SIGKILL'): void => {
    signalProcessTree(record.child, signal, { platform: process.platform, spawnImpl: spawnProcessTree, kill });
  };

  const waitForGroupGone = async (record: CommandRecord, timeoutMs: number): Promise<boolean> => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (!groupAlive(record)) return true;
      if (Date.now() >= deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, timings.pollMs));
    }
  };

  const waitForSettled = async (record: CommandRecord, timeoutMs: number): Promise<boolean> => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (record.settled) return true;
      if (Date.now() >= deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, timings.pollMs));
    }
  };

  const canSettle = (record: CommandRecord): boolean => (
    record.exited
    && (record.pipesClosed || !groupAlive(record))
    && (!record.requestedStop || !groupAlive(record))
  );

  const sendCompletion = (record: CommandRecord): void => {
    const { id: commandId, status, requestedStop } = record;
    const details: WireJson = { commandId, status };
    let text: string;
    if (requestedStop === 'user' || requestedStop === 'agent') {
      details.stoppedBy = requestedStop;
      text = `The ${requestedStop} stopped background command ${commandId}.`;
      if (requestedStop === 'user') text += ` ${USER_STOP_GUIDANCE}`;
    } else if (requestedStop === 'system') {
      text = `Background command ${commandId} stopped.`;
    } else {
      const detail = record.exitCode === undefined ? '' : ` with exit code ${record.exitCode}`;
      const outcome = status === 'exited' ? 'finished' : 'failed';
      text = `Background command ${commandId} ${outcome}${detail}. Review its output with background_command output ${commandId}.`;
    }
    dependencies.sendCompletion(record.sessionId, text, details, { wakeIfIdle: !requestedStop });
  };

  const settleRecord = (record: CommandRecord): void => {
    if (record.settled || record.abandoned) return;
    record.settled = true;
    record.settledSeq = ++settleSequence;
    record.endedAt = Date.now();
    if (record.groupTimer) clearTimeout(record.groupTimer);
    if (record.drainTimer) clearTimeout(record.drainTimer);
    record.groupTimer = undefined;
    record.drainTimer = undefined;
    record.termination = undefined;
    if (record.requestedStop) record.status = 'stopped';
    else record.status = record.spawned && record.exitCode === 0 ? 'exited' : 'failed';
    record.child = null;
    trimFinished(sessionOf(record.sessionId).records);
    if (!isQuiet(record.sessionId)) sendCompletion(record);
    dependencies.publishResources(record.sessionId);
  };

  const settleWhenDrained = (record: CommandRecord): void => {
    if (record.settled || record.abandoned) return;
    if (!canSettle(record)) return;
    if (record.pipesClosed) {
      if (record.drainTimer) {
        clearTimeout(record.drainTimer);
        record.drainTimer = undefined;
      }
      settleRecord(record);
      return;
    }
    if (record.drainTimer) return;
    const child = record.child;
    if (!child?.stdout && !child?.stderr) {
      settleRecord(record);
      return;
    }
    record.drainTimer = setTimeout(() => {
      record.drainTimer = undefined;
      record.truncated = true;
      child.stdout?.destroy();
      child.stderr?.destroy();
      if (canSettle(record)) settleRecord(record);
    }, timings.pipeDrainMs);
    record.drainTimer.unref?.();
  };

  const watchGroup = (record: CommandRecord): void => {
    if (record.settled || record.abandoned || record.groupTimer) return;
    if (!groupAlive(record)) {
      settleWhenDrained(record);
      return;
    }
    record.groupTimer = setTimeout(() => {
      record.groupTimer = undefined;
      watchGroup(record);
    }, timings.pollMs);
    record.groupTimer.unref?.();
  };

  const startTermination = (record: CommandRecord, source: StopSource | 'system'): Promise<boolean> => {
    if (record.termination) return record.termination;
    record.requestedStop = source;
    const termination = (async (): Promise<boolean> => {
      signalTree(record, 'SIGTERM');
      if (await waitForGroupGone(record, timings.killGraceMs)) {
        settleWhenDrained(record);
        return true;
      }
      signalTree(record, 'SIGKILL');
      if (!(await waitForGroupGone(record, timings.sigkillConfirmMs))) return false;
      settleWhenDrained(record);
      return true;
    })().then((gone) => {
      if (!gone && record.termination === termination) record.termination = undefined;
      return gone;
    });
    record.termination = termination;
    return termination;
  };

  const stopRecord = async (record: CommandRecord, source: StopSource): Promise<boolean> => {
    if (record.settled) return false;
    const draining = !record.requestedStop && record.exited && !groupAlive(record);
    if (!draining) {
      if (source === 'user') sessionOf(record.sessionId).userStoppedCommands.add(record.command);
      startTermination(record, source);
    }
    const settled = await waitForSettled(
      record,
      timings.killGraceMs + timings.sigkillConfirmMs + timings.pipeDrainMs + STOP_SLACK_MS,
    );
    if (settled) return !draining;
    throw new Error(`Background command ${record.id} did not stop in time. Retry the stop request.`);
  };

  const shutdownRecords = async (
    records: readonly CommandRecord[],
    timeoutMs: number,
  ): Promise<BoundedSettleResult> => {
    const active = records.filter((record) => !record.settled);
    if (active.length === 0) return { settled: true, timedOut: false, failed: 0 };
    for (const record of active) void startTermination(record, 'system');
    const first = await Promise.all(active.map((record) => waitForSettled(record, timeoutMs)));
    const survivors = active.filter((_record, index) => first[index] !== true);
    if (survivors.length === 0) return { settled: true, timedOut: false, failed: 0 };
    for (const record of survivors) if (groupAlive(record)) signalTree(record, 'SIGKILL');
    const afterKill = await Promise.all(survivors.map((record) => (
      waitForSettled(record, timings.sigkillConfirmMs + timings.pipeDrainMs)
    )));
    const failed = afterKill.filter((settled) => !settled).length;
    return { settled: failed === 0, timedOut: true, failed };
  };

  const toolError = (text: string) => ({ content: [{ type: 'text' as const, text }], details: {}, isError: true });
  const isEnabled = () => dependencies.isEnabled?.() ?? Promise.resolve(true);

  const factories = (sessionId: string, directory: string): InlineExtension[] => [
    {
      name: 'pialo-background-commands',
      hidden: true,
      factory: (pi: ExtensionAPI): void => {
        pi.registerTool<typeof parameters, unknown>({
          name: BACKGROUND_COMMAND_TOOL,
          label: 'Background command',
          description:
            'Start and manage long-running shell commands in the background. Actions: start, list, output, stop.',
          parameters: toolParameters,
          async execute(_toolCallId, rawArguments) {
            // SAFETY: the tool schema above validates these argument fields before execute runs.
            const args = rawArguments as { action?: string; command?: string; commandId?: string };
            try {
              if (!(await isEnabled())) return toolError('The background command tool is turned off in settings.');
            } catch (error) {
              return toolError(`The background command tool is turned off in settings: ${error instanceof Error ? error.message : String(error)}`);
            }
            const { records, userStoppedCommands } = sessionOf(sessionId);
            switch (args.action) {
              case 'start': {
                if (shutdown || disposals.has(sessionId)) {
                  return toolError('Background commands are shutting down.');
                }
                if (!isString(args.command) || args.command.trim().length === 0) {
                  return toolError('A command is required.');
                }
                if (userStoppedCommands.has(args.command)) {
                  return toolError(`The user requested a stop for this background command. ${USER_STOP_GUIDANCE}`);
                }
                if (runningCount(records) >= MAX_RUNNING) {
                  return toolError(`At most ${MAX_RUNNING} background commands may run at once.`);
                }
                const id = `bg-${randomUUID()}`;
                const record: CommandRecord = {
                  id,
                  sessionId,
                  directory,
                  command: args.command,
                  child: null,
                  status: 'running',
                  startedAt: Date.now(),
                  tail: '',
                  truncated: false,
                  spawned: false,
                  exited: false,
                  settled: false,
                  pipesClosed: false,
                  abandoned: false,
                  groupTimer: undefined,
                  drainTimer: undefined,
                  termination: undefined,
                  startupError: undefined,
                };
                records.set(id, record);
                let child: ChildProcess;
                try {
                  child = spawnChild(args.command, {
                    cwd: directory,
                    shell: true,
                    detached: process.platform !== 'win32',
                    stdio: ['ignore', 'pipe', 'pipe'],
                    windowsHide: true,
                  });
                } catch (error) {
                  record.abandoned = true;
                  records.delete(id);
                  return toolError(`Background command ${id} could not start: ${error instanceof Error ? error.message : String(error)}`);
                }
                record.child = child;
                const stdout = new StringDecoder('utf8');
                const stderr = new StringDecoder('utf8');
                child.stdout?.on('data', (chunk: Buffer) => {
                  if (record.settled) return;
                  appendTail(record, stdout.write(chunk));
                });
                child.stdout?.on('end', () => {
                  if (record.settled) return;
                  appendTail(record, stdout.end());
                });
                child.stderr?.on('data', (chunk: Buffer) => {
                  if (record.settled) return;
                  appendTail(record, stderr.write(chunk));
                });
                child.stderr?.on('end', () => {
                  if (record.settled) return;
                  appendTail(record, stderr.end());
                });
                child.once('error', (error) => {
                  if (!record.spawned) {
                    record.startupError = error.message;
                    return;
                  }
                  appendTail(record, `\n${error.message}\n`);
                  if (!record.exited) {
                    record.exited = true;
                    watchGroup(record);
                  }
                });
                child.once('exit', (code, signal) => {
                  record.exited = true;
                  if (code !== null) record.exitCode = code;
                  if (signal !== null) appendTail(record, `\nterminated by ${signal}\n`);
                  if (record.settled || record.abandoned) return;
                  if (canSettle(record)) {
                    settleWhenDrained(record);
                    return;
                  }
                  if (groupAlive(record)) watchGroup(record);
                });
                child.once('close', () => {
                  record.pipesClosed = true;
                  if (canSettle(record)) settleWhenDrained(record);
                  else if (record.exited && groupAlive(record)) watchGroup(record);
                });
                const started = await new Promise<boolean>((resolve) => {
                  child.once('spawn', () => {
                    record.spawned = true;
                    resolve(true);
                  });
                  child.once('error', () => resolve(false));
                });
                if (!started) {
                  record.abandoned = true;
                  record.settled = true;
                  record.child = null;
                  records.delete(id);
                  child.stdout?.destroy();
                  child.stderr?.destroy();
                  return toolError(`Background command ${id} could not start: ${record.startupError ?? 'unknown error'}`);
                }
                dependencies.publishResources(sessionId);
                return {
                  content: [{ type: 'text', text: `Started background command ${id}: ${args.command}` }],
                  details: { commandId: id },
                };
              }
              case 'list':
                return {
                  content: [{
                    type: 'text',
                    text: [...records.values()].map((record) => `${record.id} [${record.status}] ${record.command}`).join('\n') || 'No background commands have run.',
                  }],
                  details: { commands: [...records.values()].map(viewOf) },
                };
              case 'output': {
                const record = args.commandId === undefined ? undefined : records.get(args.commandId);
                if (!record) return toolError('Unknown background command.');
                return {
                  content: [{ type: 'text', text: record.tail || '(no output yet)' }],
                  details: { command: viewOf(record), output: record.tail },
                };
              }
              case 'stop': {
                const record = args.commandId === undefined ? undefined : records.get(args.commandId);
                if (!record) return toolError('Unknown background command.');
                try {
                  const stopped = await stopRecord(record, 'agent');
                  return {
                    content: [{ type: 'text', text: stopped ? `Stopped ${record.id}.` : `${record.id} is not running.` }],
                    details: { stopped },
                  };
                } catch (error) {
                  return toolError(error instanceof Error ? error.message : String(error));
                }
              }
              default:
                return toolError('Unknown background_command action.');
            }
          },
        });

        pi.on('before_agent_start', async (event, ctx): Promise<void> => {
          try {
            await applyToolSettingGate(pi, event, ctx, {
              enabled: isEnabled(),
              toolNames: [BACKGROUND_COMMAND_TOOL],
              entryType: BACKGROUND_COMMANDS_TOOLS_ENTRY,
            });
          } catch (error) {
            dependencies.log?.warn('Background command tool gate failed', error instanceof Error ? error : new Error(String(error)));
          }
        });
      },
    },
  ];

  return {
    factories,
    snapshot: (sessionId) => [...(sessions.get(sessionId)?.records.values() ?? [])].map(viewOf),
    output: (sessionId, commandId) => {
      const record = sessions.get(sessionId)?.records.get(commandId);
      return record ? { command: viewOf(record), output: record.tail } : null;
    },
    stop: async (sessionId, commandId) => {
      const record = sessions.get(sessionId)?.records.get(commandId);
      if (!record) return false;
      return stopRecord(record, 'user');
    },
    onUserMessageStarted: (sessionId, origin) => {
      if (origin === 'user') sessions.get(sessionId)?.userStoppedCommands.clear();
    },
    dispose: async (sessionId) => {
      const inProgress = disposals.get(sessionId);
      if (inProgress) return inProgress;
      const session = sessions.get(sessionId);
      if (!session) return { settled: true, timedOut: false, failed: 0 };
      const task = shutdownRecords([...session.records.values()], SESSION_DISPOSE_TIMEOUT_MS).then((outcome) => {
        if (outcome.settled) sessions.delete(sessionId);
        return outcome;
      }).finally(() => disposals.delete(sessionId));
      disposals.set(sessionId, task);
      return task;
    },
    shutdownAll: (timeoutMs = SHUTDOWN_TIMEOUT_MS) => {
      shutdown ??= shutdownRecords([...sessions.values()].flatMap(({ records }) => [...records.values()]), timeoutMs)
        .then((outcome) => {
          if (outcome.settled) sessions.clear();
          return outcome;
        });
      return shutdown;
    },
  };
}
