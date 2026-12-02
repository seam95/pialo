import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';

import { createDirectoryReachabilityRuntime } from './index.js';
import { probeDirectoryWithProcess } from './probe-process.js';

const createChild = () => {
  const child = new EventEmitter();
  child.kill = vi.fn();
  return child;
};

describe('directory reachability probe', () => {
  it('maps probe exit codes to reachable, missing and unreachable', async () => {
    const probeWith = (code) => probeDirectoryWithProcess('/mnt/offline', {
      spawn: () => {
        const child = createChild();
        queueMicrotask(() => child.emit('exit', code));
        return child;
      },
      execPath: '/usr/bin/node',
    });

    await expect(probeWith(0)).resolves.toEqual({ state: 'reachable' });
    await expect(probeWith(2)).resolves.toEqual({ state: 'missing' });
    await expect(probeWith(3)).resolves.toMatchObject({ state: 'unreachable' });
  });

  it('kills a probe that does not answer and reports unreachable', async () => {
    const child = createChild();
    const result = await probeDirectoryWithProcess('/mnt/hung', {
      spawn: () => child,
      execPath: '/usr/bin/node',
      timeoutMs: 10,
    });

    expect(child.kill).toHaveBeenCalledWith('SIGKILL');
    expect(result).toEqual({ state: 'unreachable', detail: 'probe timed out' });
  });
});

describe('directory reachability cache', () => {
  it('caches a reachable directory and bypasses the cache when forced', async () => {
    let calls = 0;
    const runtime = createDirectoryReachabilityRuntime({
      probe: async () => { calls += 1; return { state: 'reachable' }; },
      now: () => 1_000,
      ttlMs: 5_000,
    });

    expect(await runtime.check('/repo')).toEqual({ state: 'reachable' });
    expect(await runtime.check('/repo')).toEqual({ state: 'reachable' });
    expect(calls).toBe(1);

    await runtime.check('/repo', { force: true });
    expect(calls).toBe(2);
  });

  it('caches unreachable results for a short unreachableTtlMs and supports disabling via unreachableTtlMs: 0', async () => {
    let calls = 0;
    let current = 1_000;
    const runtime = createDirectoryReachabilityRuntime({
      probe: async () => { calls += 1; return { state: 'unreachable', detail: 'timed out' }; },
      now: () => current,
      unreachableTtlMs: 5_000,
    });

    await runtime.check('/mnt/offline');
    await runtime.check('/mnt/offline');
    expect(calls).toBe(1);

    current += 5_001;
    await runtime.check('/mnt/offline');
    expect(calls).toBe(2);

    let uncachedCalls = 0;
    const uncached = createDirectoryReachabilityRuntime({
      probe: async () => { uncachedCalls += 1; return { state: 'unreachable', detail: 'timed out' }; },
      unreachableTtlMs: 0,
    });
    await uncached.check('/mnt/offline');
    await uncached.check('/mnt/offline');
    expect(uncachedCalls).toBe(2);
  });

  it('turns a thrown probe into an unreachable result', async () => {
    const runtime = createDirectoryReachabilityRuntime({
      probe: async () => { throw new Error('spawn failed'); },
    });

    await expect(runtime.check('/repo')).resolves.toEqual({ state: 'unreachable', detail: 'spawn failed' });
  });

  it('expires a cached result after the TTL', async () => {
    let calls = 0;
    let current = 1_000;
    const runtime = createDirectoryReachabilityRuntime({
      probe: async () => { calls += 1; return { state: 'reachable' }; },
      now: () => current,
      ttlMs: 100,
    });

    await runtime.check('/repo');
    current += 101;
    await runtime.check('/repo');
    expect(calls).toBe(2);
  });
});
