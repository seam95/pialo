import { describe, expect, it, vi } from 'vitest';

import { createDirectoryReachabilityRuntime } from './index.js';
import { createDirectoryGate } from './gate.js';
import { waitForDirectoryReachable } from './while-reachable.js';

const runtimeWith = (state) => createDirectoryReachabilityRuntime({ probe: async () => ({ state }) });

describe('directory gate', () => {
  it('passes a reachable or missing directory and refuses an unreachable one', async () => {
    const gate = createDirectoryGate(runtimeWith('reachable'));
    await expect(gate.assert('/repo')).resolves.toEqual({ state: 'reachable' });

    const missing = createDirectoryGate(runtimeWith('missing'));
    await expect(missing.assert('/repo')).resolves.toEqual({ state: 'missing' });

    const offline = createDirectoryGate(runtimeWith('unreachable'));
    await expect(offline.assert('/mnt/offline')).rejects.toMatchObject({ code: 'DIRECTORY_UNREACHABLE' });
  });

  it('runs the task only when the directory is reachable', async () => {
    const task = vi.fn(async () => 'done');
    const gate = createDirectoryGate(runtimeWith('unreachable'));
    await expect(gate.withReachable('/mnt/offline', task)).rejects.toThrow();
    expect(task).not.toHaveBeenCalled();
  });
});

describe('waiting for a directory', () => {
  it('polls until the directory becomes reachable', async () => {
    let calls = 0;
    const runtime = createDirectoryReachabilityRuntime({
      probe: async () => {
        calls += 1;
        return calls < 3 ? { state: 'unreachable' } : { state: 'reachable' };
      },
    });
    const sleeps = [];

    await expect(waitForDirectoryReachable({
      directory: '/mnt/slow',
      runtime,
      intervalMs: 5,
      sleep: async (ms) => { sleeps.push(ms); },
    })).resolves.toEqual({ state: 'reachable' });
    expect(calls).toBe(3);
    expect(sleeps).toEqual([5, 5]);
  });

  it('returns early for a missing directory and stops on abort', async () => {
    const missing = createDirectoryReachabilityRuntime({ probe: async () => ({ state: 'missing' }) });
    await expect(waitForDirectoryReachable({ directory: '/gone', runtime: missing })).resolves.toEqual({ state: 'missing' });

    const controller = new AbortController();
    controller.abort();
    await expect(waitForDirectoryReachable({
      directory: '/mnt/offline',
      runtime: createDirectoryReachabilityRuntime({ probe: async () => ({ state: 'unreachable' }) }),
      signal: controller.signal,
    })).rejects.toThrow(/cancelled/);
  });
});
