import { useSessionTabsStore, type ClosedSessionTab } from '@/stores/useSessionTabsStore';
import { useGlobalSessionsStore, resolveGlobalSessionDirectory } from '@/stores/useGlobalSessionsStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { sessionTabScopeFor, sessionTabSeedFor } from '@/lib/sessionTabScope';
import type { Session } from '@/lib/pi/model';
import { isSessionUnread } from '@/sync/session-unread';

const activateNeighbourOutside = (
  excludedIds: ReadonlySet<string>,
  tabIds: readonly string[],
  options?: { projectId?: string | null },
): void => {
  const { currentSessionId, setCurrentSession, openNewSessionDraft } = useSessionUIStore.getState();
  if (!currentSessionId || !excludedIds.has(currentSessionId)) return;
  const sessionsById = new Map(
    useGlobalSessionsStore.getState().activeSessions.map((session) => [session.id, session] as const),
  );
  const index = tabIds.indexOf(currentSessionId);
  const staysOpen = (id: string): boolean => !excludedIds.has(id) && sessionsById.has(id);
  const neighbourId = index === -1
    ? null
    : tabIds.slice(index + 1).find(staysOpen) ?? [...tabIds.slice(0, index)].reverse().find(staysOpen) ?? null;
  const neighbour = neighbourId ? sessionsById.get(neighbourId) : null;
  if (neighbour) {
    setCurrentSession(neighbour.id, resolveGlobalSessionDirectory(neighbour));
  } else {
    const projectId = options?.projectId !== undefined ? options.projectId : undefined;
    openNewSessionDraft(projectId ? { selectedProjectId: projectId } : undefined);
  }
};

export const activateSessionTabByIndex = (index: number): boolean => {
  const { tabIds } = useSessionTabsStore.getState();
  const sessionsById = new Map(
    useGlobalSessionsStore.getState().activeSessions.map((session) => [session.id, session] as const),
  );
  const renderable = tabIds.filter((id) => sessionsById.has(id));
  const id = renderable.at(index);
  const session = id ? sessionsById.get(id) : null;
  if (!session) return false;
  useSessionUIStore.getState().setCurrentSession(session.id, resolveGlobalSessionDirectory(session));
  return true;
};

export const activateAdjacentSessionTab = (delta: -1 | 1): boolean => {
  const { tabIds } = useSessionTabsStore.getState();
  const { currentSessionId, setCurrentSession } = useSessionUIStore.getState();
  const sessionsById = new Map(
    useGlobalSessionsStore.getState().activeSessions.map((session) => [session.id, session] as const),
  );
  const renderable = tabIds.filter((id) => sessionsById.has(id));
  if (!currentSessionId || renderable.length < 2) return false;
  const index = renderable.indexOf(currentSessionId);
  if (index === -1) return false;
  const nextId = renderable[(index + delta + renderable.length) % renderable.length];
  const next = sessionsById.get(nextId);
  if (!next) return false;
  setCurrentSession(next.id, resolveGlobalSessionDirectory(next));
  return true;
};

export const closeSessionTabsAndActivateNeighbour = (sessionIds: readonly string[]): void => {
  if (sessionIds.length === 0) return;
  const { tabIds, closeTabs } = useSessionTabsStore.getState();
  const closing = new Set(sessionIds.filter((id) => tabIds.includes(id)));
  if (closing.size === 0) return;
  activateNeighbourOutside(closing, tabIds);
  closeTabs([...closing]);
};

export const closeSessionTabAndActivateNeighbour = (sessionId: string): void => {
  closeSessionTabsAndActivateNeighbour([sessionId]);
};

export const canReopenClosedSessionTab = (
  closedTabs: readonly ClosedSessionTab[],
  tabIds: readonly string[],
  sessionsById: ReadonlyMap<string, Session>,
): boolean => {
  if (closedTabs.length === 0) return false;
  const open = new Set(tabIds);
  return closedTabs.some((entry) => !open.has(entry.sessionId) && sessionsById.has(entry.sessionId));
};

export const reopenClosedSessionTab = (): boolean => {
  const sessionsById = new Map(
    useGlobalSessionsStore.getState().activeSessions.map((session) => [session.id, session] as const),
  );
  const restoredId = useSessionTabsStore.getState().reopenClosedTab((id) => sessionsById.has(id));
  if (!restoredId) return false;
  const session = sessionsById.get(restoredId);
  if (!session) return false;
  useSessionUIStore.getState().setCurrentSession(session.id, resolveGlobalSessionDirectory(session));
  return true;
};

