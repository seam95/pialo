import nodeChildProcess from 'node:child_process';
import nodeFsPromises from 'node:fs/promises';

export type DirectoryProbeState = 'reachable' | 'missing' | 'unreachable';

export interface DirectoryProbeResult {
  state: DirectoryProbeState;
  detail?: string;
}

const PROBE_SCRIPT = `
const fs = require('node:fs/promises');
const target = process.env.PIALO_PROBE_DIR;
(async () => {
  try {
    const stats = await fs.stat(target);
    if (!stats.isDirectory()) { process.exit(0); return; }
  } catch (error) {
    const code = error && error.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') { process.exit(2); return; }
    if (code === 'EACCES') { process.exit(0); return; }
    process.exit(3);
    return;
  }
  try {
    const handle = await fs.open(target, 'r');
    await handle.close();
    process.exit(0);
  } catch (error) {
    const code = error && error.code;
    process.exit(code === 'EISDIR' || code === 'EPERM' || code === 'EACCES' ? 0 : (code === 'ENOTDIR' || code === 'ENOENT' ? 2 : 3));
  }
})();
`;

export interface DirectoryProbeOptions {
  spawn?: typeof nodeChildProcess.spawn;
  execPath?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

export const probeDirectoryInProcess = async (
  directory: string,
  open: typeof nodeFsPromises.open = nodeFsPromises.open,
) => {
  const handle = await open(directory, 'r');
  await handle.close();
};

const activeProbeChildren = new Set<ReturnType<typeof nodeChildProcess.spawn>>();

export const stopDirectoryProbeProcesses = () => {
  for (const child of activeProbeChildren) {
    try {
      child.kill('SIGKILL');
    } catch {
      void 0;
    }
  }
  activeProbeChildren.clear();
};

export const probeDirectoryWithProcess = (
  directory: string,
  {
    spawn = nodeChildProcess.spawn,
    execPath = process.execPath,
    timeoutMs = 5_000,
    env = process.env,
  }: DirectoryProbeOptions = {},
): Promise<DirectoryProbeResult> => new Promise((resolve) => {
  let settled = false;
  let child: ReturnType<typeof nodeChildProcess.spawn> | null = null;
  const finish = (result: DirectoryProbeResult) => {
    if (settled) return;
    settled = true;
    if (child) activeProbeChildren.delete(child);
    resolve(result);
  };

  try {
    const childEnv: NodeJS.ProcessEnv = { ...env, ELECTRON_RUN_AS_NODE: '1', PIALO_PROBE_DIR: directory };
    delete childEnv.NODE_OPTIONS;
    child = spawn(execPath, ['-e', PROBE_SCRIPT], {
      env: childEnv,
      stdio: 'ignore',
      windowsHide: true,
    });
    activeProbeChildren.add(child);
  } catch (error) {
    finish({ state: 'unreachable', detail: error instanceof Error ? error.message : String(error) });
    return;
  }

  const timer = setTimeout(() => {
    try {
      child?.kill('SIGKILL');
    } catch {
      void 0;
    }
    finish({ state: 'unreachable', detail: 'probe timed out' });
  }, timeoutMs);
  timer.unref?.();

  child.once('error', (error) => {
    clearTimeout(timer);
    finish({ state: 'unreachable', detail: error.message });
  });
  child.once('exit', (code) => {
    clearTimeout(timer);
    if (code === 0) {
      finish({ state: 'reachable' });
      return;
    }
    if (code === 2) {
      finish({ state: 'missing' });
      return;
    }
    finish({ state: 'unreachable', detail: `probe exited with ${code ?? 'no code'}` });
  });
});
