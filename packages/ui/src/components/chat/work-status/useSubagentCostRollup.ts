import React from 'react';
import type { Session } from '@/lib/pi/model';
import { useShallow } from 'zustand/react/shallow';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import type { ChildStoreManager } from '@/sync/child-store';
import { useAllLiveSessions } from '@/sync/sync-context';
import { useSyncRuntime } from '@/sync/sync-runtime-context';
import * as subagentCost from './subagentCost';
import { isSubagentChildSession } from '@/lib/chat/subagentList';

export type SubagentCostRollup = {
  totalCost: number | null;
  ownCost: number;
  subagentCost: number;
  subagentCount: number;
  perChildCost: Map<string, number>;
};

const EMPTY_ROLLUP: SubagentCostRollup = {
  totalCost: null,
  ownCost: 0,
  subagentCost: 0,
  subagentCount: 0,
  perChildCost: new Map(),
};

type SubtreeFact = {
  cost: number;
  parentID: string | undefined;
  kind: Session['kind'];
};

const EMPTY_FACTS: ReadonlyMap<string, SubtreeFact> = new Map();

type RollupPoolEntry = {
  childStores: ChildStoreManager;
  rootSessionId: string;
  listeners: Set<() => void>;
  unsubscribe: (() => void) | null;
  snapshot: SubagentCostRollup;
  subtreeFacts: ReadonlyMap<string, SubtreeFact>;
  hasComputed: boolean;
};

const rollupPool = new WeakMap<ChildStoreManager, Map<string, RollupPoolEntry>>();

function countDescendants(id: string, childrenByParent: Map<string, Session[]>, visited: Set<string>): number {
  if (visited.has(id)) return 0;
  visited.add(id);
  const kids = childrenByParent.get(id) ?? [];
  let count = kids.length;
  for (const kid of kids) count += countDescendants(kid.id, childrenByParent, visited);
  return count;
}

function collectSubtreeFacts(
  id: string,
  sessionsById: Map<string, Session>,
  childrenByParent: Map<string, Session[]>,
  facts: Map<string, SubtreeFact>,
): void {
  if (facts.has(id)) return;
  const session = sessionsById.get(id);
  if (!session) return;
  facts.set(id, {
    cost: session.cost ?? 0,
    parentID: session.parentID,
    kind: session.kind,
  });
  for (const child of childrenByParent.get(id) ?? []) {
    collectSubtreeFacts(child.id, sessionsById, childrenByParent, facts);
  }
}

type ComputedRollup = {
  snapshot: SubagentCostRollup;
  subtreeFacts: ReadonlyMap<string, SubtreeFact>;
};

function computeRollupWithFacts(
  liveSessions: Session[],
  sessionId: string | null,
): ComputedRollup {
  if (!sessionId) return { snapshot: EMPTY_ROLLUP, subtreeFacts: EMPTY_FACTS };

  const sessionsById = new Map(liveSessions.map((session) => [session.id, session]));
  if (!sessionsById.has(sessionId)) return { snapshot: EMPTY_ROLLUP, subtreeFacts: EMPTY_FACTS };

  const childrenByParent = subagentCost.buildChildrenIndex(liveSessions.filter(isSubagentChildSession));
  const totalCost = subagentCost.computeSubtreeCost(sessionId, sessionsById, childrenByParent);

  const perChildCost = new Map<string, number>();
  let subagentCostTotal = 0;
  for (const child of childrenByParent.get(sessionId) ?? []) {
    const childSubtree = subagentCost.computeSubtreeCost(child.id, sessionsById, childrenByParent);
    perChildCost.set(child.id, childSubtree);
    subagentCostTotal += childSubtree;
  }

  const ownCost = totalCost - subagentCostTotal;
  const subagentCount = countDescendants(sessionId, childrenByParent, new Set());
  const subtreeFacts = new Map<string, SubtreeFact>();
  collectSubtreeFacts(sessionId, sessionsById, childrenByParent, subtreeFacts);

  return {
    snapshot: { totalCost, ownCost, subagentCost: subagentCostTotal, subagentCount, perChildCost },
    subtreeFacts,
  };
}

