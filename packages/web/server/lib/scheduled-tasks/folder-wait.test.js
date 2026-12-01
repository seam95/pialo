import { describe, expect, it, vi } from 'vitest';

import { waitForTaskFolder } from './folder-wait.js';

const never = async () => undefined;

describe('waiting for a scheduled task folder', () => {
  it('returns as soon as the folder answers', async () => {
    const isReachable = vi.fn(async () => true);
    await expect(waitForTaskFolder('/mnt/offline', { isReachable, wait: never })).resolves.toBe(true);
    expect(isReachable).toHaveBeenCalledTimes(1);
  });

  it('keeps polling while the disk is offline and gives up at the deadline', async () => {
    const isReachable = vi.fn(async () => false);
    const waits = [];
    const result = await waitForTaskFolder('/mnt/offline', {
      isReachable,
      timeoutMs: 60,
      pollMs: 20,
      wait: async (ms) => { waits.push(ms); },
    });

    expect(result).toBe(false);
    expect(waits.length).toBeGreaterThan(0);
    expect(isReachable.mock.calls.length).toBe(waits.length + 1);
  });

  it('succeeds when the disk returns inside the budget', async () => {
    let calls = 0;
    const isReachable = async () => {
      calls += 1;
      return calls > 1;
    };
    await expect(waitForTaskFolder('/mnt/offline', {
      isReachable,
      timeoutMs: 100,
      pollMs: 10,
      wait: never,
    })).resolves.toBe(true);
  });

  it('stops waiting when the dispatch is aborted', async () => {
    const controller = new AbortController();
    const result = await waitForTaskFolder('/mnt/offline', {
      isReachable: async () => false,
      timeoutMs: 1000,
      pollMs: 10,
      signal: controller.signal,
      wait: async () => { controller.abort(); },
    });
    expect(result).toBe(false);
  });
});
