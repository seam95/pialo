import { SidebarTerminalActivity } from './SidebarTerminalActivity';
import React from 'react';
import type { Session } from '@/lib/pi/model';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { usePrefetchSessionMessages } from '@/sync/use-sync';

import { getRuntimeKey } from '@/lib/runtime-switch';

import { useArchivedAutoFolders } from '../folders/useArchivedAutoFolders';
import { ProjectSessionSelectionEffect } from '../projects/useProjectSessionSelection';
import type { WorktreeMetadata } from '@/types/worktree';
import { buildActiveSessionNode, useSessionProjectCollection } from './sessionCollection';
import { useChildStoreManager } from '@/sync/sync-context';
import { useGlobalSyncStore } from '@/sync/global-sync-store';
import { createSessionOwnershipIndex } from '../sessions/sessionOwnership';
import { useProjectSessionLists } from '../projects/useProjectSessionLists';
import { useSessionSidebarSections } from '../projects/useSessionSidebarSections';
import { SessionPrefetchProvider } from './useSessionPrefetch';
import { isPathWithinProject, normalizePath } from '../utils';
import type { SessionGroup } from '../types';
import { SessionProjectScroller, type SessionProjectListProps } from '../projects/SessionProjectScroller';
import { useSessionGrouping, resolveRenderedGroupKey } from '../projects/useSessionGrouping';
import { SessionBulkActions } from '../folders/SessionBulkActions';
import { useSessionFoldersStore } from '@/stores/useSessionFoldersStore';
import { isWorkExpanded, type useSessionProjectViewState } from '../projects/useSessionProjectViewState';
import { resolveSidebarGrouping, useSessionDisplayStore } from '@/stores/useSessionDisplayStore';
import { holdOrder, rankByLatestActivity } from './projectSort';
import type { DeleteSessionConfirmState } from '../sessions/useSessionActions';
import { useCollapsedParents } from '../sessions/useCollapsedParents';
import { getChatsRootFromDirectory, isChatDirectoryPath } from '@/lib/chatDirectories';
import { useChatsRoot } from '@/hooks/useChatsRoot';
import { useReleaseHeldOrder } from '@/hooks/useReleaseHeldOrder';
import { isCapacitorApp } from '@/lib/platform';
import { deriveTimelineActivityItems } from '../recent/activitySections';
import { resolveSidebarSessionLocations } from '../recent/sessionLocation';
import { buildSessionSidebarRowModel, PROJECTS_CAPTION_COLLAPSE_KEY, sessionExpansionKey, sidebarSectionActivityKey, type SessionSidebarBlock, type SessionSidebarWorkEntry } from '../sessionSidebarRowModel';
import { useSidebarBlockDragStore } from './blockDrag';
import { resolveSidebarSectionMembership, resolveVisibleSidebarSections } from '../sections/sectionMembership';
import { buildSidebarWorkFacts } from '../sections/workFacts';
import { useSidebarLiveFacts, useSidebarSectionsNow } from '../sections/useSidebarLiveFacts';
import { useSidebarSectionsUiStore } from '../sections/sectionActions';
import { DEFAULT_PIN_LIST, sidebarSectionReadsLiveState, type SidebarWorkFacts } from '@/lib/sidebarSections';
import { useRemovingWorktreePaths } from '@/lib/worktrees/worktreeRemovalState';
import { buildSessionRootIndex, buildSidebarWorkIndex, buildWorktreeArchiveAnchors, isFiledInFolder, isGroupWork, orderInWorkWorks, orderSidebarWorks, projectsSessionRows, type SidebarFolderMembership, type SidebarWorkRef } from '../works/sidebarWorks';
import { getSessionLifecycleOrderValue } from '@/sync/session-ordering';
import { useSessionDraftsStore, type SessionDraft } from '@/stores/useSessionDraftsStore';
import { useSidebarGroupStatus } from './useSidebarGroupStatus';
import { getGroupFolderOwnerKey, getSessionFolderOwnerKey, getSessionFolderScopes } from '../sessions/sessionFolderIdentity';
import { SessionRowOrderProvider } from '../sessions/sessionRowOrder';
import { canRequestNativeDirectoryAccess } from '@/lib/desktop';

import { isSessionInWork } from '@/lib/sessionWorkMetadata';
import { useClosePinnedWork } from '../works/useClosePinnedWork';
import { getSessionPinList, isSessionPinned } from '@/lib/sessionPins';


const _SIDEBAR_MISSING_CHANGE_REQUEST_RETURN_MS = 60_000;

const EMPTY_ZONE_ITEMS: ReturnType<typeof deriveTimelineActivityItems> = [];
const EMPTY_WORK_ENTRIES: readonly SessionSidebarWorkEntry[] = [];
const EMPTY_IDS: ReadonlySet<string> = new Set();
const NO_DRAFTS: readonly SessionDraft[] = [];
const NO_SESSIONS: readonly Session[] = [];
type ZoneWorks = { pinned: readonly Session[]; pinnedWorktrees: readonly SidebarWorkRef[]; work: readonly SidebarWorkRef[] };
const EMPTY_ZONE_WORKS: ZoneWorks = { pinned: [], pinnedWorktrees: [], work: [] };

type Project = {
  id: string;
  path: string;
  label?: string;
  normalizedPath: string;
  icon?: string;
  color?: string;
  iconImage?: { mime: string; updatedAt: number; source: 'custom' | 'auto' };
  iconBackground?: string;
};