export function computeRollup(liveSessions: Session[], sessionId: string | null): SubagentCostRollup {
  return computeRollupWithFacts(liveSessions, sessionId).snapshot;
}

const NO_SESSIONS: Session[] = [];

function mergeLiveAndListedSessions(childStores: ChildStoreManager, sessionId: string): Session[] {
  const liveSessions: Session[] = [];
  for (const store of childStores.children.values()) {
    for (const session of store.getState().session) {
      liveSessions.push(session);
    }
  }
  const globalState = useGlobalSessionsStore.getState();
  const childIds = globalState.structure.activeChildrenByParentId.get(sessionId);
  if (!childIds || childIds.length === 0) return liveSessions;

  const liveIds = new Set(liveSessions.map((session) => session.id));
  for (const id of childIds) {
    if (liveIds.has(id)) continue;
    const listed = globalState.entityById.get(id);
    if (listed) liveSessions.push(listed);
  }
  return liveSessions;
}

function isRelevantSession(session: Session, rootSessionId: string, prevFacts: ReadonlyMap<string, SubtreeFact>): boolean {
  if (session.id === rootSessionId || prevFacts.has(session.id)) return true;
  return Boolean(session.parentID) && prevFacts.has(session.parentID!) && isSubagentChildSession(session);
}

function hasSubtreeInputChanged(entry: RollupPoolEntry): boolean {
  if (!entry.hasComputed) return true;
  const { childStores, rootSessionId, subtreeFacts: prevFacts } = entry;
  const matched = new Map<string, SubtreeFact>();

  for (const store of childStores.children.values()) {
    for (const session of store.getState().session) {
      if (!isRelevantSession(session, rootSessionId, prevFacts)) continue;
      matched.set(session.id, {
        cost: session.cost ?? 0,
        parentID: session.parentID,
        kind: session.kind,
      });
    }
  }

  const globalState = useGlobalSessionsStore.getState();
  const childIds = globalState.structure.activeChildrenByParentId.get(rootSessionId);
  if (childIds) {
    for (const id of childIds) {
      if (matched.has(id)) continue;
      const listed = globalState.entityById.get(id);
      if (!listed || !isRelevantSession(listed, rootSessionId, prevFacts)) continue;
      matched.set(listed.id, {
        cost: listed.cost ?? 0,
        parentID: listed.parentID,
        kind: listed.kind,
      });
    }
  }

  if (matched.size !== prevFacts.size) return true;
  for (const [id, fact] of matched) {
    const prev = prevFacts.get(id);
    if (!prev || prev.cost !== fact.cost || prev.parentID !== fact.parentID || prev.kind !== fact.kind) {
      return true;
    }
  }
  return false;
}

function refreshEntry(entry: RollupPoolEntry, notifyListeners: boolean): void {
  if (!hasSubtreeInputChanged(entry)) return;
  const merged = mergeLiveAndListedSessions(entry.childStores, entry.rootSessionId);
  const next = computeRollupWithFacts(merged, entry.rootSessionId);
  entry.snapshot = next.snapshot;
  entry.subtreeFacts = next.subtreeFacts;
  entry.hasComputed = true;
  if (notifyListeners) {
    for (const listener of entry.listeners) listener();
  }
}

function getPoolEntry(childStores: ChildStoreManager, rootSessionId: string): RollupPoolEntry {
  let bySession = rollupPool.get(childStores);
  if (!bySession) {
    bySession = new Map();
    rollupPool.set(childStores, bySession);
  }
  let entry = bySession.get(rootSessionId);
  if (!entry) {
    entry = {
      childStores,
      rootSessionId,
      listeners: new Set(),
      unsubscribe: null,
      snapshot: EMPTY_ROLLUP,
      subtreeFacts: EMPTY_FACTS,
      hasComputed: false,
    };
    bySession.set(rootSessionId, entry);
  }
  return entry;
}

