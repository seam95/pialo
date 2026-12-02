import { create } from 'zustand';
import type { Session } from "@/lib/pi/model"
import { getRuntimeKey, subscribeRuntimeEndpointWillChange } from '@/lib/runtime-switch';
import { getBtwSessionID } from '@/lib/sessionBtwMetadata';
import { isSessionInWork } from '@/lib/sessionWorkMetadata';
import { useSessionPinnedStore } from '@/stores/useSessionPinnedStore';
import { isSessionPinned, isSessionPinnedInMetadata } from '@/lib/sessionPins';
import { resolveGlobalSessionDirectory, useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useUIStore } from '@/stores/useUIStore';
import { useSessionUIStore } from './session-ui-store';
import { useGlobalSessionStatusStore } from './global-session-status';
import { archiveSession } from './session-actions';

const DAY_MS = 86_400_000;
export const RETENTION_KEEP_RECENT = 5;
export const RETENTION_INTERVAL_MS = DAY_MS;
export const SESSION_RETENTION_USAGE_KEY = 'pialo.sessionRetentionUsage.v1';

export type SessionRetentionAbsence = { start: number; end: number };
export type SessionRetentionUsage = { runs: number[]; absences: SessionRetentionAbsence[] };

const MAX_RUNS = 400;

const EMPTY_USAGE: SessionRetentionUsage = { runs: [], absences: [] };

const isTimestamp = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const isAbsence = (value: unknown): value is SessionRetentionAbsence => {
  if (!value || typeof value !== 'object') return false;
  const range = value as SessionRetentionAbsence;
  return isTimestamp(range.start) && isTimestamp(range.end) && range.end >= range.start;
};

const readStoredUsage = (): SessionRetentionUsage => {
  if (typeof localStorage === 'undefined') return EMPTY_USAGE;
  try {
    const raw = localStorage.getItem(SESSION_RETENTION_USAGE_KEY);
    if (!raw) return EMPTY_USAGE;
    const parsed = JSON.parse(raw) as Partial<SessionRetentionUsage>;
    return {
      runs: Array.isArray(parsed.runs) ? parsed.runs.filter(isTimestamp).sort((a, b) => a - b) : [],
      absences: Array.isArray(parsed.absences) ? parsed.absences.filter(isAbsence) : [],
    };
  } catch {
    return EMPTY_USAGE;
  }
};

const mergeAbsences = (ranges: readonly SessionRetentionAbsence[]): SessionRetentionAbsence[] => {
  const merged: SessionRetentionAbsence[] = [];
  for (const range of [...ranges].sort((a, b) => a.start - b.start)) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else merged.push({ start: range.start, end: range.end });
  }
  return merged;
};

const mergeUsage = (left: SessionRetentionUsage, right: SessionRetentionUsage): SessionRetentionUsage => ({
  runs: [...new Set([...left.runs, ...right.runs])].sort((a, b) => a - b).slice(-MAX_RUNS),
  absences: mergeAbsences([...left.absences, ...right.absences]),
});

export function readSessionRetentionUsage(): SessionRetentionUsage {
  return readStoredUsage();
}

export function sessionRetentionCutoffTime({ usage, cutoffDays, now = Date.now() }: {
  usage: SessionRetentionUsage;
  cutoffDays: number;
  now?: number;
}): number {
  const index = usage.runs.length - 1 - cutoffDays;
  if (index >= 0) return usage.runs[index];
  const absentMs = usage.absences.reduce((total, range) => total + Math.max(0, range.end - range.start), 0);
  return now - cutoffDays * DAY_MS - absentMs;
}

export function recordSessionRetentionUse(now: number = Date.now(), cutoffDays = 0): SessionRetentionUsage {
  const stored = readStoredUsage();
  const lastRun = stored.runs[stored.runs.length - 1];
  const added: SessionRetentionUsage = {
    runs: [now],
    absences: lastRun !== undefined && now - lastRun > DAY_MS ? [{ start: lastRun + DAY_MS, end: now }] : [],
  };
  const merged = mergeUsage(stored, added);
  const cutoff = sessionRetentionCutoffTime({ usage: merged, cutoffDays, now });
  const trimmed: SessionRetentionUsage = {
    runs: merged.runs.slice(-(Math.max(cutoffDays, 1) + 1)),
    absences: merged.absences.filter((range) => range.end > cutoff),
  };
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(SESSION_RETENTION_USAGE_KEY, JSON.stringify(trimmed));
    } catch {
      return merged;
    }
  }
  return trimmed;
}

const isArchived = (session: Session): boolean => Boolean(session.time?.archived);

const isOlderThanCutoff = (session: Session, cutoff: number): boolean => {
  const timestamp = session.time?.updated ?? session.time?.created ?? 0;
  return Number.isFinite(timestamp) && timestamp > 0 && timestamp < cutoff;
};

export const inWorkKeepsSessions = (): boolean => false;

export const isSessionKeptByUser = (
  session: Session,
  pinnedIds: Set<string> = useSessionPinnedStore.getState().ids,
  workKeeps: boolean = false,
): boolean => (
  (workKeeps && !isArchived(session) && isSessionInWork(session))
  || isSessionPinnedInMetadata(session) || isSessionPinned(pinnedIds, session.directory, session.id)
);

