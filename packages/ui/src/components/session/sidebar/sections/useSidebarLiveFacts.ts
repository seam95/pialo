import React from 'react';
import { useBackgroundShellsStore } from '@/sync/background-shells';
import { useBackgroundSubagentsStore } from '@/sync/background-subagents';
import { useBackgroundImagesStore } from '@/sync/background-images';
import { useGlobalBlockingRequestsStore } from '@/sync/global-blocking-requests';
import { collectOpenTurnSessionIds, useGlobalSessionStatusStore } from '@/sync/global-session-status';
import { isSessionUnread } from '@/sync/session-unread';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { EMPTY_SIDEBAR_LIVE_FACTS, type SidebarLiveFacts } from './workFacts';

const EMPTY_IDS: ReadonlySet<string> = new Set();
type BlockingMap = ReturnType<typeof useGlobalBlockingRequestsStore.getState>['bySession'];
const EMPTY_BLOCKING: BlockingMap = new Map();

const selectTurnOutcomeKey = (state: ReturnType<typeof useGlobalSessionsStore.getState>): string => {
  const unread: string[] = [];
  const failed: string[] = [];
  for (const session of state.entityById.values()) {
    if (session.parentID || session.time.archived !== undefined) continue;
    if (isSessionUnread(session)) unread.push(session.id);
    if (session.outcome === 'failed') failed.push(session.id);
  }
  return `${unread.sort().join(',')}|${failed.sort().join(',')}`;
};

export const useSidebarLiveFacts = (enabled: boolean): SidebarLiveFacts => {
  const activeIds = useGlobalSessionStatusStore((state) => (enabled ? state.activeSessionIds : EMPTY_IDS));
  const subagentIds = useBackgroundSubagentsStore((state) => (enabled ? state.sessionIds : EMPTY_IDS));
  const shellIds = useBackgroundShellsStore((state) => (enabled ? state.sessionIds : EMPTY_IDS));
  const imageIds = useBackgroundImagesStore((state) => (enabled ? state.sessionIds : EMPTY_IDS));
  const blocking = useGlobalBlockingRequestsStore((state) => (enabled ? state.bySession : EMPTY_BLOCKING));
  const outcomeKey = useGlobalSessionsStore(React.useCallback((state) => (enabled ? selectTurnOutcomeKey(state) : ''), [enabled]));
  return React.useMemo(() => {
    if (!enabled) return EMPTY_SIDEBAR_LIVE_FACTS;
    const [unread = '', failed = ''] = outcomeKey.split('|');
    const openTurnIds = collectOpenTurnSessionIds(activeIds, [subagentIds, shellIds, imageIds]);
    return {
      activeIds: openTurnIds,
      blockingIds: new Set([...blocking].flatMap(([sessionId, pending]) => (
        pending.permissions.length > 0 || pending.forms.length > 0 || pending.questions.length > 0 ? [sessionId] : []
      ))),
      unreadIds: new Set(unread ? unread.split(',').filter((sessionId) => !openTurnIds.has(sessionId)) : []),
      failedIds: new Set(failed ? failed.split(',') : []),
    };
  }, [activeIds, blocking, enabled, imageIds, outcomeKey, shellIds, subagentIds]);
};

const localHourStart = (): number => {
  const date = new Date();
  date.setMinutes(0, 0, 0);
  return date.getTime();
};

export const useSidebarSectionsNow = (active: boolean): number => {
  const [hourStart, setHourStart] = React.useState(localHourStart);
  React.useEffect(() => {
    if (!active) return;
    const check = (): void => {
      const next = localHourStart();
      setHourStart((current) => (current === next ? current : next));
    };
    check();
    const timer = window.setInterval(check, 60_000);
    return () => window.clearInterval(timer);
  }, [active]);
  return hourStart;
};
