import { spawn as spawnProcess } from 'node:child_process';
import path from 'node:path';

const windowsStayAwakeScript = `
$ErrorActionPreference = 'Stop'
Add-Type -Namespace Pialo -Name Power -MemberDefinition @'
[DllImport("kernel32.dll")] static extern uint SetThreadExecutionState(uint flags);
public static bool StayAwake() { return SetThreadExecutionState(0x80000001) != 0; }
'@
if (-not [Pialo.Power]::StayAwake()) { exit 1 }
[Console]::In.ReadToEnd() | Out-Null
`;

export function createWindowsStayAwake({ log, spawn = spawnProcess }) {
  const helpers = new Map();
  let nextId = 0;
  return {
    start() {
      const id = ++nextId;
      const powershell = path.join(
        process.env.SystemRoot || 'C:\\Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe',
      );
      let child;
      try {
        child = spawn(powershell, [
          '-NoLogo',
          '-NoProfile',
          '-NonInteractive',
          '-EncodedCommand',
          Buffer.from(windowsStayAwakeScript, 'utf16le').toString('base64'),
        ], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
      } catch (error) {
        log.warn('[electron] keep-awake helper could not start, the computer can sleep:', error.message);
        return id;
      }
      const ended = (reason) => {
        if (helpers.get(id) !== child) return;
        helpers.delete(id);
        log.warn('[electron] keep-awake helper ended, the computer can sleep:', reason);
      };
      child.on('error', (error) => ended(error.message));
      child.on('exit', (code) => ended(`exit code ${code}`));
      child.stdin?.on('error', () => {});
      helpers.set(id, child);
      return id;
    },
    stop(id) {
      const child = helpers.get(id);
      helpers.delete(id);
      child?.kill();
    },
    isStarted: (id) => helpers.has(id),
  };
}
