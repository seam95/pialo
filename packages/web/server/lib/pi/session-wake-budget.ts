import type { AgentSettlement, SubsessionWakePauseReason } from '@pialo/contracts';

import { isNumber } from '../shared/object-guards.js';

export const DEFAULT_PARENT_AUTO_WAKE_CAP = 30;
export const LEAD_AUTO_WAKE_CAP = 50;

export interface PersistedWakeState {
  consecutiveAutoWakes: number;
  pausedReason: SubsessionWakePauseReason | null;
  updatedAt: number;
}

export interface SessionWakeBudgetOptions {
  defaultCap?: number | undefined;
  leadCap?: number | undefined;
  now?: (() => number) | undefined;
  onStateChanged?: ((sessionId: string) => void) | undefined;
}

export interface PersistedWakeStateEntry {
  sessionId: string;
  state: PersistedWakeState;
}

export interface SessionWakeBudget {
  canAutoWake: (sessionId: string, isLead: boolean) => { ok: true } | { ok: false; reason: SubsessionWakePauseReason };
  consumeAutoWake: (sessionId: string, isLead: boolean) => void;
  noteUserMessage: (sessionId: string) => void;
  noteTurnEnded: (sessionId: string, settlement: AgentSettlement | null) => void;
  resumeWake: (sessionId: string) => void;
  pauseReasonOf: (sessionId: string) => SubsessionWakePauseReason | null;
  forget: (sessionId: string) => void;
  snapshot: () => PersistedWakeStateEntry[];
  hydrate: (states: readonly PersistedWakeStateEntry[]) => void;
}

interface WakeState {
  consecutiveAutoWakes: number;
  pausedReason: SubsessionWakePauseReason | null;
}

export function createSessionWakeBudget(options: SessionWakeBudgetOptions = {}): SessionWakeBudget {
  const now = options.now ?? (() => Date.now());
  const defaultCap = options.defaultCap ?? DEFAULT_PARENT_AUTO_WAKE_CAP;
  const leadCap = options.leadCap ?? LEAD_AUTO_WAKE_CAP;
  const states = new Map<string, WakeState>();

  const notify = (sessionId: string): void => {
    options.onStateChanged?.(sessionId);
  };

  const stateOf = (sessionId: string): WakeState => {
    const existing = states.get(sessionId);
    if (existing) return existing;
    const created: WakeState = { consecutiveAutoWakes: 0, pausedReason: null };
    states.set(sessionId, created);
    return created;
  };

  const canAutoWake = (sessionId: string, isLead: boolean): { ok: true } | { ok: false; reason: SubsessionWakePauseReason } => {
    const state = states.get(sessionId);
    if (state?.pausedReason) return { ok: false, reason: state.pausedReason };
    const cap = isLead ? leadCap : defaultCap;
    if ((state?.consecutiveAutoWakes ?? 0) >= cap) return { ok: false, reason: 'wake_cap' };
    return { ok: true };
  };

  const consumeAutoWake = (sessionId: string, isLead: boolean): void => {
    const state = stateOf(sessionId);
    state.consecutiveAutoWakes += 1;
    const cap = isLead ? leadCap : defaultCap;
    if (state.consecutiveAutoWakes >= cap && state.pausedReason === null) {
      state.pausedReason = 'wake_cap';
      notify(sessionId);
    }
  };

  const noteUserMessage = (sessionId: string): void => {
    const state = states.get(sessionId);
    if (!state) return;
    const wasPaused = state.pausedReason !== null;
    state.consecutiveAutoWakes = 0;
    state.pausedReason = null;
    if (wasPaused) notify(sessionId);
  };

  const noteTurnEnded = (sessionId: string, settlement: AgentSettlement | null): void => {
    const stopReason = settlement?.stopReason;
    if (stopReason !== 'aborted' && stopReason !== 'error' && stopReason !== 'length') return;
    const state = stateOf(sessionId);
    const wasPaused = state.pausedReason !== null;
    state.pausedReason = stopReason === 'aborted' ? 'stopped' : 'error';
    if (!wasPaused) notify(sessionId);
  };

  const resumeWake = (sessionId: string): void => {
    const state = states.get(sessionId);
    if (!state) return;
    state.consecutiveAutoWakes = 0;
    state.pausedReason = null;
    notify(sessionId);
  };

  const pauseReasonOf = (sessionId: string): SubsessionWakePauseReason | null => (
    states.get(sessionId)?.pausedReason ?? null
  );

  const forget = (sessionId: string): void => {
    states.delete(sessionId);
  };

  const snapshot = (): PersistedWakeStateEntry[] => {
    const stamp = now();
    return [...states.entries()].map(([sessionId, state]) => ({
      sessionId,
      state: { consecutiveAutoWakes: state.consecutiveAutoWakes, pausedReason: state.pausedReason, updatedAt: stamp },
    }));
  };

  const hydrate = (persisted: readonly PersistedWakeStateEntry[]): void => {
    for (const { sessionId, state } of persisted) {
      if (!isNumber(state?.consecutiveAutoWakes) || state.consecutiveAutoWakes < 0) continue;
      states.set(sessionId, {
        consecutiveAutoWakes: Math.trunc(state.consecutiveAutoWakes),
        pausedReason: state.pausedReason,
      });
    }
  };

  return { canAutoWake, consumeAutoWake, noteUserMessage, noteTurnEnded, resumeWake, pauseReasonOf, forget, snapshot, hydrate };
}