function deletePoolEntry(entry: RollupPoolEntry): void {
  const bySession = rollupPool.get(entry.childStores);
  if (!bySession || bySession.get(entry.rootSessionId) !== entry) return;
  bySession.delete(entry.rootSessionId);
  if (bySession.size === 0) rollupPool.delete(entry.childStores);
}

function haveListedChildrenChanged(
  rootSessionId: string,
  state: ReturnType<typeof useGlobalSessionsStore.getState>,
  prev: ReturnType<typeof useGlobalSessionsStore.getState>,
): boolean {
  const nextIds = state.structure.activeChildrenByParentId.get(rootSessionId);
  const prevIds = prev.structure.activeChildrenByParentId.get(rootSessionId);
  if (nextIds !== prevIds) return true;
  if (!nextIds) return false;
  for (const id of nextIds) {
    if (state.entityById.get(id) !== prev.entityById.get(id)) return true;
  }
  return false;
}

function subscribePoolEntry(childStores: ChildStoreManager, rootSessionId: string, listener: () => void): () => void {
  const entry = getPoolEntry(childStores, rootSessionId);
  entry.listeners.add(listener);
  if (entry.unsubscribe === null) {
    const unsubscribeLive = childStores.subscribeAllSelected(
      (state) => state.session,
      () => { refreshEntry(entry, true); },
    );
    const unsubscribeGlobal = useGlobalSessionsStore.subscribe((state, prev) => {
      if (haveListedChildrenChanged(rootSessionId, state, prev)) refreshEntry(entry, true);
    });
    entry.unsubscribe = () => {
      unsubscribeLive();
      unsubscribeGlobal();
    };
    refreshEntry(entry, false);
  }
  return () => {
    entry.listeners.delete(listener);
    if (entry.listeners.size > 0) return;
    const unsubscribe = entry.unsubscribe;
    entry.unsubscribe = null;
    unsubscribe?.();
    deletePoolEntry(entry);
  };
}

export function useSessionsWithListedChildren(sessionId: string | null): Session[] {
  const liveSessions = useAllLiveSessions();
  const listedChildren = useGlobalSessionsStore(useShallow((state) => {
    const childIds = sessionId ? state.structure.activeChildrenByParentId.get(sessionId) : undefined;
    if (!childIds) return NO_SESSIONS;
    return childIds.flatMap((id) => {
      const child = state.entityById.get(id);
      return child ? [child] : [];
    });
  }));
  return React.useMemo(() => {
    if (listedChildren.length === 0) return liveSessions;
    const listedById = new Map(listedChildren.map((child) => [child.id, child]));
    const merged = liveSessions.map((session) => {
      const listed = listedById.get(session.id);
      if (!listed) return session;
      listedById.delete(session.id);
      return session.model || !listed.model ? session : { ...session, agent: session.agent ?? listed.agent, model: listed.model };
    });
    return [...merged, ...listedById.values()];
  }, [listedChildren, liveSessions]);
}

const subscribeNoop = () => () => undefined;
const getEmptySnapshot = () => EMPTY_ROLLUP;

export function useSubagentCostRollup(sessionId: string | null): SubagentCostRollup {
  const { childStores } = useSyncRuntime();
  const subscribe = React.useCallback(
    (notify: () => void) => (sessionId ? subscribePoolEntry(childStores, sessionId, notify) : subscribeNoop()),
    [childStores, sessionId],
  );
  const getSnapshot = React.useCallback(() => {
    if (!sessionId) return getEmptySnapshot();
    const entry = getPoolEntry(childStores, sessionId);
    if (!entry.hasComputed) refreshEntry(entry, false);
    return entry.snapshot;
  }, [childStores, sessionId]);
  return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
