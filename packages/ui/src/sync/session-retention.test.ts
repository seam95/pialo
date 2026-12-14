import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import type { Session } from '@/lib/pi/model';
import * as sessionActions from './session-actions';
import { piClient } from '@/lib/pi/client';
import { switchRuntimeEndpoint } from '@/lib/runtime-switch';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useUIStore } from '@/stores/useUIStore';
import { useSessionUIStore } from './session-ui-store';
import { replaceGlobalSessionStatusById } from './global-session-status';
import { applySessionEventToGlobalSessions } from './session-event-router';
import { buildSessionRetentionCandidates, inWorkKeepsSessions, isSessionKeptByUser, recordSessionRetentionUse, runSessionRetentionCleanup, sessionRetentionCutoffTime, SESSION_RETENTION_USAGE_KEY, useSessionRetentionRunStore } from './session-retention';

const now = Date.now();
const day = 86_400_000;
const session = (id: string, patch: Partial<Session> = {}): Session => ({
  id, projectID: 'project', directory: '/retention-project', title: id, cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: now - 60 * day, updated: now - 40 * day }, ...patch,
});
const recent = Array.from({ length: 5 }, (_, index) => session(`recent-${index}`, {
  time: { created: now - day, updated: now - day },
}));
const archived = (id: string, patch: Partial<Session> = {}): Session => session(id, {
  time: { created: now - 60 * day, updated: now - 40 * day, archived: now - 40 * day }, ...patch,
});
const candidates = (sessions: Session[]) => buildSessionRetentionCandidates({
  sessions: [...recent, ...sessions], cutoffDays: 30, currentSessionId: null, activeSessionIds: new Set(), now,
});
const seed = (sessions: Session[]) => useGlobalSessionsStore.getState().applySnapshot(
  [...recent, ...sessions.filter((item) => !item.time.archived)],
  sessions.filter((item) => item.time.archived),
);

