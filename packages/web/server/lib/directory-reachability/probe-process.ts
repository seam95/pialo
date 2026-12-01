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
    process.exit(error && error.code === 'ENOENT' ? 2 : 3);
    return;
  }
  try {
    const handle = await fs.open(target, 'r');
    await handle.close();
    process.exit(0);
  } catch (error) {
    const code = error && error.code;
    process.exit(code === 'EISDIR' || code === 'EPERM' ? 0 : 3);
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
  const finish = (result: DirectoryProbeResult) => {
    if (settled) return;
    settled = true;
    resolve(result);
  };

  let child: ReturnType<typeof nodeChildProcess.spawn>;
  try {
    child = spawn(execPath, ['-e', PROBE_SCRIPT], {
      env: { ...env, ELECTRON_RUN_AS_NODE: '1', PIALO_PROBE_DIR: directory },
      stdio: 'ignore',
      windowsHide: true,
    });
  } catch (error) {
    finish({ state: 'unreachable', detail: error instanceof Error ? error.message : String(error) });
    return;
  }

  const timer = setTimeout(() => {
    try {
      child.kill('SIGKILL');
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
