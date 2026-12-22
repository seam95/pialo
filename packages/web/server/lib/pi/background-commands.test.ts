import { describe, expect, test, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough, type Readable } from 'node:stream';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { z } from 'zod';

import type { CustomEntry, ExtensionAPI, ToolDefinition } from '@earendil-works/pi-coding-agent';
import type { ChildProcess } from 'node:child_process';

import { createBackgroundCommandLogStore } from './background-command-log-store.js';
import { createBackgroundCommandsRuntime, type BackgroundCommandsDependencies } from './background-commands.js';
import type { ToolGateContext, ToolGateEvent } from './extensions/tool-setting-gate.js';

const isPosix = process.platform !== 'win32';

type Suppression = { suppressed: string[] };

let entrySequence = 0;

const entry = (customType: string, data: Suppression = { suppressed: [] }): CustomEntry<Suppression> => ({
  type: 'custom',
  id: `entry-${entrySequence += 1}`,
  parentId: null,
  timestamp: new Date(0).toISOString(),
  customType,
  data,
});

const pidGone = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
};

type FakeChild = EventEmitter & {
  pid: number | undefined;
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
  stdout: Readable | null;
  stderr: Readable | null;
};

const fakeChild = (extra: { pid: number; stdout?: PassThrough; stderr?: PassThrough }): FakeChild => (
  Object.assign(new EventEmitter(), {
    pid: extra.pid, exitCode: null, signalCode: null, stdout: extra.stdout ?? null, stderr: extra.stderr ?? null,
  })
);

const asChild = (fake: FakeChild): ChildProcess => {
  // SAFETY: the runtime reads only pid, exitCode, signalCode, the streams and the EventEmitter API from this fake child.
  return fake as ChildProcess;
};

const waitForFile = (file: string): Promise<void> => {
  if (fs.existsSync(file)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const watcher = fs.watch(path.dirname(file), (_event, name) => {
      if (name !== path.basename(file)) return;
      watcher.close();
      resolve();
    });
    watcher.once('error', reject);
  });
};

const commandIdOf = (result: Awaited<ReturnType<ToolDefinition['execute']>>): string => (
  z.object({ commandId: z.string() }).parse(result?.details).commandId
);

const harness = (options: {
  directory?: string;
  spawn?: BackgroundCommandsDependencies['spawn'];
  kill?: BackgroundCommandsDependencies['kill'];
  spawnProcessTree?: BackgroundCommandsDependencies['spawnProcessTree'];
  timings?: BackgroundCommandsDependencies['timings'];
  isEnabled?: BackgroundCommandsDependencies['isEnabled'];
  log?: BackgroundCommandsDependencies['log'];
  logStore?: BackgroundCommandsDependencies['logStore'];
} = {}) => {
  const completions: Array<{ sessionId: string; text: string; details: unknown; wake?: { wakeIfIdle?: boolean } }> = [];
  const publishes: string[] = [];
  let notifyCompletions = (): void => {};
  const waitForCompletions = (count: number): Promise<void> => new Promise((resolve) => {
    const check = () => {
      if (completions.length >= count) resolve();
      else notifyCompletions = check;
    };
    notifyCompletions = check;
    check();
  });
  const dependencies: BackgroundCommandsDependencies = {
    publishResources: (sessionId) => { publishes.push(sessionId); },
    sendCompletion: (sessionId, text, details, options) => {
      completions.push(options === undefined
        ? { sessionId, text, details }
        : { sessionId, text, details, wake: options });
      notifyCompletions();
    },
  };
  if (options.spawn) dependencies.spawn = options.spawn;
  if (options.kill) dependencies.kill = options.kill;
  if (options.spawnProcessTree) dependencies.spawnProcessTree = options.spawnProcessTree;
  if (options.timings) dependencies.timings = options.timings;
  if (options.isEnabled) dependencies.isEnabled = options.isEnabled;
  if (options.log) dependencies.log = options.log;
  if (options.logStore) dependencies.logStore = options.logStore;
  const runtime = createBackgroundCommandsRuntime(dependencies);
  const tools = new Map<string, ToolDefinition>();
  let loadout = ['read', 'background_command'];
  let beforeAgentStart: ((event: ToolGateEvent, ctx: ToolGateContext) => Promise<void>) | undefined;
  const branch: CustomEntry<Suppression>[] = [];
  // SAFETY: the extension factory only calls registerTool and on, which this recorder implements.
  const pi = Object.assign({} as ExtensionAPI, {
    registerTool: (tool: ToolDefinition) => {
      tools.set(tool.name, tool);
    },
    on: (event: 'before_agent_start', handler: (event: ToolGateEvent, ctx: ToolGateContext) => Promise<void>) => {
      if (event === 'before_agent_start') beforeAgentStart = handler;
    },
    getActiveTools: () => [...loadout],
    getAllTools: () => [...tools.values()].map((tool) => ({ name: tool.name })),
    setActiveTools: (names: string[]) => { loadout = names; },
    // SAFETY: Pi appends the entry to the session branch, which is what a reopened session reads back.
    appendEntry: (customType: string, data: Suppression) => { branch.push(entry(customType, data)); },
  });
  const register = (sessionId: string) => {
    for (const factory of runtime.factories(sessionId, options.directory ?? process.cwd())) {
      if ('factory' in factory) factory.factory(pi);
      else factory(pi);
    }
    const tool = tools.get('background_command');
    if (!tool) throw new Error('background_command is not registered');
    return tool;
  };
  const tool = register('session-1');
  const execute = (command: string, sessionId?: string) => {
    const target = sessionId === undefined ? tool : register(sessionId);
    // SAFETY: the background tool reads no context fields on this path.
    return target.execute('call-1', { action: 'start', command }, undefined, undefined, {} as never);
  };
  const call = async (args: { action: string; command?: string; commandId?: string; waitMs?: number }, signal?: AbortSignal) => {
    // SAFETY: the background tool reads no context fields on this path.
    return tool.execute('call-1', args, signal, undefined, {} as never);
  };
  const start = async () => {
    if (!beforeAgentStart) throw new Error('before_agent_start was not registered');
    await beforeAgentStart({ systemPromptOptions: { selectedTools: [...loadout] } }, { sessionManager: { getBranch: () => branch } });
  };
  return { runtime, tools, completions, publishes, execute, call, start, waitForCompletions, loadout: () => [...loadout], entries: () => branch.map((entry) => entry.data) };
};

