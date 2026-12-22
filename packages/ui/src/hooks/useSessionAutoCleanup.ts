import React from 'react';
import type { Session } from '@/lib/pi/model';
import { ensureGlobalSessionsLoaded, useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useGlobalSessionStatusStore } from '@/sync/global-session-status';
import {
  buildSessionRetentionCandidates,
  inWorkKeepsSessions,
  isSessionKeptByUser,
  readSessionRetentionUsage,
  RETENTION_INTERVAL_MS,
  sessionRetentionCutoffTime,
  RETENTION_KEEP_RECENT,
  runSessionRetentionCleanup,
  useSessionRetentionRunStore,
} from '@/sync/session-retention';
import { useUIStore } from '@/stores/useUIStore';
import { useSessionPinnedStore } from '@/stores/useSessionPinnedStore';

const EMPTY_SESSIONS: Session[] = [];
type CleanupOptions = { autoRun?: boolean; enabled?: boolean };

const isDue = (lastRunAt: number | null | undefined): boolean => !lastRunAt || Date.now() - lastRunAt >= RETENTION_INTERVAL_MS;

const isVisible = (): boolean => typeof document === 'undefined' || document.visibilityState !== 'hidden';

export const useSessionAutoCleanup = ({ autoRun = true, enabled = true }: CleanupOptions = {}) => {
  const currentSessionId = useSessionUIStore((state) => state.currentSessionId);
  const isLoading = useSessionUIStore((state) => state.isLoading);
  const autoDeleteEnabled = useUIStore((state) => state.autoDeleteEnabled);
  const autoDeleteAfterDays = useUIStore((state) => state.autoDeleteAfterDays);
  const autoDeleteLastRunAt = useUIStore((state) => state.autoDeleteLastRunAt);
  const needsGlobalSessions = enabled && (!autoRun || autoDeleteEnabled);
  const activeSessions = useGlobalSessionsStore((state) => needsGlobalSessions ? state.activeSessions : EMPTY_SESSIONS);
  const archivedSessions = useGlobalSessionsStore((state) => needsGlobalSessions ? state.archivedSessions : EMPTY_SESSIONS);
  const status = useGlobalSessionsStore((state) => state.status);
  const activeSessionIds = useGlobalSessionStatusStore((state) => state.activeSessionIds);
  const isRunning = useSessionRetentionRunStore((state) => state.isRunning);
  const pinnedIds = useSessionPinnedStore((state) => state.ids);
  const workKeeps = useUIStore(inWorkKeepsSessions);
  const startedRef = React.useRef(false);
  const backoffRef = React.useRef({ failedAt: 0 });
  const attemptBackedOff = () => backoffRef.current.failedAt > 0 && Date.now() - backoffRef.current.failedAt < RETENTION_INTERVAL_MS;

  React.useEffect(() => {
    if (!needsGlobalSessions) return;
    if (!isDue(autoDeleteLastRunAt)) return;
    void ensureGlobalSessionsLoaded();
  }, [needsGlobalSessions, autoDeleteLastRunAt]);

  const runIfDue = React.useCallback((startup: boolean) => {
    if (!enabled || !autoRun) return;
    const settings = useUIStore.getState();
    if (!settings.autoDeleteEnabled || settings.autoDeleteAfterDays < 1) return;
    if (startup && startedRef.current) return;
    if (useSessionUIStore.getState().isLoading) return;
    if (useGlobalSessionsStore.getState().status !== 'ready') return;
    if (useSessionRetentionRunStore.getState().isRunning) return;
    if (!isVisible()) return;
    if (!isDue(settings.autoDeleteLastRunAt) || attemptBackedOff()) return;
    startedRef.current = true;
    const backoff = backoffRef.current;
    void runSessionRetentionCleanup().catch((error) => {
      backoff.failedAt = Date.now();
      startedRef.current = false;
      console.error('[SessionRetention] Cleanup failed', error);
    });
  }, [autoRun, enabled]);

  React.useEffect(() => {
    if (!autoDeleteEnabled) backoffRef.current = { failedAt: 0 };
  }, [autoDeleteEnabled]);

  React.useEffect(() => {
    if (!needsGlobalSessions || status !== 'ready' || isLoading || isRunning) return;
    runIfDue(true);
  }, [isLoading, isRunning, needsGlobalSessions, runIfDue, status]);

  React.useEffect(() => {
    if (!enabled || !autoRun) return;
    const onInteraction = () => runIfDue(false);
    window.addEventListener('keydown', onInteraction, true);
    window.addEventListener('pointerdown', onInteraction, true);
    window.addEventListener('wheel', onInteraction, { capture: true, passive: true });
    return () => {
      window.removeEventListener('keydown', onInteraction, true);
      window.removeEventListener('pointerdown', onInteraction, true);
      window.removeEventListener('wheel', onInteraction, true);
    };
  }, [autoRun, enabled, runIfDue]);

  const cutoffTime = React.useMemo(
    () => sessionRetentionCutoffTime({ usage: readSessionRetentionUsage(), cutoffDays: autoDeleteAfterDays }),
    [autoDeleteAfterDays],
  );
  const candidates = React.useMemo(() => buildSessionRetentionCandidates({
    sessions: [...activeSessions, ...archivedSessions],
    currentSessionId,
    cutoffDays: autoDeleteAfterDays,
    activeSessionIds,
    isKept: (session) => isSessionKeptByUser(session, pinnedIds, workKeeps),
    cutoffTime,
  }), [activeSessions, currentSessionId, autoDeleteAfterDays, activeSessionIds, pinnedIds, workKeeps, cutoffTime]);

  return {
    candidates,
    isRunning,
    status,
    runCleanup: runSessionRetentionCleanup,
    keepRecentCount: RETENTION_KEEP_RECENT,
  };
};
