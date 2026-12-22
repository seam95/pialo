import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import type { Session } from '@/lib/pi/model';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { SyncContext, SyncRuntimeContext, type SyncRuntime } from '@/sync/sync-runtime-context';
import { ChildStoreManager } from '@/sync/child-store';
import { SessionMessageLoader } from '@/sync/session-message-loader';
import * as subagentCost from './subagentCost';
import { computeRollup, useSubagentCostRollup, type SubagentCostRollup } from './useSubagentCostRollup';
import { useSubagentRows } from './useSubagentRows';

function makeSession(id: string, cost: number, parentID?: string, kind?: 'subsession'): Session {
  return {
    id,
    projectID: 'project',
    directory: '/project',
    title: id,
    time: { created: 0, updated: 0 },
    cost,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    parentID,
    kind,
  };
}

const sessions: Session[] = [
  makeSession('root', 1),
  makeSession('a', 2, 'root'),
  makeSession('b', 3, 'root'),
  makeSession('a1', 5, 'a'),
];

describe('computeRollup', () => {
  test('sums own cost plus every descendant', () => {
    const result = computeRollup(sessions, 'root');
    expect(result.totalCost).toBe(11);
    expect(result.subagentCount).toBe(3);
  });

  test('splits the total into the session own cost and the subagent share', () => {
    const result = computeRollup(sessions, 'root');
    expect(result.ownCost).toBe(1);
    expect(result.subagentCost).toBe(10);
    expect(result.ownCost + result.subagentCost).toBe(result.totalCost);
  });

  test('reports a zero subagent share for a session with no children', () => {
    const result = computeRollup(sessions, 'a1');
    expect(result.ownCost).toBe(5);
    expect(result.subagentCost).toBe(0);
    expect(result.totalCost).toBe(5);
  });

  test('maps each direct child to its own subtree cost', () => {
    const result = computeRollup(sessions, 'root');
    expect(result.perChildCost.get('a')).toBe(7);
    expect(result.perChildCost.get('b')).toBe(3);
  });

  test('returns null total for a null sessionId', () => {
    const result = computeRollup(sessions, null);
    expect(result.totalCost).toBeNull();
    expect(result.subagentCount).toBe(0);
  });

  test('returns null total for an unknown sessionId', () => {
    const result = computeRollup(sessions, 'missing');
    expect(result.totalCost).toBeNull();
  });

  test('sum of perChildCost plus root cost equals totalCost', () => {
    const result = computeRollup(sessions, 'root');
    const childSum = Array.from(result.perChildCost.values()).reduce((sum, v) => sum + v, 0);
    const rootOwnCost = 1;
    expect(childSum + rootOwnCost).toBe(result.totalCost);
  });

  test('leaves a subsession and its descendants out of the parent total', () => {
    const withSubsession: Session[] = [
      ...sessions,
      makeSession('sub', 100, 'root', 'subsession'),
      makeSession('sub-agent', 50, 'sub'),
    ];
    const result = computeRollup(withSubsession, 'root');
    expect(result.totalCost).toBe(11);
    expect(result.subagentCount).toBe(3);
    expect(result.perChildCost.has('sub')).toBe(false);
  });
});

const GLOBAL_NAMES = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'Element',
  'Node',
  'IS_REACT_ACT_ENVIRONMENT',
] as const;