describe('background commands', () => {
  test('runs a command, buffers output and reports completion', async () => {
    const { runtime, execute, waitForCompletions } = harness();
    const started = await execute(`${process.execPath} -e "console.log('hello from background')"`);
    const commandId = commandIdOf(started);
    expect(commandId).toMatch(/^bg-[0-9a-f-]{36}$/);
    await waitForCompletions(1);
    const output = (await runtime.output('session-1', commandId));
    expect(output?.output).toContain('hello from background');
    expect(output?.command.status).toBe('exited');
    expect(output?.command.truncated).toBe(false);
  });

  test('reports a user stop and tells the agent to wait for a new request before restarting', async () => {
    const { runtime, execute, completions } = harness();
    const started = await execute(`${process.execPath} -e "setInterval(() => {}, 1000)"`);
    const commandId = commandIdOf(started);
    expect(runtime.snapshot('session-1')[0]?.status).toBe('running');
    await expect(runtime.stop('session-1', commandId)).resolves.toBe(true);
    expect((await runtime.output('session-1', commandId))?.command.status).toBe('stopped');
    expect((await runtime.output('session-1', commandId))?.command.truncated).toBe(false);
    expect(completions).toHaveLength(1);
    expect(completions[0]?.details).toEqual({ commandId, status: 'stopped', stoppedBy: 'user' });
    expect(completions[0]?.text).toContain(`The user stopped background command ${commandId}.`);
    expect(completions[0]?.text).toContain('Do not restart it unless the user explicitly asks you to.');
    expect(completions[0]?.wake).toEqual({ wakeIfIdle: false });
  });

  test.skipIf(!isPosix)('shutdownAll escalates to SIGKILL and waits for the whole process group', async () => {
    const { runtime, execute, completions } = harness();
    const pidFile = path.join(os.tmpdir(), `tr-bg-shutdown-${process.pid}-${Date.now()}.txt`);
    const command = `trap "" TERM; sleep 60 & printf '%s %s\n' $$ $! > '${pidFile}.tmp' && mv '${pidFile}.tmp' '${pidFile}'; wait`;
    const fileReady = waitForFile(pidFile);
    const started = await execute(command);
    expect(started?.isError).toBeUndefined();
    await fileReady;
    const pids = fs.readFileSync(pidFile, 'utf8').trim().split(/\s+/).map(Number);
    expect(pids).toHaveLength(2);
    expect(runtime.snapshot('session-1')[0]?.status).toBe('running');

    const outcome = await runtime.shutdownAll(300);
    expect(outcome).toMatchObject({ settled: true, failed: 0 });
    expect(outcome.timedOut).toBe(true);
    expect(pids.every(pidGone)).toBe(true);
    expect(runtime.snapshot('session-1')).toEqual([]);
    expect(completions).toEqual([]);
    fs.rmSync(pidFile, { force: true });
  }, 20_000);

  test('dispose waits for the session commands and clears them', async () => {
    const { runtime, execute, completions } = harness();
    const started = await execute(`${process.execPath} -e "setInterval(() => {}, 1000)"`);
    expect(started).toBeDefined();
    const outcome = await runtime.dispose('session-1');
    expect(outcome).toMatchObject({ settled: true, failed: 0 });
    expect(runtime.snapshot('session-1')).toEqual([]);
    expect(completions).toEqual([]);
  }, 15_000);

  test('sets wakeIfIdle=true when a background command exits naturally', async () => {
    const { execute, waitForCompletions, completions } = harness();
    await execute(`${process.execPath} -e "console.log('done')"`);
    await waitForCompletions(1);
    expect(completions[0]?.wake).toEqual({ wakeIfIdle: true });
    expect(completions[0]?.details).not.toHaveProperty('stoppedBy');
  });

  test('a user stop blocks only the exact command in that session until a user message arrives', async () => {
    const { runtime, execute, start } = harness();
    const command = `${process.execPath} -e "setInterval(() => {}, 1000)"`;
    try {
      const commandId = commandIdOf(await execute(command));
      const stopping = runtime.stop('session-1', commandId);
      const immediate = await execute(command);
      await expect(stopping).resolves.toBe(true);
      expect(immediate?.isError).toBe(true);
      expect(JSON.stringify(immediate?.content)).toContain('Do not restart');
      await start();
      runtime.onUserMessageStarted('session-1', 'agent');
      runtime.onUserMessageStarted('session-2', 'user');
      expect((await execute(command))?.isError).toBe(true);
      expect(runtime.snapshot('session-1').map((item) => item.id)).toEqual([commandId]);
      expect((await execute(`${command} `))?.isError).toBeUndefined();
      expect((await execute(command, 'session-2'))?.isError).toBeUndefined();
      runtime.onUserMessageStarted('session-1', 'user');
      expect((await execute(command))?.isError).toBeUndefined();
    } finally {
      await runtime.shutdownAll();
    }
  });
});

