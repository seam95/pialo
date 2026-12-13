import React, { act } from 'react';
import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { GitAPI, GitNetworkOperation } from '@/lib/api/types';

const cloneOperation = (state: 'planned' | 'succeeded'): GitNetworkOperation => ({
  operationId: 'op-clone-1',
  runtimeIdentity: { id: 'runtime-local', platform: 'web' },
  transport: { mode: 'system', verification: { status: 'unverified', reason: 'system-credentials' } },
  target: {
    operation: 'clone',
    remote: { displayUrl: 'example.test:team/repo.git', fingerprint: 'a'.repeat(64) },
    destination: { displayName: 'repo', fingerprint: 'b'.repeat(64) },
  },
  completedSteps: state === 'succeeded' ? ['authenticated', 'transferred', 'updated-local-repository', 'checked-out'] : [],
  state,
});

test('a clone transfer blocks a second start, can be checked, and clears once it succeeds', async () => {
  const dom = new Window({ url: 'http://localhost' });
  const originals = new Map<string, PropertyDescriptor | undefined>();
  const globals = {
    window: dom, document: dom.document, navigator: dom.navigator, localStorage: dom.localStorage,
    Element: dom.Element, HTMLElement: dom.HTMLElement, Node: dom.Node,
    Event: dom.Event, MouseEvent: dom.MouseEvent, IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: (callback: FrameRequestCallback) => { callback(0); return 1; },
    cancelAnimationFrame: () => undefined,
  };
  for (const [name, value] of Object.entries(globals)) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  dom.sessionStorage.clear();
  const { createRoot } = await import('react-dom/client');
  const { useGitOperationRecovery } = await import('./useGitOperationRecovery');
  const { getRuntimeKey } = await import('@/lib/runtime-switch');
  let nextOperation = cloneOperation('planned');
  const git = {
    getNetworkOperation: async () => nextOperation,
    cancelNetworkOperation: async () => ({ ...nextOperation, operationId: 'op-clone-1' }),
  } satisfies Pick<GitAPI, 'getNetworkOperation' | 'cancelNetworkOperation'>;
  type Capture = { current: ReturnType<typeof useGitOperationRecovery> | null };
  const captured: Capture = { current: null };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  function Harness() {
    captured.current = useGitOperationRecovery('clone', git);
    return null;
  }
  try {
    await act(async () => root.render(React.createElement(Harness)));
    const current = () => {
      if (!captured.current) throw new Error('Recovery hook did not render');
      return captured.current;
    };
    expect(current().blocked).toBe(false);
    const session = current().start();
    if (!session) throw new Error('A free recovery should start');
    await act(async () => session.onOperation({
      runtimeKey: getRuntimeKey(),
      operation: cloneOperation('planned'),
      availability: 'available',
    }));
    expect(current().blocked).toBe(true);
    expect(current().start()).toBeNull();

    nextOperation = cloneOperation('succeeded');
    let refreshedAfter = 0;
    await act(async () => { await current().refresh(() => { refreshedAfter += 1; }); });
    expect(current().entry?.operation.state).toBe('succeeded');
    expect(current().blocked).toBe(false);
    expect(refreshedAfter).toBe(1);
  } finally {
    await act(async () => root.unmount());
    dom.sessionStorage.clear();
    await dom.happyDOM.abort();
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}, 30_000);
