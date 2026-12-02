import nodeChildProcess from 'node:child_process';

export interface WindowsShellOpenOptions {
  targetPath: string;
  mode: 'open' | 'reveal';
  spawn: typeof nodeChildProcess.spawn;
  env?: NodeJS.ProcessEnv;
}

const commandFor = (mode: WindowsShellOpenOptions['mode']) => (
  mode === 'reveal'
    ? "Start-Process -FilePath explorer.exe -ArgumentList ('/select,\"' + ($env:PIALO_OPEN_TARGET -replace '\"', '') + '\"')"
    : 'Start-Process -FilePath $env:PIALO_OPEN_TARGET'
);

export const openWindowsShellTarget = async ({
  targetPath,
  mode,
  spawn,
  env = process.env,
}: WindowsShellOpenOptions) => {
  const command = commandFor(mode);
  await new Promise<void>((resolve, reject) => {
    let child;
    try {
      child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
        windowsHide: true,
        stdio: 'ignore',
        env: { ...env, PIALO_OPEN_TARGET: targetPath },
      });
    } catch (error) {
      reject(error);
      return;
    }
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`Explorer launch failed with code ${code ?? 'unknown'}`));
    });
  });
};
