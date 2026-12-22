import React from 'react';

import type { IconName } from '@/components/icon/icons';
import type { I18nKey } from '@/lib/i18n';
import type { Session } from '@/lib/pi/model';
import { getProviderModelDisplayName } from '@/lib/modelDisplay';
import type { SubagentRun } from '@/lib/chat/subagent-run';
import { useSubagentReports } from './useSubagentReports';
import { useConfigStore } from '@/stores/useConfigStore';
import { resolveGlobalSessionDirectory, useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { isSessionDirectoryAdmitted } from '@/sync/session-admission-rule';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useGlobalBlockingRequestsStore } from '@/sync/global-blocking-requests';
import { useGlobalSessionStatusStore } from '@/sync/global-session-status';
import { useAllSessionStatuses, useDirectorySync } from '@/sync/sync-context';
import { useSyncRuntime } from '@/sync/sync-runtime-context';
import type { State } from '@/sync/types';
import { reportFirstLine } from './subagentActivity';
import { useSubagentCostRollup } from './useSubagentCostRollup';
import { isSubagentChildSession } from '@/lib/chat/subagentList';

export type SubagentRow = {
  child: Session;
  blocked: boolean;
  asked: boolean;
  busy: boolean;
  failed: boolean;
  done: boolean;
  finished: boolean;
  detached: boolean;
  identity: string;
  cost: number;
  tokens: number;
  run: SubagentRun | null;
  reportLine: string | null;
};


type SubagentRowLook = { icon: IconName; color: string | undefined; labelKey: I18nKey | null };

const sessionTokenTotal = (child: Session): number => {
  const tokens: Session['tokens'] | undefined = child.tokens;
  if (!tokens) return 0;
  return tokens.input + tokens.output + (tokens.reasoning ?? 0) + (tokens.cache?.write ?? 0);
};

export const subagentElapsedMs = (child: Session): number => Math.max(0, (child.time.idle ?? child.time.updated) - child.time.created);

export const subagentRowLook = (row: SubagentRow): SubagentRowLook => {
  if (row.blocked) return { icon: 'alert', color: 'var(--status-warning)', labelKey: 'chat.workStatus.subagent.needsPermission' };
  if (row.asked) return { icon: 'alert', color: 'var(--status-warning)', labelKey: 'chat.workStatus.subagent.askedQuestion' };
  if (row.busy) return { icon: 'record-circle', color: 'var(--status-info)', labelKey: 'chat.workStatus.subagent.working' };
  if (row.failed) return { icon: 'close-circle', color: 'var(--status-error)', labelKey: 'chat.workStatus.subagent.failed' };
  if (row.done) return { icon: 'checkbox-circle', color: 'var(--status-success)', labelKey: 'chat.workStatus.subagent.done' };
  return { icon: 'time', color: undefined, labelKey: null };
};

const EMPTY_CHILDREN: Session[] = [];
const EMPTY_ROWS: SubagentRow[] = [];

const areSameSessionRefs = (left: readonly Session[], right: readonly Session[]): boolean => {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
};

const sessionFreshness = (session: Session): number => session.time?.updated ?? session.time?.created ?? 0;

const noopUnsubscribe = () => () => undefined;

const useDirectSubagentChildren = (sessionId: string | null): Session[] => {
  const { childStores } = useSyncRuntime();
  const cacheRef = React.useRef<Session[]>(EMPTY_CHILDREN);
  const mergedCacheRef = React.useRef(new Map<string, { candidate: Session; listed: Session; merged: Session }>());
  const subscribe = React.useCallback((notify: () => void) => {
    if (!sessionId) return noopUnsubscribe();
    const unsubLive = childStores.subscribeAllSelected((state) => state.session, notify);
    const unsubGlobal = useGlobalSessionsStore.subscribe((state, prev) => {
      const nextIds = state.structure.activeChildrenByParentId.get(sessionId);
      const prevIds = prev.structure.activeChildrenByParentId.get(sessionId);
      if (nextIds !== prevIds) {
        notify();
        return;
      }
      if (!nextIds) return;
      for (const id of nextIds) {
        if (state.entityById.get(id) !== prev.entityById.get(id)) {
          notify();
          return;
        }
      }
    });
    return () => {
      unsubLive();
      unsubGlobal();
    };
  }, [childStores, sessionId]);

  const getSnapshot = React.useCallback(() => {
    if (!sessionId) {
      mergedCacheRef.current.clear();
      cacheRef.current = EMPTY_CHILDREN;
      return EMPTY_CHILDREN;
    }
    const globalState = useGlobalSessionsStore.getState();
    const listedIds = globalState.structure.activeChildrenByParentId.get(sessionId);
    const listedById = new Map<string, Session>();
    if (listedIds) {
      for (const id of listedIds) {
        const listed = globalState.entityById.get(id);
        if (listed) listedById.set(id, listed);
      }
    }
    const liveById = new Map<string, Session>();
    for (const store of childStores.children.values()) {
      for (const candidate of store.getState().session) {
        if (candidate.parentID !== sessionId || !isSubagentChildSession(candidate)) continue;
        const existing = liveById.get(candidate.id);
        if (!existing || sessionFreshness(candidate) > sessionFreshness(existing)) {
          liveById.set(candidate.id, candidate);
        }
      }
    }
    const mergedCache = mergedCacheRef.current;
    const seenIds = new Set<string>();
    const next: Session[] = [];
    for (const candidate of liveById.values()) {
      seenIds.add(candidate.id);
      const listed = listedById.get(candidate.id);
      if (!listed) {
        mergedCache.delete(candidate.id);
        next.push(candidate);
        continue;
      }
      listedById.delete(candidate.id);
      if (candidate.model || !listed.model) {
        mergedCache.delete(candidate.id);
        next.push(candidate);
        continue;
      }
      const cached = mergedCache.get(candidate.id);
      if (cached && cached.candidate === candidate && cached.listed === listed) {
        next.push(cached.merged);
        continue;
      }
      const merged: Session = { ...candidate, agent: candidate.agent ?? listed.agent, model: listed.model };
      mergedCache.set(candidate.id, { candidate, listed, merged });
      next.push(merged);
    }
    for (const listed of listedById.values()) {
      if (listed.parentID === sessionId && isSubagentChildSession(listed) && !seenIds.has(listed.id)) {
        seenIds.add(listed.id);
        next.push(listed);
      }
    }
    for (const id of mergedCache.keys()) {
      if (!seenIds.has(id)) mergedCache.delete(id);
    }
    if (next.length === 0) {
      cacheRef.current = EMPTY_CHILDREN;
      return EMPTY_CHILDREN;
    }
    if (areSameSessionRefs(cacheRef.current, next)) {
      return cacheRef.current;
    }
    cacheRef.current = next;
    return next;
  }, [childStores, sessionId]);

  return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
};

