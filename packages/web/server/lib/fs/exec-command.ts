import nodeChildProcess from 'node:child_process';

import { createBoundedOutputCollector, EXEC_JOB_MAX_OUTPUT_BYTES } from './exec-output.js';

type ExecFileLike = typeof nodeChildProcess.execFile;

interface KillableChild {
  pid?: number | undefined;
  kill?: (signal?: NodeJS.Signals | number) => boolean;
}

export interface KillCommandTreeOptions {
  platform?: NodeJS.Platform;
  execFile?: ExecFileLike;
  fallbackDelayMs?: number;
}

export interface ExecCommandOptions {
  shell: string;
  shellFlag: string;
  command: string;
  resolvedCwd: string;
  spawn: typeof nodeChildProcess.spawn;
  execEnv: NodeJS.ProcessEnv;
  commandTimeoutMs: number;
  platform?: NodeJS.Platform;
  maxOutputBytes?: number;
}

export interface ExecCommandResult {
  command: string;
  success: boolean;
  exitCode?: number | undefined;
  stdout?: string;
  stderr?: string;
  error?: string | undefined;
  outputTruncated?: boolean | undefined;
}

const activeCommands = new Set<KillableChild>();

const safeKill = (child: KillableChild, signal?: NodeJS.Signals | number) => {
  try {
    child.kill?.(signal);
  } catch {
    void 0;
  }
};

export const killCommandTree = (child: KillableChild | null | undefined, {
  platform = process.platform,
  execFile = nodeChildProcess.execFile,
  fallbackDelayMs = 5000,
}: KillCommandTreeOptions = {}) => {
  if (!child) return;
  const pid = child.pid;
  if (pid === undefined || !Number.isInteger(pid) || pid <= 0) {
    safeKill(child, 'SIGKILL');
    return;
  }

  if (platform === 'win32') {
    try {
      execFile('taskkill.exe', ['/T', '/F', '/PID', String(pid)], () => {
        void 0;
      });
    } catch {
      safeKill(child, 'SIGKILL');
    }
    const timer = setTimeout(() => safeKill(child, 'SIGKILL'), fallbackDelayMs);
    timer.unref?.();
    return;
  }

  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    safeKill(child, 'SIGKILL');
  }
};

export const stopActiveCommands = (options: KillCommandTreeOptions = {}) => {
  for (const child of activeCommands) {
    killCommandTree(child, options);
  }
  activeCommands.clear();
};

export const runCommandInDirectory = (options: ExecCommandOptions): Promise<ExecCommandResult> => new Promise((resolve) => {
  const {
    shell,
    shellFlag,
    command,
    resolvedCwd,
    spawn,
    execEnv,
    commandTimeoutMs,
    platform = process.platform,
    maxOutputBytes = EXEC_JOB_MAX_OUTPUT_BYTES,
  } = options;
  const output = createBoundedOutputCollector({ maxBytes: maxOutputBytes });
  let settled = false;
  let timedOut = false;
  let timeout: ReturnType<typeof setTimeout> | null = null;

  const child = spawn(shell, [shellFlag, command], {
    cwd: resolvedCwd,
    env: execEnv,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: platform !== 'win32',
  });
  activeCommands.add(child);

  const settle = (result: ExecCommandResult) => {
    if (settled) return;
    settled = true;
    if (timeout) clearTimeout(timeout);
    activeCommands.delete(child);
    resolve(result);
  };

  const snapshot = () => output.snapshot();

  const resolveFailure = (error: Error | string) => {
    const result = snapshot();
    settle({
      command,
      success: false,
      exitCode: undefined,
      stdout: result.stdout.trim(),
      stderr: result.stderr.trim(),
      outputTruncated: result.outputTruncated || undefined,
      error: (error instanceof Error ? error.message : error) || 'Command execution failed',
    });
  };

  child.stdout?.on('data', (chunk) => output.appendStdout(chunk));
  child.stderr?.on('data', (chunk) => output.appendStderr(chunk));

  child.on('error', (error) => {
    resolveFailure(error);
  });

  child.on('close', (code, signal) => {
    const result = snapshot();
    const exitCode = code === null ? undefined : code;
    const base: ExecCommandResult = {
      command,
      success: exitCode === 0 && !timedOut,
      exitCode,
      stdout: result.stdout.trim(),
      stderr: result.stderr.trim(),
      outputTruncated: result.outputTruncated || undefined,
    };

    if (timedOut) {
      settle({
        ...base,
        success: false,
        error: `Command timed out after ${commandTimeoutMs}ms` + (signal ? ` (${signal})` : ''),
      });
      return;
    }

    settle(base);
  });

  timeout = setTimeout(() => {
    if (settled) return;
    timedOut = true;
    child.stdout?.destroy?.();
    child.stderr?.destroy?.();
    killCommandTree(child, { platform });
    const result = snapshot();
    settle({
      command,
      success: false,
      exitCode: undefined,
      stdout: result.stdout.trim(),
      stderr: result.stderr.trim(),
      outputTruncated: result.outputTruncated || undefined,
      error: `Command timed out after ${commandTimeoutMs}ms`,
    });
  }, commandTimeoutMs);
});
