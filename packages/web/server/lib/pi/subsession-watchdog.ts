import { cleanReportText } from './subsession-report.js';

export const WATCHDOG_SCAN_MS = 60_000;
export const STALL_THRESHOLD_MS = 15 * 60_000;
export const LONG_RUNNING_INTERVAL_MS = 30 * 60_000;
export const WATCHDOG_ACTIVE_TOOLS_MAX = 5;
export const WATCHDOG_RUNNING_MAX = 5;

export interface WatchdogActiveTool {
  name: string;
  preview: string;
  startedAt: number;
}

export interface WatchdogChildSnapshot {
  childId: string;
  childName?: string | undefined;
  streaming: boolean;
  waitingOnUser: boolean;
  turnStartedAt: number | null;
  lastActivityAt: number;
  activeTools: WatchdogActiveTool[];
  toolCallCount?: number | undefined;
  runningWork: string[];
}

export type WatchdogNoticeKind = 'stalled' | 'long_running';

export interface SubsessionWatchdogDependencies {
  listChildren: () => Promise<WatchdogChildSnapshot[]>;
  enqueueNotice: (childId: string, kind: WatchdogNoticeKind, body: string) => Promise<void>;
  now?: (() => number) | undefined;
  scanMs?: number | undefined;
  stallMs?: number | undefined;
  longRunningMs?: number | undefined;
}

export interface SubsessionWatchdog {
  scanOnce: () => Promise<void>;
  start: () => void;
  stop: () => void;
  onChildActivity: (childId: string) => void;
  onChildRemoved: (childId: string) => void;
}

interface ChildWatchState {
  lastActivityAt: number;
  activityResetAt: number | null;
  lastStallAlertAt: number | null;
  lastLongRunningAlertAt: number | null;
}

const durationOf = (ms: number): string => {
  const totalMinutes = Math.max(0, Math.round(ms / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  return `${hours}h ${minutes}m`;
};

export function formatWatchdogBody(kind: WatchdogNoticeKind, snapshot: WatchdogChildSnapshot, now: number): string {
  const lines: string[] = [];
  if (kind === 'stalled') {
    const silentFor = Math.max(0, now - snapshot.lastActivityAt);
    lines.push(`This subsession has produced no new events for ${durationOf(silentFor)}.`);
    if (snapshot.turnStartedAt !== null) {
      lines.push(`Its current turn has been running for ${durationOf(now - snapshot.turnStartedAt)}.`);
    }
  } else {
    if (snapshot.turnStartedAt === null) return '';
    lines.push(`This subsession is still producing events in a turn that has run for ${durationOf(now - snapshot.turnStartedAt)}.`);
  }
  if (snapshot.childName !== undefined && snapshot.childName !== '') {
    lines.push(`Subsession: ${cleanReportText(snapshot.childName)}.`);
  }
  if (snapshot.activeTools.length > 0) {
    const shown = snapshot.activeTools.slice(0, WATCHDOG_ACTIVE_TOOLS_MAX);
    const more = snapshot.activeTools.length - shown.length;
    lines.push(`Active tools: ${shown.map((tool) => `${tool.name} "${cleanReportText(tool.preview)}" (${durationOf(Math.max(0, now - tool.startedAt))} so far)`).join(', ')}${more > 0 ? `, +${more} more` : ''}.`);
  } else {
    lines.push('Active tools: none.');
  }
  if (snapshot.toolCallCount !== undefined && snapshot.toolCallCount > snapshot.activeTools.length) {
    lines.push(`Tool calls this turn so far: ${snapshot.toolCallCount}.`);
  }
  if (snapshot.runningWork.length > 0) {
    const shown = snapshot.runningWork.slice(0, WATCHDOG_RUNNING_MAX);
    const more = snapshot.runningWork.length - shown.length;
    lines.push(`Background work: ${shown.join(', ')}${more > 0 ? `, +${more} more` : ''}.`);
  } else {
    lines.push('Background work: none.');
  }
  return lines.join('\n');
}

export function createSubsessionWatchdog(dependencies: SubsessionWatchdogDependencies): SubsessionWatchdog {
  const now = dependencies.now ?? (() => Date.now());
  const scanMs = dependencies.scanMs ?? WATCHDOG_SCAN_MS;
  const stallMs = dependencies.stallMs ?? STALL_THRESHOLD_MS;
  const longRunningMs = dependencies.longRunningMs ?? LONG_RUNNING_INTERVAL_MS;
  const states = new Map<string, ChildWatchState>();
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  const stateOf = (childId: string): ChildWatchState => {
    const existing = states.get(childId);
    if (existing) return existing;
    const created: ChildWatchState = { lastActivityAt: Number.NEGATIVE_INFINITY, activityResetAt: null, lastStallAlertAt: null, lastLongRunningAlertAt: null };
    states.set(childId, created);
    return created;
  };

  const scanOnce = async (): Promise<void> => {
    if (stopped) return;
    const stamp = now();
    let children: WatchdogChildSnapshot[];
    try {
      children = await dependencies.listChildren();
    } catch {
      return;
    }
    for (const snapshot of children) {
      const state = stateOf(snapshot.childId);
      if (state.lastActivityAt !== snapshot.lastActivityAt) {
        state.lastActivityAt = snapshot.lastActivityAt;
        state.lastStallAlertAt = null;
      }
      if (!snapshot.streaming || snapshot.waitingOnUser) continue;
      const stalled = stamp - snapshot.lastActivityAt >= stallMs
        && (state.activityResetAt === null || stamp - state.activityResetAt >= stallMs);
      const longRunning = snapshot.turnStartedAt !== null && stamp - snapshot.turnStartedAt >= longRunningMs;
      if (stalled) {
        const repeatable = state.lastStallAlertAt === null || stamp - state.lastStallAlertAt >= stallMs;
        if (repeatable) {
          state.lastStallAlertAt = stamp;
          await dependencies.enqueueNotice(snapshot.childId, 'stalled', formatWatchdogBody('stalled', snapshot, stamp));
          continue;
        }
      }
      if (longRunning) {
        const repeatable = state.lastLongRunningAlertAt === null || stamp - state.lastLongRunningAlertAt >= longRunningMs;
        if (repeatable) {
          state.lastLongRunningAlertAt = stamp;
          await dependencies.enqueueNotice(snapshot.childId, 'long_running', formatWatchdogBody('long_running', snapshot, stamp));
        }
      }
    }
    for (const childId of [...states.keys()]) {
      if (!children.some((snapshot) => snapshot.childId === childId)) states.delete(childId);
    }
  };

  return {
    scanOnce,
    start: () => {
      if (timer || stopped) return;
      const schedule = (): void => {
        if (stopped) return;
        timer = setTimeout(() => {
          void scanOnce().finally(schedule);
        }, scanMs);
        timer.unref?.();
      };
      schedule();
    },
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = undefined;
      states.clear();
    },
    onChildActivity: (childId) => {
      const state = states.get(childId);
      if (state) {
        state.lastStallAlertAt = null;
        state.activityResetAt = now();
      }
    },
    onChildRemoved: (childId) => {
      states.delete(childId);
    },
  };
}
