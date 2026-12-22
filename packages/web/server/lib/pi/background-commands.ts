import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import { z } from 'zod';

import type { ExtensionAPI, InlineExtension, ToolDefinition } from '@earendil-works/pi-coding-agent';
import type {
  BackgroundCommandOutputOptions,
  BackgroundCommandOutputResult,
  BackgroundCommandStatus,
  WireBackgroundCommand,
  WireJson,
} from '@pialo/contracts';

import { isString } from '../shared/object-guards.js';
import { signalProcessTree, type ProcessTreeSpawn } from '../shared/terminate-process-tree.js';
import { BackgroundCommandLog } from './background-command-log.js';
import type { BackgroundCommandLogStore } from './background-command-log-store.js';
import type { BoundedSettleResult } from './bounded-settle.js';
import { applyToolSettingGate } from './extensions/tool-setting-gate.js';
import type { TurnOrigin } from './prompt-display.js';

export const BACKGROUND_COMMAND_TOOL = 'background_command';
const BACKGROUND_COMMANDS_TOOLS_ENTRY = 'pialo-background-commands-tools';
const USER_STOP_GUIDANCE = 'Do not restart it unless the user explicitly asks you to.';

const MAX_RUNNING = 8;
const MAX_FINISHED = 20;
const MAX_WAIT_MS = 30_000;
const LOG_FLUSH_TIMEOUT_MS = 1_000;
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
  logFlushMs: number;
}

const DEFAULT_TIMINGS: BackgroundCommandTimings = {
  killGraceMs: KILL_GRACE_MS,
  sigkillConfirmMs: SIGKILL_CONFIRM_MS,
  pipeDrainMs: PIPE_DRAIN_MS,
  pollMs: GROUP_POLL_MS,
  logFlushMs: LOG_FLUSH_TIMEOUT_MS,
};

type StopSource = 'user' | 'agent';

interface CommandSession {
  records: Map<string, CommandRecord>;
  userStoppedCommands: Set<string>;
}

interface CommandWaiter {
  resolve: () => void;
  minRevision?: number;
  onlyOnSettle?: boolean;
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
  log: BackgroundCommandLog;
  stdoutDecoder: StringDecoder | undefined;
  stderrDecoder: StringDecoder | undefined;
  spawned: boolean;
  exited: boolean;
  settling: boolean;
  settled: boolean;
  settledSeq?: number;
  requestedStop?: StopSource | 'system';
  suppressNaturalCompletion: boolean;
  pipesClosed: boolean;
  abandoned: boolean;
  startupError: string | undefined;
  groupTimer: NodeJS.Timeout | undefined;
  drainTimer: NodeJS.Timeout | undefined;
  termination: Promise<boolean> | undefined;
  waiters: Set<CommandWaiter>;
}

export interface BackgroundCommandsDependencies {
  publishResources: (sessionId: string) => void;
  sendCompletion: (
    sessionId: string,
    text: string,
    details: WireJson,
    options?: { wakeIfIdle?: boolean },
  ) => void;
  logStore?: Pick<BackgroundCommandLogStore, 'openFile' | 'markSettled' | 'disposeSession' | 'shutdown'>;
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
  output: (
    sessionId: string,
    commandId: string,
    options?: BackgroundCommandOutputOptions,
  ) => Promise<BackgroundCommandOutputResult | null>;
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
    waitMs: {
      type: 'number',
      description: 'Optional wait in milliseconds (0-30000). For start, returns early if the command exits. For output, waits for new output or exit.',
    },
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
    truncated: record.log.isLegacyTruncated(),
    directory: record.directory,
  };
  if (record.endedAt !== undefined) view.endedAt = record.endedAt;
  if (record.exitCode !== undefined) view.exitCode = record.exitCode;
  return view;
}

const waitMsSchema = z.number().int().safe().min(0).max(MAX_WAIT_MS);

function validateWaitMs(action: string | undefined, rawWaitMs: number | undefined): { ok: true; waitMs: number } | { ok: false; error: string } {
  if (rawWaitMs === undefined) return { ok: true, waitMs: 0 };
  if (action !== 'start' && action !== 'output') {
    return { ok: false, error: 'waitMs is only supported for start and output actions.' };
  }
  const parsed = waitMsSchema.safeParse(rawWaitMs);
  if (!parsed.success) {
    return { ok: false, error: `waitMs must be an integer between 0 and ${MAX_WAIT_MS}.` };
  }
  return { ok: true, waitMs: parsed.data };
}