type SessionProjectCollectionProps = {
  topology: {
    projects: Project[];
    availableWorktreesByProject: Map<string, WorktreeMetadata[]>;
    knownDirectories: Set<string>;
    worktreeMetadata: Map<string, WorktreeMetadata>;
    gitBranches: Map<string, string | null>;
    projectRepoStatus: Map<string, boolean | null>;
    projectRootBranches: Map<string, string | null>;
    lastRepoStatus: boolean;
  };
  view: {
    isVisible: boolean;
    activeProjectId: string | null;
    homeDirectory: string | null;
    mobileVariant: boolean;
    hideDirectoryControls: boolean;
    showOnlyMainWorkspace: boolean;
    isDesktopShellRuntime: boolean;
    projectSortOrder: import('@/stores/useSessionDisplayStore').ProjectSortOrder;
    emptyState: React.ReactNode;
    isSessionsLoading: boolean;
    isWorktreeTopologyLoading: boolean;
    unresolvedWorktreeProjectPaths: ReadonlySet<string>;
    projectView: ReturnType<typeof useSessionProjectViewState>['state'];
    renderList?: (props: SessionProjectListProps) => React.ReactNode;
  };
  actions: {
    rowActions: {
      allowReselect: boolean;
      onSessionSelected?: (sessionId: string) => void;
    };
    alwaysShowActions: boolean;
    setActiveProjectIdOnly: (id: string) => void;
    setSessionSwitcherOpen: (open: boolean) => void;
    openNewSessionDraft: (options?: { selectedProjectId?: string | null; directoryOverride?: string | null; preserveDirectoryOverride?: boolean }) => void;
    openNewWorktreeDialog: () => void;
    openWorktreesPage: (id: string) => void;
    openProjectEditDialog: (id: string) => void;
    removeProject: (id: string) => void;
    reorderProjects: (fromIndex: number, toIndex: number) => void;
    renderProjectStatusIndicator?: (projectId: string, groups: SessionGroup[]) => React.ReactNode;
    initialActiveSessionByProject: Map<string, string>;
    persistActiveSessionByProject: (value: Map<string, string>) => void;
    projectViewActions: Pick<
      ReturnType<typeof useSessionProjectViewState>['actions'],
      'toggleGroup' | 'toggleWork' | 'toggleProject' | 'setCollapsedActivities'
    >;
  };
};

