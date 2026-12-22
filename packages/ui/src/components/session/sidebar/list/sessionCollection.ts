import React from 'react';
import type { Session } from '@/lib/pi/model';
import { useLiveSessionsExcluding } from '@/sync/sync-context';
import {
  EMPTY_SESSION_ORDER_RANKS,
  orderSessionsByLifecycleScopes,
  useSessionOrderingStore,
} from '@/sync/session-ordering';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useSessionPinnedStore } from '@/stores/useSessionPinnedStore';
import { resolveGlobalSessionDirectory } from '@/stores/useGlobalSessionsStore';
import { normalizePath } from '../utils';
import { isChatDirectoryPath } from '@/lib/chatDirectories';
import { isBtwSession } from '@/lib/sessionBtwMetadata';
import { resolveSessionNestingParentId } from '@/lib/sessionWorkLineage';
import type { GlobalSessionStructure } from '@/stores/globalSessionStructure';
import { countSyncPerformance } from '@/sync/performance-diagnostics';
import type { SessionNode } from '../types';
import { sidebarStructureKey } from './sidebarStructureKey';
import { useSidebarReadsActivityTime } from './useSidebarReadsActivityTime';

type ProjectSidebarActiveSessionsArgs = {
  globalActiveSessions: Session[];
  liveSessions: Session[];
  knownDirectories: Set<string>;
};

type SidebarSessionPartitions = {
  projectSessions: Session[];
  chatSessions: Session[];
};

const nestingParentResolver = (sessionById: ReadonlyMap<string, Session>) => (
  (session: Session): string | null => resolveSessionNestingParentId(session, (id) => sessionById.get(id))
);

export const partitionSidebarSessions = (
  sessions: readonly Session[],
): SidebarSessionPartitions => {
  const projectSessions: Session[] = [];
  const chatSessions: Session[] = [];
  for (const session of sessions) {
    if (isBtwSession(session)) continue;
    if (isChatDirectoryPath(session.directory)) {
      chatSessions.push(session);
      continue;
    }
    projectSessions.push(session);
  }
  return { projectSessions, chatSessions };
};


const createKnownActiveSessionDirectoryChecker = (
  knownDirectories: ReadonlySet<string>,
): ((session: Session) => boolean) => {
  if (knownDirectories.size === 0) return () => false;
  const prefixes = Array.from(knownDirectories, (root) => (root.endsWith('/') ? root : `${root}/`));
  const cache = new Map<string, boolean>();
  return (session: Session): boolean => {
    const rawDirectory = resolveGlobalSessionDirectory(session);
    if (!rawDirectory) return false;
    const cached = cache.get(rawDirectory);
    if (cached !== undefined) return cached;
    const directory = normalizePath(rawDirectory);
    const matches = directory !== null
      && (knownDirectories.has(directory) || prefixes.some((prefix) => directory.startsWith(prefix)));
    cache.set(rawDirectory, matches);
    return matches;
  };
};

const keepKnownSessionsWithDescendants = (
  sessions: readonly Session[],
  isKnown: (session: Session) => boolean,
  anchors: readonly Session[],
): Session[] => {
  const sessionById = new Map([...anchors, ...sessions].map((session) => [session.id, session]));
  const nestingParentOf = nestingParentResolver(sessionById);
  const kept = new Map<string, boolean>(anchors.map((anchor) => [anchor.id, true]));
  const keeps = (session: Session): boolean => {
    const cached = kept.get(session.id);
    if (cached !== undefined) return cached;
    kept.set(session.id, false);
    const parent = isKnown(session) ? null : sessionById.get(nestingParentOf(session) ?? '');
    const result = parent === null || Boolean(parent && keeps(parent));
    kept.set(session.id, result);
    return result;
  };
  return sessions.filter(keeps);
};

export const projectSidebarActiveSessions = ({
  globalActiveSessions,
  liveSessions,
  knownDirectories,
}: ProjectSidebarActiveSessionsArgs): Session[] => {
  const sessions = [...globalActiveSessions];
  const knownIds = new Set(globalActiveSessions.map((session) => session.id));

  for (const session of liveSessions) {
    if (knownIds.has(session.id)) continue;
    sessions.push(session);
  }

  const partition = partitionSidebarSessions(sessions);
  const isKnownDirectory = createKnownActiveSessionDirectoryChecker(knownDirectories);
  return keepKnownSessionsWithDescendants(
    partition.projectSessions,
    isKnownDirectory,
    partition.chatSessions,
  );
};

export const projectSidebarCollection = (args: ProjectSidebarActiveSessionsArgs): Session[] => {
  return projectSidebarActiveSessions(args);
};