describe('useSubagentCostRollup shared snapshot pool', () => {
  let dom: Window;
  let host: HTMLDivElement;
  let root: Root | null;
  let globals: Map<string, PropertyDescriptor | undefined>;
  let previousGlobalState: ReturnType<typeof useGlobalSessionsStore.getState>;

  beforeEach(() => {
    dom = new Window({ url: 'http://rollup-pool.test' });
    globals = new Map(GLOBAL_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    const values = {
      window: dom,
      document: dom.document,
      navigator: dom.navigator,
      HTMLElement: dom.HTMLElement,
      Element: dom.Element,
      Node: dom.Node,
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [name, value] of Object.entries(values)) {
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }
    host = document.createElement('div');
    document.body.append(host);
    root = null;
    previousGlobalState = useGlobalSessionsStore.getState();
    useGlobalSessionsStore.getState().applySnapshot([], []);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
    }
    useGlobalSessionsStore.getState().applySnapshot(
      previousGlobalState.activeSessions,
      previousGlobalState.archivedSessions,
    );
    await dom.happyDOM.close();
    for (const [name, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  const makeRuntime = (childStores: ChildStoreManager, directory = '/project'): SyncRuntime => ({
    childStores,
    messageLoader: new SessionMessageLoader(childStores, {
      sdk: { getSessionMessages: async () => ({ items: [], cursor: {} }) },
      runtimeKey: 'test-runtime',
    }),
    runtimeKey: 'test-runtime',
    sdk: {},
    currentDirectory: { get: () => directory, subscribe: () => () => undefined },
  });

  test('skips recomputing subtree for 100 unrelated session updates and shares one snapshot across three consumers', async () => {
    const childStores = new ChildStoreManager();
    const dirStore = childStores.ensureChild('/project', { bootstrap: false });
    const initialSessions: Session[] = [
      makeSession('root', 1),
      makeSession('child', 2, 'root'),
      makeSession('grandchild', 3, 'child'),
      makeSession('other', 10),
    ];
    dirStore.setState((state) => ({ ...state, session: initialSessions }));

    const snapshots: Record<string, SubagentCostRollup | undefined> = {};
    let rowCost: number | undefined;

    const SectionConsumer: React.FC = () => {
      snapshots.section = useSubagentCostRollup('root');
      return null;
    };
    const RailConsumer: React.FC = () => {
      snapshots.rail = useSubagentCostRollup('root');
      return null;
    };
    const RowsConsumer: React.FC = () => {
      const rows = useSubagentRows('root', '/project');
      rowCost = rows.find((row) => row.child.id === 'child')?.cost;
      snapshots.rows = useSubagentCostRollup('root');
      return null;
    };

    let buildCount = 0;
    const originalBuildChildrenIndex = subagentCost.buildChildrenIndex;
    const buildSpy = spyOn(subagentCost, 'buildChildrenIndex').mockImplementation((items) => {
      buildCount += 1;
      return originalBuildChildrenIndex(items);
    });
    const runtime = makeRuntime(childStores);
    const { createRoot } = await import('react-dom/client');
    root = createRoot(host);

    await act(async () => {
      root?.render(
        React.createElement(
          SyncRuntimeContext.Provider,
          { value: runtime },
          React.createElement(
            SyncContext.Provider,
            { value: { ...runtime, directory: '/project' } },
            React.createElement(SectionConsumer),
            React.createElement(RailConsumer),
            React.createElement(RowsConsumer),
          ),
        ),
      );
    });

    expect(snapshots.section?.totalCost).toBe(6);
    expect(snapshots.section).toBe(snapshots.rail);
    expect(snapshots.section).toBe(snapshots.rows);
    expect(rowCost).toBe(5);
    expect(buildCount).toBe(1);

    buildCount = 0;
    await act(async () => {
      for (let step = 1; step <= 100; step += 1) {
        dirStore.setState((state) => ({
          ...state,
          session: state.session.map((session) => (
            session.id === 'other'
              ? { ...session, cost: 10 + step, time: { ...session.time, updated: step } }
              : session
          )),
        }));
      }
    });
    expect(buildCount).toBe(0);

    await act(async () => {
      dirStore.setState((state) => ({
        ...state,
        session: state.session.map((session) => (
          session.id === 'grandchild' ? { ...session, cost: 7 } : session
        )),
      }));
    });
    expect(buildCount).toBe(1);
    expect(snapshots.section?.totalCost).toBe(10);
    expect(snapshots.section).toBe(snapshots.rail);
    expect(snapshots.section).toBe(snapshots.rows);
    expect(rowCost).toBe(9);

    await act(async () => {
      dirStore.setState((state) => ({
        ...state,
        session: [...state.session, makeSession('new-child', 4, 'root')],
      }));
    });
    expect(snapshots.section?.totalCost).toBe(14);
    expect(snapshots.section?.subagentCount).toBe(3);

    await act(async () => {
      dirStore.setState((state) => ({
        ...state,
        session: state.session.map((session) => (
          session.id === 'child' ? { ...session, kind: 'subsession' } : session
        )),
      }));
    });
    expect(snapshots.section?.totalCost).toBe(5);
    expect(snapshots.section?.subagentCount).toBe(1);

    await act(async () => {
      root?.unmount();
    });
    root = null;

    buildCount = 0;
    const secondRoot = createRoot(host);
    root = secondRoot;
    await act(async () => {
      secondRoot.render(
        React.createElement(
          SyncRuntimeContext.Provider,
          { value: runtime },
          React.createElement(
            SyncContext.Provider,
            { value: { ...runtime, directory: '/project' } },
            React.createElement(SectionConsumer),
          ),
        ),
      );
    });
    expect(buildCount).toBe(1);
    buildSpy.mockRestore();
  });

  test('deduplicates duplicate child IDs across directory stores and keeps merged child references stable', async () => {
    const childStores = new ChildStoreManager();
    const firstStore = childStores.ensureChild('/project', { bootstrap: false });
    const secondStore = childStores.ensureChild('/project-copy', { bootstrap: false });
    const liveChild: Session = makeSession('dup-child', 2, 'root');
    firstStore.setState((state) => ({ ...state, session: [makeSession('root', 1), liveChild] }));
    secondStore.setState((state) => ({ ...state, session: [{ ...liveChild }] }));
    useGlobalSessionsStore.getState().applySnapshot([
      { ...liveChild, model: { providerID: 'anthropic', id: 'claude-sonnet-4' }, agent: 'build' },
    ], []);

    let observedRows: ReturnType<typeof useSubagentRows> = [];
    let renders = 0;
    const RowsProbe: React.FC = () => {
      renders += 1;
      observedRows = useSubagentRows('root', '/project');
      return null;
    };

    const runtime = makeRuntime(childStores);
    const { createRoot } = await import('react-dom/client');
    root = createRoot(host);
    await act(async () => {
      root?.render(
        React.createElement(
          SyncRuntimeContext.Provider,
          { value: runtime },
          React.createElement(
            SyncContext.Provider,
            { value: { ...runtime, directory: '/project' } },
            React.createElement(RowsProbe),
          ),
        ),
      );
    });

    expect(observedRows).toHaveLength(1);
    expect(observedRows[0]?.child.model?.id).toBe('claude-sonnet-4');
    expect(renders).toBeLessThan(5);
  });

  test('picks the freshest duplicate session across directory stores without double-counting', async () => {
    const staleChild: Session = {
      ...makeSession('dup-fresh', 2, 'root-fresh'),
      time: { created: 1, updated: 10 },
    };
    const freshChild: Session = {
      ...makeSession('dup-fresh', 9, 'root-fresh'),
      time: { created: 1, updated: 50 },
    };
    expect(computeRollup([makeSession('root-fresh', 1), staleChild, freshChild], 'root-fresh')).toMatchObject({
      totalCost: 10,
      subagentCost: 9,
      subagentCount: 1,
    });
    expect(computeRollup([makeSession('root-fresh', 1), freshChild, staleChild], 'root-fresh')).toMatchObject({
      totalCost: 10,
      subagentCost: 9,
      subagentCount: 1,
    });

    const childStores = new ChildStoreManager();
    const firstStore = childStores.ensureChild('/project-fresh-a', { bootstrap: false });
    const secondStore = childStores.ensureChild('/project-fresh-b', { bootstrap: false });
    firstStore.setState((state) => ({ ...state, session: [makeSession('root-fresh', 1), staleChild] }));
    secondStore.setState((state) => ({ ...state, session: [freshChild] }));

    let snapshot: SubagentCostRollup | undefined;
    let observedRows: ReturnType<typeof useSubagentRows> = [];
    const Probe: React.FC = () => {
      snapshot = useSubagentCostRollup('root-fresh');
      observedRows = useSubagentRows('root-fresh', '/project-fresh-a');
      return null;
    };

    const runtime = makeRuntime(childStores, '/project-fresh-a');
    const { createRoot } = await import('react-dom/client');
    root = createRoot(host);
    await act(async () => {
      root?.render(
        React.createElement(
          SyncRuntimeContext.Provider,
          { value: runtime },
          React.createElement(
            SyncContext.Provider,
            { value: { ...runtime, directory: '/project-fresh-a' } },
            React.createElement(Probe),
          ),
        ),
      );
    });

    expect(snapshot?.totalCost).toBe(10);
    expect(snapshot?.subagentCount).toBe(1);
    expect(observedRows).toHaveLength(1);
    expect(observedRows[0]?.child.cost).toBe(9);
  });

  test('computes unsubscribed render snapshots without leaking pool entries across session switches', async () => {
    const childStores = new ChildStoreManager();
    const dirStore = childStores.ensureChild('/project', { bootstrap: false });
    dirStore.setState((state) => ({
      ...state,
      session: [makeSession('root-1', 1), makeSession('c1', 2, 'root-1'), makeSession('root-2', 3), makeSession('c2', 4, 'root-2')],
    }));

    let buildCount = 0;
    const originalBuildChildrenIndex = subagentCost.buildChildrenIndex;
    const buildSpy = spyOn(subagentCost, 'buildChildrenIndex').mockImplementation((items) => {
      buildCount += 1;
      return originalBuildChildrenIndex(items);
    });
    const runtime = makeRuntime(childStores);
    const { createRoot } = await import('react-dom/client');
    root = createRoot(host);
    try {
      let currentSnapshot: SubagentCostRollup | undefined;
      const Consumer: React.FC<{ id: string }> = ({ id }) => {
        currentSnapshot = useSubagentCostRollup(id);
        return null;
      };
      const renderFor = (id: string) => act(async () => {
        root?.render(
          React.createElement(
            SyncRuntimeContext.Provider,
            { value: runtime },
            React.createElement(Consumer, { id }),
          ),
        );
      });

      await renderFor('root-1');
      expect(currentSnapshot?.totalCost).toBe(3);
      expect(buildCount).toBe(1);

      buildCount = 0;
      await renderFor('root-2');
      expect(currentSnapshot?.totalCost).toBe(7);
      expect(buildCount).toBe(1);

      buildCount = 0;
      await renderFor('root-1');
      expect(currentSnapshot?.totalCost).toBe(3);
      expect(buildCount).toBe(1);
    } finally {
      buildSpy.mockRestore();
    }
  });
});
