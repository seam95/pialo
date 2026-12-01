import React from 'react';
import type { Session } from '@/lib/pi/model';
import { canUseElectronDesktopIPC, invokeDesktop, isDesktopLocalOriginActive } from '@/lib/desktop';
import { getRuntimeApiBaseUrl } from '@/lib/runtime-switch';
import { desktopHostsGet, getDesktopHostApiUrl, locationMatchesHost, redactSensitiveUrl } from '@/lib/desktopHosts';
import { getSyncChildStores } from '@/sync/sync-refs';
import { useBackgroundShellsStore } from '@/sync/background-shells';
import { useBackgroundSubagentsStore } from '@/sync/background-subagents';
import { useBackgroundImagesStore } from '@/sync/background-images';
import { collectOpenTurnSessionIds, useGlobalSessionStatusStore } from '@/sync/global-session-status';
import {
  useGlobalBlockingRequestsStore,
  type BlockingFormRequest,
  type BlockingPermissionRequest,
} from '@/sync/global-blocking-requests';
import { compareSessionsByLifecycleOrder, useSessionOrderingStore } from '@/sync/session-ordering';
import { isSessionUnread, isSessionUnreadWithError } from '@/sync/session-unread';
import { markAllSessionsViewed } from '@/sync/notification-store';
import { respondToPermission } from '@/sync/session-actions';
import { canSavePermission } from '@/components/chat/permissionSummary';
import {
  useGlobalSessionsStore,
  ensureGlobalSessionsLoaded,
  resolveGlobalSessionDirectory,
} from '@/stores/useGlobalSessionsStore';
import { createSessionLineage } from '@/stores/sessionLineage';

import { useProjectsStore } from '@/stores/useProjectsStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useGitStore } from '@/stores/useGitStore';
import { useSessionDisplayStore } from '@/stores/useSessionDisplayStore';
import { resolveProjectForSessionDirectory, normalizeProjectPath } from '@/lib/projectResolution';
import { isSessionDirectoryAdmitted } from '@/sync/session-admission-rule';
import { CHAT_DRAFT_PROJECT_ID, isChatDirectoryPath } from '@/lib/chatDirectories';
import { isSessionPinned } from '@/lib/sessionPins';
import { useSessionPinnedStore } from '@/stores/useSessionPinnedStore';
import { sessionHasSidebarRow } from '@/lib/sidebarSessionRows';
import { findWorktreeHoldingDirectory } from '@/lib/worktrees/worktreePaths';
import type { ProjectEntry } from '@/lib/api/types';
import type { WorktreeMetadata } from '@/types/worktree';
import { toast } from '@/components/ui';

const TRAY_ACTION_EVENT = 'pialo:tray-action';
const POLL_INTERVAL_MS = 5000;
const FLUSH_DEBOUNCE_MS = 500;
const MAX_SESSIONS = 20;

type TraySessionStatus = 'idle' | 'busy' | 'retry';

type TraySession = {
  id: string;
  title: string;
  status: TraySessionStatus;
  branch: string;
  unseen: number;
  hasError: boolean;
  directory: string;
  subtitle: string;
};

type TrayApproval = {
  kind: 'permission' | 'form';
  id: string;
  sessionId: string;
  sessionTitle: string;
  label: string;
  directory: string;
  canSave: boolean;
};

type TrayUsageRow = { label: string; value: string };
type TrayUsageGroup = { provider: string; rows: TrayUsageRow[]; status: string | null };
type TrayUsage = { mode: 'usage' | 'remaining'; groups: TrayUsageGroup[] };

type TraySnapshot = {
  sessions: TraySession[];
  approvals: TrayApproval[];
  instanceName: string;
  usage: TrayUsage;
  dockBadgeCount: number;
  dockUnreadSessions: { id: string; title: string; directory: string }[];
};

type TrayAction =
  | { type: 'mark-all-read' }
  | { type: 'menu-opened' }
  | { type: 'respond-permission'; sessionId: string; id: string; response: 'once' | 'always' | 'reject' };

type DesktopBridgeGlobal = {
  listen?: (
    event: string,
    handler: (evt: { payload?: unknown }) => void
  ) => Promise<() => void>;
};

const isTrayPlatform = (): boolean => {
  if (typeof window === 'undefined') return false;
  const platform = (window as unknown as { __PIALO_PLATFORM__?: string }).__PIALO_PLATFORM__;
  return platform === 'darwin' || platform === 'win32' || platform === 'linux';
};

