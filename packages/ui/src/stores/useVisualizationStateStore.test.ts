import { beforeEach, expect, test } from 'bun:test';

import type { VisualizationStateRecord, WireJson } from '@pialo/contracts';

import type { PiConnectionStatus } from '@/lib/pi/client';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { useVisualizationStateStore, type VisualizationStateApi } from './useVisualizationStateStore';

const runtime = getRuntimeKey();
const otherRuntime = `${runtime}-other`;
const sessionId = 'ses_viz';

const record = (revision: number, entryId = 'entry-1', modelContent: WireJson = { filter: 'errors' }): VisualizationStateRecord => ({
  sessionId,
  entryId,
  refIndex: 0,
  state: { modelContent, privateContent: null },
  revision,
  updatedAt: 100 + revision,
});

interface Deferred<Value> {
  promise: Promise<Value>;
  resolve: (value: Value) => void;
  reject: (error: Error) => void;
}

const deferred = <Value>(): Deferred<Value> => {
  let resolve = (_value: Value) => {};
  let reject = (_error: Error) => {};
  const promise = new Promise<Value>((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
};

const reads: Array<{ sessionId: string; deferred: Deferred<VisualizationStateRecord[]> }> = [];
const pushListeners = new Set<(record: VisualizationStateRecord) => void>();
const deletedListeners = new Set<(sessionId: string) => void>();
const statusListeners = new Set<(status: PiConnectionStatus) => void>();

const api: VisualizationStateApi = {
  listVisualizationStates: (id) => {
    const next = deferred<VisualizationStateRecord[]>();
    reads.push({ sessionId: id, deferred: next });
    return next.promise;
  },
  subscribeVisualizeStateChanged: (listener) => {
    pushListeners.add(listener);
    return () => pushListeners.delete(listener);
  },
  subscribeSessionDeleted: (listener) => {
    deletedListeners.add(listener);
    return () => deletedListeners.delete(listener);
  },
  subscribeStatus: (listener) => {
    statusListeners.add(listener);
    return () => statusListeners.delete(listener);
  },
};

beforeEach(() => {
  reads.length = 0;
  pushListeners.clear();
  deletedListeners.clear();
  statusListeners.clear();
  useVisualizationStateStore.getState().resetForTests(api);
});

const settle = async (): Promise<void> => {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
};

const entryOf = (id = sessionId, key = runtime) => useVisualizationStateStore.getState().entries[`${key}\u0000${id}`];

test('observing a session loads its states and marks it ready', async () => {
  const store = useVisualizationStateStore.getState();
  const stop = store.observe(sessionId);
  expect(reads).toHaveLength(1);
  expect(entryOf()?.status).toBe('loading');
  expect(store.isLoaded(sessionId)).toBe(false);

  reads[0]?.deferred.resolve([record(1)]);
  await settle();

  expect(entryOf()).toMatchObject({ status: 'ready', loaded: true });
  expect(useVisualizationStateStore.getState().recordOf(sessionId, 'entry-1', 0)).toMatchObject({ revision: 1 });
  stop();
});

test('a load failure keeps the session unloaded instead of an empty success', async () => {
  useVisualizationStateStore.getState().observe(sessionId);
  reads[0]?.deferred.reject(new Error('offline'));
  await settle();

  expect(entryOf()).toMatchObject({ status: 'error', loaded: false });
  expect(entryOf()?.error).toContain('offline');
  expect(useVisualizationStateStore.getState().isLoaded(sessionId)).toBe(false);
});

test('a push does not turn a failed list read into a loaded session', async () => {
  const store = useVisualizationStateStore.getState();
  store.observe(sessionId);
  reads[0]?.deferred.reject(new Error('offline'));
  await settle();
  expect(entryOf()).toMatchObject({ status: 'error', loaded: false });

  for (const listener of pushListeners) listener(record(2));
  expect(entryOf()).toMatchObject({ status: 'error', loaded: false });
  expect(store.isLoaded(sessionId)).toBe(false);

  store.observe(sessionId);
  expect(reads).toHaveLength(2);
  reads[1]?.deferred.resolve([record(2)]);
  await settle();

  expect(entryOf()).toMatchObject({ status: 'ready', loaded: true });
  expect(store.recordOf(sessionId, 'entry-1', 0)).toMatchObject({ revision: 2 });
});

test('a push updates its record and an older revision is ignored', async () => {
  useVisualizationStateStore.getState().observe(sessionId);
  reads[0]?.deferred.resolve([record(2), record(1, 'entry-2')]);
  await settle();

  for (const listener of pushListeners) listener(record(3));
  expect(useVisualizationStateStore.getState().recordOf(sessionId, 'entry-1', 0)).toMatchObject({ revision: 3 });

  for (const listener of pushListeners) listener(record(2));
  expect(useVisualizationStateStore.getState().recordOf(sessionId, 'entry-1', 0)).toMatchObject({ revision: 3 });
  expect(useVisualizationStateStore.getState().recordOf(sessionId, 'entry-2', 0)).toMatchObject({ revision: 1 });
});

test('a push for an unobserved session or another runtime is ignored', async () => {
  useVisualizationStateStore.getState().observe(sessionId);
  reads[0]?.deferred.resolve([record(1)]);
  await settle();

  for (const listener of pushListeners) listener({ ...record(5), sessionId: 'ses_unknown' });
  expect(entryOf('ses_unknown')).toBeUndefined();

  useVisualizationStateStore.getState().applyPush(record(6), otherRuntime);
  expect(entryOf()?.records['entry-1:0']?.revision).toBe(1);
});

test('a push for a transient key is ignored until the runtime key settles', async () => {
  const store = useVisualizationStateStore.getState();
  store.observe(sessionId, '');
  reads[0]?.deferred.resolve([record(1)]);
  await settle();

  for (const listener of pushListeners) listener(record(2));
  expect(store.recordOf(sessionId, 'entry-1', 0, '')?.revision).toBe(1);

  store.applyPush(record(2), '');
  expect(store.recordOf(sessionId, 'entry-1', 0, '')?.revision).toBe(2);
});

test('a push never fans out to a key that belongs to another runtime', async () => {
  const store = useVisualizationStateStore.getState();
  store.observe(sessionId, 'local');
  reads[0]?.deferred.resolve([record(1)]);
  await settle();

  store.applyPush(record(2));
  expect(store.recordOf(sessionId, 'entry-1', 0, 'local')?.revision).toBe(1);
});

test('both runtimes keep their own records for the same session', async () => {
  const store = useVisualizationStateStore.getState();
  store.observe(sessionId, runtime);
  store.observe(sessionId, otherRuntime);
  expect(reads.map((read) => read.sessionId)).toEqual([sessionId, sessionId]);

  reads[0]?.deferred.resolve([record(1)]);
  reads[1]?.deferred.resolve([record(9)]);
  await settle();

  expect(entryOf(sessionId, runtime)?.records['entry-1:0']?.revision).toBe(1);
  expect(entryOf(sessionId, otherRuntime)?.records['entry-1:0']?.revision).toBe(9);
  expect(useVisualizationStateStore.getState().isLoaded(sessionId, runtime)).toBe(true);
  expect(useVisualizationStateStore.getState().isLoaded(sessionId, otherRuntime)).toBe(true);
});

test('a load keeps the newest revision when the response repeats a record', async () => {
  useVisualizationStateStore.getState().observe(sessionId);
  reads[0]?.deferred.resolve([record(1), record(3), record(2)]);
  await settle();

  expect(useVisualizationStateStore.getState().recordOf(sessionId, 'entry-1', 0)).toMatchObject({ revision: 3 });
});

test('a load does not overwrite a newer push with an older response', async () => {
  useVisualizationStateStore.getState().observe(sessionId);
  reads[0]?.deferred.resolve([record(1)]);
  await settle();

  for (const listener of pushListeners) listener(record(5));
  expect(useVisualizationStateStore.getState().recordOf(sessionId, 'entry-1', 0)?.revision).toBe(5);

  void useVisualizationStateStore.getState().load(sessionId);
  reads[1]?.deferred.resolve([record(3)]);
  await settle();

  expect(useVisualizationStateStore.getState().recordOf(sessionId, 'entry-1', 0)?.revision).toBe(5);
});

test('a reconnect retries a session that failed to load', async () => {
  useVisualizationStateStore.getState().observe(sessionId);
  reads[0]?.deferred.reject(new Error('offline'));
  await settle();
  expect(entryOf()).toMatchObject({ status: 'error' });

  for (const listener of statusListeners) listener('open');
  expect(reads).toHaveLength(2);
});

test('a reconnect reloads the sessions that were already loaded', async () => {
  useVisualizationStateStore.getState().observe(sessionId);
  reads[0]?.deferred.resolve([record(1)]);
  await settle();

  for (const listener of statusListeners) listener('open');
  expect(reads).toHaveLength(2);
  reads[1]?.deferred.resolve([record(4)]);
  await settle();

  expect(useVisualizationStateStore.getState().recordOf(sessionId, 'entry-1', 0)).toMatchObject({ revision: 4 });
});

test('deleting a session drops only the records of the current runtime', async () => {
  const store = useVisualizationStateStore.getState();
  store.observe(sessionId, runtime);
  store.observe(sessionId, otherRuntime);
  reads[0]?.deferred.resolve([record(1)]);
  reads[1]?.deferred.resolve([record(1)]);
  await settle();

  store.dropSession(sessionId, runtime);
  expect(entryOf(sessionId, runtime)).toBeUndefined();
  expect(entryOf(sessionId, otherRuntime)).toBeDefined();
});
