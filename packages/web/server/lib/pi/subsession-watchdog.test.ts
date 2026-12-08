import { describe, expect, test } from 'vitest';

import { createSubsessionWatchdog, type WatchdogChildSnapshot } from './subsession-watchdog.js';

const child = (overrides: Partial<WatchdogChildSnapshot> = {}): WatchdogChildSnapshot => ({
  childId: 'child-a',
  streaming: true,
  waitingOnUser: false,
  turnStartedAt: 0,
  lastActivityAt: 0,
  activeTools: [],
  runningWork: [],
  ...overrides,
});

describe('subsession watchdog', () => {
  test('emits stalled notice after 15m of silence with tools and work, repeating at most every 15m, resetting on activity', async () => {
    let clock = 20 * 60_000;
    let lastActivityAt = 2 * 60_000;
    const notices: Array<{ childId: string; kind: string; body: string }> = [];
    const watchdog = createSubsessionWatchdog({
      listChildren: async () => [
        child({
          turnStartedAt: 0,
          lastActivityAt,
          activeTools: [{ name: 'bash', preview: 'bun run migrate', startedAt: 5 * 60_000 }],
          runningWork: ['bun run serve (12m)'],
        }),
      ],
      enqueueNotice: async (childId, kind, body) => {
        notices.push({ childId, kind, body });
      },
      now: () => clock,
    });
    await watchdog.scanOnce();
    expect(notices).toHaveLength(1);
    expect(notices[0]?.kind).toBe('stalled');
    expect(notices[0]?.body).toContain('bun run migrate');
    expect(notices[0]?.body).toContain('bun run serve');

    clock += 5 * 60_000;
    await watchdog.scanOnce();
    expect(notices).toHaveLength(1);

    clock += 10 * 60_000;
    await watchdog.scanOnce();
    expect(notices).toHaveLength(2);

    lastActivityAt = clock;
    clock += 9 * 60_000;
    await watchdog.scanOnce();
    expect(notices).toHaveLength(3);
    expect(notices[2]?.kind).toBe('long_running');

    clock += 7 * 60_000;
    await watchdog.scanOnce();
    // The activity at 35m resets the stall clock; 16m of fresh silence is
    // long enough to alert again instead of waiting out the old timestamp.
    expect(notices).toHaveLength(4);
    expect(notices[3]?.kind).toBe('stalled');
  });

  test('emits long_running checkins every 30m while the child keeps streaming actively', async () => {
    let clock = 31 * 60_000;
    const notices: Array<{ kind: string }> = [];
    const watchdog = createSubsessionWatchdog({
      listChildren: async () => [
        child({ turnStartedAt: 0, lastActivityAt: clock - 1_000 }),
      ],
      enqueueNotice: async (_childId, kind) => {
        notices.push({ kind });
      },
      now: () => clock,
    });
    await watchdog.scanOnce();
    expect(notices.map((notice) => notice.kind)).toEqual(['long_running']);

    clock += 20 * 60_000;
    await watchdog.scanOnce();
    expect(notices).toHaveLength(1);

    clock += 10 * 60_000;
    await watchdog.scanOnce();
    expect(notices).toHaveLength(2);
  });

  test('skips children waiting on the user or not streaming', async () => {
    const clock = 40 * 60_000;
    const notices: Array<{ kind: string }> = [];
    const watchdog = createSubsessionWatchdog({
      listChildren: async () => [
        child({ waitingOnUser: true, turnStartedAt: 0, lastActivityAt: 0 }),
        child({ streaming: false, turnStartedAt: 0, lastActivityAt: 0 }),
        child({ childId: 'child-b', lastActivityAt: clock - 1_000 }),
      ],
      enqueueNotice: async (_childId, kind) => {
        notices.push({ kind });
      },
      now: () => clock,
    });
    await watchdog.scanOnce();
    expect(notices).toHaveLength(1);
    expect(notices[0]?.kind).toBe('long_running');
  });

  test('treats one scan as producing at most one notice per child', async () => {
    const clock = 90 * 60_000;
    const notices: Array<{ kind: string }> = [];
    const watchdog = createSubsessionWatchdog({
      listChildren: async () => [child({ turnStartedAt: 0, lastActivityAt: clock - 1_000 })],
      enqueueNotice: async (_childId, kind) => {
        notices.push({ kind });
      },
      now: () => clock,
    });
    await watchdog.scanOnce();
    expect(notices).toEqual([{ kind: 'long_running' }]);
  });

  test('never terminates a child: the only side effect is a parent notice', async () => {
    const clock = 60 * 60_000;
    const notices: Array<{ childId: string; kind: string; body: string }> = [];
    const watchdog = createSubsessionWatchdog({
      listChildren: async () => [child({ turnStartedAt: 0, lastActivityAt: 0 })],
      enqueueNotice: async (childId, kind, body) => {
        notices.push({ childId, kind, body });
      },
      now: () => clock,
    });
    await watchdog.scanOnce();
    expect(notices).toHaveLength(1);
    for (const notice of notices) {
      expect(notice.childId).toBe('child-a');
      expect(notice.body).not.toMatch(/abort|terminate|kill/i);
    }
  });
});