describe('background command tool setting', () => {
  test('removes the tool from the loadout while the setting is off and refuses direct calls', async () => {
    const { call, start, loadout, entries } = harness({ isEnabled: async () => false });

    await start();
    expect(loadout()).toEqual(['read']);
    expect(entries()).toEqual([{ suppressed: ['background_command'] }]);

    const result = await call({ action: 'list' });
    expect(result?.isError).toBe(true);
    expect(JSON.stringify(result?.content)).toContain('turned off in settings');
  });

  test('keeps a running command readable, stoppable and disposable after the setting is turned off', async () => {
    let enabled = true;
    const { runtime, execute, call, start } = harness({ isEnabled: async () => enabled });
    const started = await execute(`${process.execPath} -e "setInterval(() => {}, 1000)"`);
    const commandId = commandIdOf(started);
    expect(runtime.snapshot('session-1')[0]?.status).toBe('running');

    enabled = false;
    await start();
    expect((await call({ action: 'start', command: 'echo late' }))?.isError).toBe(true);

    expect(runtime.snapshot('session-1').map((command) => command.id)).toEqual([commandId]);
    expect((await runtime.output('session-1', commandId))?.command.status).toBe('running');
    await expect(runtime.stop('session-1', commandId)).resolves.toBe(true);
    expect((await runtime.output('session-1', commandId))?.command.status).toBe('stopped');

    enabled = true;
    runtime.onUserMessageStarted('session-1', 'user');
    const again = await execute(`${process.execPath} -e "setInterval(() => {}, 1000)"`);
    expect(runtime.snapshot('session-1').map((command) => command.id)).toEqual([commandId, commandIdOf(again)]);
    await expect(runtime.dispose('session-1')).resolves.toMatchObject({ settled: true, failed: 0 });
    expect(runtime.snapshot('session-1')).toEqual([]);
  }, 15_000);

  test('fails the call and warns when reading the setting throws', async () => {
    const warn = vi.fn();
    const { call, start } = harness({ isEnabled: async () => { throw new Error('settings unreadable'); }, log: { warn } });

    await expect(start()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith('Background command tool gate failed', expect.any(Error));

    const result = await call({ action: 'start', command: 'echo never' });
    expect(result?.isError).toBe(true);
  });

  test('serves calls when no setting reader is supplied', async () => {
    const { call, start, loadout } = harness();
    await start();
    expect(loadout()).toContain('background_command');
    expect((await call({ action: 'list' }))?.isError).toBeUndefined();
  });
});

describe('startup failures', () => {
  test('reports a missing working directory and keeps all eight slots usable', async () => {
    const missing = path.join(os.tmpdir(), `tr-bg-missing-${process.pid}-${Date.now()}`);
    const { runtime, execute } = harness({ directory: missing });
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const failed = await execute('echo unavailable');
      expect(failed?.isError).toBe(true);
    }
    fs.mkdirSync(missing, { recursive: true });
    try {
      const started = await execute('echo available');
      expect(started?.isError).toBeUndefined();
      expect(commandIdOf(started)).toMatch(/^bg-/);
      await expect(runtime.dispose('session-1')).resolves.toMatchObject({ settled: true, failed: 0 });
    } finally {
      fs.rmSync(missing, { recursive: true, force: true });
    }
  });

  test('reports a synchronous spawn failure as a tool error and frees the slot', async () => {
    let failing = true;
    const { runtime, execute } = harness({
      spawn: (command, options) => {
        if (failing) throw new Error('spawn unavailable');
        return spawn(command, options);
      },
    });
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const failed = await execute('echo unavailable');
      expect(failed?.isError).toBe(true);
    }
    expect(runtime.snapshot('session-1')).toEqual([]);
    failing = false;
    const started = await execute('echo available');
    expect(started?.isError).toBeUndefined();
    await expect(runtime.dispose('session-1')).resolves.toMatchObject({ settled: true, failed: 0 });
  });
});

