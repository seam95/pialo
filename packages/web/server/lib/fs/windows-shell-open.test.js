import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';

import { openWindowsShellTarget } from './windows-shell-open.js';

const createFakeChild = (code = 0) => {
  const child = new EventEmitter();
  queueMicrotask(() => child.emit('exit', code));
  return child;
};

describe('windows-shell-open', () => {
  it('spawns explorer.exe directly with verbatim /select argument for reveal targets with spaces and commas', async () => {
    const calls = [];
    const spawn = vi.fn((command, args, options) => {
      calls.push({ command, args, options });
      return createFakeChild(0);
    });
    const targetPath = 'C:\\Users\\Alice, Dev\\My Project\\notes.md';

    await openWindowsShellTarget({ targetPath, mode: 'reveal', spawn, env: { PATH: 'C:\\Windows' } });

    expect(calls).toEqual([
      {
        command: 'explorer.exe',
        args: [`/select,"${targetPath}"`],
        options: {
          windowsHide: true,
          windowsVerbatimArguments: true,
          stdio: 'ignore',
          env: { PATH: 'C:\\Windows' },
        },
      },
    ]);
  });

  it('rejects quotes and control characters in reveal targets before spawning', async () => {
    const spawn = vi.fn(() => createFakeChild(0));

    await expect(openWindowsShellTarget({
      targetPath: 'C:\\Temp\\bad"name.txt',
      mode: 'reveal',
      spawn,
    })).rejects.toThrow(/unsupported characters/i);

    await expect(openWindowsShellTarget({
      targetPath: 'C:\\Temp\\bad\nname.txt',
      mode: 'reveal',
      spawn,
    })).rejects.toThrow(/unsupported characters/i);

    expect(spawn).not.toHaveBeenCalled();
  });

  it('uses Start-Process with PIALO_OPEN_TARGET env var in open mode', async () => {
    const calls = [];
    const spawn = vi.fn((command, args, options) => {
      calls.push({ command, args, options });
      return createFakeChild(0);
    });

    await openWindowsShellTarget({
      targetPath: 'C:\\Users\\Bob\\folder name',
      mode: 'open',
      spawn,
      env: { SystemRoot: 'C:\\Windows' },
    });

    expect(calls[0].command).toBe('powershell.exe');
    expect(calls[0].args).toEqual([
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Start-Process -FilePath $env:PIALO_OPEN_TARGET',
    ]);
    expect(calls[0].options.env).toEqual({
      SystemRoot: 'C:\\Windows',
      PIALO_OPEN_TARGET: 'C:\\Users\\Bob\\folder name',
    });
  });
});
