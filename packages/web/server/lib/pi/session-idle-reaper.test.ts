import type { AgentSession } from '@earendil-works/pi-coding-agent';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

import { createSessionIdleReaper, type SessionIdleReaper, type SessionIdleReaperDependencies } from './session-idle-reaper.js';
import type { PiSessionEntry } from './session-lifecycle.js';
import type { PiRuntimeGeneration } from './runtime-generation.js';
import type { ToolResponseMailbox } from './tool-responses.js';
import type { WebUiSessionContext } from './web-ui-context.js';

const NOW = 1_000_000_000;
const MINUTE = 60 * 1000;
let sessionsDir = '';

beforeAll(() => {
  sessionsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-pi-idle-reaper-'));
});

afterAll(() => {
  fs.rmSync(sessionsDir, { recursive: true, force: true });
});

const persistedManager = (): SessionManager => {
  const manager = SessionManager.create(sessionsDir, sessionsDir);
  manager.appendMessage({ role: 'user', content: 'seed', timestamp: 1 });
  return manager;
};

const entryOf = (sessionId: string, overrides: Partial<PiSessionEntry> = {}): PiSessionEntry => {
  // SAFETY: the reaper reads only the session id, the idle flags, the queue length, the transcript file and the manager leaf.
  const session = Object.assign({} as AgentSession, {
    sessionId,
    isIdle: true,
    isStreaming: false,
    pendingMessageCount: 0,
    sessionManager: persistedManager(),
  });
  return {
    session,
    directory: `/projects/${sessionId}`,
    // SAFETY: the reaper never reads the runtime generation.
    generation: {} as PiRuntimeGeneration,
    unavailableSavedModel: undefined,
    queuedMessages: { steering: [], followUp: [] },
    nextQueuedMessageId: 1,
    queueRevision: 0,
    lastActivityAt: NOW,
    lastTouchedAt: NOW,
    turnStartedAt: null,
    activeTools: new Map(),
    lastStreamingPulseAt: 0,
    toolCallsThisTurn: 0,
    userInterjections: [],
    lastSettlement: null,
    awaitingSettlement: false,
    cancelledRunId: null,
    runId: null,
    manualCompactionInProgress: false,
    piCompactionInProgress: false,
    pendingReload: null,
    disposed: false,
    // SAFETY: the reaper only asks the mailbox whether a tool response is pending.
    toolResponses: { pendingToolCallId: () => null } as ToolResponseMailbox,
    // SAFETY: the reaper only asks the web UI context whether a dialog is pending.
    webUi: { pending: () => null } as WebUiSessionContext,
    unsubscribe: () => {},
    ...overrides,
  };
};

const withSession = (entry: PiSessionEntry, patch: Partial<AgentSession>): PiSessionEntry => ({
  ...entry,
  session: Object.assign({}, entry.session, patch),
});

const idleFor = (minutes: number, touchedMinutesAgo?: number): Partial<PiSessionEntry> => ({
  lastActivityAt: NOW - minutes * MINUTE,
  lastTouchedAt: touchedMinutesAgo === undefined ? NOW - minutes * MINUTE : NOW - touchedMinutesAgo * MINUTE,
});