export const useSubagentRows = (sessionId: string | null, directory: string | null): SubagentRow[] => {
  const providers = useConfigStore((state) => state.providers);
  const projects = useProjectsStore((state) => state.projects);
  const worktrees = useSessionUIStore((state) => state.availableWorktreesByProject);
  const statuses = useAllSessionStatuses();
  const children = useDirectSubagentChildren(sessionId);

  const { perChildCost } = useSubagentCostRollup(sessionId);

  const permissions = useDirectorySync(React.useCallback((state: State) => state.permission, []));
  const forms = useDirectorySync(React.useCallback((state: State) => state.form, []));
  const statusReady = useDirectorySync(
    React.useCallback((state: State) => state.sessionStatusReady, []),
    directory ?? undefined,
  );
  const statusInvalidated = useDirectorySync(
    React.useCallback((state: State) => state.sessionStatusInvalidated, []),
    directory ?? undefined,
  );
  const observedChildren = useGlobalSessionStatusStore(React.useCallback((state) => children
    .flatMap((child) => {
      if (state.statusById.has(child.id)) return [`${child.id}\tbusy`];
      const observed = state.observedById.get(child.id);
      return observed ? [`${child.id}\t${observed.outcome === 'failed' ? 'failed' : 'settled'}`] : [];
    })
    .join('\n'), [children]));
  const indexedRequests = useGlobalBlockingRequestsStore(React.useCallback((state) => children
    .flatMap((child) => {
      const pending = state.bySession.get(child.id);
      if (!pending) return [];
      return [`${child.id}\t${pending.permissions.length > 0 ? 'p' : ''}${pending.forms.length > 0 || pending.questions.length > 0 ? 'f' : ''}`];
    })
    .join('\n'), [children]));

  const reports = useSubagentReports(sessionId, directory, children.length > 0);

  return React.useMemo(() => {
    if (children.length === 0) return EMPTY_ROWS;
    const observedById = new Map<string, string>();
    for (const line of observedChildren.split('\n')) {
      const [id, observed] = line.split('\t');
      if (id && observed) observedById.set(id, observed);
    }
    const requestsById = new Map<string, string>();
    for (const line of indexedRequests.split('\n')) {
      const [id, kinds] = line.split('\t');
      if (id && kinds) requestsById.set(id, kinds);
    }
    const rows = children.map((child) => {
      const blocked = (permissions[child.id]?.length ?? 0) > 0 || Boolean(requestsById.get(child.id)?.includes('p'));
      const asked = (forms[child.id]?.length ?? 0) > 0 || Boolean(requestsById.get(child.id)?.includes('f'));
      const status = statuses[child.id]?.type;
      const observed = observedById.get(child.id);
      const busy = status === 'busy' || status === 'retry' || (!status && observed === 'busy');
      const failed = !busy && observed === 'failed';
      // Session activity snapshots cover every worktree on the active host.
      const snapshotCovers = Boolean(directory) && statusReady === true && !statusInvalidated?.[child.id];
      const done = !failed && !busy && (status === 'idle' || (!status && (snapshotCovers || observed === 'settled')));
      const finished = !blocked && !asked && (done || failed);
      const rank = blocked || asked ? 0 : busy ? 1 : finished ? 3 : 2;
      const modelName = getProviderModelDisplayName(
        providers.find((provider) => provider.id === child.model?.providerID),
        child.model?.id,
      );
      const run = reports.get(child.id) ?? null;
      const row: SubagentRow = {
        child,
        blocked,
        asked,
        busy,
        failed,
        done,
        finished,
        detached: !isSessionDirectoryAdmitted(resolveGlobalSessionDirectory(child), projects, worktrees),
        identity: [child.agent, modelName].filter(Boolean).join(' · '),
        cost: perChildCost.get(child.id) ?? 0,
        tokens: sessionTokenTotal(child),
        run,
        reportLine: run ? reportFirstLine(run.output) : null,
      };
      return { row, rank };
    });
    rows.sort((left, right) => (left.rank - right.rank)
      || ((right.row.child.time?.created ?? 0) - (left.row.child.time?.created ?? 0)));
    return rows.map(({ row }) => row);
  }, [children, directory, forms, indexedRequests, observedChildren, perChildCost, reports, permissions, projects, providers, statusInvalidated, statusReady, statuses, worktrees]);
};