function pageToWire(page: import('@pialo/contracts').BackgroundCommandOutputPage): WireJson {
  const wire: WireJson = {
    startLine: page.startLine,
    endLine: page.endLine,
    totalLines: page.totalLines,
    totalBytes: page.totalBytes,
    hasMoreBefore: page.hasMoreBefore,
    hasMoreAfter: page.hasMoreAfter,
    truncated: page.truncated,
    unchanged: page.unchanged,
  };
  if (page.issue !== undefined) wire.issue = page.issue;
  if (page.retainedEndLine !== undefined) wire.retainedEndLine = page.retainedEndLine;
  return wire;
}

function commandToWire(command: WireBackgroundCommand): WireJson {
  const wire: WireJson = {
    id: command.id,
    command: command.command,
    status: command.status,
    startedAt: command.startedAt,
    truncated: command.truncated,
  };
  if (command.endedAt !== undefined) wire.endedAt = command.endedAt;
  if (command.exitCode !== undefined) wire.exitCode = command.exitCode;
  if (command.directory !== undefined) wire.directory = command.directory;
  return wire;
}

interface CommandRecordRef {
  current: CommandRecord | undefined;
}

interface ToolDetailPayload {
  command: WireBackgroundCommand;
  output: string;
  page: import('@pialo/contracts').BackgroundCommandOutputPage;
  commandId?: string;
  fullLogPath?: string;
}

function toWireDetails(value: ToolDetailPayload): WireJson {
  const wire: WireJson = {
    command: commandToWire(value.command),
    output: value.output,
    page: pageToWire(value.page),
  };
  if (value.commandId !== undefined) wire.commandId = value.commandId;
  if (value.fullLogPath !== undefined) wire.fullLogPath = value.fullLogPath;
  return wire;
}