beforeEach(() => {
  switchRuntimeEndpoint({ apiBaseUrl: 'https://retention.test', runtimeKey: 'retention-test' });
  useGlobalSessionsStore.getState().resetForRuntimeSwitch();
  useSessionUIStore.setState({ currentSessionId: null, isLoading: false });
  replaceGlobalSessionStatusById(new Map());
  useUIStore.setState({ autoDeleteEnabled: true, autoDeleteAfterDays: 30, autoDeleteLastRunAt: 0 });
  // 用 setState 替换实现：resetForRuntimeSwitch 会换掉 state 对象，spyOn 旧对象会失效。
  useGlobalSessionsStore.setState({
    loadSessions: async () => {
      const state = useGlobalSessionsStore.getState();
      return { activeSessions: state.activeSessions, archivedSessions: state.archivedSessions };
    },
  });
  spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { mock.restore(); });

describe('retention eligibility', () => {
  test('retains recent, current, archived and running sessions', () => {
    const sessions = [
      session('old'), session('current'),
      archived('archived'), session('busy'),
    ];
    expect(buildSessionRetentionCandidates({
      sessions: [...recent, ...sessions], cutoffDays: 30, currentSessionId: 'current',
      activeSessionIds: new Set(['busy']), now,
    })).toEqual(['old']);
  });

  test('keeps pinned sessions, and In work sessions while the In work block keeps them', () => {
    const pinned = session('pinned', { metadata: { pialo: { pinned: { at: 1 } } } });
    const inWork = session('in-work', { metadata: { pialo: { work: { state: 'open', openedAt: 1, openedBy: 'auto' } } } });
    const doneWork = session('done-work', { metadata: { pialo: { work: { state: 'done', openedAt: 1, openedBy: 'user', doneAt: 2 } } } });
    const eligible = (workKeeps: boolean) => buildSessionRetentionCandidates({
      sessions: [...recent, session('old'), pinned, inWork, doneWork], cutoffDays: 30, currentSessionId: null,
      activeSessionIds: new Set(), isKept: (item) => isSessionKeptByUser(item, new Set(), workKeeps), now,
    }).sort();
    expect(eligible(true)).toEqual(['done-work', 'old']);
    expect(eligible(false)).toEqual(['done-work', 'in-work', 'old']);
    expect(inWorkKeepsSessions()).toBe(false);
  });

  test('archives an old parent even when a recent child keeps its own record', () => {
    expect(candidates([session('root'), { ...recent[0], parentID: 'root' }])).toEqual(['root']);
  });

  test('retains parents with an attached side conversation', () => {
    const parent = session('parent', { metadata: { pialo: { btwSessionID: 'side' } } });
    expect(candidates([parent])).toEqual([]);
  });

  test('never selects a record that carries no timestamps', () => {
    // Models a cached record another build wrote without `time`; the filter
    // must protect it rather than throw on the first render.
    const stale = Object.assign(session('stale'), { time: undefined });
    expect(candidates([stale, session('old')])).toEqual(['old']);
  });

  test('rejects invalid retention periods', () => {
    for (const cutoffDays of [0, -1, NaN, Infinity]) {
      expect(buildSessionRetentionCandidates({
        sessions: [session('old')], cutoffDays, currentSessionId: null, activeSessionIds: new Set(), now,
      })).toEqual([]);
    }
  });
});

describe('retention execution', () => {
  test('archives old sessions and never deletes', async () => {
    const old = session('old');
    seed([old, archived('old-archive')]);
    const archive = spyOn(sessionActions, 'archiveSession').mockResolvedValue(true);
    const remove = spyOn(piClient, 'deleteSession').mockResolvedValue(true);
    const result = await runSessionRetentionCleanup({ force: true });
    expect(result.completedIds).toEqual(['old']);
    expect(result.failedIds).toEqual([]);
    expect(archive.mock.calls.map(([id]) => id)).toEqual(['old']);
    expect(remove).not.toHaveBeenCalled();
    expect(useSessionRetentionRunStore.getState().isRunning).toBe(false);
  });

  test('reports a session whose archive action fails', async () => {
    seed([session('bad'), session('good')]);
    spyOn(sessionActions, 'archiveSession').mockImplementation(async (id) => id !== 'bad');
    const result = await runSessionRetentionCleanup({ force: true });
    expect(result.completedIds).toEqual(['good']);
    expect(result.failedIds).toEqual(['bad']);
  });

  test('claims the shared lock before loading and releases it after failure', async () => {
    let finish!: () => void;
    const loading = new Promise<void>((resolve) => { finish = resolve; });
    seed([session('old')]);
    const load = spyOn(useGlobalSessionsStore.getState(), 'loadSessions').mockImplementation(async () => {
      await loading;
      throw new Error('offline');
    });
    const first = runSessionRetentionCleanup({ force: true });
    expect(useSessionRetentionRunStore.getState().isRunning).toBe(true);
    expect((await runSessionRetentionCleanup({ force: true })).skippedReason).toBe('running');
    expect(load.mock.calls).toHaveLength(1);
    finish();
    await expect(first).rejects.toThrow('offline');
    expect(useSessionRetentionRunStore.getState().isRunning).toBe(false);
  });

  test('refuses a failed global load even when fallback sessions remain', async () => {
    seed([session('old')]);
    const archive = spyOn(sessionActions, 'archiveSession');
    spyOn(useGlobalSessionsStore.getState(), 'loadSessions').mockImplementation(async () => {
      useGlobalSessionsStore.setState({ status: 'error' });
      return { activeSessions: [], archivedSessions: [] };
    });
    await expect(runSessionRetentionCleanup({ force: true })).rejects.toThrow('complete session list');
    expect(archive).not.toHaveBeenCalled();
    expect(useGlobalSessionsStore.getState().entityById.has('old')).toBe(true);
  });

  test('requests fresh authority instead of relying on a previously loaded candidate', async () => {
    seed([session('old')]);
    const archive = spyOn(sessionActions, 'archiveSession');
    spyOn(useGlobalSessionsStore.getState(), 'loadSessions').mockImplementation(async () => {
      seed([session('old', { time: { created: now - 60 * day, updated: now } })]);
      const state = useGlobalSessionsStore.getState();
      return { activeSessions: state.activeSessions, archivedSessions: state.archivedSessions };
    });
    expect((await runSessionRetentionCleanup({ force: true })).skippedReason).toBe('no-candidates');
    expect(archive).not.toHaveBeenCalled();
  });

  test('rechecks selection and recent activity during the batch', async () => {
    seed([session('first'), session('selected'), session('updated')]);
    const archive = spyOn(sessionActions, 'archiveSession').mockImplementation(async () => {
      useSessionUIStore.setState({ currentSessionId: 'selected' });
      useGlobalSessionsStore.getState().upsertSessions([
        session('updated', { time: { created: 1, updated: now } }),
      ]);
      return true;
    });
    expect((await runSessionRetentionCleanup({ force: true })).completedIds).toEqual(['first']);
    expect(archive.mock.calls).toHaveLength(1);
  });

  test('stops at a runtime switch without reconciling the destination or its cooldown', async () => {
    seed([session('first'), session('second')]);
    const archive = spyOn(sessionActions, 'archiveSession').mockImplementation(async () => {
      switchRuntimeEndpoint({ apiBaseUrl: 'https://retention-other.test', runtimeKey: 'retention-other' });
      seed([session('first'), session('second')]);
      useUIStore.setState({ autoDeleteLastRunAt: 123 });
      return true;
    });
    const result = await runSessionRetentionCleanup({ force: true });
    // 第一条归档已经发出；运行时切换后剩下的候选全部标记为未完成，目标运行时的冷却时间不被覆盖。
    expect(result.completedIds).toEqual(['first']);
    expect(result.failedIds).toEqual(['second']);
    expect(archive.mock.calls).toHaveLength(1);
    expect(useGlobalSessionsStore.getState().entityById.has('first')).toBe(true);
    expect(useUIStore.getState().autoDeleteLastRunAt).toBe(123);
  });

  test('archives through the canonical session action with the runtime key', async () => {
    const old = session('old');
    seed([old]);
    const archive = spyOn(sessionActions, 'archiveSession').mockResolvedValue(true);
    expect((await runSessionRetentionCleanup({ force: true })).completedIds).toEqual(['old']);
    expect(archive.mock.calls).toEqual([['old', 'retention-test']]);
  });

  test('moves a session restored by another client back into activeSessions via shared patch reducer', () => {
    seed([archived('restored-elsewhere')]);
    expect(useGlobalSessionsStore.getState().archivedSessions.some((item) => item.id === 'restored-elsewhere')).toBe(true);
    applySessionEventToGlobalSessions({
      type: 'session.patched',
      properties: { sessionID: 'restored-elsewhere', patch: { time: { archived: null, updated: now } } },
    });
    expect(useGlobalSessionsStore.getState().activeSessions.some((item) => item.id === 'restored-elsewhere')).toBe(true);
    expect(useGlobalSessionsStore.getState().archivedSessions.some((item) => item.id === 'restored-elsewhere')).toBe(false);
  });
});

describe('retention by active-use days', () => {
  const base = 1_800_000_000_000;
  beforeEach(() => { localStorage.removeItem(SESSION_RETENTION_USAGE_KEY); });

  test('each automatic run counts one day and a long gap is kept as an absence', () => {
    const first = recordSessionRetentionUse(base, 30);
    expect(first.runs).toEqual([base]);
    const second = recordSessionRetentionUse(base + day, 30);
    expect(second.runs).toEqual([base, base + day]);
    const third = recordSessionRetentionUse(base + 6 * day, 30);
    expect(third.absences).toEqual([{ start: base + 2 * day, end: base + 6 * day }]);
  });

  test('the cutoff is the run the configured number of active days back', () => {
    const usage = { runs: [base - 40 * day, base - 30 * day, base - 20 * day], absences: [] };
    expect(sessionRetentionCutoffTime({ usage, cutoffDays: 1, now: base })).toBe(base - 30 * day);
    expect(sessionRetentionCutoffTime({ usage, cutoffDays: 2, now: base })).toBe(base - 40 * day);
  });

  test('with fewer runs than the period, recorded absences do not count as elapsed days', () => {
    const usage = { runs: [base - 2 * day], absences: [{ start: base - 20 * day, end: base - 10 * day }] };
    expect(sessionRetentionCutoffTime({ usage, cutoffDays: 30, now: base })).toBe(base - 40 * day);
  });

  test('a run merges the absences another tab recorded', () => {
    localStorage.setItem(SESSION_RETENTION_USAGE_KEY, JSON.stringify({
      runs: [base - 40 * day],
      absences: [{ start: base - 20 * day, end: base - 15 * day }],
    }));
    const usage = recordSessionRetentionUse(base, 10);
    expect(usage.runs).toEqual([base - 40 * day, base]);
    expect(usage.absences).toEqual([{ start: base - 39 * day, end: base }]);
    expect(JSON.parse(localStorage.getItem(SESSION_RETENTION_USAGE_KEY) ?? '{}')).toEqual(usage);
  });

  test('a run drops absences that ended before the cutoff', () => {
    localStorage.setItem(SESSION_RETENTION_USAGE_KEY, JSON.stringify({
      runs: [base - 40 * day, base - day],
      absences: [{ start: base - 100 * day, end: base - 95 * day }],
    }));
    const usage = recordSessionRetentionUse(base, 10);
    expect(usage.runs).toEqual([base - 40 * day, base - day, base]);
    expect(usage.absences).toEqual([]);
  });

  test('a session inside the absence-extended window stays, and one outside it goes', () => {
    const sessions = [session('kept', { time: { created: base - 45 * day, updated: base - 45 * day } }), session('gone', { time: { created: base - 60 * day, updated: base - 60 * day } })];
    expect(buildSessionRetentionCandidates({
      sessions: [...recent.map((item) => ({ ...item, time: { created: base - day, updated: base - day } })), ...sessions],
      currentSessionId: null, cutoffDays: 30, activeSessionIds: new Set(), now: base,
      cutoffTime: base - 50 * day,
    })).toEqual(['gone']);
  });

  test('force cleanup accounts for current unrecorded offline gap in cutoff calculation', async () => {
    const gapCutoffNow = Date.now();
    const lastRun = gapCutoffNow - 10 * day;
    localStorage.setItem(SESSION_RETENTION_USAGE_KEY, JSON.stringify({
      runs: [lastRun],
      absences: [],
    }));
    // Kept session is 35 days old, inside 30 active days + 9d offline gap (= 39d).
    const keptByGap = session('kept-gap', { time: { created: gapCutoffNow - 35 * day, updated: gapCutoffNow - 35 * day } });
    seed([keptByGap]);
    const archive = spyOn(sessionActions, 'archiveSession').mockResolvedValue(true);

    const res = await runSessionRetentionCleanup({ force: true });
    expect(res.skippedReason).toBe('no-candidates');
    expect(archive).not.toHaveBeenCalled();
  });
});