const isTrayEnabled = (): boolean =>
  typeof window !== 'undefined' && window.__PIALO_ELECTRON__?.trayEnabled !== false;

const permissionLabel = (request: BlockingPermissionRequest): string => {
  const head = request.action?.trim() || 'Permission';
  const resource = request.resources.find((item) => item.trim());
  return resource ? `${head}: ${resource}` : head;
};

const formLabel = (request: BlockingFormRequest): string => request.title.trim() || 'Question';

const NO_PINNED_SESSIONS = new Set<string>();

const firstInOrder = <T>(items: readonly T[], limit: number, compare: (left: T, right: T) => number): T[] => {
  const kept: T[] = [];
  for (const item of items) {
    if (kept.length < limit) {
      kept.push(item);
      kept.sort(compare);
      continue;
    }
    if (compare(item, kept[kept.length - 1]) >= 0) continue;
    kept.push(item);
    kept.sort(compare);
    kept.pop();
  }
  return kept;
};

const compareSessionOrder = (left: Session, right: Session): number => (
  compareSessionsByLifecycleOrder(
    left,
    right,
    NO_PINNED_SESSIONS,
    useSessionOrderingStore.getState().rankById,
  )
);

const basenameOf = (p: string): string => {
  const norm = p.replace(/\\/g, '/').replace(/\/+$/, '');
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(idx + 1) : norm;
};

const resolveSessionSubtitle = (
  directory: string,
  session: Session,
  projects: ProjectEntry[],
  worktreesByProject: Map<string, WorktreeMetadata[]>,
  branchByDirectory: Map<string, string>,
): string => {
  if (!directory) return '';
  const project = resolveProjectForSessionDirectory(projects, worktreesByProject, directory);
  const globalProjectName = (session as { project?: { name?: string } | null }).project?.name;
  const projectName = project?.label?.trim() || globalProjectName?.trim() || basenameOf(directory);
  const normDir = normalizeProjectPath(directory);

  let branch = (normDir && branchByDirectory.get(normDir)) || '';
  if (!branch) {
    for (const [dir, gitState] of useGitStore.getState().directories) {
      if (normalizeProjectPath(dir) === normDir) { branch = gitState.status?.current ?? ''; break; }
    }
  }
  if (!branch) {
    for (const worktrees of worktreesByProject.values()) {
      const match = normDir ? findWorktreeHoldingDirectory(worktrees, normDir) : undefined;
      if (match?.branch) { branch = match.branch; break; }
    }
  }

  return branch ? `${projectName} · ${branch}` : projectName;
};

const buildUsage = (): TrayUsage => ({ mode: 'usage', groups: [] });

const resolveInstanceName = async (): Promise<string> => {
  try {
    if (isDesktopLocalOriginActive()) return 'Local Pialo';
    const localOrigin = (window as unknown as { __PIALO_LOCAL_ORIGIN__?: string }).__PIALO_LOCAL_ORIGIN__
      || window.location.origin;
    const runtimeApiBaseUrl = getRuntimeApiBaseUrl();
    if (runtimeApiBaseUrl && locationMatchesHost(runtimeApiBaseUrl, localOrigin)) return 'Local Pialo';
    const cfg = await desktopHostsGet();
    const match = cfg.hosts.find((host) =>
      runtimeApiBaseUrl ? locationMatchesHost(runtimeApiBaseUrl, getDesktopHostApiUrl(host)) : false);
    if (match?.label?.trim()) return redactSensitiveUrl(match.label.trim());
    return 'Instance';
  } catch {
    return '';
  }
};

type LiveData = {
  statusById: Map<string, TraySessionStatus>;
  branchByDirectory: Map<string, string>;
  approvals: TrayApproval[];
  sessions: Session[];
};

