import { describe, expect, it } from 'vitest';

import { createSettingsWriteQueue } from './settings-write-queue.js';

describe('settings write queue', () => {
  it('runs tasks one at a time in arrival order', async () => {
    const queue = createSettingsWriteQueue();
    const order = [];
    const first = queue.run(async () => {
      order.push('first:start');
      await new Promise((resolve) => setTimeout(resolve, 20));
      order.push('first:end');
      return 1;
    });
    const second = queue.run(async () => {
      order.push('second');
      return 2;
    });

    await expect(Promise.all([first, second])).resolves.toEqual([1, 2]);
    expect(order).toEqual(['first:start', 'first:end', 'second']);
  });

  it('lets a task already holding the queue run nested work without deadlocking', async () => {
    const queue = createSettingsWriteQueue();

    await expect(queue.run(async () => {
      expect(queue.isBusy()).toBe(true);
      return queue.run(async () => 'nested');
    })).resolves.toBe('nested');
  });

  it('continues after a failed task', async () => {
    const queue = createSettingsWriteQueue();
    const failed = queue.run(async () => {
      throw new Error('disk full');
    });
    const next = queue.run(async () => 'next');

    await expect(failed).rejects.toThrow('disk full');
    await expect(next).resolves.toBe('next');
  });

  it('reports not busy once the last task settles', async () => {
    const queue = createSettingsWriteQueue();
    await queue.run(async () => undefined);
    expect(queue.isBusy()).toBe(false);
  });
});
