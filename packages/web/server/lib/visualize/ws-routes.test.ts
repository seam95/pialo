import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { WS_METHODS, type VisualizationStateRecord } from '@pialo/contracts';

import { createVisualizationStateStore, VisualizationStateError } from './state-store.js';
import { createVisualizationWsRoutes, type VisualizationWsRoutes } from './ws-routes.js';
import { PiHostError } from '../pi/errors.js';

let root = '';
let routes: VisualizationWsRoutes | null = null;
let published: VisualizationStateRecord[] = [];

const buildRoutes = () => {
  const store = createVisualizationStateStore({
    dataDir: path.join(root, 'data'),
    publish: (record) => published.push(record),
    canWriteSession: (sessionId) => sessionId !== 'ses-readonly',
  });
  return createVisualizationWsRoutes({ stateStore: () => store });
};

const setParams = () => ({
  sessionId: 'ses-1',
  entryId: 'entry-1',
  refIndex: 0,
  state: { modelContent: { filter: 'errors' }, privateContent: null },
});

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-visualize-ws-'));
  published = [];
  routes = buildRoutes();
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('the visualize ws routes', () => {
  test('listStates and setState are handled', () => {
    expect(routes?.handles(WS_METHODS.visualizeListStates)).toBe(true);
    expect(routes?.handles(WS_METHODS.visualizeSetState)).toBe(true);
    expect(routes?.handles(WS_METHODS.sessionList)).toBe(false);
  });

  test('a written state comes back from listStates', async () => {
    const written = await routes?.handleRequest(WS_METHODS.visualizeSetState, setParams());
    expect(written).toMatchObject({ state: { entryId: 'entry-1', revision: 1 } });
    const listed = await routes?.handleRequest(WS_METHODS.visualizeListStates, { sessionId: 'ses-1' });
    expect(listed).toEqual({ states: [expect.objectContaining({ entryId: 'entry-1', revision: 1 })] });
    expect(published).toHaveLength(1);
  });

  test('a bad payload or id is refused as invalid params', async () => {
    const rejected = [
      { ...setParams(), sessionId: '../escape' },
      { ...setParams(), entryId: 'bad id' },
      { ...setParams(), refIndex: -1 },
      { ...setParams(), state: { modelContent: null } },
      { ...setParams(), state: { modelContent: 'x'.repeat(20 * 1024), privateContent: null } },
    ];
    for (const params of rejected) {
      await expect(routes?.handleRequest(WS_METHODS.visualizeSetState, params)).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    }
    await expect(routes?.handleRequest(WS_METHODS.visualizeListStates, { sessionId: '../escape' }))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    expect(published).toEqual([]);
  });

  test('a read-only or deleted session is refused without leaking its state', async () => {
    await expect(routes?.handleRequest(WS_METHODS.visualizeSetState, { ...setParams(), sessionId: 'ses-readonly' }))
      .rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
    expect(published).toEqual([]);
  });

  test('an io failure maps to an internal error instead of invalid params', async () => {
    const ioStore = {
      listStates: async () => { throw new VisualizationStateError('io', 'disk failed'); },
      setState: async () => { throw new VisualizationStateError('io', 'disk failed'); },
      pendingModelContext: async () => ({ items: [], omitted: 0 }),
      markContextConsumed: async () => {},
      cloneStatesForFork: async () => {},
      removeSession: async () => {},
    };
    const ioRoutes = createVisualizationWsRoutes({ stateStore: () => ioStore });
    await expect(ioRoutes.handleRequest(WS_METHODS.visualizeListStates, { sessionId: 'ses-1' }))
      .rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
    await expect(ioRoutes.handleRequest(WS_METHODS.visualizeSetState, setParams()))
      .rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
  });

  test('a host that is not ready reports it instead of an empty success', async () => {
    const notReady = createVisualizationWsRoutes({ stateStore: () => null });
    await expect(notReady.handleRequest(WS_METHODS.visualizeListStates, { sessionId: 'ses-1' }))
      .rejects.toMatchObject({ code: 'SERVER_NOT_READY' });
  });

  test('an unknown method is refused', async () => {
    await expect(routes?.handleRequest(WS_METHODS.sessionList, {}))
      .rejects.toBeInstanceOf(PiHostError);
  });
});
