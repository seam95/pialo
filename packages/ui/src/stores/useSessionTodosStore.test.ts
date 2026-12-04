import { beforeEach, expect, jest, test } from 'bun:test';

import type { SessionTodoItem, SessionTodosChangedPush, SessionTodosSnapshot, SessionTodoScope } from '@pialo/contracts';

import type { PiConnectionStatus } from '@/lib/pi/client';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { useSessionTodosStore } from './useSessionTodosStore';

const scope: SessionTodoScope = { directory: '/project', sessionId: 'ses_a' };
const runtime = getRuntimeKey();

const item = (content: string): SessionTodoItem => ({ content, status: 'pending', activeForm: `Working on ${content}` });

const snapshot = (revision: number, contents: string[]): SessionTodosSnapshot => ({
  revision,
  todos: contents.map(item),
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

const pendingReads: Array<Deferred<SessionTodosSnapshot>> = [];
const statusListeners = new Set<(status: PiConnectionStatus) => void>();
const deletedListeners = new Set<(sessionId: string) => void>();

const api = {
  getSessionTodos: (): Promise<SessionTodosSnapshot> => {
    const next = deferred<SessionTodosSnapshot>();
    pendingReads.push(next);
    return next.promise;
  },
  subscribeSessionTodosChanged: (): (() => void) => () => undefined,
  subscribeSessionDeleted: (listener: (sessionId: string) => void): (() => void) => {
    deletedListeners.add(listener);
    return () => deletedListeners.delete(listener);
  },
  subscribeStatus: (listener: (status: PiConnectionStatus) => void): (() => void) => {
    statusListeners.add(listener);
    return () => statusListeners.delete(listener);
  },
};

beforeEach(() => {
  pendingReads.length = 0;
  statusListeners.clear();
  deletedListeners.clear();
  jest.useFakeTimers();
  useSessionTodosStore.getState().resetForTests(api);
});

const settle = async (): Promise<void> => {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
};

const entryOf = (target: SessionTodoScope): { status: string; snapshot: SessionTodosSnapshot | null; error?: string } => {
  const key = `${runtime}\u0000${target.sessionId}\u0000${target.directory}`;
  return useSessionTodosStore.getState().entries[key] ?? { status: 'idle', snapshot: null };
};
const entry = () => entryOf(scope);
const contents = () => entry().snapshot?.todos.map((todo) => todo.content);

test('the first load of a session becomes ready with its snapshot', async () => {
  const store = useSessionTodosStore.getState();
  const loading = store.load(scope, runtime);
  expect(entry().status).toBe('loading');

  pendingReads[0]?.resolve(snapshot(3, ['One']));
  await loading;

  expect(entry()).toMatchObject({ status: 'ready', snapshot: { revision: 3 } });
  expect(contents()).toEqual(['One']);
});

test('observe loads a scope once and releases it on unsubscribe', async () => {
  const store = useSessionTodosStore.getState();
  const release = store.observe(scope, runtime);
  expect(pendingReads).toHaveLength(1);

  pendingReads[0]?.resolve(snapshot(2, ['One']));
  await Promise.resolve();
  await Promise.resolve();
  expect(contents()).toEqual(['One']);

  release();
  store.applyPush({ ...scope, ...snapshot(3, ['Two']) }, runtime);
  expect(contents()).toEqual(['One']);
});

test('a failed first load keeps the entry in error with no snapshot', async () => {
  const loading = useSessionTodosStore.getState().load(scope, runtime);
  pendingReads[0]?.reject(new Error('the session could not be read'));
  await loading;

  expect(entry()).toMatchObject({ status: 'error', error: 'the session could not be read', snapshot: null });
});

test('a failed reload keeps the last good snapshot and reports the error', async () => {
  const store = useSessionTodosStore.getState();
  const first = store.load(scope, runtime);
  pendingReads[0]?.resolve(snapshot(3, ['One']));
  await first;

  const second = store.load(scope, runtime);
  pendingReads[1]?.reject(new Error('gone'));
  await second;

  expect(entry()).toMatchObject({ status: 'error', error: 'gone', snapshot: { revision: 3 } });
});

test('a push with a higher revision replaces the snapshot', () => {
  const store = useSessionTodosStore.getState();
  store.observe(scope, runtime);
  store.applyPush({ ...scope, ...snapshot(3, ['One']) }, runtime);

  store.applyPush({ ...scope, ...snapshot(4, ['Two']) }, runtime);

  expect(entry().snapshot).toMatchObject({ revision: 4 });
  expect(contents()).toEqual(['Two']);
});

test('a snapshot with a lower or equal revision never replaces a newer one', () => {
  const store = useSessionTodosStore.getState();
  store.observe(scope, runtime);
  store.applyPush({ ...scope, ...snapshot(3, ['Newest']) }, runtime);
  const newest = entry().snapshot;

  store.applyPush({ ...scope, ...snapshot(2, ['Older']) }, runtime);
  store.applyPush({ ...scope, ...snapshot(3, ['Same']) }, runtime);

  expect(entry().snapshot).toBe(newest);
});

test('a late read with an older revision does not overwrite a newer push', async () => {
  const store = useSessionTodosStore.getState();
  const loading = store.load(scope, runtime);
  store.applyPush({ ...scope, ...snapshot(3, ['From a push']) }, runtime);
  pendingReads[0]?.resolve(snapshot(2, ['From a slow read']));
  await loading;

  expect(contents()).toEqual(['From a push']);
  expect(entry().status).toBe('ready');
});

test('a reconnected read replaces a higher local revision that the restarted server lost', async () => {
  const store = useSessionTodosStore.getState();
  const first = store.load(scope, runtime);
  pendingReads[0]?.resolve(snapshot(5, ['Before the restart']));
  await first;

  for (const listener of statusListeners) listener('open');
  expect(pendingReads).toHaveLength(2);

  pendingReads[1]?.resolve(snapshot(0, ['After the restart']));
  await Promise.resolve();
  await Promise.resolve();

  expect(entry().snapshot).toMatchObject({ revision: 0 });
  expect(contents()).toEqual(['After the restart']);

  store.applyPush({ ...scope, ...snapshot(1, ['First push after the restart']) }, runtime);
  expect(entry().snapshot).toMatchObject({ revision: 1 });
  expect(contents()).toEqual(['First push after the restart']);
});

test('a push that arrives during a reconnected read is not rolled back by it', async () => {
  const store = useSessionTodosStore.getState();
  const first = store.load(scope, runtime);
  pendingReads[0]?.resolve(snapshot(5, ['Before the restart']));
  await first;

  for (const listener of statusListeners) listener('open');
  store.applyPush({ ...scope, ...snapshot(1, ['Push during the reconnect']) }, runtime);
  pendingReads[1]?.resolve(snapshot(0, ['Slow read']));
  await Promise.resolve();
  await Promise.resolve();

  expect(entry().snapshot).toMatchObject({ revision: 1 });
  expect(contents()).toEqual(['Push during the reconnect']);
});

test('a scope observed again after a reconnect replaces a revision the restarted server lost', async () => {
  const store = useSessionTodosStore.getState();
  const first = store.load(scope, runtime);
  pendingReads[0]?.resolve(snapshot(5, ['Before the restart']));
  await first;
  const release = store.observe(scope, runtime);
  release();
  for (const listener of statusListeners) listener('open');

  const reopened = store.load(scope, runtime);
  pendingReads[1]?.resolve(snapshot(0, ['After the restart']));
  await reopened;

  expect(entry().snapshot).toMatchObject({ revision: 0 });
  expect(contents()).toEqual(['After the restart']);
});

test('a read that belongs to an older request cannot overwrite a newer one', async () => {
  const store = useSessionTodosStore.getState();
  const first = store.load(scope, runtime);
  const second = store.load(scope, runtime);

  pendingReads[1]?.resolve(snapshot(5, ['Newer request']));
  await second;
  pendingReads[0]?.resolve(snapshot(4, ['Older request']));
  await first;

  expect(contents()).toEqual(['Newer request']);
});

test('each session scope keeps its own snapshot and status', async () => {
  const store = useSessionTodosStore.getState();
  const a = store.load(scope, runtime);
  const other = { ...scope, sessionId: 'ses_b' };
  const b = store.load(other, runtime);

  pendingReads[0]?.resolve(snapshot(1, ['A']));
  pendingReads[1]?.resolve(snapshot(9, ['B']));
  await Promise.all([a, b]);

  expect(entryOf(scope).snapshot).toMatchObject({ revision: 1 });
  expect(entryOf(other).snapshot).toMatchObject({ revision: 9 });
});

test('a snapshot for another runtime instance never lands', () => {
  const store = useSessionTodosStore.getState();

  store.applyPush({ ...scope, ...snapshot(3, ['Wrong runtime']) }, 'runtime-other');

  expect(entryOf(scope).snapshot).toBeNull();
});

test('a deleted session drops its entry and its in-flight reads', async () => {
  const store = useSessionTodosStore.getState();
  const loading = store.load(scope, runtime);
  store.dropSession('ses_a');

  pendingReads[0]?.resolve(snapshot(3, ['Late']));
  await loading;

  expect(entry()).toEqual({ status: 'idle', snapshot: null });
});

test('a session.deleted push drops a watched session and its late reads', async () => {
  const store = useSessionTodosStore.getState();
  const loading = store.load(scope, runtime);
  for (const listener of deletedListeners) listener('ses_a');

  pendingReads[0]?.resolve(snapshot(3, ['Late']));
  await loading;

  expect(entry()).toEqual({ status: 'idle', snapshot: null });
});

test('a push for a session this client does not watch starts nothing', () => {
  const store = useSessionTodosStore.getState();
  const push: SessionTodosChangedPush = { ...scope, sessionId: 'ses_unwatched', ...snapshot(3, ['Elsewhere']) };

  store.applyPush(push, runtime);

  expect(entryOf({ ...scope, sessionId: 'ses_unwatched' }).snapshot).toBeNull();
});

test('a read for a session the host does not have yet retries instead of reporting an error', async () => {
  const store = useSessionTodosStore.getState();
  const loading = store.load(scope, runtime);
  pendingReads[0]?.reject(Object.assign(new Error('Unknown session: ses_a'), { code: 'SESSION_NOT_FOUND' }));
  await loading;

  expect(entry().status).toBe('loading');

  jest.advanceTimersByTime(500);
  await settle();
  expect(pendingReads).toHaveLength(2);

  pendingReads[1]?.resolve(snapshot(1, ['One']));
  await settle();

  expect(entry()).toMatchObject({ status: 'ready', snapshot: { revision: 1 } });
  expect(contents()).toEqual(['One']);
});

test('a read that keeps failing after the retries reports the error', async () => {
  const store = useSessionTodosStore.getState();
  const unavailable = () => Object.assign(new Error('Unknown session: ses_a'), { code: 'SESSION_NOT_FOUND' });
  const starting = store.load(scope, runtime);
  pendingReads[0]?.reject(unavailable());
  await starting;

  jest.advanceTimersByTime(500);
  await settle();
  pendingReads[1]?.reject(unavailable());
  await settle();

  jest.advanceTimersByTime(1500);
  await settle();
  pendingReads[2]?.reject(unavailable());
  await settle();

  expect(entry()).toMatchObject({ status: 'error', error: 'Unknown session: ses_a' });
});
