import { describe, expect, it, vi } from 'vitest';

import { resetSshAuthSockState, resolveSshAuthSock } from './ssh-auth-sock.js';

describe('SSH auth socket discovery', () => {
  it('shares one gpgconf run between concurrent callers and bounds it with a timeout', async () => {
    resetSshAuthSockState();
    const execFileImpl = vi.fn(async () => ({ stdout: '' }));

    const first = resolveSshAuthSock({
      platform: 'darwin',
      env: {},
      homeDir: '/home/user',
      execFileImpl,
      timeoutMs: 250,
    });
    const second = resolveSshAuthSock({ platform: 'darwin', env: {}, homeDir: '/home/user', execFileImpl });

    expect(second).toBe(first);
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toBeNull();
    expect(execFileImpl.mock.calls.length).toBeGreaterThan(0);
    for (const call of execFileImpl.mock.calls) {
      expect(call[2]).toMatchObject({ timeout: 250 });
    }
  });

  it('returns an existing SSH_AUTH_SOCK without calling gpgconf', async () => {
    resetSshAuthSockState();
    const execFileImpl = vi.fn();
    await expect(resolveSshAuthSock({
      platform: 'darwin',
      env: { SSH_AUTH_SOCK: '/tmp/agent.sock' },
      execFileImpl,
    })).resolves.toBe('/tmp/agent.sock');
    expect(execFileImpl).not.toHaveBeenCalled();
  });

  it('stops retrying gpgconf for a while after an agent that never opened a socket', async () => {
    resetSshAuthSockState();
    let current = 1_000;
    const execFileImpl = vi.fn(async (_file, args) => {
      if (args[0] === '--launch') return { stdout: '' };
      return { stdout: '/home/user/.gnupg/S.gpg-agent.ssh\n' };
    });

    await expect(resolveSshAuthSock({
      platform: 'linux',
      env: {},
      homeDir: '/home/user',
      execFileImpl,
      now: () => current,
    })).resolves.toBeNull();
    const callsAfterFirst = execFileImpl.mock.calls.length;

    await expect(resolveSshAuthSock({
      platform: 'linux',
      env: {},
      homeDir: '/home/user',
      execFileImpl,
      now: () => current,
    })).resolves.toBeNull();
    expect(execFileImpl.mock.calls.length).toBe(callsAfterFirst);

    current += 61_000;
    await resolveSshAuthSock({
      platform: 'linux',
      env: {},
      homeDir: '/home/user',
      execFileImpl,
      now: () => current,
    });
    expect(execFileImpl.mock.calls.length).toBeGreaterThan(callsAfterFirst);
  });
});
