import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import type { VisualizationStateRecord, WireJson } from '@pialo/contracts';

import {
  createVisualizationStateStore,
  VisualizationStateError,
  type VisualizationStateStoreOptions,
} from './state-store.js';

let root = '';
let dataDir = '';
let sessionId = '';
let written: VisualizationStateRecord[] = [];

const createStore = (options: Partial<VisualizationStateStoreOptions> = {}) => createVisualizationStateStore({
  dataDir,
  publish: (record) => written.push(record),
  canWriteSession: () => true,
  ...options,
});

const stateFileOf = (id: string): string => path.join(dataDir, 'visualizations', 'states', `${id}.json`);

const setState = (store: ReturnType<typeof createStore>, entryId: string, refIndex: number, modelContent: WireJson, privateContent: WireJson = null) => (
  store.setState({
    sessionId,
    entryId,
    refIndex,
    state: { modelContent, privateContent },
  })
);

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-visualize-state-'));
  dataDir = path.join(root, 'data');
  sessionId = 'ses-state';
  written = [];
  await fs.mkdir(dataDir, { recursive: true });
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('visualization state store', () => {
  test('a write lands on disk and is published with the next revision', async () => {
    const store = createStore();
    const record = await setState(store, 'entry-1', 0, { filter: 'errors' });

    expect(record).toMatchObject({
      sessionId,
      entryId: 'entry-1',
      refIndex: 0,
      revision: 1,
      state: { modelContent: { filter: 'errors' }, privateContent: null },
    });
    expect(Number.isFinite(record.updatedAt)).toBe(true);
    expect(written).toEqual([record]);
    const file = JSON.parse(await fs.readFile(stateFileOf(sessionId), 'utf8'));
    expect(file.entries['entry-1:0'].revision).toBe(1);

    const second = await setState(store, 'entry-1', 0, { filter: 'warnings' });
    expect(second.revision).toBe(2);
    expect(await store.listStates(sessionId)).toEqual([expect.objectContaining({ entryId: 'entry-1', refIndex: 0, revision: 2 })]);
  });

  test('writes for one session run one after another', async () => {
    const store = createStore();
    const writes = await Promise.all(
      Array.from({ length: 8 }, (_, index) => setState(store, `entry-${index}`, 0, { index })),
    );
    expect(writes.map((record) => record.revision).sort((left, right) => left - right)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const states = await store.listStates(sessionId);
    expect(states).toHaveLength(8);
    expect(new Set(states.map((record) => record.revision)).size).toBe(8);
  });

  test('rejects an unsafe id, a bad ref index, a malformed payload and an oversized one', async () => {
    const store = createStore();
    await expect(store.setState({
      sessionId: '../escape',
      entryId: 'entry-1',
      refIndex: 0,
      state: { modelContent: null, privateContent: null },
    })).rejects.toBeInstanceOf(VisualizationStateError);
    await expect(store.setState({
      sessionId,
      entryId: 'entry/1',
      refIndex: 0,
      state: { modelContent: null, privateContent: null },
    })).rejects.toBeInstanceOf(VisualizationStateError);
    await expect(store.setState({
      sessionId,
      entryId: 'entry-1',
      refIndex: -1,
      state: { modelContent: null, privateContent: null },
    })).rejects.toBeInstanceOf(VisualizationStateError);
    await expect(store.setState({
      sessionId,
      entryId: 'entry-1',
      refIndex: 0,
      state: { modelContent: Number.NaN, privateContent: null },
    })).rejects.toBeInstanceOf(VisualizationStateError);
    await expect(setState(store, 'entry-1', 0, 'x'.repeat(16 * 1024))).rejects.toBeInstanceOf(VisualizationStateError);
    expect(written).toEqual([]);
  });

  test('a read-only session cannot be written', async () => {
    const store = createStore({ canWriteSession: (id) => id !== 'ses-readonly' });
    await expect(store.setState({
      sessionId: 'ses-readonly',
      entryId: 'entry-1',
      refIndex: 0,
      state: { modelContent: null, privateContent: null },
    })).rejects.toMatchObject({ message: expect.stringContaining('read-only') });
    expect(written).toEqual([]);
  });

  test('pending context covers only active, unconsumed and non-empty model content', async () => {
    const store = createStore();
    await setState(store, 'entry-active', 0, { filter: 'errors' });
    await setState(store, 'entry-active', 1, null, { scroll: 2 });
    await setState(store, 'entry-inactive', 0, { filter: 'warnings' });
    await store.setState({
      sessionId,
      entryId: 'entry-active',
      refIndex: 2,
      state: { modelContent: null, privateContent: { only: 'private' } },
    });

    const pending = await store.pendingModelContext(sessionId, new Set(['entry-active']));
    expect(pending.items).toEqual([
      { entryId: 'entry-active', refIndex: 0, revision: 1, modelContent: { filter: 'errors' } },
    ]);
  });

  test('a private-only write does not make the same model content pending again', async () => {
    const store = createStore();
    await setState(store, 'entry-1', 0, { filter: 'errors' });
    await store.markContextConsumed(sessionId, new Map([['entry-1:0', 1]]));

    await store.setState({
      sessionId,
      entryId: 'entry-1',
      refIndex: 0,
      state: { modelContent: { filter: 'errors' }, privateContent: { scroll: 9 } },
    });
    expect(await store.pendingModelContext(sessionId, new Set(['entry-1']))).toEqual({ items: [], omitted: 0 });

    await store.setState({
      sessionId,
      entryId: 'entry-1',
      refIndex: 0,
      state: { modelContent: { filter: 'warnings' }, privateContent: { scroll: 9 } },
    });
    expect((await store.pendingModelContext(sessionId, new Set(['entry-1']))).items).toEqual([
      { entryId: 'entry-1', refIndex: 0, revision: 3, modelContent: { filter: 'warnings' } },
    ]);
  });

  test('a fork starts consumed at the model revision of the copied state', async () => {
    const store = createStore();
    await setState(store, 'entry-parent', 0, { filter: 'errors' });
    await store.setState({
      sessionId,
      entryId: 'entry-parent',
      refIndex: 0,
      state: { modelContent: { filter: 'errors' }, privateContent: { scroll: 2 } },
    });

    await store.cloneStatesForFork(sessionId, 'ses-child', new Map([['entry-parent', 'entry-child']]));
    expect(await store.pendingModelContext('ses-child', new Set(['entry-child']))).toEqual({ items: [], omitted: 0 });

    await store.setState({
      sessionId: 'ses-child',
      entryId: 'entry-child',
      refIndex: 0,
      state: { modelContent: { filter: 'warnings' }, privateContent: null },
    });
    expect((await store.pendingModelContext('ses-child', new Set(['entry-child']))).items).toEqual([
      { entryId: 'entry-child', refIndex: 0, revision: 3, modelContent: { filter: 'warnings' } },
    ]);
  });

  test('consuming the injected revision leaves a newer revision pending', async () => {
    const store = createStore();
    await setState(store, 'entry-1', 0, { filter: 'errors' });
    const injected = await store.pendingModelContext(sessionId, new Set(['entry-1']));
    expect(injected.items[0]?.revision).toBe(1);

    await setState(store, 'entry-1', 0, { filter: 'warnings' });
    await store.markContextConsumed(sessionId, new Map([['entry-1:0', 1]]));
    const pending = await store.pendingModelContext(sessionId, new Set(['entry-1']));
    expect(pending.items).toEqual([{ entryId: 'entry-1', refIndex: 0, revision: 2, modelContent: { filter: 'warnings' } }]);

    await store.markContextConsumed(sessionId, new Map([['entry-1:0', 1]]));
    expect((await store.pendingModelContext(sessionId, new Set(['entry-1']))).items).toHaveLength(1);
    await store.markContextConsumed(sessionId, new Map([['entry-1:0', 2]]));
    expect(await store.pendingModelContext(sessionId, new Set(['entry-1']))).toEqual({ items: [], omitted: 0 });
  });

  test('pending context keeps only the newest revisions within its byte budget', async () => {
    const store = createStore();
    const blob = 'x'.repeat(12 * 1024);
    await setState(store, 'entry-1', 0, { blob });
    await setState(store, 'entry-2', 0, { blob });
    await setState(store, 'entry-3', 0, { blob });

    const pending = await store.pendingModelContext(sessionId, new Set(['entry-1', 'entry-2', 'entry-3']));

    expect(pending.items.map((item) => item.entryId)).toEqual(['entry-2', 'entry-3']);
    expect(pending.omitted).toBe(1);
  });

  test('a fork remaps entry ids and starts consumed at the copied revision', async () => {
    const store = createStore();
    await setState(store, 'entry-parent', 0, { filter: 'errors' });

    await store.cloneStatesForFork(sessionId, 'ses-child', new Map([['entry-parent', 'entry-child']]));
    const childStates = await store.listStates('ses-child');
    expect(childStates).toEqual([
      expect.objectContaining({ sessionId: 'ses-child', entryId: 'entry-child', refIndex: 0, revision: 1 }),
    ]);
    expect(await store.pendingModelContext('ses-child', new Set(['entry-child']))).toEqual({ items: [], omitted: 0 });

    await store.cloneStatesForFork(sessionId, 'ses-empty', new Map());
    expect(await store.listStates('ses-empty')).toEqual([]);
  });

  test('a failed read fails the request instead of reading as empty', async () => {
    const store = createStore();
    await fs.mkdir(stateFileOf(sessionId), { recursive: true });

    await expect(store.listStates(sessionId)).rejects.toMatchObject({ code: 'io' });
  });

  test('a write that races with the session delete cannot recreate the state file', async () => {
    let sessionAlive = true;
    const store = createStore({ canWriteSession: async () => sessionAlive });
    await setState(store, 'entry-1', 0, { filter: 'errors' });

    const write = setState(store, 'entry-1', 0, { filter: 'warnings' });
    sessionAlive = false;
    const removed = store.removeSession(sessionId);

    await Promise.allSettled([write, removed]);
    await expect(fs.stat(stateFileOf(sessionId))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('removing a session deletes its state file and a corrupt file reads as empty', async () => {
    const store = createStore();
    await setState(store, 'entry-1', 0, { filter: 'errors' });
    await store.removeSession(sessionId);
    await expect(fs.stat(stateFileOf(sessionId))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await store.listStates(sessionId)).toEqual([]);

    await fs.mkdir(path.dirname(stateFileOf(sessionId)), { recursive: true });
    await fs.writeFile(stateFileOf(sessionId), '{not json', 'utf8');
    expect(await store.listStates(sessionId)).toEqual([]);
    const next = await setState(store, 'entry-1', 0, { filter: 'errors' });
    expect(next.revision).toBe(1);
  });
});