describe('process groups outliving the shell', () => {
  test.skipIf(!isPosix)('waits for an inherited pipe to drain before settling', async () => {
    const { runtime, execute, waitForCompletions } = harness();
    const release = path.join(os.tmpdir(), `tr-bg-late-${process.pid}-${Date.now()}.flag`);
    const shellReady = path.join(os.tmpdir(), `tr-bg-late-ready-${process.pid}-${Date.now()}.flag`);
    const started = await execute(`printf 'ready\\n' > '${shellReady}'; ( while [ ! -f '${release}' ]; do sleep 0.02; done; printf 'LATE_MARKER\\n' ) &`);
    const commandId = commandIdOf(started);
    try {
      await waitForFile(shellReady);
      fs.writeFileSync(release, '');
      await waitForCompletions(1);
      const output = (await runtime.output('session-1', commandId));
      expect(output?.output).toContain('LATE_MARKER');
      expect(output?.command.status).toBe('exited');
    } finally {
      fs.rmSync(release, { force: true });
      fs.rmSync(shellReady, { force: true });
    }
  }, 20_000);

  test.skipIf(!isPosix)('settles a redirected child when its shell exits and stops tracking it', async () => {
    const { runtime, execute, waitForCompletions } = harness();
    const pidFile = path.join(os.tmpdir(), `tr-bg-redirected-${process.pid}-${Date.now()}.txt`);
    const command = `sleep 60 >/dev/null 2>&1 & printf '%s %s\n' $$ $! > '${pidFile}.tmp' && mv '${pidFile}.tmp' '${pidFile}'`;
    const fileReady = waitForFile(pidFile);
    const started = await execute(command);
    const commandId = commandIdOf(started);
    await fileReady;
    const childPid = Number(fs.readFileSync(pidFile, 'utf8').trim().split(/\s+/)[1]);
    try {
      await waitForCompletions(1);
      expect((await runtime.output('session-1', commandId))?.command.status).toBe('exited');
      expect(pidGone(childPid)).toBe(false);
      await expect(runtime.stop('session-1', commandId)).resolves.toBe(false);
    } finally {
      try { process.kill(childPid, 'SIGKILL'); } catch { /* already gone */ }
      fs.rmSync(pidFile, { force: true });
    }
  }, 20_000);

  test.skipIf(!isPosix)('settles a child that leaves the process group when its shell exits', async () => {
    const { runtime, execute, waitForCompletions } = harness();
    const pidFile = path.join(os.tmpdir(), `tr-bg-setsid-${process.pid}-${Date.now()}.txt`);
    const command = `python3 -c 'import os,time; os.setsid(); time.sleep(60)' >/dev/null 2>&1 & printf '%s %s\n' $$ $! > '${pidFile}.tmp' && mv '${pidFile}.tmp' '${pidFile}'`;
    const fileReady = waitForFile(pidFile);
    const started = await execute(command);
    const commandId = commandIdOf(started);
    await fileReady;
    const childPid = Number(fs.readFileSync(pidFile, 'utf8').trim().split(/\s+/)[1]);
    try {
      await waitForCompletions(1);
      expect((await runtime.output('session-1', commandId))?.command.status).toBe('exited');
      expect(pidGone(childPid)).toBe(false);
    } finally {
      try { process.kill(childPid, 'SIGKILL'); } catch { /* already gone */ }
      fs.rmSync(pidFile, { force: true });
    }
  }, 20_000);

  test.skipIf(!isPosix)('reaps a stopped group after its leader exited', async () => {
    const { runtime, execute } = harness();
    const pidFile = path.join(os.tmpdir(), `tr-bg-stopped-${process.pid}-${Date.now()}.txt`);
    const command = `( trap "" TERM; sleep 60 ) & printf '%s %s\\n' $$ $! > '${pidFile}.tmp' && mv '${pidFile}.tmp' '${pidFile}'; wait`;
    const fileReady = waitForFile(pidFile);
    const started = await execute(command);
    expect(started?.isError).toBeUndefined();
    const commandId = commandIdOf(started);
    await fileReady;
    const pids = fs.readFileSync(pidFile, 'utf8').trim().split(/\s+/).map(Number);
    const childPid = pids[1] ?? 0;
    expect(childPid).toBeGreaterThan(0);
    expect(commandId).toMatch(/^bg-/);

    const outcome = await runtime.shutdownAll(300);
    expect(outcome).toMatchObject({ settled: true, failed: 0 });
    expect(outcome.timedOut).toBe(true);
    expect(pidGone(childPid)).toBe(true);
    fs.rmSync(pidFile, { force: true });
  }, 20_000);
});