const VisibleSessionProjects: React.FC<SessionProjectCollectionProps> = ({ topology, view, actions }) => {
  const { alwaysShowActions, projectViewActions, rowActions, ...scrollerActions } = actions;
  const foldersMap = useSessionFoldersStore((state) => state.foldersMap);
  const collapsedFolderIds = useSessionFoldersStore((state) => state.collapsedFolderIds);
  const createFolder = useSessionFoldersStore((state) => state.createFolder);
  const addSessionToFolder = useSessionFoldersStore((state) => state.addSessionToFolder);
  const projectView = view.projectView;
  const { toggleGroup, toggleWork, toggleProject, setCollapsedActivities } = projectViewActions;
  const collection = useSessionProjectCollection({ knownDirectories: topology.knownDirectories, isVisible: true });
  const authoritativeProjects = useGlobalSyncStore((state) => state.projects);
  const ownership = React.useMemo(
    () => createSessionOwnershipIndex(collection.sessions, topology.projects, topology.availableWorktreesByProject, collection.archivedSessions, authoritativeProjects),
    [authoritativeProjects, collection.archivedSessions, collection.sessions, topology.availableWorktreesByProject, topology.projects],
  );
  const [visibleSessionCountByGroup, setVisibleSessionCountByGroup] = React.useState<Map<string, number>>(new Map());
  const [visibleActivityCountByKey, setVisibleActivityCountByKey] = React.useState<Map<string, number>>(new Map());
  const showMoreGroupSessions = React.useCallback((groupId: string, currentVisibleCount: number, increment = 7) => {
    setVisibleSessionCountByGroup((current) => new Map(current).set(groupId, currentVisibleCount + increment));
  }, []);
  const resetGroupSessionLimit = React.useCallback((groupId: string) => {
    setVisibleSessionCountByGroup((current) => {
      if (!current.has(groupId)) return current;
      const next = new Map(current);
      next.delete(groupId);
      return next;
    });
  }, []);
  React.useEffect(() => {
    setVisibleSessionCountByGroup((current) => {
      if (current.size === 0) return current;
      const isCollapsedKey = (key: string): boolean => (
        projectView.collapsedGroups.has(key)
        || [...projectView.collapsedProjects].some((projectId) => key.startsWith(`${projectId}:`))
      );
      const stale = [...current.keys()].filter(isCollapsedKey);
      if (stale.length === 0) return current;
      const next = new Map(current);
      for (const key of stale) next.delete(key);
      return next;
    });
  }, [projectView.collapsedGroups, projectView.collapsedProjects]);
  const showChatsSection = useSessionDisplayStore((state) => state.showChatsSection);
  const projectDisplayMode = useSessionDisplayStore((state) => state.projectDisplayMode);
  const singleProjectId = useSessionDisplayStore((state) => state.singleProjectId);
  const setSingleProjectId = useSessionDisplayStore((state) => state.setSingleProjectId);
  const sidebarGrouping = useSessionDisplayStore(resolveSidebarGrouping);
  const keepWorkInPlaceSetting = useSessionDisplayStore((state) => state.keepWorkInPlace);
  const timeGrouping = sidebarGrouping === 'time';
  const supportsSingleProjectMode = !isCapacitorApp();
  const singleProjectMode = supportsSingleProjectMode && projectDisplayMode === 'single' && !timeGrouping;
  const keepWorkInPlace = keepWorkInPlaceSetting;
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editingRowKey, setEditingRowKey] = React.useState<string | null>(null);
  const [editTitle, setEditTitle] = React.useState('');
  const [openSidebarMenuKey, setOpenSidebarMenuKey] = React.useState<string | null>(null);
  const [deleteSessionConfirm, setDeleteSessionConfirm] = React.useState<DeleteSessionConfirmState>(null);
  const [folderRename, setFolderRename] = React.useState<{ scopeKey: string; folderId: string; draft: string } | null>(null);
  const startFolderRename = React.useCallback((scopeKey: string, folder: { id: string; name: string }) => {
    setFolderRename({ scopeKey, folderId: folder.id, draft: folder.name });
  }, []);
  const setFolderRenameDraft = React.useCallback((draft: string) => {
    setFolderRename((current) => current ? { ...current, draft } : null);
  }, []);
  const clearFolderRename = React.useCallback(() => setFolderRename(null), []);
  const { collapsedParents, toggleParent } = useCollapsedParents();
  const setCurrentSession = useSessionUIStore((state) => state.setCurrentSession);
  const selectSessionForProject = React.useCallback((sessionId: string, sessionDirectory: string | null) => {
    if (sessionId === useSessionUIStore.getState().currentSessionId) return;
    setCurrentSession(sessionId, sessionDirectory);
  }, [setCurrentSession]);
  const prefetchSession = usePrefetchSessionMessages();
  const { buildGroupedSessions, getGroupingSessions } = useSessionGrouping({
    homeDirectory: view.homeDirectory,
    worktreeMetadata: topology.worktreeMetadata,
    pinnedSessionIds: collection.pinnedSessionIds,
    sessionOrderRanks: collection.sessionOrderRanks,
    gitBranches: topology.gitBranches,
    sessionById: collection.sessionById,
    childrenMap: collection.childrenMap,
    nestedSessionIds: collection.nestedSessionIds,
    sessionOwners: ownership.bySessionId,
  });
  const knownChatsRoot = useChatsRoot();
  const { getSessionsForProject, getArchivedSessionsForProject } = useProjectSessionLists({ ownership });
  const chatGroup = React.useMemo<SessionGroup | null>(() => {
    const chatsRoot = knownChatsRoot
      ?? collection.chatSessions.map((session) => getChatsRootFromDirectory(session.directory)).find(Boolean)
      ?? null;
    if (!chatsRoot) return null;
    const folderScopes = Array.from(new Set([
      chatsRoot,
      ...collection.chatSessions.map((session) => normalizePath(session.directory ?? null)).filter(Boolean),
    ])).filter((directory): directory is string => Boolean(directory))
      .map((directory) => ({ scopeKey: directory, directory }));
    return {
      id: 'managed-chats',
      label: '',
      branch: null,
      description: null,
      isMain: true,
      worktree: null,
      directory: chatsRoot,
      folderScopeKey: chatsRoot,
      folderScopes,
      draftTarget: 'chat',
      sessions: collection.chatSessions
        .filter((session) => !session.time?.archived && !collection.nestedSessionIds.has(session.id))
        .map((session) => buildActiveSessionNode(collection.childrenMap, session)),
    };
  }, [collection.chatSessions, collection.childrenMap, collection.nestedSessionIds, knownChatsRoot]);
  const { projectSections, flatSectionsForRender } = useSessionSidebarSections({
    normalizedProjects: topology.projects,
    getSessionsForProject,
    getArchivedSessionsForProject,
    availableWorktreesByProject: topology.availableWorktreesByProject,
    projectRepoStatus: topology.projectRepoStatus,
    projectRootBranches: topology.projectRootBranches,
    gitBranches: topology.gitBranches,
    sessionOrderRanks: collection.sessionOrderRanks,
    lastRepoStatus: topology.lastRepoStatus,
    buildGroupedSessions,
    getGroupingSessions,
  });


  const groupWorktreeSessions = useSessionDisplayStore((state) => state.groupWorktreeSessions);
  const sessionRows = !groupWorktreeSessions;
  const childStores = useChildStoreManager();
  const sectionsSource = groupWorktreeSessions ? projectSections : flatSectionsForRender;
  const sectionsForSidebarRender = React.useMemo(() => sectionsSource.map((section) => (
    section.groups.some((group) => group.isArchivedBucket)
      ? { ...section, groups: section.groups.filter((group) => !group.isArchivedBucket) }
      : section
  )), [sectionsSource]);
  const getFolderScopesForProject = React.useCallback((projectId: string) => {
    const section = flatSectionsForRender.find((entry) => entry.project.id === projectId);
    return section?.groups.find((group) => !group.isArchivedBucket)?.folderScopes ?? [];
  }, [flatSectionsForRender]);
  useArchivedAutoFolders({
    enabled: true,
    normalizedProjects: topology.projects,
    ownership,
    isSessionsLoading: view.isSessionsLoading,
    hasAuthoritativeGlobalSessions: collection.hasAuthoritativeGlobalSessions,
    isWorktreeTopologyLoading: view.isWorktreeTopologyLoading,
    unresolvedWorktreeProjectPaths: view.unresolvedWorktreeProjectPaths,
    foldersMap,
    createFolder,
    addSessionToFolder,
  });
  const sessionOrderIndex = React.useMemo(
    () => new Map(collection.orderedSessions.map((session, index) => [session.id, index])),
    [collection.orderedSessions],
  );
  const [heldProjectOrder, setHeldProjectOrder] = React.useState<readonly string[] | null>(null);
  const shownProjectOrderRef = React.useRef<readonly string[]>([]);
  const holdsProjectOrder = view.projectSortOrder === 'recent';
  const releaseHeldOrders = React.useCallback(() => {
    collection.releaseSessionOrder();
    setHeldProjectOrder(null);
  }, [collection.releaseSessionOrder]);
  React.useEffect(() => {
    if (!holdsProjectOrder) setHeldProjectOrder(null);
  }, [holdsProjectOrder]);
  useReleaseHeldOrder({
    release: releaseHeldOrders,
    visible: view.isVisible,
    pinnedSessionIds: collection.pinnedSessionIds,
  });
  const orderedSectionsForRender = React.useMemo(() => {
    const ranked = rankByLatestActivity(sectionsForSidebarRender, view.projectSortOrder, (section) => section.project.id, ownership.sessionsByProject);
    return [...(heldProjectOrder && holdsProjectOrder ? holdOrder(ranked, heldProjectOrder, (section) => section.project.id) : ranked)];
  }, [heldProjectOrder, holdsProjectOrder, ownership.sessionsByProject, sectionsForSidebarRender, view.projectSortOrder]);
  React.useEffect(() => {
    shownProjectOrderRef.current = orderedSectionsForRender.map((section) => section.project.id);
  }, [orderedSectionsForRender]);
  const sessionWorkEnabled = false;
  const showWorkSection = useSessionDisplayStore((state) => state.showWorkSection);
  const showPinnedSection = useSessionDisplayStore((state) => state.showPinnedSection);
  const detailedZoneRows = useSessionDisplayStore((state) => state.detailedZoneRows);
  const savedSections = useSessionDisplayStore((state) => state.sections);
  const hiddenSections = useSessionDisplayStore((state) => state.hiddenSections);
  const sectionDraft = useSidebarSectionsUiStore((state) => state.draft);
  const sectionDraftIsNew = useSidebarSectionsUiStore((state) => state.draftIsNew);
  const visibleSections = React.useMemo(() => resolveVisibleSidebarSections({
    sections: savedSections,
    hiddenSections,
    draft: sectionDraft,
    draftIsNew: sectionDraftIsNew,
    show: { chats: showChatsSection, pinned: showPinnedSection, work: sessionWorkEnabled && showWorkSection },
    keepWorkInPlace,
  }), [hiddenSections, keepWorkInPlace, savedSections, sectionDraft, sectionDraftIsNew, sessionWorkEnabled, showChatsSection, showPinnedSection, showWorkSection]);
  const showPinned = visibleSections.some((section) => section.kind === 'pinned');
  const showWork = visibleSections.some((section) => section.kind === 'work');
  const customTimeSections = visibleSections.some((section) => section.kind === 'custom' && section.section.grouping === 'time');
  const liveFacts = useSidebarLiveFacts(view.isVisible && visibleSections.some((section) => (
    section.kind === 'custom' && section.section.grouping === 'time' && sidebarSectionReadsLiveState(section.section.filter)
  )));
  const sectionsNow = useSidebarSectionsNow(view.isVisible && visibleSections.some((section) => (
    section.kind === 'custom' && section.section.grouping === 'time' && section.section.filter.activity !== 'any'
  )));
  const workIndex = React.useMemo(() => buildSidebarWorkIndex(projectSections, sessionRows), [projectSections, sessionRows]);
  const worktreeArchiveAnchors = React.useMemo(() => buildWorktreeArchiveAnchors({
    groupWorks: workIndex.groupWorks.filter((ref) => !projectsSessionRows(ref.group, sessionRows)),
    archivedSessions: collection.archivedSessions,
    orderedSessions: collection.orderedSessions,
    orderValueOf: (session) => getSessionLifecycleOrderValue(session, collection.sessionOrderRanks),
    isPinned: (session) => isSessionPinned(collection.pinnedSessionIds, session.directory, session.id),
  }), [collection.archivedSessions, collection.orderedSessions, collection.pinnedSessionIds, collection.sessionOrderRanks, sessionRows, workIndex]);
  const rootSessionIds = React.useMemo(() => new Set(collection.rootSessions.map((session) => session.id)), [collection.rootSessions]);
  const sessionRootIndex = React.useMemo(
    () => buildSessionRootIndex(collection.rootSessions, collection.childrenMap),
    [collection.childrenMap, collection.rootSessions],
  );
  const storedDrafts = useSessionDraftsStore((state) => (state.runtimeKey === getRuntimeKey() ? state.drafts : NO_DRAFTS));
  const openDraftDirectory = useSessionUIStore((state) => (
    !state.currentSessionId && state.newSessionDraft.open && state.newSessionDraft.target === 'project'
      ? normalizePath(state.newSessionDraft.directoryOverride ?? null)
      : null
  ));
  const draftPlacement = React.useMemo(() => {
    const byGroupKey = new Map<string, SessionDraft[]>();
    const rootDrafts: Array<{ draft: SessionDraft; projectId: string }> = [];
    const drafts = [...storedDrafts].sort((left, right) => right.updatedAt - left.updatedAt);
    for (const draft of drafts) {
      const directory = normalizePath(draft.directory);
      if (!directory) continue;
      const section = projectSections.find((entry) => entry.project.id === draft.projectId)
        ?? projectSections
          .filter((entry) => isPathWithinProject(directory, entry.project.normalizedPath))
          .sort((left, right) => right.project.normalizedPath.length - left.project.normalizedPath.length)[0];
      if (!section) continue;
      const worktreeGroup = section.groups.find((group) => isGroupWork(group) && isPathWithinProject(directory, group.directory));
      const group = worktreeGroup ?? section.groups.find((entry) => entry.isMain);
      if (!group) continue;
      const groupKey = resolveRenderedGroupKey(sectionsForSidebarRender, section.project.id, `${section.project.id}:${group.id}`);
      byGroupKey.set(groupKey, [...(byGroupKey.get(groupKey) ?? []), draft]);
      if (!worktreeGroup) rootDrafts.push({ draft, projectId: section.project.id });
    }
    return { byGroupKey, rootDrafts };
  }, [projectSections, sectionsForSidebarRender, storedDrafts]);
  const removingWorktreePaths = useRemovingWorktreePaths();
  const lastWorkKeysRef = React.useRef<readonly string[]>([]);
  const isPinnedWork = React.useCallback((ref: SidebarWorkRef): boolean => {
    if (ref.kind === 'group') return ref.group.worktree?.pinnedAt !== undefined;
    const root = collection.sessionById.get(ref.rootSessionId);
    return Boolean(root && isSessionPinned(collection.pinnedSessionIds, root.directory, root.id));
  }, [collection.pinnedSessionIds, collection.sessionById]);
  const pinnedSessionsInWork = React.useMemo(() => {
    if (!sessionWorkEnabled) return NO_SESSIONS;
    const sessions = collection.orderedSessions.filter((session) => {
      if (session.parentID || session.time?.archived || !isSessionInWork(session)) return false;
      if (isSessionPinned(collection.pinnedSessionIds, session.directory, session.id)) return true;
      const root = sessionRootIndex.get(session.id);
      const ref = workIndex.bySessionId.get(session.id) ?? (root ? workIndex.bySessionId.get(root) : undefined);
      return ref !== undefined && isPinnedWork(ref);
    });
    return sessions.length > 0 ? sessions : NO_SESSIONS;
  }, [collection.orderedSessions, collection.pinnedSessionIds, isPinnedWork, sessionRootIndex, sessionWorkEnabled, workIndex]);
  useClosePinnedWork(pinnedSessionsInWork);
  const { getTimeOrderedSessions } = collection;
  const sectionCandidates = React.useMemo(() => {
    const sessionRef = (session: Session): SidebarWorkRef => {
      const ref = workIndex.bySessionId.get(session.id);
      return ref?.kind === 'session' && ref.rootSessionId === session.id
        ? ref
        : { kind: 'session', key: `session:${session.id}`, projectId: ownership.bySessionId.get(session.id)?.projectId ?? null, rootSessionId: session.id };
    };
    const pinnedSessions = showPinned
      ? collection.orderedSessions.filter((session) => rootSessionIds.has(session.id)
        && !session.time?.archived
        && !isChatDirectoryPath(session.directory)
        && isSessionPinned(collection.pinnedSessionIds, session.directory, session.id)
        && (getSessionPinList(session) ?? DEFAULT_PIN_LIST) === DEFAULT_PIN_LIST)
      : [];
    const pinnedWorktrees = showPinned
      ? workIndex.groupWorks
        .filter((ref) => !projectsSessionRows(ref.group, sessionRows) && ref.group.worktree?.pinnedAt !== undefined && (ref.group.worktree.pinList ?? DEFAULT_PIN_LIST) === DEFAULT_PIN_LIST)
        .sort((left, right) => (right.group.worktree?.pinnedAt ?? 0) - (left.group.worktree?.pinnedAt ?? 0))
      : [];
    const work = showWork
      ? orderInWorkWorks(collection.orderedSessions, workIndex, sessionRootIndex, isChatDirectoryPath).filter((ref) => !isPinnedWork(ref))
      : [];
    const begun = showWork
      ? workIndex.groupWorks.filter((ref) => ref.group.sessions.length === 0 && !isPinnedWork(ref) && !work.some((entry) => entry.key === ref.key) && (
        draftPlacement.byGroupKey.has(ref.key)
        || Boolean(openDraftDirectory && isPathWithinProject(openDraftDirectory, normalizePath(ref.group.directory ?? null)))
      ))
      : [];
    const listed = [...begun, ...work];
    if (showWork && removingWorktreePaths.size > 0) {
      const listedKeys = new Set(listed.map((ref) => ref.key));
      lastWorkKeysRef.current.forEach((key, index) => {
        if (listedKeys.has(key)) return;
        const ref = workIndex.groupWorks.find((entry) => entry.key === key);
        const path = normalizePath(ref?.group.directory ?? null);
        if (ref && path && removingWorktreePaths.has(path)) listed.splice(Math.min(index, listed.length), 0, ref);
      });
    }
    let all: SidebarWorkRef[] = [];
    if (customTimeSections) {
      all = orderSidebarWorks(getTimeOrderedSessions(), workIndex, (session) => (
        !session.time?.archived && !isChatDirectoryPath(session.directory)
      ), worktreeArchiveAnchors);
      const seen = new Set(all.map((ref) => ref.key));
      const _unstarted = workIndex.groupWorks.filter((ref) => !seen.has(ref.key));
    }
    return { pinned: [...pinnedSessions.map(sessionRef), ...pinnedWorktrees], work: listed, all };
  }, [collection.orderedSessions, getTimeOrderedSessions, collection.pinnedSessionIds, customTimeSections, draftPlacement, isPinnedWork, openDraftDirectory, ownership.bySessionId, removingWorktreePaths, rootSessionIds, sessionRootIndex, sessionRows, showPinned, showWork, workIndex, worktreeArchiveAnchors]);
  const projectIds = React.useMemo(() => new Set(projectSections.map((section) => section.project.id)), [projectSections]);
  const folderByMember = React.useMemo(() => {
    const byMember = new Map<string, SidebarFolderMembership>();
    for (const project of topology.projects) {
      for (const folder of foldersMap[project.normalizedPath] ?? []) {
        for (const memberId of folder.sessionIds) byMember.set(memberId, { folderId: folder.id, projectId: project.id });
      }
    }
    return byMember;
  }, [foldersMap, topology.projects]);
  const membership = React.useMemo(() => {
    const context = { sessionById: collection.sessionById, childrenMap: collection.childrenMap, live: liveFacts, folderByMember };
    const factsByKey = new Map<string, SidebarWorkFacts>();
    return resolveSidebarSectionMembership({
      sections: visibleSections,
      pinned: sectionCandidates.pinned,
      work: sectionCandidates.work,
      all: sectionCandidates.all,
      projectIds,
      factsOf: (ref) => {
        const cached = factsByKey.get(ref.key);
        if (cached) return cached;
        const facts = buildSidebarWorkFacts(ref, context);
        factsByKey.set(ref.key, facts);
        return facts;
      },
      now: Math.max(sectionsNow, Date.now()),
    });
  }, [collection.childrenMap, collection.sessionById, folderByMember, liveFacts, projectIds, sectionCandidates, sectionsNow, visibleSections]);
  React.useEffect(() => {
    if (!sectionDraft) return;
    const count = sectionDraft.grouping === 'project'
      ? membership.projectGroups.get(sectionDraft.id)?.length ?? 0
      : membership.custom.get(sectionDraft.id)?.length ?? 0;
    if (useSidebarSectionsUiStore.getState().draftMatchCount !== count) useSidebarSectionsUiStore.setState({ draftMatchCount: count });
  }, [membership, sectionDraft]);
  const zoneWorks = React.useMemo((): ZoneWorks => {
    const pinned = membership.pinned.flatMap((ref) => {
      if (ref.kind !== 'session') return [];
      const session = collection.sessionById.get(ref.rootSessionId);
      return session ? [session] : [];
    });
    const pinnedWorktrees = membership.pinned.filter((ref) => ref.kind === 'group');
    if (pinned.length === 0 && pinnedWorktrees.length === 0 && membership.work.length === 0) return EMPTY_ZONE_WORKS;
    return { pinned, pinnedWorktrees, work: membership.work };
  }, [collection.sessionById, membership]);
  React.useEffect(() => {
    lastWorkKeysRef.current = zoneWorks.work.map((ref) => ref.key);
  }, [zoneWorks]);
  const worktreeWorkKeys = React.useMemo(() => new Set(workIndex.groupWorks.map((ref) => ref.key)), [workIndex]);
  const collapsedGroups = React.useMemo(() => {
    if (worktreeWorkKeys.size === 0) return projectView.collapsedGroups;
    const next = new Set(projectView.collapsedGroups);
    for (const key of worktreeWorkKeys) {
      if (isWorkExpanded(projectView.workExpansion, key)) next.delete(key);
      else next.add(key);
    }
    return next;
  }, [projectView.collapsedGroups, projectView.workExpansion, worktreeWorkKeys]);
  const toggleGroupOrWork = React.useCallback((key: string) => {
    if (worktreeWorkKeys.has(key)) toggleWork(key);
    else toggleGroup(key);
  }, [toggleGroup, toggleWork, worktreeWorkKeys]);
  const workSessions = React.useMemo(
    () => zoneWorks.work.length === 0 ? [] : collection.orderedSessions.filter((session) => (
      !session.parentID && !session.time?.archived && !isChatDirectoryPath(session.directory) && isSessionInWork(session)
    )),
    [collection.orderedSessions, zoneWorks.work.length],
  );
  const buildZoneItems = React.useCallback((zone: readonly Session[]) => {
    if (zone.length === 0) return EMPTY_ZONE_ITEMS;
    const locations = resolveSidebarSessionLocations({
      sessions: [...zone],
      projects: topology.projects,
      ownerBySessionId: ownership.bySessionId,
      availableWorktreesByProject: topology.availableWorktreesByProject,
      gitBranches: topology.gitBranches,
      homeDirectory: view.homeDirectory,
      rootBranchByProjectId: topology.projectRootBranches,
      hideBranchMatchingProjectLabel: false,
    });
    const nodes = new Map(zone.map((session) => [session.id, {
      ...buildActiveSessionNode(collection.childrenMap, session),
      worktree: locations.get(session.id)?.worktree ?? null,
    }]));
    return deriveTimelineActivityItems({
      sessions: zone,
      getSessionLocation: (sessionId) => locations.get(sessionId) ?? null,
      getSessionNode: (session) => nodes.get(session.id) ?? buildActiveSessionNode(collection.childrenMap, session),
    });
  }, [collection.childrenMap, ownership.bySessionId, topology.availableWorktreesByProject, topology.gitBranches, topology.projectRootBranches, topology.projects, view.homeDirectory]);
  const toWorkEntries = React.useCallback((refs: readonly SidebarWorkRef[]): readonly SessionSidebarWorkEntry[] => {
    if (refs.length === 0) return EMPTY_WORK_ENTRIES;
    const roots = refs.flatMap((ref) => {
      if (ref.kind !== 'session') return [];
      const session = collection.sessionById.get(ref.rootSessionId);
      return session ? [session] : [];
    });
    const itemById = new Map(buildZoneItems(roots).map((item) => [item.node.session.id, item]));
    return refs.flatMap((ref): SessionSidebarWorkEntry[] => {
      if (ref.kind === 'group') return [{ kind: 'group', groupKey: ref.key, projectId: ref.projectId, group: ref.group }];
      const item = itemById.get(ref.rootSessionId);
      return item ? [{ kind: 'session', item }] : [];
    });
  }, [buildZoneItems, collection.sessionById]);
  const pinnedItems = React.useMemo(() => buildZoneItems(zoneWorks.pinned), [buildZoneItems, zoneWorks.pinned]);
  const pinnedWorktreeEntries = React.useMemo(() => toWorkEntries(zoneWorks.pinnedWorktrees), [toWorkEntries, zoneWorks.pinnedWorktrees]);
  const workEntries = React.useMemo(() => toWorkEntries(zoneWorks.work), [toWorkEntries, zoneWorks.work]);
  const customEntries = React.useMemo(() => new Map(
    [...membership.custom].map(([id, refs]) => [id, toWorkEntries(refs)] as const),
  ), [membership.custom, toWorkEntries]);
  const timeEntries = React.useMemo((): readonly SessionSidebarWorkEntry[] | null => {
    if (!timeGrouping) return null;
    const listedKeys = new Set([...membership.claimedKeys, ...zoneWorks.work.map((ref) => ref.key)]);
    const inClaimedProject = (projectId: string | null): boolean => projectId !== null && membership.claimedProjectIds.has(projectId);
    const inFolder = (ref: SidebarWorkRef): boolean => isFiledInFolder(ref, folderByMember);
    const refs = orderSidebarWorks(collection.orderedSessions, workIndex, (session) => (
      !session.time?.archived && !isChatDirectoryPath(session.directory)
    ), worktreeArchiveAnchors).filter((ref) => !listedKeys.has(ref.key) && !inClaimedProject(ref.projectId) && !inFolder(ref));
    const seen = new Set(refs.map((ref) => ref.key));
    const _unstarted = workIndex.groupWorks.filter((ref) => !seen.has(ref.key) && !listedKeys.has(ref.key) && !inClaimedProject(ref.projectId) && !inFolder(ref));
    const isPinnedWorktree = (ref: SidebarWorkRef): boolean => ref.kind === 'group' && ref.group.worktree?.pinnedAt !== undefined;
    return [
      ...draftPlacement.rootDrafts
        .filter(({ projectId }) => !inClaimedProject(projectId))
        .map(({ draft, projectId }): SessionSidebarWorkEntry => ({ kind: 'draft', draft, projectId })),
      ...toWorkEntries([...refs.filter(isPinnedWorktree), ...refs.filter((ref) => !isPinnedWorktree(ref))]),
    ];
  }, [collection.orderedSessions, draftPlacement, folderByMember, membership.claimedKeys, membership.claimedProjectIds, timeGrouping, toWorkEntries, workIndex, worktreeArchiveAnchors, zoneWorks]);
  const { movedSessionIds, movedGroupKeys } = React.useMemo(() => {
    const sessionIds: string[] = [];
    const groupKeys: string[] = [];
    const refs = [...sectionCandidates.pinned, ...sectionCandidates.work, ...sectionCandidates.all];
    const seen = new Set<string>();
    for (const ref of refs) {
      if (seen.has(ref.key) || !membership.claimedKeys.has(ref.key)) continue;
      seen.add(ref.key);
      if (ref.kind === 'session') sessionIds.push(ref.rootSessionId);
      else groupKeys.push(ref.key);
    }
    return {
      movedSessionIds: sessionIds.length > 0 ? new Set(sessionIds) : EMPTY_IDS,
      movedGroupKeys: groupKeys.length > 0 ? new Set(groupKeys) : EMPTY_IDS,
    };
  }, [membership.claimedKeys, sectionCandidates]);
  const sidebarBlocks = React.useMemo((): readonly SessionSidebarBlock[] => visibleSections.map((section): SessionSidebarBlock => {
    switch (section.kind) {
      case 'chats':
      case 'pinned':
        return { kind: section.kind };
      case 'work':
        return { kind: 'work' };
      case 'projects':
        return { kind: 'projects', excludedProjectIds: membership.claimedProjectIds };
      case 'custom': {
        const { section: definition, preview } = section;
        return definition.grouping === 'project'
          ? { kind: 'project-group', id: definition.id, name: definition.name, projectIds: membership.projectGroups.get(definition.id) ?? [], hideWhenEmpty: definition.hideWhenEmpty, preview }
          : { kind: 'custom', id: definition.id, name: definition.name, entries: customEntries.get(definition.id) ?? EMPTY_WORK_ENTRIES, hideWhenEmpty: definition.hideWhenEmpty, preview };
      }
    }
  }), [customEntries, membership.claimedProjectIds, membership.projectGroups, visibleSections]);
  const { groupStatusByKey, bootstrapSnapshot } = useSidebarGroupStatus({
    childStores,
    sections: orderedSectionsForRender,
    chatGroup,
    canGrantAccess: canRequestNativeDirectoryAccess(),
  });
  let selectedSingleProjectId: string | null = null;
  if (singleProjectMode) {
    if (projectSections.some((section) => section.project.id === singleProjectId)) {
      selectedSingleProjectId = singleProjectId;
    } else if (projectSections.some((section) => section.project.id === view.activeProjectId)) {
      selectedSingleProjectId = view.activeProjectId;
    } else {
      selectedSingleProjectId = projectSections[0]?.project.id ?? null;
    }
  }
  const userSessionBatchSize = useSessionDisplayStore((state) => state.sessionBatchSize);
  const sessionBatchSize = userSessionBatchSize ?? undefined;
  const groupProps = React.useMemo(() => ({
    collapsedGroups: projectView.collapsedGroups,
    hideDirectoryControls: view.hideDirectoryControls,
    mobileVariant: view.mobileVariant,
    alwaysShowActions,
    activeProjectId: view.activeProjectId,
    pinnedSessionIds: collection.pinnedSessionIds,
    sessionOrderIndex,
    collapsedParents,
    editingId,
    editingRowKey,
    editTitle,
    sessionBatchSize,
    setEditingId,
    setEditingRowKey,
    setEditTitle,
    toggleParent,
    allowReselect: rowActions.allowReselect,
    onSessionSelected: rowActions.onSessionSelected,
    deleteSessionConfirm,
    setDeleteSessionConfirm,
    startFolderRename,
    folderRename,
    setFolderRenameDraft,
    clearFolderRename,
  }), [
    collection.pinnedSessionIds,
    alwaysShowActions,
    projectView.collapsedGroups,
    sessionOrderIndex,
    editTitle,
    editingId,
    editingRowKey,
    collapsedParents,
    folderRename,
    setFolderRenameDraft,
    clearFolderRename,
    startFolderRename,
    deleteSessionConfirm,
    rowActions,
    toggleParent,
    view.hideDirectoryControls,
    view.activeProjectId,
    view.mobileVariant,
    sessionBatchSize,
  ]);
  const groupActions = React.useMemo(() => ({
    showMoreGroupSessions,
    resetGroupSessionLimit,
    setActiveProjectIdOnly: scrollerActions.setActiveProjectIdOnly,
    setSessionSwitcherOpen: scrollerActions.setSessionSwitcherOpen,
    openNewSessionDraft: scrollerActions.openNewSessionDraft,
    onToggleCollapsedGroup: toggleGroupOrWork,
  }), [
    resetGroupSessionLimit,
    showMoreGroupSessions,
    toggleGroupOrWork,
    scrollerActions.openNewSessionDraft,
    scrollerActions.setActiveProjectIdOnly,
    scrollerActions.setSessionSwitcherOpen,
  ]);
  const folderAuthorityByOwner = React.useMemo(() => {
    void bootstrapSnapshot;
    const nextFolderAuthorityByOwner = new Map<string, { scopeKeys: readonly string[]; complete: boolean }>();
    for (const section of orderedSectionsForRender) {
      for (const group of section.groups) {
        const ownerKey = getGroupFolderOwnerKey(section.project.id, group);
        if (!ownerKey) continue;
        const scopes = getSessionFolderScopes(group);
        const current = nextFolderAuthorityByOwner.get(ownerKey);
        const scopeKeys = [...new Set([...(current?.scopeKeys ?? []), ...scopes.map((scope) => scope.scopeKey)])];
        const complete = collection.hasAuthoritativeGlobalSessions && scopes.every((scope) => {
          const directory = normalizePath(scope.directory);
          return !directory || childStores.getBootstrapState(directory) === 'complete';
        });
        nextFolderAuthorityByOwner.set(ownerKey, { scopeKeys, complete: (current?.complete ?? true) && complete });
      }
    }
    if (chatGroup) {
      const ownerKey = getSessionFolderOwnerKey(null, chatGroup.directory);
      if (ownerKey) nextFolderAuthorityByOwner.set(ownerKey, { scopeKeys: getSessionFolderScopes(chatGroup).map((scope) => scope.scopeKey), complete: collection.hasAuthoritativeGlobalSessions });
    }
    return nextFolderAuthorityByOwner;
  }, [bootstrapSnapshot, chatGroup, childStores, collection.hasAuthoritativeGlobalSessions, orderedSectionsForRender]);
  const visibleCountByContainer = React.useMemo(() => new Map([
    ...visibleSessionCountByGroup,
    ...visibleActivityCountByKey,
  ]), [visibleActivityCountByKey, visibleSessionCountByGroup]);
  const blockDrag = useSidebarBlockDragStore((state) => state.kind);
  const rowCollapsedProjects = React.useMemo(() => (blockDrag
    ? new Set(orderedSectionsForRender.map((section) => section.project.id))
    : projectView.collapsedProjects), [blockDrag, orderedSectionsForRender, projectView.collapsedProjects]);
  const rowCollapsedActivities = React.useMemo(() => (blockDrag === 'section'
    ? new Set<string>(['chats', 'pinned', 'work', 'timeline', PROJECTS_CAPTION_COLLAPSE_KEY, ...visibleSections.flatMap((section) => (
      section.kind === 'custom' ? [sidebarSectionActivityKey(section.section.id)] : []))])
    : projectView.collapsedActivities), [blockDrag, projectView.collapsedActivities, visibleSections]);
  const sidebarRowModel = React.useMemo(() => buildSessionSidebarRowModel({
    sections: orderedSectionsForRender,
    authoritativeSections: projectSections,
    chatGroup: showChatsSection ? chatGroup : null,
    pinnedItems,
    pinnedWorktrees: pinnedWorktreeEntries,
    workEntries,
    timeEntries,
    draftsByGroupKey: draftPlacement.byGroupKey,
    movedSessionIds,
    movedGroupKeys,
    detailedZoneRows,
    foldersMap,
    homeDirectory: view.homeDirectory,
    collapsedProjects: rowCollapsedProjects,
    collapsedGroups,
    collapsedFolders: collapsedFolderIds,
    collapsedActivities: rowCollapsedActivities,
    collapsedParents,
    visibleCountByContainer,
    pinnedSessionIds: collection.pinnedSessionIds,
    sessionOrderIndex,
    worktreeArchiveAnchors,
    groupStatusByKey,
    folderAuthorityByOwner,
    sessionOwnerById: ownership.bySessionId,
    activeProjectId: view.activeProjectId,
    singleProjectMode,
    singleProjectId: selectedSingleProjectId,
    showOnlyMainWorkspace: view.showOnlyMainWorkspace,
    hideDirectoryControls: view.hideDirectoryControls,
    projectsCaption: !view.hideDirectoryControls,
    projectsCaptionAtTop: blockDrag === 'section',
    sessionBatchSize,
    blocks: sidebarBlocks,
  }), [blockDrag, sidebarBlocks, chatGroup, showChatsSection, rowCollapsedActivities, pinnedItems, pinnedWorktreeEntries, workEntries, timeEntries, draftPlacement, movedSessionIds, movedGroupKeys, detailedZoneRows, collapsedFolderIds, collection.pinnedSessionIds, collapsedParents, folderAuthorityByOwner, foldersMap, groupStatusByKey, orderedSectionsForRender, ownership.bySessionId, projectSections, collapsedGroups, rowCollapsedProjects, selectedSingleProjectId, sessionOrderIndex, singleProjectMode, view.activeProjectId, view.hideDirectoryControls, view.homeDirectory, view.showOnlyMainWorkspace, sessionBatchSize, visibleCountByContainer, worktreeArchiveAnchors]);
  React.useEffect(() => {
    const toggleFolderCollapse = useSessionFoldersStore.getState().toggleFolderCollapse;
    for (const row of sidebarRowModel.rows) {
      if (row.kind === 'group-header' && row.empty && projectView.collapsedGroups.has(row.groupKey)) {
        toggleGroup(row.groupKey);
      } else if (row.kind === 'folder-header' && row.memberCount === 0 && row.empty && collapsedFolderIds.has(row.folder.id)) {
        toggleFolderCollapse(row.folder.id);
      } else if (row.kind === 'session' && row.expanded === undefined) {
        const key = sessionExpansionKey(row.renderContext, row.archived, row.node.session.id);
        if (collapsedParents.has(key)) toggleParent(key);
      }
    }
  }, [collapsedFolderIds, collapsedParents, projectView.collapsedGroups, sidebarRowModel.rows, toggleGroup, toggleParent]);
  const scrollerModel = React.useMemo(() => ({
    rowModel: sidebarRowModel,
    sectionsForRender: orderedSectionsForRender,
    projectSections,
    singleProjectMode,
    emptyState: view.emptyState,
    projectRepoStatus: topology.projectRepoStatus,
    state: {
      editingId,
      openSidebarMenuKey,
      setOpenSidebarMenuKey,
      visibleSessionCountByGroup,
      collapsedActivityKeys: projectView.collapsedActivities,
      setCollapsedActivityKeys: setCollapsedActivities,
      visibleActivityCountByKey,
      setVisibleActivityCountByKey,
    },
    groupProps,
  }), [
    groupProps,
    editingId,
    openSidebarMenuKey,
    projectSections,
    orderedSectionsForRender,
    sidebarRowModel,
    topology.projectRepoStatus,
    view.emptyState,
    visibleSessionCountByGroup,
    visibleActivityCountByKey,
    projectView.collapsedActivities,
    setCollapsedActivities,
    singleProjectMode,
  ]);
  const scrollerView = React.useMemo(() => ({
    homeDirectory: view.homeDirectory,
    hideDirectoryControls: view.hideDirectoryControls,
    mobileVariant: view.mobileVariant,
    alwaysShowActions,
    projectSortOrder: view.projectSortOrder,
  }), [
    view.homeDirectory,
    view.hideDirectoryControls,
    view.mobileVariant,
    alwaysShowActions,
    view.projectSortOrder,
  ]);
  const scrollerActionSet = React.useMemo(() => ({
    group: groupActions,
    toggleProject,
    setActiveProjectIdOnly: scrollerActions.setActiveProjectIdOnly,
    setSessionSwitcherOpen: scrollerActions.setSessionSwitcherOpen,
    openNewSessionDraft: scrollerActions.openNewSessionDraft,
    openNewWorktreeDialog: scrollerActions.openNewWorktreeDialog,
    openWorktreesPage: scrollerActions.openWorktreesPage,
    openProjectEditDialog: scrollerActions.openProjectEditDialog,
    removeProject: scrollerActions.removeProject,
    reorderProjects: scrollerActions.reorderProjects,
    renderProjectStatusIndicator: scrollerActions.renderProjectStatusIndicator,
    setSingleProjectId,
  }), [
    groupActions,
    scrollerActions.openNewSessionDraft,
    scrollerActions.openNewWorktreeDialog,
    scrollerActions.openProjectEditDialog,
    scrollerActions.openWorktreesPage,
    scrollerActions.removeProject,
    scrollerActions.reorderProjects,
    scrollerActions.setActiveProjectIdOnly,
    scrollerActions.setSessionSwitcherOpen,
    toggleProject,
    scrollerActions.renderProjectStatusIndicator,
    setSingleProjectId,
  ]);
  return <>
    <SidebarTerminalActivity />
    <ProjectSessionSelectionEffect
      projectSections={projectSections}
      activeProjectId={view.activeProjectId}
      initialActiveSessionByProject={actions.initialActiveSessionByProject}
      persistActiveSessionByProject={actions.persistActiveSessionByProject}
      mobileVariant={view.mobileVariant}
      openNewSessionDraft={actions.openNewSessionDraft}
      setSessionSwitcherOpen={actions.setSessionSwitcherOpen}
      sessionOwnerBySessionId={ownership.bySessionId}
      handleSessionSelect={selectSessionForProject}
    />
    <SessionPrefetchProvider
      sortedSessions={collection.orderedSessions}
      workSessions={workSessions}
      prefetchSession={prefetchSession}
    >
    <SessionRowOrderProvider
      entries={sidebarRowModel.selectionEntries}
      descendantIds={sidebarRowModel.selectionDescendantIds}
      sessionsById={sidebarRowModel.sessionById}
      works={sidebarRowModel.selectionWorks}
    >
      <SessionBulkActions
        getFolderScopesForProject={getFolderScopesForProject}
        folderOwnerKeyBySessionId={sidebarRowModel.folderOwnerKeyBySessionId}
        isInlineEditing={editingId !== null}
        startFolderRename={startFolderRename}
      />
      <div
        className="contents"
        onPointerEnter={(event) => {
          if (event.pointerType !== 'mouse') return;
          collection.freezeSessionOrder();
          if (holdsProjectOrder) setHeldProjectOrder(shownProjectOrderRef.current);
        }}
        onPointerLeave={releaseHeldOrders}
        onPointerCancel={releaseHeldOrders}
      >
        {view.renderList
          ? view.renderList({ model: scrollerModel, view: scrollerView, actions: scrollerActionSet })
          : <SessionProjectScroller model={scrollerModel} view={scrollerView} actions={scrollerActionSet} />}
      </div>
    </SessionRowOrderProvider>
    </SessionPrefetchProvider>
  </>;
};

export const SessionProjectCollection: React.FC<SessionProjectCollectionProps> = (props) => {
  const [shown, setShown] = React.useState(props.view.isVisible);
  if (props.view.isVisible && !shown) setShown(true);
  return shown ? <VisibleSessionProjects {...props} /> : null;
};