const mergeSidebarSessionSources = (
  globalActiveSessions: readonly Session[],
  liveSessions: readonly Session[],
): Session[] => {
  const sessions = [...globalActiveSessions];
  const knownIds = new Set(globalActiveSessions.map((session) => session.id));
  for (const session of liveSessions) {
    if (knownIds.has(session.id)) continue;
    knownIds.add(session.id);
    sessions.push(session);
  }
  return sessions;
};

export const getDescendantIds = (
  childrenMap: ReadonlyMap<string, readonly Session[]>,
  sessionId: string,
): string[] => {
  const descendants: string[] = [];
  const visited = new Set<string>([sessionId]);
  const visit = (parentId: string): void => {
    for (const child of childrenMap.get(parentId) ?? []) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      descendants.push(child.id);
      visit(child.id);
    }
  };
  visit(sessionId);
  return descendants;
};

export const buildActiveSessionNode = (
  childrenMap: ReadonlyMap<string, readonly Session[]>,
  session: Session,
): SessionNode => {
  const visited = new Set<string>([session.id]);
  const build = (current: Session): SessionNode => ({
    session: current,
    children: (childrenMap.get(current.id) ?? []).flatMap((child) => {
      if (child.time?.archived || visited.has(child.id)) return [];
      visited.add(child.id);
      return [build(child)];
    }),
    worktree: null,
  });
  return build(session);
};

type SidebarSessionProjectionArgs = ProjectSidebarActiveSessionsArgs & {
  pinnedSessionIds: Set<string>;
  sessionOrderRanks: ReadonlyMap<string, number>;
};

type SidebarSessionStructureArgs = Omit<ProjectSidebarActiveSessionsArgs, 'globalActiveSessions'> & {
  globalActiveSessions?: readonly Session[];
  globalStructure?: GlobalSessionStructure;
};

const buildSidebarSessionStructure = ({
  globalActiveSessions,
  liveSessions,
  knownDirectories,
  globalStructure,
}: SidebarSessionStructureArgs) => {
  countSyncPerformance('sidebarStructureBuilds');
  const indexedGlobalSessions = globalActiveSessions ?? [];
  const visibleSessions = mergeSidebarSessionSources(indexedGlobalSessions, liveSessions);
  const partition = partitionSidebarSessions(visibleSessions);
  const isKnownDirectory = createKnownActiveSessionDirectoryChecker(knownDirectories);
  const projectSessions = keepKnownSessionsWithDescendants(
    partition.projectSessions,
    isKnownDirectory,
    partition.chatSessions,
  );
  const sessions = [...projectSessions, ...partition.chatSessions];
  const sessionById = new Map(sessions.map((session) => [session.id, session]));
  return {
    chatSessionIds: new Set(partition.chatSessions.map((session) => session.id)),
    projectSessions,
    sessionById,
    sessions,
    hierarchy: globalStructure ? {
      rootIds: globalStructure.activeRootIds,
      childrenByParentId: globalStructure.activeChildrenByParentId,
    } : undefined,
  };
};

export const nestedSessionIdsOf = (
  childrenMap: ReadonlyMap<string, readonly Session[]>,
  activeSessionIds: ReadonlySet<string>,
): Set<string> => {
  const nested = new Set<string>();
  for (const [parentId, children] of childrenMap) {
    if (!activeSessionIds.has(parentId)) continue;
    for (const child of children) nested.add(child.id);
  }
  return nested;
};

const EMPTY_PINNED_SESSION_IDS = new Set<string>();

const orderSidebarSessionStructure = (
  structure: ReturnType<typeof buildSidebarSessionStructure>,
  pinnedSessionIds: Set<string>,
  sessionOrderRanks: ReadonlyMap<string, number>,
) => {
  const orderedSessions = orderSessionsByLifecycleScopes(
    structure.sessions,
    pinnedSessionIds,
    sessionOrderRanks,
    structure.hierarchy,
  );
  const childrenMap = new Map<string, Session[]>();
  const nestingParentOf = nestingParentResolver(structure.sessionById);
  for (const session of orderedSessions) {
    const parentID = nestingParentOf(session);
    if (!parentID) continue;
    const siblings = childrenMap.get(parentID) ?? [];
    siblings.push(session);
    childrenMap.set(parentID, siblings);
  }
  return {
    chatSessions: orderedSessions.filter((session) => structure.chatSessionIds.has(session.id)),
    childrenMap,
    orderedSessions,
  };
};