const collectLiveData = (): LiveData => {
  const statusById = new Map<string, TraySessionStatus>();
  const branchByDirectory = new Map<string, string>();
  const approvals: TrayApproval[] = [];
  const sessions: Session[] = [];

  let stores;
  try {
    stores = getSyncChildStores();
  } catch {
    return { statusById, branchByDirectory, approvals, sessions };
  }

  for (const [directory, store] of stores.children.entries()) {
    const state = store.getState();
    if (state.vcs?.branch) branchByDirectory.set(normalizeProjectPath(directory) ?? directory, state.vcs.branch);

    for (const session of state.session) {
      if (session?.id) sessions.push(session);
    }

    for (const [sessionId, status] of Object.entries(state.session_status ?? {})) {
      const type = status?.type;
      const mapped: TraySessionStatus = type === 'busy' ? 'busy' : type === 'retry' ? 'retry' : 'idle';
      const existing = statusById.get(sessionId);
      if (!existing || existing === 'idle') statusById.set(sessionId, mapped);
    }

    for (const [sessionId, requests] of Object.entries(state.permission ?? {})) {
      for (const request of requests ?? []) {
        if (!request?.id) continue;
        const sid = request.sessionID || sessionId;
        approvals.push({ kind: 'permission', id: request.id, sessionId: sid, sessionTitle: '', label: permissionLabel(request), directory, canSave: canSavePermission(request.save) });
      }
    }
    for (const [sessionId, requests] of Object.entries(state.form ?? {})) {
      for (const request of requests ?? []) {
        if (!request?.id) continue;
        const sid = request.sessionID || sessionId;
        approvals.push({ kind: 'form', id: request.id, sessionId: sid, sessionTitle: '', label: formLabel(request), directory, canSave: false });
      }
    }
  }

  return { statusById, branchByDirectory, approvals, sessions };
};

const buildSnapshot = (instanceName: string, includeTray: boolean): TraySnapshot => {
  const allSessions = useGlobalSessionsStore.getState().activeSessions;
  const lineage = createSessionLineage(allSessions);
  const collectDescendants = (rootId: string): string[] => (
    lineage.descendantsOf(rootId, 'active').map((session) => session.id)
  );

  const projects = useProjectsStore.getState().projects;
  const worktreesByProject = useSessionUIStore.getState().availableWorktreesByProject;

  const admittedByDir = new Map<string, boolean>();
  const placedByDir = new Map<string, boolean>();
  const isAdmitted = (directory: string | null): boolean => {
    const key = directory ?? '';
    const cached = admittedByDir.get(key);
    if (cached !== undefined) return cached;
    const value = isSessionDirectoryAdmitted(directory, projects, worktreesByProject);
    admittedByDir.set(key, value);
    return value;
  };
  const isPlaced = (directory: string | null): boolean => {
    const key = directory ?? '';
    const cached = placedByDir.get(key);
    if (cached !== undefined) return cached;
    const value = resolveProjectForSessionDirectory(projects, worktreesByProject, directory) !== null;
    placedByDir.set(key, value);
    return value;
  };

  const pinnedIds = useSessionPinnedStore.getState().ids;
  type Sections = { chats: boolean; pinned: boolean; work: boolean };
  const hasRowIn = (session: Session, sections: Sections): boolean => {
    const directory = resolveGlobalSessionDirectory(session);
    const admitted = isAdmitted(directory);
    if (isChatDirectoryPath(directory) || session.projectID === CHAT_DRAFT_PROJECT_ID) {
      return sessionHasSidebarRow(session, { isAdmitted: admitted, isPlaced: sections.chats, isPinned: false, zones: { pinned: false, work: false } });
    }
    return sessionHasSidebarRow(session, {
      isAdmitted: admitted,
      isPlaced: isPlaced(directory),
      isPinned: isSessionPinned(pinnedIds, session.directory, session.id),
      zones: sections,
    });
  };
  const display = useSessionDisplayStore.getState();
  const shownSections: Sections = {
    chats: display.showChatsSection,
    pinned: display.showPinnedSection,
    work: false,
  };
  const allSections: Sections = { chats: true, pinned: true, work: true };

  const openTurnIds = collectOpenTurnSessionIds(useGlobalSessionStatusStore.getState().activeSessionIds, [
    useBackgroundSubagentsStore.getState().sessionIds,
    useBackgroundShellsStore.getState().sessionIds,
    useBackgroundImagesStore.getState().sessionIds,
  ]);
  const hasUnreadTurn = (session: Session): boolean => isSessionUnread(session) && !openTurnIds.has(session.id);

  const dockUnread = allSessions.filter((session) => hasUnreadTurn(session) && hasRowIn(session, shownSections));
  const dockBadgeCount = dockUnread.length;
  const dockUnreadSessions = firstInOrder(dockUnread, 10, (left, right) => (
    (right.time.idle ?? right.time.updated) - (left.time.idle ?? left.time.updated) || left.id.localeCompare(right.id)
  )).map((session) => ({ id: session.id, title: session.title, directory: resolveGlobalSessionDirectory(session) ?? '' }));
  if (!includeTray) {
    return { sessions: [], approvals: [], instanceName, usage: { mode: 'usage', groups: [] }, dockBadgeCount, dockUnreadSessions };
  }

  const live = collectLiveData();
  let titleById: Map<string, string> | null = null;
  const titleOf = (sessionId: string): string => {
    if (titleById === null) {
      titleById = new Map<string, string>();
      for (const session of live.sessions) titleById.set(session.id, session.title);
      for (const session of allSessions) {
        if (session?.id && session.title) titleById.set(session.id, session.title);
      }
    }
    return titleById.get(sessionId) ?? '';
  };

  const globalStatusById = useGlobalSessionStatusStore.getState().statusById;
  const resolveStatus = (id: string): TraySessionStatus => {
    const fromStores = live.statusById.get(id);
    if (fromStores && fromStores !== 'idle') return fromStores;
    return globalStatusById.get(id)?.status.type ?? fromStores ?? 'idle';
  };

  const rollupStatus = (family: string[]): TraySessionStatus => {
    const statuses = family.map((id) => resolveStatus(id));
    if (statuses.includes('busy')) return 'busy';
    if (statuses.includes('retry')) return 'retry';
    return 'idle';
  };

  const sessions: TraySession[] = firstInOrder(
    allSessions.filter((s) => s?.id && !s.parentID).filter((session) => hasRowIn(session, allSections)),
    MAX_SESSIONS,
    compareSessionOrder,
  ).map((session) => {
      const family = [session.id, ...collectDescendants(session.id)];
      const directory = resolveGlobalSessionDirectory(session) ?? '';
      return {
        id: session.id,
        title: session.title || 'Untitled session',
        status: rollupStatus(family),
        branch: directory ? (live.branchByDirectory.get(directory) ?? '') : '',
        unseen: hasUnreadTurn(session) ? 1 : 0,
        hasError: hasUnreadTurn(session) && isSessionUnreadWithError(session),
        directory,
        subtitle: resolveSessionSubtitle(directory, session, projects, worktreesByProject, live.branchByDirectory),
      };
    });

  const approvals = live.approvals
    .filter((approval) => isAdmitted(approval.directory))
    .map((approval) => ({ ...approval, sessionTitle: titleOf(approval.sessionId) }));
  const seen = new Set(approvals.map((approval) => approval.id));
  for (const [sessionId, pending] of useGlobalBlockingRequestsStore.getState().bySession) {
    if (!isAdmitted(pending.directory)) continue;
    const sessionTitle = titleOf(sessionId);
    for (const request of pending.permissions) {
      if (seen.has(request.id)) continue;
      seen.add(request.id);
      approvals.push({ kind: 'permission', id: request.id, sessionId, sessionTitle, label: permissionLabel(request), directory: pending.directory, canSave: canSavePermission(request.save) });
    }
    for (const request of pending.forms) {
      if (seen.has(request.id)) continue;
      seen.add(request.id);
      approvals.push({ kind: 'form', id: request.id, sessionId, sessionTitle, label: formLabel(request), directory: pending.directory, canSave: false });
    }
    for (const question of pending.questions) {
      if (seen.has(question.id)) continue;
      seen.add(question.id);
      approvals.push({ kind: 'form', id: question.id, sessionId, sessionTitle, label: formLabel(question), directory: pending.directory, canSave: false });
    }
  }

  return {
    sessions,
    approvals,
    instanceName, usage: buildUsage(), dockBadgeCount, dockUnreadSessions,
  };
};