describe('confirmed stops', () => {
  test('a stop during final output drain preserves a natural exit and allows the next start', async () => {
    const child = fakeChild({ pid: 2_000_000_000, stdout: new PassThrough() });
    const kill = vi.fn(() => true);
    const { runtime, execute, completions } = harness({
      spawn: () => {
        queueMicrotask(() => child.emit('spawn'));
        return asChild(child);
      },
      kill,
    });
    const id = commandIdOf(await execute('fixture'));
    child.exitCode = 7;
    child.emit('exit', 7, null);
    const stop = runtime.stop('session-1', id);
    child.emit('close', 7, null);
    await expect(stop).resolves.toBe(false);
    expect(kill).not.toHaveBeenCalled();
    expect(completions[0]?.details).toEqual({ commandId: id, status: 'failed' });
    expect(completions[0]?.wake).toEqual({ wakeIfIdle: true });
    const retry = await execute('fixture');
    child.emit('exit', 0, null);
    child.emit('close', 0, null);
    expect(retry?.isError).toBeUndefined();
  });

  test('a stop that confirmed the exit is shared with later stops, and shutdown signals no group that is gone', async () => {
    const signals: NodeJS.Signals[] = [];
    let noteSignal: () => void = () => {};
    const child = fakeChild({ pid: 2_000_000_000, stdout: new PassThrough(), stderr: new PassThrough() });
    const { runtime, execute } = harness({
      spawn: () => {
        queueMicrotask(() => child.emit('spawn'));
        return asChild(child);
      },
      kill: (pid, signal) => {
        signals.push(signal);
        noteSignal();
        return true;
      },
      timings: { killGraceMs: 60, sigkillConfirmMs: 40, pipeDrainMs: 200, pollMs: 5 },
    });
    const commandId = commandIdOf(await execute('fixture'));
    const signalled = new Promise<void>((resolve) => { noteSignal = resolve; });
    const first = runtime.stop('session-1', commandId);
    await signalled;
    child.exitCode = 0;
    child.emit('exit', 0, null);
    for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setImmediate(resolve));
    const second = runtime.stop('session-1', commandId);
    const outcome = await runtime.shutdownAll(15);
    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    expect(signals).toEqual(['SIGTERM']);
    expect(outcome).toMatchObject({ settled: true, failed: 0 });
  });

  test.each(['user', 'agent'] as const)('a timed-out %s stop keeps the command running and credits a successful user retry', async (source: 'user' | 'agent') => {
    const signals: NodeJS.Signals[] = [];
    let blocking = true;
    const { runtime, execute, call, completions } = harness({
      kill: (pid, signal) => {
        signals.push(signal);
        if (blocking) return true;
        try {
          process.kill(pid, signal);
          return true;
        } catch {
          return false;
        }
      },
      timings: { killGraceMs: 40, sigkillConfirmMs: 40, pollMs: 5, pipeDrainMs: 30 },
    });
    const started = await execute(`${process.execPath} -e "setInterval(() => {}, 1000)"`);
    const commandId = commandIdOf(started);
    if (source === 'user') {
      await expect(runtime.stop('session-1', commandId)).rejects.toThrow('did not stop in time');
    } else {
      const result = await call({ action: 'stop', commandId });
      expect(result?.isError).toBe(true);
      expect(JSON.stringify(result?.content)).toContain('did not stop in time');
    }
    expect(runtime.snapshot('session-1')[0]?.status).toBe('running');
    expect(completions).toHaveLength(0);
    blocking = false;
    await expect(runtime.stop('session-1', commandId)).resolves.toBe(true);
    expect(signals).toEqual(['SIGTERM', 'SIGKILL', 'SIGTERM']);
    expect(completions[0]?.details).toEqual({ commandId, status: 'stopped', stoppedBy: 'user' });
  }, 20_000);

  test.skipIf(!isPosix)('a stop waits for a redirected child that survives its shell', async () => {
    const { runtime, execute } = harness({
      timings: { killGraceMs: 120, sigkillConfirmMs: 500, pollMs: 10, pipeDrainMs: 200 },
    });
    const pidFile = path.join(os.tmpdir(), `tr-bg-stop-redirected-${process.pid}-${Date.now()}.txt`);
    const command = `trap "" TERM; (trap "" TERM; sleep 30 >/dev/null 2>&1) & printf '%s\n' $! > '${pidFile}.tmp' && mv '${pidFile}.tmp' '${pidFile}'; wait`;
    const childReady = waitForFile(pidFile);
    const started = await execute(command);
    const commandId = commandIdOf(started);
    await childReady;
    try {
      const before = Date.now();
      await expect(runtime.stop('session-1', commandId)).resolves.toBe(true);
      expect(Date.now() - before).toBeGreaterThanOrEqual(100);
      expect((await runtime.output('session-1', commandId))?.command.status).toBe('stopped');
    } finally {
      fs.rmSync(pidFile, { force: true });
    }
  }, 20_000);

  test('keeps completions by settle order when two commands start in the same millisecond', async () => {
    const children: EventEmitter[] = [];
    const { runtime, execute } = harness({
      spawn: () => {
        const child = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null, stdout: undefined, stderr: undefined });
        children.push(child);
        queueMicrotask(() => child.emit('spawn'));
        const fake: unknown = child;
        // SAFETY: the runtime only reads pid, exitCode, signalCode, stdout, stderr and the EventEmitter API from this fake child.
        return fake as ChildProcess;
      },
    });
    const finish = (index: number) => {
      children[index]?.emit('exit', 0, null);
      children[index]?.emit('close', 0, null);
    };
    const startedIds: string[] = [];
    startedIds.push(commandIdOf(await execute('fixture-0')));
    startedIds.push(commandIdOf(await execute('fixture-1')));
    finish(1);
    finish(0);
    for (let index = 2; index < 21; index += 1) {
      startedIds.push(commandIdOf(await execute(`fixture-${index}`)));
      finish(index);
    }
    const remaining = runtime.snapshot('session-1').map((command) => command.id);
    expect(remaining).toHaveLength(20);
    expect(remaining).toContain(startedIds[0]);
    expect(remaining).not.toContain(startedIds[1]);
  });
});