export const holdSessionOrder = (
  sessions: readonly Session[],
  heldIds: readonly string[],
): Session[] => {
  const heldRank = new Map(heldIds.map((id, index) => [id, index]));
  const slots: number[] = [];
  const held: Session[] = [];
  sessions.forEach((session, index) => {
    if (!heldRank.has(session.id)) return;
    slots.push(index);
    held.push(session);
  });
  if (held.length === 0) return [...sessions];
  held.sort((left, right) => (heldRank.get(left.id) ?? 0) - (heldRank.get(right.id) ?? 0));
  const ordered = [...sessions];
  slots.forEach((slot, index) => {
    ordered[slot] = held[index];
  });
  return ordered;
};

export const buildSidebarSessionProjection = ({
  globalActiveSessions,
  liveSessions,
  knownDirectories,
  pinnedSessionIds,
  sessionOrderRanks,
}: SidebarSessionProjectionArgs) => {
  const structure = buildSidebarSessionStructure({
    globalActiveSessions,
    liveSessions,
    knownDirectories,
  });
  const ordering = orderSidebarSessionStructure(structure, pinnedSessionIds, sessionOrderRanks);
  const projectSessionIds = new Set(structure.projectSessions.map((session) => session.id));
  return {
    ...ordering,
    projectSessions: ordering.orderedSessions.filter((session) => projectSessionIds.has(session.id)),
    sessionById: structure.sessionById,
  };
};

type UseSessionProjectCollectionArgs = {
  knownDirectories: Set<string>;
  isVisible: boolean;
};