describe('session idle reaper', () => {
  const reapers: SessionIdleReaper[] = [];
  afterEach(() => {
    for (const reaper of reapers.splice(0)) reaper.stop();
  });

  const build = (entries: PiSessionEntry[], overrides: Partial<SessionIdleReaperDependencies> = {}, now = NOW) => {
    const sessions = new Map(entries.map((entry) => [entry.session.sessionId, entry]));
    const evicted: string[] = [];
    const reaper = createSessionIdleReaper({
      lifecycle: { sessions },
      evict: async (sessionId) => {
        evicted.push(sessionId);
        sessions.delete(sessionId);
        return true;
      },
      ...overrides,
    }, { now: () => now, idleTtlMs: 10 * MINUTE, maxIdleSessions: 3, minIdleBeforeCapEvictionMs: 2 * MINUTE });
    reapers.push(reaper);
    return { reaper, sessions, evicted };
  };

  test('an idle session is reapable and every busy or protected state blocks reaping', () => {
    const sessionId = 'ses_a';
    const { reaper } = build([]);
    const blocking: Array<[string, PiSessionEntry]> = [
      ['streaming', withSession(entryOf(sessionId), { isStreaming: true, isIdle: false })],
      ['busy', withSession(entryOf(sessionId), { isIdle: false })],
      ['pending agent input', withSession(entryOf(sessionId), { pendingMessageCount: 1 })],
      ['awaiting settlement', entryOf(sessionId, { awaitingSettlement: true })],
      ['manual compaction', entryOf(sessionId, { manualCompactionInProgress: true })],
      ['pi compaction', entryOf(sessionId, { piCompactionInProgress: true })],
      ['tree navigation', entryOf(sessionId, { treeNavigationInProgress: true })],
      ['delegation transition', entryOf(sessionId, {
        delegationTransition: { advance: async () => {}, dispose: () => {}, ready: Promise.resolve(), failed: () => false },
      })],
      ['pending reload', entryOf(sessionId, { pendingReload: 'prompt' })],
      ['reload in progress', entryOf(sessionId, { reloadingInProgress: true })],
      ['held steering input', entryOf(sessionId, { heldInputs: { steering: [{ id: 1, text: 'later' }], followUp: [] } })],
      ['input admission', entryOf(sessionId, { inputAdmissions: 1 })],
      ['pending web UI dialog', entryOf(sessionId, {
        // SAFETY: only the pending dialog is read.
        webUi: { pending: () => ({ id: 'ui_1', sessionId, kind: 'confirm', title: 'Continue?', message: 'Continue?' }) } as WebUiSessionContext,
      })],
      ['pending tool response', entryOf(sessionId, {
        // SAFETY: only the pending tool call id is read.
        toolResponses: { pendingToolCallId: () => 'call_1' } as ToolResponseMailbox,
      })],
      ['background work', entryOf(sessionId)],
      ['protected by the host', entryOf(sessionId)],
    ];
    for (const [label, entry] of blocking) {
      const protectedReaper = createSessionIdleReaper({
        lifecycle: { sessions: new Map() },
        evict: async () => true,
        hasBackgroundWork: (candidate) => label === 'background work' && candidate === sessionId,
        isSessionProtected: (candidate) => label === 'protected by the host' && candidate === sessionId,
      });
      expect(protectedReaper.isReapable(entry), label).toBe(false);
    }
    expect(reaper.isReapable(entryOf(sessionId))).toBe(true);
  });

  test('queued follow-up input and a disposed entry block reaping', () => {
    const { reaper } = build([]);
    expect(reaper.isReapable(entryOf('ses_a', { queuedMessages: { steering: [{ id: 1, text: 'next' }], followUp: [] } }))).toBe(false);
    expect(reaper.isReapable(entryOf('ses_a', { heldInputs: { steering: [], followUp: [{ id: 1, text: 'later' }] } }))).toBe(false);
    expect(reaper.isReapable(entryOf('ses_a', { disposed: true }))).toBe(false);
  });

  test('a session that left the default branch leaf stays attached', () => {
    const sessionId = 'ses_branch';
    const manager = persistedManager();
    manager.appendMessage({ role: 'user', content: 'one', timestamp: 2 });
    manager.appendMessage({ role: 'user', content: 'two', timestamp: 2 });
    const [first] = manager.getEntries();
    const entry = withSession(entryOf(sessionId), { sessionManager: manager });
    const { reaper } = build([]);
    if (!first) throw new Error('Expected a first entry');
    expect(manager.getLeafId()).not.toBe(first.id);
    expect(reaper.isReapable(entry)).toBe(true);
    manager.branch(first.id);
    expect(reaper.isReapable(entry)).toBe(false);
    manager.resetLeaf();
    expect(reaper.isReapable(entry)).toBe(false);
  });

  test('a session whose transcript was never written to disk stays attached', () => {
    const manager = SessionManager.create(sessionsDir, sessionsDir);
    const file = manager.getSessionFile();
    if (!file) throw new Error('Expected a session file path');
    expect(fs.existsSync(file)).toBe(false);
    const entry = withSession(entryOf('ses_unwritten'), { sessionManager: manager });
    const { reaper } = build([]);
    expect(reaper.isReapable(entry)).toBe(false);
  });

  test('a session idle past the TTL is swept and a freshly read one stays', async () => {
    const stale = entryOf('ses_stale', idleFor(10));
    const reading = entryOf('ses_reading', idleFor(30, 1));
    const { reaper, sessions } = build([stale, reading]);
    expect(await reaper.sweepNow()).toEqual(['ses_stale']);
    expect([...sessions.keys()]).toEqual(['ses_reading']);
  });

  test('above the soft cap only sessions idle for the grace period are swept, oldest first, down to the cap', async () => {
    const oldest = entryOf('ses_oldest', idleFor(9));
    const older = entryOf('ses_older', idleFor(5));
    const old = entryOf('ses_old', idleFor(4));
    const recent = entryOf('ses_recent', idleFor(3));
    const fresh = entryOf('ses_fresh', idleFor(0.5));
    const { reaper, evicted } = build([oldest, older, old, recent, fresh]);
    expect(await reaper.sweepNow()).toEqual(['ses_oldest', 'ses_older']);
    expect(evicted).toEqual(['ses_oldest', 'ses_older']);
  });

  test('protected sessions count toward the cap but are never chosen', async () => {
    const pinned = withSession(entryOf('ses_pinned', idleFor(60)), { isStreaming: true, isIdle: false });
    const older = entryOf('ses_older', idleFor(5));
    const recent = entryOf('ses_recent', idleFor(3));
    const fresh = entryOf('ses_fresh', idleFor(0.5));
    const { reaper, evicted, sessions } = build([pinned, older, recent, fresh]);
    expect(await reaper.sweepNow()).toEqual(['ses_older']);
    expect(evicted).toEqual(['ses_older']);
    expect([...sessions.keys()]).toEqual(['ses_pinned', 'ses_recent', 'ses_fresh']);
  });

  test('a failed eviction is reported and does not stop the other evictions', async () => {
    const first = entryOf('ses_first', idleFor(10));
    const second = entryOf('ses_second', idleFor(10));
    const warnings: string[] = [];
    const { reaper, evicted } = build([first, second], {
      evict: async (sessionId) => {
        if (sessionId === 'ses_first') throw new Error('teardown failed');
        evicted.push(sessionId);
        return true;
      },
      log: { warn: (message) => warnings.push(message) },
    });
    expect(await reaper.sweepNow()).toEqual(['ses_second']);
    expect(evicted).toEqual(['ses_second']);
    expect(warnings).toEqual(['[pi] idle session ses_first could not be released']);
  });

  test('the timer sweeps on an interval, a requested sweep is coalesced, and stop cancels both', async () => {
    vi.useFakeTimers();
    try {
      const entry = entryOf('ses_timed', idleFor(10));
      const sessions = new Map([[entry.session.sessionId, entry]]);
      let sweeps = 0;
      const reaper = createSessionIdleReaper({
        lifecycle: { sessions },
        hasBackgroundWork: () => {
          sweeps += 1;
          return false;
        },
        evict: async (sessionId) => {
          sessions.delete(sessionId);
          return true;
        },
      }, { idleTtlMs: 0, sweepIntervalMs: 3_600_000 });
      reapers.push(reaper);

      reaper.requestSweep();
      await vi.advanceTimersByTimeAsync(0);
      expect(sweeps).toBe(0);

      reaper.start();
      reaper.requestSweep();
      reaper.requestSweep();
      await vi.advanceTimersByTimeAsync(0);
      expect(sweeps).toBe(1);

      reaper.stop();
      sessions.set(entry.session.sessionId, entryOf('ses_timed', idleFor(10)));
      reaper.requestSweep();
      await vi.advanceTimersByTimeAsync(0);
      expect(sweeps).toBe(1);
    } finally {
      reapers.splice(0).forEach((reaper) => reaper.stop());
      vi.useRealTimers();
    }
  });
});
