import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { WireJson } from '@pialo/contracts';

import { createSessionWakeBudget } from './session-wake-budget.js';
import { createSessionWaitsRuntime, type SessionWaitsRuntimeDependencies, type WaitHostMessage } from './session-waits-runtime.js';
import { createSessionWaitsStore } from './session-waits-store.js';
import { isRecord } from '../shared/object-guards.js';

let root = '';
let dataDir = '';

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tr-waits-rt-')));
  dataDir = path.join(root, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const MINUTE = 60_000;

interface Harness {
  runtime: ReturnType<typeof createSessionWaitsRuntime>;
  store: ReturnType<typeof createSessionWaitsStore>;
  sends: WaitHostMessage[];
  wakeIdsAtSend: Array<string | null>;
  publishes: Array<{ revision: number; sessionId: string; waits: Array<{ id: string; state: string }> }>;
  scriptResults: Array<{ kind: string; text?: string; state?: WireJson | null; message?: string }>;
  scriptCodes: string[];
  advance: (ms: number) => Promise<void>;
  clock: () => number;
}

const harness = (overrides: Partial<SessionWaitsRuntimeDependencies> = {}): Harness => {
  let clock = 1_000_000;
  const timers: Array<{ at: number; fn: () => void; cancelled: boolean }> = [];
  const pending: Array<Promise<unknown>> = [];
  const h: Harness = {
    sends: [],
    wakeIdsAtSend: [],
    publishes: [],
    scriptResults: [],
    scriptCodes: [],
    clock: () => clock,
    // SAFETY: the runtime field is assigned right after this literal.
    runtime: undefined as never,
    // SAFETY: the store field is assigned right after this literal.
    store: undefined as never,
    // SAFETY: the advance field is assigned right after this literal.
    advance: undefined as never,
  };
  const store = createSessionWaitsStore({ dataDir, now: () => clock });
  const schedule = (delayMs: number, fn: () => void): void => {
    timers.push({
      at: clock + delayMs,
      cancelled: false,
      fn: () => {
        const result: void | Promise<void> = fn();
        if (result !== undefined && result !== null) pending.push(result);
      },
    });
  };
  h.advance = async (ms: number): Promise<void> => {
    clock += ms;
    const due = timers.filter((timer) => !timer.cancelled && timer.at <= clock);
    for (const timer of due) {
      timer.cancelled = true;
      timer.fn();
    }
    for (let round = 0; round < 10; round += 1) {
      const waiting = [...pending];
      pending.length = 0;
      if (waiting.length === 0) break;
      await Promise.all(waiting);
    }
  };
  const deps: SessionWaitsRuntimeDependencies = {
    store,
    budget: createSessionWakeBudget({ now: () => clock }),
    ensureAttached: async () => undefined,
    sendHostMessage: async (sessionId, content, options) => {
      const inFlight = store.listForSession(sessionId).find((wait) => wait.state === 'waking');
      h.wakeIdsAtSend.push(inFlight?.wake?.messageId ?? null);
      h.sends.push({ sessionId, content, ...options });
    },
    scriptBridge: {
      sessionList: async () => 'roster',
      sessionInfo: async () => 'info',
      sessionRead: async () => 'page',
      gitStatus: async () => ({ branch: 'main', head: null, dirty: false }),
    },
    runScript: async (input) => {
      h.scriptCodes.push(input.code);
      const next = h.scriptResults.shift();
      if (next === undefined) return { kind: 'continue', state: input.state };
      // SAFETY: the fake produces the same discriminated result shape the real sandbox returns.
      return next as never;
    },
    publish: (snapshot) => {
      h.publishes.push({
        revision: snapshot.revision,
        sessionId: snapshot.sessionId,
        waits: snapshot.waits.map((wait) => ({ id: wait.waitId, state: wait.status })),
      });
    },
    now: () => clock,
    schedule,
    ...overrides,
  };
  h.store = store;
  h.runtime = createSessionWaitsRuntime(deps);
  return h;
};

interface WaitMessageProbe {
  outcome?: string | undefined;
  waitId?: string | undefined;
}

const waitMessageOf = (send: WaitHostMessage | undefined): WaitMessageProbe => {
  if (!send || !isRecord(send.details)) return {};
  // SAFETY: the host message details carry the wait id and outcome the runtime persisted.
  const details = send.details as { outcome?: string; waitId?: string };
  return { outcome: details.outcome, waitId: details.waitId };
};

describe('session waits runtime', () => {
  test('fires timer wait with persisted idempotent wake id, uses steer when busy, and recovers expired timer on startup', async () => {
    const h = harness();
    await h.runtime.start();
    await h.runtime.startWait({ sessionId: 's1', directory: '/tmp/proj', source: 'timer', args: { minutes: 5 }, label: 'cooldown' });
    expect(h.sends).toHaveLength(0);
    await h.advance(4 * MINUTE);
    expect(h.sends).toHaveLength(0);
    await h.advance(MINUTE);
    expect(h.sends).toHaveLength(1);
    expect(h.sends[0]?.customType).toBe('pialo-wait');
    expect(h.sends[0]?.content).toContain('<pialo-wait');
    expect(h.sends[0]?.content).toContain('cooldown');
    expect(h.wakeIdsAtSend[0]).not.toBeNull();
    expect(h.store.listForSession('s1')).toHaveLength(0);
    const first = waitMessageOf(h.sends[0]);
    expect(first.outcome).toBe('fired');
    expect(first.waitId).not.toBe('');
  });

  test('steers a busy session and resumes expired timers on startup', async () => {
    const streaming = new Set<string>(['s1']);
    const h = harness({
      isBusy: (sessionId) => streaming.has(sessionId),
    });
    await h.runtime.start();
    await h.runtime.startWait({ sessionId: 's1', directory: '/tmp/proj', source: 'timer', args: { minutes: 1 }, label: 'tick' });
    await h.advance(MINUTE + 1_000);
    expect(h.sends).toHaveLength(1);
    expect(h.sends[0]?.deliverAs).toBe('steer');
    expect(h.store.listForSession('s1')).toHaveLength(0);

    const stored = JSON.stringify({
      version: 1,
      revision: 1,
      waits: [{
        id: 'wait-expired',
        sessionId: 's2',
        directory: '/tmp/proj',
        source: 'timer',
        label: 'from disk',
        args: { minutes: 2 },
        state: 'waiting',
        startedAt: 0,
        nextCheckAt: 500,
      }],
    });
    fs.writeFileSync(path.join(dataDir, 'session-waits.json'), stored);
    const restored = harness();
    await restored.runtime.start();
    expect(restored.sends).toHaveLength(1);
    expect(restored.sends[0]?.sessionId).toBe('s2');
    expect(restored.sends[0]?.content).toContain('from disk');
  });

  test('runs script wait on interval, wakes on match or error, and expires after the hours TTL', async () => {
    const h = harness();
    h.scriptResults.push(
      { kind: 'continue', state: { n: 1 } },
      { kind: 'wake', text: 'build went green', state: { n: 2 } },
    );
    await h.runtime.start();
    await h.runtime.startWait({
      sessionId: 's1',
      directory: '/tmp/proj',
      source: 'script',
      args: { code: 'return "checked";', minutes: 1, hours: 2 },
      label: 'poll build',
    });
    await h.advance(MINUTE);
    expect(h.scriptCodes).toHaveLength(1);
    expect(h.sends).toHaveLength(0);
    const running = h.store.listForSession('s1')[0];
    expect(running?.state).toBe('waiting');
    expect(running?.args).toEqual({ code: 'return "checked";', minutes: 1, hours: 2, state: { n: 1 } });

    await h.advance(MINUTE);
    expect(h.sends).toHaveLength(1);
    expect(h.sends[0]?.content).toContain('build went green');
    expect(waitMessageOf(h.sends[0]).outcome).toBe('fired');
    expect(h.store.listForSession('s1')).toHaveLength(0);

    const failing = harness();
    failing.scriptResults.push({ kind: 'error', message: 'boom in script' });
    await failing.runtime.start();
    await failing.runtime.startWait({
      sessionId: 's2',
      directory: '/tmp/proj',
      source: 'script',
      args: { code: 'return bad();', minutes: 1, hours: 1 },
      label: 'poller',
    });
    await failing.advance(MINUTE);
    expect(failing.sends).toHaveLength(1);
    expect(failing.sends[0]?.content).toContain('boom in script');
    expect(waitMessageOf(failing.sends[0]).outcome).toBe('failed');
    expect(failing.store.listForSession('s2')).toHaveLength(0);

    const endless = harness();
    for (let i = 0; i < 200; i += 1) {
      endless.scriptResults.push({ kind: 'continue', state: null });
    }
    await endless.runtime.start();
    await endless.runtime.startWait({
      sessionId: 's3',
      directory: '/tmp/proj',
      source: 'script',
      args: { code: 'return null;', minutes: 10, hours: 1 },
      label: 'never fires',
    });
    for (let i = 0; i < 6; i += 1) await endless.advance(10 * MINUTE);
    expect(endless.sends).toHaveLength(1);
    expect(waitMessageOf(endless.sends[0]).outcome).toBe('expired');
    expect(endless.store.listForSession('s3')).toHaveLength(0);
  });

  test('shares the wake budget so repeated timers pause until resumeWake', async () => {
    const h = harness();
    await h.runtime.start();
    for (let round = 0; round < 30; round += 1) {
      await h.runtime.startWait({ sessionId: 's1', directory: '/tmp/proj', source: 'timer', args: { minutes: 1 }, label: `r${round}` });
      await h.advance(MINUTE);
    }
    expect(h.sends).toHaveLength(30);

    await h.runtime.startWait({ sessionId: 's1', directory: '/tmp/proj', source: 'timer', args: { minutes: 1 }, label: 'capped' });
    await h.advance(MINUTE);
    expect(h.sends).toHaveLength(30);
    const paused = h.store.listForSession('s1')[0];
    expect(paused?.state).toBe('paused');
    expect(h.runtime.snapshotForSession('s1')?.wakePausedReason).not.toBeNull();

    await h.runtime.onWakeResumed('s1');
    expect(h.sends).toHaveLength(31);
    expect(h.store.listForSession('s1')).toHaveLength(0);
  });

  test('clears waits without waking on cancel, setting off, session delete, and stop', async () => {
    const h = harness();
    await h.runtime.start();
    await h.runtime.startWait({ sessionId: 's1', directory: '/tmp/proj', source: 'timer', args: { minutes: 5 }, label: 'a' });
    await h.runtime.startWait({ sessionId: 's2', directory: '/tmp/proj', source: 'timer', args: { minutes: 5 }, label: 'b' });
    await h.runtime.cancelForSession('s1');
    expect(h.store.listForSession('s1')).toHaveLength(0);
    expect(h.store.listForSession('s2')).toHaveLength(1);
    expect(h.sends).toHaveLength(0);

    const snapshot = await h.runtime.stopWait('s2', undefined);
    expect(snapshot.waits).toHaveLength(0);
    expect(h.sends).toHaveLength(0);

    const toggled = harness();
    await toggled.runtime.start();
    await toggled.runtime.startWait({ sessionId: 's1', directory: '/tmp/proj', source: 'timer', args: { minutes: 5 }, label: 'a' });
    await toggled.runtime.onSettingChanged(false);
    await toggled.advance(0);
    expect(toggled.store.list()).toHaveLength(0);
    expect(toggled.sends).toHaveLength(0);
  });
});
