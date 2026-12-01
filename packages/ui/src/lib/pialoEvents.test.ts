import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { deactivateRelayTunnel } from './relay/runtime-tunnel';
import { setRuntimeBearerToken, setRuntimeExtraHeaders } from './runtime-auth';

class MockEventSource {
  static CLOSED = 2;
  static instances: MockEventSource[] = [];

  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(public readonly url: string) {
    MockEventSource.instances.push(this);
  }

  close() {
    this.readyState = MockEventSource.CLOSED;
  }
}

describe('pialo events', () => {
  beforeEach(() => {
    MockEventSource.instances = [];
    Object.defineProperty(globalThis, 'window', {
      value: Object.assign(new EventTarget(), { location: new URL('http://runtime.test') }),
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'EventSource', { value: MockEventSource, configurable: true, writable: true });
  });

  afterEach(() => {
    deactivateRelayTunnel();
    setRuntimeBearerToken(null);
    setRuntimeExtraHeaders(null);
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'EventSource');
  });

  test('preserves scheduled task dispatch and legacy outcome statuses', async () => {
    const { subscribePialoEvents } = await import('./pialoEvents');
    const statuses: string[] = [];
    const unsubscribe = subscribePialoEvents((event) => {
      if (event.type === 'scheduled-task-ran') statuses.push(event.status);
    });
    try {
      for (const status of ['running', 'sent', 'success', 'error']) {
        MockEventSource.instances[0].onmessage?.({
          data: JSON.stringify({
            type: 'pialo:scheduled-task-ran',
            properties: { projectId: 'project_1', taskId: 'task_1', ranAt: 123, status },
          }),
        });
      }
      expect(statuses).toEqual(['running', 'sent', 'success', 'error']);
    } finally {
      unsubscribe();
    }
  });

  test('a listener that subscribes after the stream is ready still gets its connection, and not after a drop', async () => {
    const { subscribePialoEvents } = await import('./pialoEvents');
    const unsubscribeEarly = subscribePialoEvents(() => {});
    const source = MockEventSource.instances[0];
    source.onmessage?.({ data: JSON.stringify({ type: 'pialo:event-stream-ready', properties: { connectionId: 'conn_1' } }) });

    const late: unknown[] = [];
    const unsubscribeLate = subscribePialoEvents((event) => late.push(event));
    await Promise.resolve();
    expect(late).toEqual([{ type: 'event-stream-ready', connectionId: 'conn_1' }]);
    expect(MockEventSource.instances).toHaveLength(1);

    source.onerror?.();
    const afterDrop: unknown[] = [];
    const unsubscribeAfterDrop = subscribePialoEvents((event) => afterDrop.push(event));
    await Promise.resolve();
    expect(afterDrop).toEqual([]);

    unsubscribeAfterDrop();
    unsubscribeLate();
    unsubscribeEarly();
  });

  test('dispatches externally created session events', async () => {
    const { subscribePialoEvents } = await import('./pialoEvents');
    const events: unknown[] = [];
    const unsubscribe = subscribePialoEvents((event) => events.push(event));
    const source = MockEventSource.instances[0];

    source.onmessage?.({
      data: JSON.stringify({
        type: 'pialo:session-created',
        properties: {
          sessionId: 'ses_123',
          directory: '/repo/worktrees/research',
          projectId: 'project_1',
          createdAt: 123,
          promptDispatched: true,
          dispatchedAsCommand: false,
        },
      }),
    });

    expect(events).toEqual([
      {
        type: 'session-created',
        sessionId: 'ses_123',
        directory: '/repo/worktrees/research',
        projectId: 'project_1',
        createdAt: 123,
        promptDispatched: true,
        dispatchedAsCommand: false,
      },
    ]);
    unsubscribe();
  });

  test('the control SSE stream carries permission modes and requests left for the user, and rereads the modes on connect', async () => {
    // The permission store's imports read localStorage once a window exists.
    const storage = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      value: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) },
      configurable: true,
    });
    const { subscribePermissionPolicySync } = await import('@/sync/permission-mode-sync');
    const { getRuntimeKey } = await import('./runtime-switch');
    const { usePermissionStore } = await import('@/stores/permissionStore');
    usePermissionStore.getState().reset();
    usePermissionStore.getState().applySnapshot({ modes: { ses_1: 'auto' }, revision: 1 });
    const applied: Array<{ type: string; permissionId?: string }> = [];
    const unsubscribe = subscribePermissionPolicySync(getRuntimeKey(), (event) => {
      applied.push(event.type === 'pialo.permission-left-for-user'
        ? { type: event.type, permissionId: event.properties.permissionId }
        : { type: event.type });
      if (event.type === 'pialo.permission-auto-accept') {
        usePermissionStore.getState().applySnapshot({ modes: event.properties.modes ?? {}, revision: event.properties.revision });
      }
    });
    const source = MockEventSource.instances[0];
    const send = (data: string) => source.onmessage?.({ data });
    try {
      send(JSON.stringify({ type: 'pialo:event-stream-ready', properties: {} }));
      expect(usePermissionStore.getState().getSessionMode('ses_1')).toBe('auto');

      // Another window switched the session to Ask.
      send(JSON.stringify({ type: 'pialo:permission-auto-accept.updated', properties: { sessions: { ses_1: false }, modes: { ses_1: 'ask' }, revision: 2 } }));
      expect(usePermissionStore.getState().getSessionMode('ses_1')).toBe('ask');

      send(JSON.stringify({ type: 'pialo:permission-auto-accept.left-for-user', properties: { permissionId: 'per_1', sessionId: 'ses_1', directory: '/repo' } }));
      send(JSON.stringify({ type: 'pialo:permission-auto-accept.left-for-user', properties: { sessionId: 'ses_1', directory: '/repo' } }));
      expect(applied).toEqual([
        { type: 'pialo.permission-auto-accept' },
        { type: 'pialo.permission-left-for-user', permissionId: 'per_1' },
      ]);

      send(JSON.stringify({ type: 'pialo:event-stream-ready', properties: {} }));

      unsubscribe();
      send(JSON.stringify({ type: 'pialo:permission-auto-accept.left-for-user', properties: { permissionId: 'per_2', sessionId: 'ses_1', directory: '/repo' } }));
      expect(applied).toHaveLength(2);
    } finally {
      unsubscribe();
      usePermissionStore.getState().reset();
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });

  test('an expired session stops the stream from reconnecting until the user logs in', async () => {
    const { useAuthSessionStore } = await import('./runtime-auth-expiry');
    const { subscribePialoEvents } = await import('./pialoEvents');
    const unsubscribe = subscribePialoEvents(() => undefined);
    try {
      expect(MockEventSource.instances).toHaveLength(1);
      useAuthSessionStore.getState().markExpired();
      MockEventSource.instances[0].onerror?.();
      // The first reconnect would come after one second.
      await new Promise((resolve) => setTimeout(resolve, 1_200));
      expect(MockEventSource.instances).toHaveLength(1);

      useAuthSessionStore.getState().markAuthenticated();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(MockEventSource.instances).toHaveLength(2);
    } finally {
      unsubscribe();
      useAuthSessionStore.getState().markAuthenticated();
    }
  });

  test('a stream left while waiting for the login does not reconnect after it', async () => {
    const { useAuthSessionStore } = await import('./runtime-auth-expiry');
    const { subscribePialoEvents } = await import('./pialoEvents');
    const unsubscribe = subscribePialoEvents(() => undefined);
    try {
      useAuthSessionStore.getState().markExpired();
      MockEventSource.instances[0].onerror?.();
      unsubscribe();
      useAuthSessionStore.getState().markAuthenticated();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(MockEventSource.instances).toHaveLength(1);
    } finally {
      unsubscribe();
      useAuthSessionStore.getState().markAuthenticated();
    }
  });

  test('dispatches worktree topology changes', async () => {
    const { subscribePialoEvents } = await import('./pialoEvents');
    const events: unknown[] = [];
    const unsubscribe = subscribePialoEvents((event) => events.push(event));
    const source = MockEventSource.instances[0];

    source.onmessage?.({
      data: JSON.stringify({
        type: 'pialo:worktree-changed',
        properties: { directories: ['/repo', '/repo-linked'], at: 456 },
      }),
    });
    source.onmessage?.({
      data: JSON.stringify({
        type: 'pialo:worktree-changed',
        properties: { directories: [], at: 789 },
      }),
    });

    expect(events).toEqual([
      { type: 'worktree-changed', directories: ['/repo', '/repo-linked'], changedAt: 456 },
    ]);
    unsubscribe();
  });

  test('dispatches session archive announcements from the control stream', async () => {
    const { subscribePialoEvents } = await import('./pialoEvents');
    const events: unknown[] = [];
    const unsubscribe = subscribePialoEvents((event) => {
      if (event.type === 'control-sync') events.push(event.event);
    });
    try {
      for (const payload of [
        { type: 'pialo:session-archived', properties: { sessionID: 'ses_1', archivedAt: 42 } },
        // the host announces metadata itself on every transport.
        { type: 'pialo:session-metadata', properties: { sessionID: 'ses_1', metadata: { pinned: true } } },
      ]) {
        MockEventSource.instances[0].onmessage?.({ data: JSON.stringify(payload) });
      }
      expect(events).toEqual([
        { type: 'session.patched', properties: { sessionID: 'ses_1', patch: { time: { archived: 42 } } } },
      ]);
    } finally {
      unsubscribe();
    }
  });

  test('dispatches a chat-folder change only with its stored revision', async () => {
    const { subscribePialoEvents } = await import('./pialoEvents');
    const revisions: number[] = [];
    const unsubscribe = subscribePialoEvents((event) => {
      if (event.type === 'session-folders-changed') revisions.push(event.updatedAt);
    });
    try {
      for (const properties of [{ updatedAt: 42 }, {}, { updatedAt: 'later' }]) {
        MockEventSource.instances[0].onmessage?.({
          data: JSON.stringify({ type: 'pialo:session-folders-changed', properties }),
        });
      }
      expect(revisions).toEqual([42]);
    } finally {
      unsubscribe();
    }
  });

  test('dispatches an agent file-open request and drops one without a path', async () => {
    const { subscribePialoEvents } = await import('./pialoEvents');
    const events: unknown[] = [];
    const unsubscribe = subscribePialoEvents((event) => events.push(event));
    const source = MockEventSource.instances[0];

    source.onmessage?.({
      data: JSON.stringify({
        type: 'pialo:file-open-request',
        properties: { path: '/repo/out/report.csv', directory: '/repo', sessionId: null },
      }),
    });
    source.onmessage?.({
      data: JSON.stringify({
        type: 'pialo:file-open-request',
        properties: { directory: '/repo', sessionId: 'ses_1' },
      }),
    });

    expect(events).toEqual([
      { type: 'file-open-request', path: '/repo/out/report.csv', directory: '/repo', sessionId: null },
    ]);
    unsubscribe();
  });

});
