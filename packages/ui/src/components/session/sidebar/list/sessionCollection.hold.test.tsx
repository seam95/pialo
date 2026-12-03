import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { Session } from '@/lib/pi/model';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { setPendingPin } from '@/stores/useSessionPinnedStore';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { getPinnedSessionKey } from '@/lib/sessionPins';
import { applySessionOrderingMutations, resetSessionOrdering } from '@/sync/session-ordering';
import { ChildStoreManager } from '@/sync/child-store';
import { SessionMessageLoader } from '@/sync/session-message-loader';
import { piClient } from '@/lib/pi/client';
import { SyncRuntimeContext, type SyncRuntime } from '@/sync/sync-runtime-context';
import { installHookTestDom } from '../test-utils/testDom';
import { useSessionProjectCollection } from './sessionCollection';

const DIRECTORY = '/repo';

const session = (id: string, updated: number, parentID?: string): Session => ({
  id,
  parentID,
  directory: DIRECTORY,
  projectID: 'project',
  title: id,
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: updated, updated },
});

const idsOf = (sessions: readonly Session[]): string[] => sessions.map((entry) => entry.id);

describe('useSessionProjectCollection order hold', () => {
  let dom: ReturnType<typeof installHookTestDom>;
  let root: ReturnType<typeof createRoot>;
  let manager: ChildStoreManager;
  let runtime: SyncRuntime;
  let collection: ReturnType<typeof useSessionProjectCollection> | null = null;

  const Harness = () => {
    collection = useSessionProjectCollection({
      knownDirectories: new Set([DIRECTORY]),
      isVisible: true,
    });
    return null;
  };

  const readCollection = (): ReturnType<typeof useSessionProjectCollection> => {
    if (!collection) throw new Error('collection is not mounted');
    return collection;
  };

  beforeEach(async () => {
    dom = installHookTestDom();
    root = createRoot(dom.container);
    collection = null;
    manager = new ChildStoreManager();
    runtime = {
      childStores: manager,
      messageLoader: new SessionMessageLoader(manager, { sdk: piClient, runtimeKey: 'hold-test' }),
      runtimeKey: 'hold-test',
      sdk: null,
      currentDirectory: { get: () => DIRECTORY, subscribe: () => () => undefined },
    };
    useGlobalSessionsStore.getState().resetForRuntimeSwitch();
    resetSessionOrdering();
    await act(async () => root.render(
      <SyncRuntimeContext.Provider value={runtime}><Harness /></SyncRuntimeContext.Provider>,
    ));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    manager.disposeAll();
    dom.restore();
    useGlobalSessionsStore.getState().resetForRuntimeSwitch();
    resetSessionOrdering();
  });

  test('keeps the visible rows while the pointer is inside the list', async () => {
    await act(async () => useGlobalSessionsStore.getState().applySnapshot([
      session('older', 100),
      session('middle', 200),
      session('newer', 300),
    ], []));
    expect(idsOf(readCollection().orderedSessions)).toEqual(['newer', 'middle', 'older']);

    await act(async () => readCollection().freezeSessionOrder());
    await act(async () => applySessionOrderingMutations([{ type: 'observe', sessionId: 'older', phase: 'active' }]));
    expect(idsOf(readCollection().orderedSessions)).toEqual(['newer', 'middle', 'older']);

    await act(async () => readCollection().releaseSessionOrder());
    expect(idsOf(readCollection().orderedSessions)).toEqual(['older', 'newer', 'middle']);
  });

  test('keeps the children of an expanded session in place', async () => {
    await act(async () => useGlobalSessionsStore.getState().applySnapshot([
      session('parent', 400),
      session('child-older', 100, 'parent'),
      session('child-newer', 200, 'parent'),
    ], []));
    expect(idsOf(readCollection().childrenMap.get('parent') ?? [])).toEqual(['child-newer', 'child-older']);

    await act(async () => readCollection().freezeSessionOrder());
    await act(async () => applySessionOrderingMutations([{ type: 'observe', sessionId: 'child-older', phase: 'active' }]));
    expect(idsOf(readCollection().childrenMap.get('parent') ?? [])).toEqual(['child-newer', 'child-older']);

    await act(async () => readCollection().releaseSessionOrder());
    expect(idsOf(readCollection().childrenMap.get('parent') ?? [])).toEqual(['child-older', 'child-newer']);
  });

  test('freezes the time order on its own ranking, not the pinned one', async () => {
    const pinKey = getPinnedSessionKey(getRuntimeKey(), DIRECTORY, 'pinned-older');
    if (!pinKey) throw new Error('pin key is unavailable');
    await act(async () => setPendingPin(pinKey, true));
    try {
      await act(async () => useGlobalSessionsStore.getState().applySnapshot([
        session('pinned-older', 100),
        session('unpinned-newer', 300),
      ], []));
      expect(idsOf(readCollection().orderedSessions)).toEqual(['pinned-older', 'unpinned-newer']);
      expect(idsOf(readCollection().getTimeOrderedSessions())).toEqual(['unpinned-newer', 'pinned-older']);

      await act(async () => readCollection().freezeSessionOrder());
      await act(async () => applySessionOrderingMutations([{ type: 'observe', sessionId: 'pinned-older', phase: 'active' }]));
      expect(idsOf(readCollection().getTimeOrderedSessions())).toEqual(['unpinned-newer', 'pinned-older']);
    } finally {
      await act(async () => setPendingPin(pinKey, null));
    }
  });
});
