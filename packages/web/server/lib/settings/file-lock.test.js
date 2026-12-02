import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { withFileLock } from './file-lock.js';

const roots = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true });
});

const createLockPath = async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-file-lock-'));
  roots.push(root);
  return path.join(root, 'settings.lock');
};

describe('file lock', () => {
  it('holds the lock exclusively until the holder finishes', async () => {
    const lockPath = await createLockPath();
    let releaseFirst;
    const firstGate = new Promise((resolve) => { releaseFirst = resolve; });
    const order = [];

    const first = withFileLock(lockPath, async () => {
      order.push('first:start');
      await firstGate;
      order.push('first:end');
      return 'first';
    }, { fsPromises: fs });

    for (let attempt = 0; attempt < 200 && !order.includes('first:start'); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    expect(order).toEqual(['first:start']);

    let secondStarted = false;
    const second = withFileLock(lockPath, async () => {
      secondStarted = true;
      order.push('second');
      return 'second';
    }, { fsPromises: fs, pollMs: 5 });

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(secondStarted).toBe(false);
    releaseFirst();

    expect(await first).toBe('first');
    expect(await second).toBe('second');
    expect(order).toEqual(['first:start', 'first:end', 'second']);
    await expect(fs.stat(lockPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('reclaims a lock left behind by a process that died', async () => {
    const lockPath = await createLockPath();
    await fs.writeFile(lockPath, 'stale');
    await fs.utimes(lockPath, new Date(0), new Date(0));

    await expect(withFileLock(lockPath, async () => 'reclaimed', {
      fsPromises: fs,
      staleMs: 5,
      pollMs: 5,
    })).resolves.toBe('reclaimed');
  });

  it('fails with a retryable message while a live holder keeps the lock', async () => {
    const lockPath = await createLockPath();
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const held = withFileLock(lockPath, async () => gate, { fsPromises: fs });
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (await fs.stat(lockPath).catch(() => null)) break;
      await new Promise((resolve) => setTimeout(resolve, 2));
    }

    await expect(withFileLock(lockPath, async () => 'never', {
      fsPromises: fs,
      waitMs: 30,
      pollMs: 5,
    })).rejects.toThrow(/busy in another process/);

    release();
    await held;
  });

  it('releases the lock when the task throws', async () => {
    const lockPath = await createLockPath();
    await expect(withFileLock(lockPath, async () => {
      throw new Error('save failed');
    }, { fsPromises: fs })).rejects.toThrow('save failed');

    await expect(withFileLock(lockPath, async () => 'after', { fsPromises: fs })).resolves.toBe('after');
  });

  it('does not unlink a lock reclaimed by another holder while held', async () => {
    const lockPath = await createLockPath();
    await withFileLock(lockPath, async () => {
      await fs.writeFile(lockPath, JSON.stringify({ pid: 999999, token: 'new-owner', at: Date.now() }));
    }, { fsPromises: fs });

    const remaining = JSON.parse(await fs.readFile(lockPath, 'utf8'));
    expect(remaining.token).toBe('new-owner');
  });

  it('stops on waitMs deadline instead of spinning when stale lock unlink fails', async () => {
    const lockPath = await createLockPath();
    await fs.writeFile(lockPath, 'stale');
    await fs.utimes(lockPath, new Date(0), new Date(0));
    let clock = 1_000_000;
    const unlinks = [];
    const customFs = {
      mkdir: fs.mkdir,
      open: fs.open,
      stat: fs.stat,
      readFile: fs.readFile,
      unlink: async (target) => {
        unlinks.push(target);
        throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
      },
    };

    await expect(withFileLock(lockPath, async () => 'never', {
      fsPromises: customFs,
      staleMs: 5,
      waitMs: 50,
      pollMs: 20,
      now: () => clock,
      sleep: async (ms) => { clock += ms; },
    })).rejects.toThrow(/busy in another process/);
    expect(unlinks).toHaveLength(1);
  });

  it('allows re-entrant calls on the same lock path without deadlocking', async () => {
    const lockPath = await createLockPath();
    const events = [];

    const result = await withFileLock(lockPath, async () => {
      events.push('outer-start');
      await expect(fs.stat(lockPath)).resolves.toBeTruthy();
      const inner = await withFileLock(lockPath, async () => {
        events.push('inner');
        return 'inner-value';
      }, { fsPromises: fs, waitMs: 50, pollMs: 10 });
      await expect(fs.stat(lockPath)).resolves.toBeTruthy();
      events.push('outer-end');
      return inner;
    }, { fsPromises: fs, waitMs: 50, pollMs: 10 });

    expect(result).toBe('inner-value');
    expect(events).toEqual(['outer-start', 'inner', 'outer-end']);
    await expect(fs.stat(lockPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
