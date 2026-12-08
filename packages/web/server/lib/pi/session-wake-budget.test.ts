import { describe, expect, test } from 'vitest';

import { createSessionWakeBudget, DEFAULT_PARENT_AUTO_WAKE_CAP, LEAD_AUTO_WAKE_CAP } from './session-wake-budget.js';

describe('session wake budget', () => {
  test('enforces 30 auto-wakes for normal sessions and 50 for Lead sessions, resetting on user message or resumeWake', () => {
    const budget = createSessionWakeBudget({ now: () => 1_000 });
    for (let count = 0; count < DEFAULT_PARENT_AUTO_WAKE_CAP; count += 1) {
      expect(budget.canAutoWake('p1', false)).toEqual({ ok: true });
      budget.consumeAutoWake('p1', false);
    }
    expect(budget.pauseReasonOf('p1')).toBe('wake_cap');
    expect(budget.canAutoWake('p1', false)).toEqual({ ok: false, reason: 'wake_cap' });
    expect(budget.canAutoWake('other', false)).toEqual({ ok: true });

    budget.noteUserMessage('p1');
    expect(budget.pauseReasonOf('p1')).toBeNull();
    expect(budget.canAutoWake('p1', false)).toEqual({ ok: true });

    for (let count = 0; count < LEAD_AUTO_WAKE_CAP; count += 1) budget.consumeAutoWake('lead-1', true);
    expect(budget.pauseReasonOf('lead-1')).toBe('wake_cap');
    budget.resumeWake('lead-1');
    expect(budget.pauseReasonOf('lead-1')).toBeNull();
    const leadState = budget.snapshot().find((entry) => entry.sessionId === 'lead-1')?.state;
    expect(leadState?.consecutiveAutoWakes).toBe(0);
  });

  test('pauses on parent aborted or error settlement until user message or resumeWake', () => {
    const budget = createSessionWakeBudget({ now: () => 1_000 });
    budget.noteTurnEnded('p1', { stopReason: 'aborted' });
    expect(budget.pauseReasonOf('p1')).toBe('stopped');
    expect(budget.canAutoWake('p1', false)).toEqual({ ok: false, reason: 'stopped' });

    budget.resumeWake('p1');
    expect(budget.pauseReasonOf('p1')).toBeNull();

    budget.noteTurnEnded('p1', { stopReason: 'error' });
    expect(budget.pauseReasonOf('p1')).toBe('error');
    budget.noteUserMessage('p1');
    expect(budget.pauseReasonOf('p1')).toBeNull();

    budget.noteTurnEnded('p1', { stopReason: 'length' });
    expect(budget.pauseReasonOf('p1')).toBe('error');
    budget.resumeWake('p1');
    expect(budget.pauseReasonOf('p1')).toBeNull();

    budget.noteTurnEnded('p1', { stopReason: 'stop' });
    expect(budget.pauseReasonOf('p1')).toBeNull();
  });

  test('hydrates persisted wake states and reports a snapshot', () => {
    const budget = createSessionWakeBudget({ now: () => 1_000 });
    budget.hydrate([{ sessionId: 'p9', state: { consecutiveAutoWakes: 12, pausedReason: null, updatedAt: 1 } }]);
    expect(budget.pauseReasonOf('p9')).toBeNull();
    for (let count = 12; count < DEFAULT_PARENT_AUTO_WAKE_CAP; count += 1) budget.consumeAutoWake('p9', false);
    expect(budget.pauseReasonOf('p9')).toBe('wake_cap');
    expect(budget.snapshot().find((entry) => entry.sessionId === 'p9')?.state.pausedReason).toBe('wake_cap');
  });
});