export type FinishedSessionTabDeps = {
  entityById: ReadonlyMap<string, Session>;
  activeSessionIds: ReadonlySet<string>;
  waitingSubagentIds: ReadonlySet<string>;
  waitingShellIds: ReadonlySet<string>;
  waitingImageIds: ReadonlySet<string>;
  globalBlockingBySession: ReadonlyMap<string, {
    permissions: readonly unknown[];
    forms: readonly unknown[];
    questions: readonly unknown[];
    dialogs: readonly unknown[];
  }>;
  getChildStoreState?: (directory: string) => {
    status?: string;
    permission: Record<string, readonly unknown[] | undefined>;
    form: Record<string, readonly unknown[] | undefined>;
  } | undefined;
};

const collectChildrenByParent = (entityById: ReadonlyMap<string, Session>): Map<string, string[]> => {
  const byParent = new Map<string, string[]>();
  for (const session of entityById.values()) {
    if (!session.parentID) continue;
    const list = byParent.get(session.parentID);
    if (list) list.push(session.id);
    else byParent.set(session.parentID, [session.id]);
  }
  return byParent;
};

const isSubtreeBusyOrBlocked = (
  rootId: string,
  childrenByParent: ReadonlyMap<string, readonly string[]>,
  deps: FinishedSessionTabDeps,
): boolean => {
  const visited = new Set<string>();
  const stack = [rootId];
  while (stack.length > 0) {
    const id = stack.pop();
    if (!id || visited.has(id)) continue;
    visited.add(id);
    const session = deps.entityById.get(id);
    if (id !== rootId && session?.time?.archived !== undefined) continue;
    if (
      deps.activeSessionIds.has(id)
      || deps.waitingSubagentIds.has(id)
      || deps.waitingShellIds.has(id)
      || deps.waitingImageIds.has(id)
    ) {
      return true;
    }
    const pending = deps.globalBlockingBySession.get(id);
    if (pending && (pending.questions.length > 0 || pending.dialogs.length > 0)) return true;
    const directory = session ? resolveGlobalSessionDirectory(session) : null;
    const storeState = directory ? deps.getChildStoreState?.(directory) : undefined;
    const storeAuthoritative = storeState?.status === 'complete';
    if (Boolean(storeState?.permission[id]?.length) || (!storeAuthoritative && Boolean(pending?.permissions.length))) {
      return true;
    }
    if (Boolean(storeState?.form[id]?.length) || (!storeAuthoritative && Boolean(pending?.forms.length))) {
      return true;
    }
    const children = childrenByParent.get(id);
    if (children) {
      for (const childId of children) stack.push(childId);
    }
  }
  return false;
};

export const selectFinishedSessionTabIds = (
  visibleTabIds: readonly string[],
  deps: FinishedSessionTabDeps,
): string[] => {
  if (visibleTabIds.length === 0) return [];
  const childrenByParent = collectChildrenByParent(deps.entityById);
  const finished: string[] = [];
  for (const sessionId of visibleTabIds) {
    const session = deps.entityById.get(sessionId);
    if (!session) continue;
    if (isSessionUnread(session, deps.entityById)) continue;
    if (isSubtreeBusyOrBlocked(sessionId, childrenByParent, deps)) continue;
    finished.push(sessionId);
  }
  return finished;
};

export const followSessionTabMove = (sessionId: string, destinationDirectory: string): void => {
  const runtimeKey = getRuntimeKey();
  const scope = sessionTabScopeFor(runtimeKey, destinationDirectory);
  if (!scope) return;
  useSessionTabsStore.getState().followSessionMove(sessionId, scope, `${runtimeKey}|`, () => {
    const { hasLoaded, activeSessions } = useGlobalSessionsStore.getState();
    if (!hasLoaded) return null;
    return sessionTabSeedFor(destinationDirectory, activeSessions, useProjectsStore.getState().projects.map((project) => project.path));
  });
};

export const leaveFinishedSessions = (sessionIds: readonly string[], options?: { projectId?: string | null }): void => {
  if (sessionIds.length === 0) return;
  const finished = new Set(sessionIds);
  const { tabIds, removeTabs } = useSessionTabsStore.getState();
  const projectId = options?.projectId ?? useProjectsStore.getState().activeProjectId;
  activateNeighbourOutside(finished, tabIds, { projectId });
  removeTabs(sessionIds);
};