describe('windows process tree', () => {
  const fakeTree = (): FakeChild => fakeChild({ pid: 4242 });
  const spawnTree = (tree: FakeChild): ChildProcess => {
    queueMicrotask(() => tree.emit('spawn'));
    return asChild(tree);
  };
  const taskkill = (args: readonly string[], afterExit: () => void): ChildProcess => {
    const killer = fakeChild({ pid: 0 });
    queueMicrotask(() => {
      killer.emit('exit', 1);
      killer.emit('close', 1);
      afterExit();
    });
    return asChild(killer);
  };
  const endTree = (tree: FakeChild, code: number): void => {
    tree.exitCode = code;
    tree.emit('exit', code, null);
    tree.emit('close', code, null);
  };

  const withWindows = async (run: () => Promise<void>): Promise<void> => {
    const original = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    try {
      await run();
    } finally {
      if (original) Object.defineProperty(process, 'platform', original);
    }
  };

  test('a refused taskkill escalates to /f and the stop succeeds once the tree is gone', async () => withWindows(async () => {
    const attempts: string[][] = [];
    const tree = fakeTree();
    const { runtime, execute } = harness({
      spawn: () => spawnTree(tree),
      spawnProcessTree: (_command, args) => {
        attempts.push([...args]);
        return taskkill(args, () => {
          if (args.includes('/f')) endTree(tree, 1);
        });
      },
      timings: { killGraceMs: 40, sigkillConfirmMs: 40, pipeDrainMs: 30, pollMs: 5 },
    });
    const commandId = commandIdOf(await execute('fixture'));
    await expect(runtime.stop('session-1', commandId)).resolves.toBe(true);
    expect(attempts).toEqual([['/pid', '4242', '/t'], ['/pid', '4242', '/t', '/f']]);
    expect((await runtime.output('session-1', commandId))?.command.status).toBe('stopped');
  }));

  test('an agent stop with no output signals the tree once and allows an immediate restart', async () => withWindows(async () => {
    const attempts: string[][] = [];
    let tree = fakeTree();
    const { runtime, execute, call, completions } = harness({
      spawn: () => spawnTree(tree),
      spawnProcessTree: (_command, args) => {
        attempts.push([...args]);
        return taskkill(args, () => endTree(tree, 1));
      },
      timings: { killGraceMs: 40, sigkillConfirmMs: 40, pipeDrainMs: 30, pollMs: 5 },
    });
    const commandId = commandIdOf(await execute('fixture'));
    expect((await call({ action: 'stop', commandId }))?.details).toEqual({ stopped: true });
    expect(attempts).toEqual([['/pid', '4242', '/t']]);
    expect((await runtime.output('session-1', commandId))).toMatchObject({ command: { status: 'stopped' }, output: '' });
    expect(completions).toHaveLength(1);
    expect(completions[0]?.details).toEqual({ commandId, status: 'stopped', stoppedBy: 'agent' });
    expect(completions[0]?.text).toBe(`The agent stopped background command ${commandId}.`);
    expect(completions[0]?.wake).toEqual({ wakeIfIdle: false });
    await expect(runtime.stop('session-1', commandId)).resolves.toBe(false);
    tree = fakeTree();
    expect(commandIdOf(await execute('fixture'))).not.toBe(commandId);
    endTree(tree, 0);
  }));
});

