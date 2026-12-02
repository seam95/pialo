import nodeChildProcess from 'node:child_process';

export interface WindowsShellOpenOptions {
  targetPath: string;
  mode: 'open' | 'reveal';
  spawn: typeof nodeChildProcess.spawn;
  env?: NodeJS.ProcessEnv;
}

const hasControlCharacter = (value: string): boolean => {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
};

export const openWindowsShellTarget = async ({
  targetPath,
  mode,
  spawn,
  env = process.env,
}: WindowsShellOpenOptions) => {
  if (mode === 'reveal' && (targetPath.includes('"') || hasControlCharacter(targetPath))) {
    throw new Error('Target path contains unsupported characters for reveal');
  }
  await new Promise<void>((resolve, reject) => {
    let child;
    try {
      child = mode === 'reveal'
        ? spawn('explorer.exe', [`/select,"${targetPath}"`], {
            windowsHide: true,
            windowsVerbatimArguments: true,
            stdio: 'ignore',
            env,
          })
        : spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath $env:PIALO_OPEN_TARGET'], {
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
      if (code === 0 || (mode === 'reveal' && code === 1)) {
        resolve();
        return;
      }
      reject(new Error(`Explorer launch failed with code ${code ?? 'unknown'}`));
    });
  });
};