export const useSessionProjectCollection = ({
  knownDirectories,
  isVisible,
}: UseSessionProjectCollectionArgs) => {
  const globalActiveSessions = useGlobalSessionsStore((state) => state.activeSessions);
  const globalStructure = useGlobalSessionsStore((state) => state.structure);
  const rawArchivedSessions = useGlobalSessionsStore((state) => state.archivedSessions);
  const archivedSessions = React.useMemo(() => {
    const isKnownDirectory = createKnownActiveSessionDirectoryChecker(knownDirectories);
    return rawArchivedSessions.filter((session) => (
      isChatDirectoryPath(session.directory) || isKnownDirectory(session)
    ));
  }, [knownDirectories, rawArchivedSessions]);
  const hasAuthoritativeGlobalSessions = useGlobalSessionsStore((state) => state.status === 'ready');
  const pinnedSessionIds = useSessionPinnedStore((state) => state.ids);
  const sessionOrderRanks = useSessionOrderingStore(React.useCallback(
    (state) => isVisible ? state.rankById : EMPTY_SESSION_ORDER_RANKS,
    [isVisible],
  ));
  const globalSessionIds = React.useMemo(
    () => new Set([...globalActiveSessions, ...rawArchivedSessions].map((session) => session.id)),
    [globalActiveSessions, rawArchivedSessions],
  );
  const liveGapSessions = useLiveSessionsExcluding(globalSessionIds);
  const readsActivityTime = useSidebarReadsActivityTime();
  const activeKey = React.useMemo(
    () => sidebarStructureKey(globalActiveSessions, readsActivityTime),
    [globalActiveSessions, readsActivityTime],
  );
  const liveKey = React.useMemo(
    () => sidebarStructureKey(liveGapSessions, readsActivityTime),
    [liveGapSessions, readsActivityTime],
  );
  const previousStructureRef = React.useRef<{
    activeKey: string;
    liveKey: string;
    knownDirectories: Set<string>;
    globalStructure: GlobalSessionStructure | undefined;
    structure: ReturnType<typeof buildSidebarSessionStructure>;
  } | null>(null);
  const structure = React.useMemo(() => {
    const previous = previousStructureRef.current;
    if (previous
      && previous.activeKey === activeKey
      && previous.liveKey === liveKey
      && previous.knownDirectories === knownDirectories
      && previous.globalStructure === globalStructure) {
      countSyncPerformance('sidebarStructureReuses');
      return previous.structure;
    }
    const next = buildSidebarSessionStructure({
      globalActiveSessions,
      globalStructure,
      liveSessions: liveGapSessions,
      knownDirectories,
    });
    previousStructureRef.current = { activeKey, liveKey, knownDirectories, globalStructure, structure: next };
    return next;
  }, [activeKey, globalStructure, knownDirectories, liveGapSessions, liveKey]);
  const ordering = React.useMemo(
    () => orderSidebarSessionStructure(structure, pinnedSessionIds, sessionOrderRanks),
    [pinnedSessionIds, sessionOrderRanks, structure],
  );
  const [heldSessionOrderIds, setHeldSessionOrderIds] = React.useState<readonly string[] | null>(null);
  const [heldTimeOrderIds, setHeldTimeOrderIds] = React.useState<readonly string[] | null>(null);
  const freezeSessionOrder = React.useCallback(() => {
    const idsOf = (sessions: readonly Session[]): string[] => sessions.map((session) => session.id);
    const timeOrder = pinnedSessionIds.size === 0
      ? ordering.orderedSessions
      : orderSidebarSessionStructure(structure, EMPTY_PINNED_SESSION_IDS, sessionOrderRanks).orderedSessions;
    setHeldSessionOrderIds((current) => current ?? idsOf(ordering.orderedSessions));
    setHeldTimeOrderIds((current) => current ?? idsOf(timeOrder));
  }, [ordering.orderedSessions, pinnedSessionIds, sessionOrderRanks, structure]);
  const releaseSessionOrder = React.useCallback(() => {
    setHeldSessionOrderIds(null);
    setHeldTimeOrderIds(null);
  }, []);
  const orderedSessions = React.useMemo(
    () => (heldSessionOrderIds
      ? holdSessionOrder(ordering.orderedSessions, heldSessionOrderIds)
      : ordering.orderedSessions),
    [heldSessionOrderIds, ordering.orderedSessions],
  );
  const chatSessions = React.useMemo(() => {
    if (!heldSessionOrderIds) return ordering.chatSessions;
    const chatSessionIds = new Set(ordering.chatSessions.map((session) => session.id));
    return orderedSessions.filter((session) => chatSessionIds.has(session.id));
  }, [heldSessionOrderIds, orderedSessions, ordering.chatSessions]);
  const getTimeOrderedSessions = React.useMemo(() => {
    let cached: Session[] | null = null;
    return (): readonly Session[] => {
      if (pinnedSessionIds.size === 0) return orderedSessions;
      cached ??= orderSidebarSessionStructure(structure, EMPTY_PINNED_SESSION_IDS, sessionOrderRanks).orderedSessions;
      return heldTimeOrderIds ? holdSessionOrder(cached, heldTimeOrderIds) : cached;
    };
  }, [heldTimeOrderIds, orderedSessions, pinnedSessionIds, sessionOrderRanks, structure]);
  const sessionById = React.useMemo(() => new Map(
    [...structure.sessions, ...archivedSessions].map((session) => [session.id, session]),
  ), [archivedSessions, structure.sessions]);
  const activeChildrenMap = React.useMemo(() => {
    if (!heldSessionOrderIds) return ordering.childrenMap;
    const nestingParentOf = nestingParentResolver(structure.sessionById);
    const children = new Map<string, Session[]>();
    for (const session of orderedSessions) {
      const parentID = nestingParentOf(session);
      if (!parentID) continue;
      const siblings = children.get(parentID);
      if (siblings) siblings.push(session);
      else children.set(parentID, [session]);
    }
    return children;
  }, [heldSessionOrderIds, orderedSessions, ordering.childrenMap, structure.sessionById]);
  const childrenMap = React.useMemo(() => {
    const children = new Map(activeChildrenMap);
    for (const session of archivedSessions) {
      // SAFETY: the host's session records carry parentID for sub-session
      // hierarchy; the SDK's base Session type does not currently expose it.
      const parentID = (session as Session & { parentID?: string | null }).parentID;
      if (!parentID) continue;
      const siblings = children.get(parentID) ?? [];
      siblings.push(session);
      children.set(parentID, siblings);
    }
    return children;
  }, [activeChildrenMap, archivedSessions]);
  const activeSessionIds = React.useMemo(
    () => new Set(structure.sessions.map((session) => session.id)),
    [structure.sessions],
  );
  const nestedSessionIds = React.useMemo(
    () => nestedSessionIdsOf(childrenMap, activeSessionIds),
    [activeSessionIds, childrenMap],
  );
  const projectSessionIds = React.useMemo(
    () => new Set(structure.projectSessions.map((session) => session.id)),
    [structure.projectSessions],
  );
  const sessions = React.useMemo(
    () => orderedSessions.filter((session) => projectSessionIds.has(session.id)),
    [orderedSessions, projectSessionIds],
  );
  const rootSessions = React.useMemo(
    () => sessions.filter((session) => !nestedSessionIds.has(session.id)),
    [nestedSessionIds, sessions],
  );
  const getDescendantIdsForAction = React.useCallback(
    (sessionId: string, options: { includeArchived: boolean }) => getDescendantIds(childrenMap, sessionId)
      .filter((id) => options.includeArchived || !sessionById.get(id)?.time?.archived),
    [childrenMap, sessionById],
  );

  return {
    archivedSessions,
    childrenMap,
    chatSessions,
    getDescendantIds: getDescendantIdsForAction,
    hasAuthoritativeGlobalSessions,
    freezeSessionOrder,
    releaseSessionOrder,
    nestedSessionIds,
    orderedSessions,
    getTimeOrderedSessions,
    pinnedSessionIds,
    sessionOrderRanks,
    sessions,
    rootSessions,
    sessionById,
  };
};