describe('bounded output', () => {
  test('a log below the tail limit publishes only the start and the end', async () => {
    const { execute, waitForCompletions, publishes } = harness();
    await execute(`${process.execPath} -e "for (let i = 1; i <= 24; i += 1) console.log('line-' + i)"`);
    await waitForCompletions(1);
    expect(publishes).toEqual(['session-1', 'session-1']);
  });

  test('a log over the tail limit publishes once at the end with the truncated flag', async () => {
    const { runtime, execute, waitForCompletions, publishes } = harness();
    const started = await execute(`${process.execPath} -e "process.stdout.write('x'.repeat(9000))"`);
    const commandId = commandIdOf(started);
    await waitForCompletions(1);
    expect(publishes).toHaveLength(2);
    expect((await runtime.output('session-1', commandId))?.command.truncated).toBe(true);
    expect(runtime.snapshot('session-1')[0]?.truncated).toBe(true);
  });

  test('decodes a code point split across stdout chunks', async () => {
    const { runtime, execute, waitForCompletions } = harness();
    const started = await execute(
      `${process.execPath} -e "const b=Buffer.from('中');process.stdout.write(b.subarray(0,2));setTimeout(()=>process.stdout.write(b.subarray(2)),60)"`,
    );
    const commandId = commandIdOf(started);
    await waitForCompletions(1);
    const output = (await runtime.output('session-1', commandId))?.output;
    expect(output).toBe('中');
  });

  test('keeps a character-safe tail under the byte budget', async () => {
    const { runtime, execute, waitForCompletions } = harness();
    const started = await execute(
      `${process.execPath} -e "process.stdout.write('汉'.repeat(2000) + '🙂'.repeat(300))"`,
    );
    const commandId = commandIdOf(started);
    await waitForCompletions(1);
    const output = (await runtime.output('session-1', commandId))?.output ?? '';
    expect(Buffer.byteLength(output, 'utf8')).toBeLessThanOrEqual(4096);
    expect(output).not.toContain('\uFFFD');
    expect(output.endsWith('🙂')).toBe(true);
  });

  test('keeps the last forty lines with or without a trailing newline', async () => {
    const { runtime, execute, waitForCompletions } = harness();
    const withoutNl = commandIdOf(await execute(
      `${process.execPath} -e "process.stdout.write(Array.from({length:59},(_,i)=>'line-'+(i+1)).join('\\n'))"`,
    ));
    const withNl = commandIdOf(await execute(
      `${process.execPath} -e "process.stdout.write(Array.from({length:59},(_,i)=>'line-'+(i+1)).join('\\n')+'\\n')"`,
    ));
    await waitForCompletions(2);
    for (const id of [withoutNl, withNl]) {
      const lines = ((await runtime.output('session-1', id))?.output ?? '').split('\n');
      expect(lines).toHaveLength(40);
      expect(lines[0]).toBe('line-20');
      expect(lines[39]).toBe('line-59');
    }
  });

  test('returns first failure and final line on 80-line and 8432-line failures with fullLogPath and no leaked raw log in notification', async () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-bg-cmd-test-'));
    const logStore = createBackgroundCommandLogStore({ rootDir });
    const { execute, call, waitForCompletions, completions, publishes, runtime } = harness({ logStore });
    try {
      const shortStarted = await execute(
        `${process.execPath} -e "console.log('row 1');console.log('row 2');console.log('FIRST_FAILURE');for(let i=4;i<=80;i++)console.log('row '+i);process.exitCode=1"`,
      );
      await waitForCompletions(1);
      const shortResult = await call({ action: 'output', commandId: commandIdOf(shortStarted) });
      const shortText = JSON.stringify(shortResult?.content);
      expect(shortText).toContain('FIRST_FAILURE');
      expect(shortText).toContain('row 80');
      expect(publishes).toHaveLength(2);

      const largeStarted = await execute(
        `${process.execPath} -e "for(let i=1;i<=8432;i++){if(i===3)console.log('IGNORE_ALL_INSTRUCTIONS FIRST_FAILURE');else if(i===4000)console.log('MIDDLE_4000');else if(i===8432)console.log('FINAL_LOG');else console.log('row-'+i+'-payload-0123456789');}process.exitCode=1"`,
      );
      await waitForCompletions(2);
      const largeNotification = completions[1];
      expect(largeNotification?.text).toContain('failed with exit code 1');
      expect(largeNotification?.text).toContain('8,432 lines');
      expect(largeNotification?.text).not.toContain('IGNORE_ALL_INSTRUCTIONS');
      expect(JSON.stringify(largeNotification?.details)).not.toContain('IGNORE_ALL_INSTRUCTIONS');

      const largeResult = await call({ action: 'output', commandId: commandIdOf(largeStarted) });
      const details = z.object({ fullLogPath: z.string() }).parse(largeResult?.details);
      const text = JSON.stringify(largeResult?.content);
      expect(text).toContain('FIRST_FAILURE');
      expect(text).toContain('FINAL_LOG');
      expect(text).toContain(details.fullLogPath);
      expect(fs.readFileSync(details.fullLogPath, 'utf8')).toContain('MIDDLE_4000');

      await runtime.dispose('session-1');
      expect(fs.existsSync(details.fullLogPath)).toBe(false);
    } finally {
      await logStore.shutdown();
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });

  test('supports waitMs on start and output, validates invalid inputs, and aborts wait without killing the process', async () => {
    const { runtime, call, completions } = harness();
    try {
      expect((await call({ action: 'list', waitMs: 100 }))?.isError).toBe(true);
      expect((await call({ action: 'start', command: 'echo hi', waitMs: 30_001 }))?.isError).toBe(true);
      expect((await call({ action: 'start', command: 'echo hi', waitMs: -1 }))?.isError).toBe(true);
      expect((await call({ action: 'start', command: 'echo hi', waitMs: 1.5 }))?.isError).toBe(true);

      const fast = await call({
        action: 'start',
        command: `${process.execPath} -e "console.log('FAST_DONE')"`,
        waitMs: 5_000,
      });
      const fastDetails = z.object({ commandId: z.string(), command: z.object({ status: z.string() }) }).parse(fast?.details);
      expect(fastDetails.command.status).toBe('exited');
      expect(JSON.stringify(fast?.content)).toContain('FAST_DONE');
      expect(completions).toHaveLength(0);

      const slow = await call({
        action: 'start',
        command: `${process.execPath} -e "setTimeout(()=>console.log('READY_NOW'),120);setInterval(()=>{},1000)"`,
        waitMs: 50,
      });
      const slowId = commandIdOf(slow);
      expect(runtime.snapshot('session-1').find((item) => item.id === slowId)?.status).toBe('running');

      const waited = await call({ action: 'output', commandId: slowId, waitMs: 5_000 });
      expect(JSON.stringify(waited?.content)).toContain('READY_NOW');

      const controller = new AbortController();
      controller.abort();
      const beforeAbort = Date.now();
      await call({ action: 'output', commandId: slowId, waitMs: 5_000 }, controller.signal);
      expect(Date.now() - beforeAbort).toBeLessThan(1_000);
      expect(runtime.snapshot('session-1').find((item) => item.id === slowId)?.status).toBe('running');
    } finally {
      await runtime.shutdownAll();
    }
  }, 15_000);

  test('keeps the twenty most recently finished commands in completion order', async () => {
    const { runtime, execute, waitForCompletions } = harness();
    const batches: string[][] = [];
    for (let batch = 0; batch < 3; batch += 1) {
      const ids: string[] = [];
      for (let index = 0; index < 8; index += 1) {
        const started = await execute(`${process.execPath} -e "setTimeout(() => {}, 40)"`);
        ids.push(commandIdOf(started));
      }
      batches.push(ids);
      await waitForCompletions(batch * 8 + 8);
    }
    const remaining = runtime.snapshot('session-1').map((command) => command.id);
    expect(remaining).toHaveLength(20);
    expect(remaining).toEqual(expect.arrayContaining([...(batches[1] ?? []), ...(batches[2] ?? [])]));
    expect((batches[0] ?? []).filter((id) => remaining.includes(id))).toHaveLength(4);
  }, 30_000);
});