export const useTraySync = (): void => {
  React.useEffect(() => {
    if (!isTrayPlatform() || !canUseElectronDesktopIPC()) return;
    const trayEnabled = isTrayEnabled();

    let disposed = false;
    let lastSerialized = '';
    let flushTimer: number | null = null;
    let instanceName = '';
    const flushNow = () => {
      if (disposed) return;
      const snapshot = buildSnapshot(instanceName, trayEnabled);
      const serialized = JSON.stringify(snapshot);
      if (serialized === lastSerialized) return;
      lastSerialized = serialized;
      void invokeDesktop('desktop_tray_update', snapshot);
    };

    const scheduleFlush = () => {
      if (disposed || flushTimer !== null) return;
      flushTimer = window.setTimeout(() => {
        flushTimer = null;
        flushNow();
      }, FLUSH_DEBOUNCE_MS);
    };

    const unsubscribeGlobal = useGlobalSessionsStore.subscribe(() => scheduleFlush());
    const unsubscribeGlobalStatus = useGlobalSessionStatusStore.subscribe(() => scheduleFlush());
    const unsubscribeSubagents = useBackgroundSubagentsStore.subscribe(() => scheduleFlush());
    const unsubscribeShells = useBackgroundShellsStore.subscribe(() => scheduleFlush());
    const unsubscribeImages = useBackgroundImagesStore.subscribe(() => scheduleFlush());
    const unsubscribeProjects = useProjectsStore.subscribe(() => scheduleFlush());
    const unsubscribeWorktrees = useSessionUIStore.subscribe(() => scheduleFlush());
    const unsubscribePins = useSessionPinnedStore.subscribe(() => scheduleFlush());
    const unsubscribeSections = useSessionDisplayStore.subscribe((state, previous) => {
      if (state.showChatsSection !== previous.showChatsSection
        || state.showPinnedSection !== previous.showPinnedSection
        || state.showWorkSection !== previous.showWorkSection) {
        scheduleFlush();
      }
    });
    const stopBadgeSync = () => {
      disposed = true;
      if (flushTimer !== null) window.clearTimeout(flushTimer);
      unsubscribeGlobal();
      unsubscribeGlobalStatus();
      unsubscribeSubagents();
      unsubscribeShells();
      unsubscribeImages();
      unsubscribeProjects();
      unsubscribeWorktrees();
      unsubscribePins();
      unsubscribeSections();
    };

    if (!trayEnabled) {
      flushNow();
      return stopBadgeSync;
    }

    void resolveInstanceName().then((name) => {
      if (disposed) return;
      instanceName = name;
      flushNow();
    });

    const storeUnsubs = new Map<string, () => void>();

    const rebindStores = () => {
      if (disposed) return;
      let stores;
      try {
        stores = getSyncChildStores();
      } catch {
        return;
      }
      const live = new Set<string>();
      for (const [directory, store] of stores.children.entries()) {
        live.add(directory);
        if (!storeUnsubs.has(directory)) {
          storeUnsubs.set(directory, store.subscribe(() => scheduleFlush()));
        }
      }
      for (const [directory, unsub] of storeUnsubs) {
        if (!live.has(directory)) {
          unsub();
          storeUnsubs.delete(directory);
        }
      }
    };

    let unsubscribeRegistry: (() => void) | null = null;
    try {
      unsubscribeRegistry = getSyncChildStores().subscribeRegistry(() => {
        rebindStores();
        scheduleFlush();
      });
    } catch {
      // Sync provider not mounted yet — the fallback poll below recovers.
    }
    rebindStores();

    const unsubscribeGit = useGitStore.subscribe(() => scheduleFlush());
    const unsubscribeGlobalRequests = useGlobalBlockingRequestsStore.subscribe(() => scheduleFlush());
    const unsubscribeSessionOrder = useSessionOrderingStore.subscribe(() => scheduleFlush());


    const interval = window.setInterval(() => { rebindStores(); flushNow(); }, POLL_INTERVAL_MS);

    flushNow();

    return () => {
      stopBadgeSync();
      window.clearInterval(interval);
      unsubscribeGit();
      unsubscribeGlobalRequests();
      unsubscribeSessionOrder();
      unsubscribeRegistry?.();
      for (const unsub of storeUnsubs.values()) unsub();
      storeUnsubs.clear();
    };
  }, []);

  React.useEffect(() => {
    if (!isTrayPlatform() || !canUseElectronDesktopIPC()) return;
    const bridge = (window as unknown as { __PIALO_DESKTOP__?: DesktopBridgeGlobal }).__PIALO_DESKTOP__;
    const listen = bridge?.listen;
    if (typeof listen !== 'function') return;

    const handle = (action: TrayAction) => {
      switch (action.type) {
        case 'mark-all-read':
          void ensureGlobalSessionsLoaded().then(() => markAllSessionsViewed()).catch(() => {});
          break;
        case 'menu-opened':
          break;
        case 'respond-permission':
          void respondToPermission(action.sessionId, action.id, action.response).catch(() => {
            toast.error('Failed to respond to permission request');
          });
          break;
      }
    };

    let unlisten: null | (() => void | Promise<void>) = null;
    let disposed = false;
    listen(TRAY_ACTION_EVENT, (evt) => {
      const action = evt?.payload as TrayAction | undefined;
      if (!action || typeof action !== 'object' || typeof action.type !== 'string') return;
      handle(action);
    })
      .then((fn) => {
        if (disposed) {
          fn();
          return;
        }
        unlisten = fn;
        void invokeDesktop('desktop_tray_actions_ready');
      })
      .catch(() => {   });

    return () => {
      disposed = true;
      try {
        const result = unlisten?.();
        if (result instanceof Promise) void result.catch(() => {});
      } catch {
        // ignore
      }
    };
  }, []);
};