type CandidateOptions = {
  sessions: readonly Session[];
  currentSessionId: string | null;
  cutoffDays: number;
  activeSessionIds: ReadonlySet<string>;
  isKept?: (session: Session) => boolean;
  now?: number;
  cutoffTime?: number;
};

export function buildSessionRetentionCandidates({
  sessions, currentSessionId, cutoffDays, activeSessionIds, isKept, now = Date.now(), cutoffTime,
}: CandidateOptions): string[] {
  if (!Number.isFinite(cutoffDays) || cutoffDays < 1) return [];
  const cutoff = cutoffTime ?? now - cutoffDays * DAY_MS;
  const sorted = sessions.filter((session) => !isArchived(session))
    .sort((a, b) => (b.time?.updated ?? b.time?.created ?? 0) - (a.time?.updated ?? a.time?.created ?? 0));
  const protectedIds = new Set(sorted.slice(0, RETENTION_KEEP_RECENT).map((session) => session.id));
  for (const session of sessions) {
    if (isArchived(session) || getBtwSessionID(session) || session.id === currentSessionId
      || activeSessionIds.has(session.id) || isKept?.(session) || !isOlderThanCutoff(session, cutoff)) {
      protectedIds.add(session.id);
    }
  }
  return sorted.filter((session) => !protectedIds.has(session.id)).map((session) => session.id);
}

type SessionRetentionResult = {
  completedIds: string[];
  failedIds: string[];
  skippedReason?: 'disabled' | 'loading' | 'cooldown' | 'no-candidates' | 'running' | 'runtime-changed';
};

export const useSessionRetentionRunStore = create(() => ({ isRunning: false }));

export async function runSessionRetentionCleanup({ force = false } = {}): Promise<SessionRetentionResult> {
  const settings = useUIStore.getState();
  const result: SessionRetentionResult = { completedIds: [], failedIds: [] };
  if (useSessionRetentionRunStore.getState().isRunning) return { ...result, skippedReason: 'running' };
  if (!Number.isFinite(settings.autoDeleteAfterDays) || settings.autoDeleteAfterDays < 1
    || (!force && !settings.autoDeleteEnabled)) return { ...result, skippedReason: 'disabled' };
  if (!force && useSessionUIStore.getState().isLoading) return { ...result, skippedReason: 'loading' };
  const now = Date.now();
  if (!force && settings.autoDeleteLastRunAt && now - settings.autoDeleteLastRunAt < RETENTION_INTERVAL_MS) {
    return { ...result, skippedReason: 'cooldown' };
  }

  const runtimeKey = getRuntimeKey();
  let runtimeChanged = false;
  const unsubscribe = subscribeRuntimeEndpointWillChange(() => { runtimeChanged = true; });
  const isCurrentRuntime = () => !runtimeChanged && getRuntimeKey() === runtimeKey;
  useSessionRetentionRunStore.setState({ isRunning: true });
  try {
    await useGlobalSessionsStore.getState().loadSessions();
    if (!isCurrentRuntime()) return { ...result, skippedReason: 'runtime-changed' };
    if (useGlobalSessionsStore.getState().status !== 'ready') {
      throw new Error('Session retention requires a complete session list');
    }
    const usage = (() => {
      if (!force) {
        return recordSessionRetentionUse(now, settings.autoDeleteAfterDays);
      }
      const stored = readSessionRetentionUsage();
      const lastRun = stored.runs[stored.runs.length - 1];
      return lastRun !== undefined && now - lastRun > DAY_MS
        ? mergeUsage(stored, { runs: [], absences: [{ start: lastRun + DAY_MS, end: now }] })
        : stored;
    })();
    const cutoffTime = sessionRetentionCutoffTime({ usage, cutoffDays: settings.autoDeleteAfterDays, now });
    const candidateIds = buildSessionRetentionCandidates({
      sessions: [...useGlobalSessionsStore.getState().entityById.values()],
      currentSessionId: useSessionUIStore.getState().currentSessionId,
      cutoffDays: settings.autoDeleteAfterDays,
      activeSessionIds: useGlobalSessionStatusStore.getState().activeSessionIds,
      isKept: isSessionKeptByUser,
      now,
      cutoffTime,
    });
    if (candidateIds.length === 0) return { ...result, skippedReason: 'no-candidates' };

    const failedIds = new Set<string>();
    for (const [index, id] of candidateIds.entries()) {
      if (!isCurrentRuntime()) {
        result.failedIds.push(...candidateIds.slice(index));
        break;
      }
      const session = useGlobalSessionsStore.getState().entityById.get(id);
      if (!session) continue;
      if (isArchived(session) || getBtwSessionID(session) || session.id === useSessionUIStore.getState().currentSessionId
        || useGlobalSessionStatusStore.getState().activeSessionIds.has(id) || isSessionKeptByUser(session)
        || !isOlderThanCutoff(session, cutoffTime)) continue;
      if (!resolveGlobalSessionDirectory(session)) {
        failedIds.add(id);
        result.failedIds.push(id);
        continue;
      }
      if (await archiveSession(id, runtimeKey)) result.completedIds.push(id);
      else {
        failedIds.add(id);
        result.failedIds.push(id);
      }
    }
    return result;
  } finally {
    if (isCurrentRuntime()) settings.setAutoDeleteLastRunAt(Date.now());
    unsubscribe();
    useSessionRetentionRunStore.setState({ isRunning: false });
  }
}
