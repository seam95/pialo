import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { consumeRelayProof, relayProofHeaders } from '../relay/provenance.js';
import { computeUpdateIdleStatus, createDesktopWork, hasActivePiSessionWork } from './work.js';

const recordOf = (overrides = {}) => ({
  sessionId: 's1',
  directory: '/repo',
  lastActivityAt: 1,
  state: {
    execution: 'idle',
    runId: null,
    needsInput: null,
    completion: null,
    completionUnread: false,
    queuedCount: 0,
    backgroundWork: false,
    ...overrides,
  },
});

describe('hasActivePiSessionWork', () => {
  it('treats running sessions without pending user input as active work', () => {
    expect(hasActivePiSessionWork([recordOf({ execution: 'running' })])).toBe(true);
    expect(hasActivePiSessionWork([recordOf({ execution: 'idle' })])).toBe(false);
  });

  it('excludes sessions blocked waiting for input unless background work is running', () => {
    const waiting = {
      interactionId: 'dialog:1',
      kind: 'dialog',
      request: { id: '1', sessionId: 's1', method: 'confirm', title: 'Confirm', message: 'Proceed?' },
    };
    expect(hasActivePiSessionWork([recordOf({ execution: 'running', needsInput: waiting })])).toBe(false);
    expect(hasActivePiSessionWork([recordOf({ execution: 'running', needsInput: waiting, backgroundWork: true })])).toBe(true);
    expect(hasActivePiSessionWork([recordOf({ execution: 'idle', backgroundWork: true })])).toBe(true);
  });
});

describe('computeUpdateIdleStatus', () => {
  it('reports idle when no sessions, tasks, or relay clients are active', () => {
    expect(computeUpdateIdleStatus({
      sessions: [recordOf()],
      hasRunningScheduledTasks: false,
      connectedRelayClients: 0,
    })).toEqual({ state: 'idle', reasons: [] });
  });

  it('collects deduplicated reasons across sessions, background work, pending input, scheduled tasks, and relay clients', () => {
    const waiting = {
      interactionId: 'dialog:1',
      kind: 'dialog',
      request: { id: '1', sessionId: 's2', method: 'confirm', title: 'Confirm', message: 'Proceed?' },
    };
    expect(computeUpdateIdleStatus({
      sessions: [
        recordOf({ execution: 'running' }),
        recordOf({ sessionId: 's2', execution: 'running', backgroundWork: true, needsInput: waiting }),
      ],
      hasRunningScheduledTasks: true,
      connectedRelayClients: 2,
      hasActiveTunnel: true,
    })).toEqual({
      state: 'busy',
      reasons: ['running-session', 'background-work', 'pending-input', 'scheduled-task', 'relay-client', 'active-tunnel'],
    });
  });

  it('treats unreachable relay status as busy', async () => {
    expect(computeUpdateIdleStatus({
      sessions: [],
      hasRunningScheduledTasks: false,
      connectedRelayClients: null,
    })).toEqual({ state: 'busy', reasons: ['relay-unreachable'] });

    const work = createDesktopWork({
      hasRunningSession: () => false,
      hasRunningScheduledTasks: () => false,
      hasActiveTunnel: () => true,
      readConnectedRelayClients: async () => { throw new Error('relay down'); },
    });
    expect(await work.getUpdateIdleStatus()).toEqual({
      state: 'busy',
      reasons: ['relay-unreachable', 'active-tunnel'],
    });
  });
});

describe('createDesktopWork', () => {
  const originalDev = process.env.PIALO_ELECTRON_DEV;

  afterEach(() => {
    if (originalDev === undefined) delete process.env.PIALO_ELECTRON_DEV;
    else process.env.PIALO_ELECTRON_DEV = originalDev;
    vi.useRealTimers();
  });

  it('emits only on state transitions and stops emitting after unsubscribe', () => {
    let runningSession = false;
    let runningTask = false;
    const work = createDesktopWork({
      hasRunningSession: () => runningSession,
      hasRunningScheduledTasks: () => runningTask,
    });
    const seen = [];
    const unsubscribe = work.subscribe((working) => seen.push(working));

    work.changed();
    runningSession = true;
    work.changed();
    work.changed();
    runningTask = true;
    work.changed();
    runningSession = false;
    work.changed();
    runningTask = false;
    work.changed();
    unsubscribe();
    runningSession = true;
    work.changed();

    expect(seen).toEqual([false, true, false]);
  });

  it('skips route registration outside desktop runtime and dev mode', () => {
    delete process.env.PIALO_ELECTRON_DEV;
    const work = createDesktopWork({ hasRunningSession: () => false, hasRunningScheduledTasks: () => false });
    const get = vi.fn();
    work.registerRoute({ get }, { hasDesktopRuntimeConfig: false, isAuthorized: () => true });
    expect(get).not.toHaveBeenCalled();
  });

  it('enforces loopback, non-relay, and authorization checks and streams binary heartbeats', async () => {
    vi.useFakeTimers();
    let runningSession = false;
    const work = createDesktopWork({
      hasRunningSession: () => runningSession,
      hasRunningScheduledTasks: () => false,
    });
    let routeHandler = null;
    work.registerRoute(
      { get: (_path, handler) => { routeHandler = handler; } },
      { hasDesktopRuntimeConfig: true, isAuthorized: (req) => req.authorized === true },
    );
    expect(routeHandler).not.toBeNull();

    const makeRes = () => {
      const emitter = new EventEmitter();
      const chunks = [];
      let status = null;
      let headers = null;
      return Object.assign(emitter, {
        destroyed: false,
        set: (next) => { headers = next; },
        flushHeaders: vi.fn(),
        write: (buf) => { chunks.push(...buf); },
        sendStatus: (code) => { status = code; },
        getStatus: () => status,
        getHeaders: () => headers,
        getChunks: () => chunks,
      });
    };

    const nonLoopback = makeRes();
    await routeHandler({ socket: { remoteAddress: '10.0.0.2' }, headers: {}, authorized: true }, nonLoopback);
    expect(nonLoopback.getStatus()).toBe(403);

    const relayReq = { socket: { remoteAddress: '127.0.0.1' }, headers: { ...relayProofHeaders() }, authorized: true };
    consumeRelayProof(relayReq);
    const relayed = makeRes();
    await routeHandler(relayReq, relayed);
    expect(relayed.getStatus()).toBe(403);

    const unauthorized = makeRes();
    await routeHandler({ socket: { remoteAddress: '127.0.0.1' }, headers: {}, authorized: false }, unauthorized);
    expect(unauthorized.getStatus()).toBe(403);

    const stream = makeRes();
    await routeHandler({ socket: { remoteAddress: '127.0.0.1' }, headers: {}, authorized: true }, stream);
    expect(stream.getHeaders()).toEqual({ 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store, no-transform' });
    runningSession = true;
    work.changed();
    vi.advanceTimersByTime(5_000);
    stream.emit('close');
    runningSession = false;
    work.changed();
    expect(stream.getChunks()).toEqual([0, 1, 3]);
  });

  it('rejects requests when synchronous isAuthorized throws', async () => {
    const work = createDesktopWork({ hasRunningSession: () => false, hasRunningScheduledTasks: () => false });
    let routeHandler = null;
    work.registerRoute(
      { get: (_path, handler) => { routeHandler = handler; } },
      { hasDesktopRuntimeConfig: true, isAuthorized: () => { throw new Error('boom'); } },
    );
    let status = null;
    await routeHandler(
      { socket: { remoteAddress: '127.0.0.1' }, headers: {} },
      { destroyed: false, sendStatus: (code) => { status = code; } },
    );
    expect(status).toBe(403);
  });
});
