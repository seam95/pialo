import { describe, expect, it } from 'vitest';

import { createExecJobStore } from './exec-jobs.js';

const createJob = (bytes, updatedAt = Date.now()) => ({
  updatedAt,
  results: [{ command: 'echo', stdout: 'x'.repeat(bytes) }],
});

describe('exec job store', () => {
  it('evicts the oldest job when the entry count exceeds the cap', () => {
    const store = createExecJobStore({ maxEntries: 2 });
    store.set('first', createJob(1));
    store.set('second', createJob(1));
    store.set('third', createJob(1));

    expect(store.get('first')).toBeNull();
    expect(store.get('second')).not.toBeNull();
    expect(store.get('third')).not.toBeNull();
    store.dispose();
  });

  it('evicts the oldest job when the combined result bytes exceed the cap', () => {
    const store = createExecJobStore({ maxEntries: 10, maxResultBytes: 100 });
    store.set('first', createJob(60));
    store.set('second', createJob(60));

    expect(store.get('first')).toBeNull();
    expect(store.get('second')).not.toBeNull();
    store.dispose();
  });

  it('drops jobs that outlive the TTL', () => {
    let current = 1_000;
    const store = createExecJobStore({ ttlMs: 500, now: () => current });
    store.set('job', createJob(1, current));

    current += 501;
    expect(store.get('job')).toBeNull();
    store.dispose();
  });

  it('refreshes recency when a job is read', () => {
    const store = createExecJobStore({ maxEntries: 2 });
    store.set('first', createJob(1));
    store.set('second', createJob(1));
    store.get('first');
    store.set('third', createJob(1));

    expect(store.get('second')).toBeNull();
    expect(store.get('first')).not.toBeNull();
    store.dispose();
  });
});