function waitForRecord(
  record: CommandRecord,
  timeoutMs: number,
  options: { signal?: AbortSignal | undefined; minRevision?: number | undefined; onlyOnSettle?: boolean | undefined },
): Promise<void> {
  if (timeoutMs <= 0 || record.settled || options.signal?.aborted) {
    return Promise.resolve();
  }
  if (!options.onlyOnSettle && options.minRevision !== undefined && record.log.revision() > options.minRevision) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let done = false;
    const onAbort = (): void => finish();
    const timer = setTimeout(() => finish(), timeoutMs);
    timer.unref?.();
    const waiter: CommandWaiter = { resolve: () => finish() };
    if (options.minRevision !== undefined) waiter.minRevision = options.minRevision;
    if (options.onlyOnSettle) waiter.onlyOnSettle = true;
    const finish = (): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      record.waiters.delete(waiter);
      options.signal?.removeEventListener('abort', onAbort);
      resolve();
    };
    record.waiters.add(waiter);
    options.signal?.addEventListener('abort', onAbort, { once: true });
  });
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

  const notifyWaiters = (record: CommandRecord, includeAll: boolean): void => {
    const revision = record.log.revision();
    for (const waiter of [...record.waiters]) {
      if (includeAll || (!waiter.onlyOnSettle && waiter.minRevision !== undefined && revision > waiter.minRevision)) {
        waiter.resolve();
      }
    }
  };

  const trimFinished = (records: Map<string, CommandRecord>): void => {
    const finished = [...records.values()]
      .filter((record) => record.settled && !record.abandoned)
      .sort((left, right) => (left.settledSeq ?? 0) - (right.settledSeq ?? 0));
    while (finished.length > MAX_FINISHED) {
      const oldest = finished.shift();
      if (oldest) {
        records.delete(oldest.id);
        void oldest.log.dispose();
      }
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
      if (status === 'exited') {
        text = `Background command ${commandId} finished${detail}. Review its output with background_command output ${commandId}.`;
      } else {
        const totalLines = record.log.totalLines();
        const totalBytes = record.log.totalBytes();
        const counts = `${totalLines.toLocaleString('en-US')} ${totalLines === 1 ? 'line' : 'lines'}, ${totalBytes.toLocaleString('en-US')} ${totalBytes === 1 ? 'byte' : 'bytes'}`;
        text = `Background command ${commandId} failed${detail} (${counts}). Review its output with background_command output ${commandId}.`;
      }
    }
    dependencies.sendCompletion(record.sessionId, text, details, { wakeIfIdle: !requestedStop });
  };

  const flushDecoders = (record: CommandRecord): void => {
    if (record.stdoutDecoder) {
      const tail = record.stdoutDecoder.end();
      record.stdoutDecoder = undefined;
      if (tail.length > 0) record.log.append(tail);
    }
    if (record.stderrDecoder) {
      const tail = record.stderrDecoder.end();
      record.stderrDecoder = undefined;
      if (tail.length > 0) record.log.append(tail);
    }
  };

  const finalizeSettle = (record: CommandRecord): void => {
    if (record.settled || record.abandoned) return;
    record.settled = true;
    record.endedAt = Date.now();
    if (record.groupTimer) clearTimeout(record.groupTimer);
    if (record.drainTimer) clearTimeout(record.drainTimer);
    record.groupTimer = undefined;
    record.drainTimer = undefined;
    record.termination = undefined;
    if (record.requestedStop) record.status = 'stopped';
    else record.status = record.spawned && record.exitCode === 0 ? 'exited' : 'failed';
    record.child = null;
    dependencies.logStore?.markSettled(record.sessionId, record.id);
    trimFinished(sessionOf(record.sessionId).records);
    notifyWaiters(record, true);
    const suppressed = record.suppressNaturalCompletion && !record.requestedStop;
    if (!isQuiet(record.sessionId) && !suppressed) sendCompletion(record);
    dependencies.publishResources(record.sessionId);
  };

  const settleRecord = (record: CommandRecord): void => {
    if (record.settled || record.settling || record.abandoned) return;
    record.settling = true;
    record.settledSeq = ++settleSequence;
    if (record.groupTimer) clearTimeout(record.groupTimer);
    if (record.drainTimer) clearTimeout(record.drainTimer);
    record.groupTimer = undefined;
    record.drainTimer = undefined;
    flushDecoders(record);
    if (!record.log.needsAsyncFinish()) {
      record.log.finishSync();
      finalizeSettle(record);
      return;
    }
    void record.log.finish(timings.logFlushMs).finally(() => finalizeSettle(record));
  };

  const settleWhenDrained = (record: CommandRecord): void => {
    if (record.settled || record.settling || record.abandoned) return;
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
      record.log.markPipeTimedOut();
      child.stdout?.destroy();
      child.stderr?.destroy();
      if (canSettle(record)) settleRecord(record);
    }, timings.pipeDrainMs);
    record.drainTimer.unref?.();
  };

  const watchGroup = (record: CommandRecord): void => {
    if (record.settled || record.settling || record.abandoned || record.groupTimer) return;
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
      timings.killGraceMs + timings.sigkillConfirmMs + timings.pipeDrainMs + timings.logFlushMs + STOP_SLACK_MS,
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
      waitForSettled(record, timings.sigkillConfirmMs + timings.pipeDrainMs + timings.logFlushMs)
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
            'Start and manage long-running shell commands in the background. Actions: start, list, output, stop. Optional waitMs (0-30000) waits on start/output. When output is truncated, fullLogPath points to the saved log file for read/grep.',
          parameters: toolParameters,
          async execute(_toolCallId, rawArguments, signal) {
            // SAFETY: the tool schema above validates these argument fields before execute runs.
            const args = rawArguments as { action?: string; command?: string; commandId?: string; waitMs?: number };
            try {
              if (!(await isEnabled())) return toolError('The background command tool is turned off in settings.');
            } catch (error) {
              return toolError(`The background command tool is turned off in settings: ${error instanceof Error ? error.message : String(error)}`);
            }
            const waitCheck = validateWaitMs(args.action, args.waitMs);
            if (!waitCheck.ok) return toolError(waitCheck.error);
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
                const stdoutDecoder = new StringDecoder('utf8');
                const stderrDecoder = new StringDecoder('utf8');
                const recordHolder: CommandRecordRef = { current: undefined };
                const log = new BackgroundCommandLog({
                  sessionId,
                  commandId: id,
                  store: dependencies.logStore,
                  onChanged: () => {
                    if (recordHolder.current) notifyWaiters(recordHolder.current, false);
                  },
                });
                const record: CommandRecord = {
                  id,
                  sessionId,
                  directory,
                  command: args.command,
                  child: null,
                  status: 'running',
                  startedAt: Date.now(),
                  log,
                  stdoutDecoder,
                  stderrDecoder,
                  spawned: false,
                  exited: false,
                  settling: false,
                  settled: false,
                  suppressNaturalCompletion: false,
                  pipesClosed: false,
                  abandoned: false,
                  groupTimer: undefined,
                  drainTimer: undefined,
                  termination: undefined,
                  startupError: undefined,
                  waiters: new Set(),
                };
                recordHolder.current = record;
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
                  void record.log.dispose();
                  return toolError(`Background command ${id} could not start: ${error instanceof Error ? error.message : String(error)}`);
                }
                record.child = child;
                child.stdout?.on('data', (chunk: Buffer) => {
                  if (record.settled || record.settling) return;
                  record.log.append(stdoutDecoder.write(chunk));
                });
                child.stdout?.on('end', () => {
                  if (record.settled || record.settling) return;
                  record.stdoutDecoder = undefined;
                  record.log.append(stdoutDecoder.end());
                });
                child.stderr?.on('data', (chunk: Buffer) => {
                  if (record.settled || record.settling) return;
                  record.log.append(stderrDecoder.write(chunk));
                });
                child.stderr?.on('end', () => {
                  if (record.settled || record.settling) return;
                  record.stderrDecoder = undefined;
                  record.log.append(stderrDecoder.end());
                });
                child.once('error', (error) => {
                  if (!record.spawned) {
                    record.startupError = error.message;
                    return;
                  }
                  record.log.append(`\n${error.message}\n`);
                  if (!record.exited) {
                    record.exited = true;
                    watchGroup(record);
                  }
                });
                child.once('exit', (code, signalName) => {
                  record.exited = true;
                  if (code !== null) record.exitCode = code;
                  if (signalName !== null) record.log.append(`\nterminated by ${signalName}\n`);
                  if (record.settled || record.settling || record.abandoned) return;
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
                  notifyWaiters(record, true);
                  void record.log.dispose();
                  return toolError(`Background command ${id} could not start: ${record.startupError ?? 'unknown error'}`);
                }
                dependencies.publishResources(sessionId);
                if (waitCheck.waitMs > 0) {
                  record.suppressNaturalCompletion = true;
                  await waitForRecord(record, waitCheck.waitMs, { signal, onlyOnSettle: true });
                  const fullLogPath = await record.log.ensurePersistedIfTruncated();
                  const settledNow = record.settled;
                  if (!settledNow) {
                    record.suppressNaturalCompletion = false;
                  }
                  const view = viewOf(record);
                  const preview = record.log.buildModelPreview(view, fullLogPath);
                  const text = settledNow
                    ? preview.text
                    : record.log.totalLines() > 0
                      ? `Started background command ${id}: ${args.command}\n\n${preview.text}`
                      : `Started background command ${id}: ${args.command}`;
                  const detailPayload: ToolDetailPayload = {
                    commandId: id,
                    command: view,
                    output: preview.output,
                    page: preview.page,
                  };
                  if (fullLogPath) detailPayload.fullLogPath = fullLogPath;
                  return {
                    content: [{ type: 'text', text }],
                    details: toWireDetails(detailPayload),
                  };
                }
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
                if (waitCheck.waitMs > 0 && !record.settled) {
                  await waitForRecord(record, waitCheck.waitMs, {
                    signal,
                    minRevision: record.log.revision(),
                  });
                }
                const fullLogPath = await record.log.ensurePersistedIfTruncated();
                const view = viewOf(record);
                const preview = record.log.buildModelPreview(view, fullLogPath);
                const detailPayload: ToolDetailPayload = {
                  command: view,
                  output: preview.output,
                  page: preview.page,
                };
                if (fullLogPath) detailPayload.fullLogPath = fullLogPath;
                return {
                  content: [{ type: 'text', text: preview.text }],
                  details: toWireDetails(detailPayload),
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
    output: async (sessionId, commandId, options) => {
      const record = sessions.get(sessionId)?.records.get(commandId);
      if (!record) return null;
      const result = await record.log.readLines(options);
      return {
        command: viewOf(record),
        output: result.output,
        page: result.page,
      };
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
      if (!session) {
        await dependencies.logStore?.disposeSession(sessionId);
        return { settled: true, timedOut: false, failed: 0 };
      }
      const task = shutdownRecords([...session.records.values()], SESSION_DISPOSE_TIMEOUT_MS).then(async (outcome) => {
        if (outcome.settled) {
          await Promise.all([...session.records.values()].map((record) => record.log.dispose()));
          await dependencies.logStore?.disposeSession(sessionId);
          sessions.delete(sessionId);
        }
        return outcome;
      }).finally(() => disposals.delete(sessionId));
      disposals.set(sessionId, task);
      return task;
    },
    shutdownAll: (timeoutMs = SHUTDOWN_TIMEOUT_MS) => {
      shutdown ??= shutdownRecords([...sessions.values()].flatMap(({ records }) => [...records.values()]), timeoutMs)
        .then(async (outcome) => {
          const allRecords = [...sessions.values()].flatMap(({ records }) => [...records.values()]);
          if (outcome.settled) {
            await Promise.all(allRecords.map((record) => record.log.dispose()));
            await dependencies.logStore?.shutdown();
            sessions.clear();
          } else {
            await Promise.all(allRecords.filter((record) => record.settled).map((record) => record.log.dispose()));
          }
          return outcome;
        });
      return shutdown;
    },
  };
}
