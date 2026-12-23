import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { SessionActivityIndicator } from '@/components/session/SessionActivityIndicator';
import { renderSessionRowTimeSlot } from '@/components/session/sessionRowTimeSlot';
import { SessionReadMenuItem } from '@/components/session/SessionReadMenuItem';
import { ContextMenuItem } from '@/components/ui/context-menu';
import { toast } from '@/components/ui';
import { SessionDeleteConfirmDialog, type DeleteSessionConfirmState } from '@/components/session/sidebar/shell/ConfirmDialogs';
import { collectSessionSubtreeIds, confirmDeletionFlow, openDeletionFlow } from '@/components/session/sidebar/sessions/sessionSubtreeActions';
import { resolveTooltipBranchLabel } from '@/components/session/sidebar/sessions/sessionNodeItemUtils';
import { TimelineProjectName } from '@/components/session/sidebar/sessions/SessionTimelineRowBody';
import { useZoneProjectNames } from '@/components/session/sidebar/sessions/useZoneProjectNames';
import { useLiveSessionNode } from '@/components/session/sidebar/sessions/useLiveSessionNode';
import { isMultiLineTimelineContext, isPinnedZoneRowKey, sessionExpansionKey, type SessionSidebarRow } from '@/components/session/sidebar/sessionSidebarRowModel';
import { UnsentInputMark } from '@/components/session/sidebar/sessions/sessionRowMarks';
import { useSessionHasUnsentInput } from '@/components/session/sidebar/sessions/useSessionHasUnsentInput';
import type { SessionNode } from '@/components/session/sidebar/types';
import { isChatDirectoryPath } from '@/lib/chatDirectories';
import { useI18n } from '@/lib/i18n';
import { isSessionPinned } from '@/lib/sessionPins';
import { isDoneSuggested } from '@/lib/sessionWorkMetadata';
import { isOperatorChildSession } from '@/lib/sessionOperatorChild';
import { isActiveLeadSession } from '@/lib/sessionLead';
import { handOverSessionToLead, setLeadEnabled } from '@/lib/pi/host-api';
import { piClient } from '@/lib/pi/client';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useUIStore } from '@/stores/useUIStore';
import { takeOverSession } from '@/sync/session-take-over';
import { collectSessionWorkInWork } from '@/components/session/sidebar/works/sidebarWorks';
import { cn } from '@/lib/utils';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { useSessionDisplayStore } from '@/stores/useSessionDisplayStore';
import { useSessionPinnedStore } from '@/stores/useSessionPinnedStore';
import { useSessionTurnActivity } from '@/sync/global-session-status';
import { getSessionActivityTime } from '@/sync/session-ordering';
import { useHasSessionTurnDuration } from '@/sync/session-turn-duration';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useSessionMarkedUnread, useSessionUnread } from '@/sync/session-unread';
import { getSessionDirectory } from '../mobileSessionFields';
import { MobileProjectIcon } from '../MobileProjectIcon';
import { MobileSessionRenameForm } from '../MobileSessionRenameForm';
import { MobileSessionPendingBadges } from '../MobileSessionStateBadges';
import { MobileSessionRowActions, MobileSwipeActionsRow, ROW_ACTION_SLOT_WIDTH, ROW_ACTIONS_WIDTH } from '../MobileSessionSwipe';
import { mobileSessionTitleClass } from '../mobileSessionTitle';
import { usePendingRequests } from '../usePendingRequests';
import { renameMobileSession, runMobileSubtreeAction, selectMobileSession, toggleMobileSessionPin, toggleMobileSessionWork } from './mobileSessionActions';
import type { MobileTreeGeometry } from './mobileSidebarGeometry';
import { useMobileRowSwipe, useMobileSidebarActions, useMobileSidebarRowsStore } from './mobileSidebarState';
import { MobileRowMenu } from './MobileRowMenu';
import { MOBILE_ACTIVE_ROW_CLASS, MobileRowChevron, MobileSlotChevron, MobileTwoLineLayout } from './mobileRowParts';

type SessionRowModel = Extract<SessionSidebarRow, { kind: 'session' }>;

const collectDescendantIds = (node: SessionNode): string[] => node.children.flatMap((child) => [child.session.id, ...collectDescendantIds(child)]);

export const MobileSessionRow: React.FC<{
  row: SessionRowModel;
  geometry: MobileTreeGeometry;
  toggleParent: (key: string) => void;
}> = ({ row, geometry, toggleParent }) => {
  const { t } = useI18n();
  const actions = useMobileSidebarActions();
  const { node, depth } = row;
  const session = useLiveSessionNode(node);
  const directory = getSessionDirectory(session);
  const hasUnsentInput = useSessionHasUnsentInput(directory, session.id);
  const { revealed, armed, renaming } = useMobileRowSwipe(row.key);
  const title = session.title?.trim() || t('mobile.sessions.untitled');
  const isCurrent = useSessionUIStore((state) => state.currentSessionId === session.id);
  const active = isCurrent;
  const isUnread = useSessionUnread(session.id);
  const markedUnread = useSessionMarkedUnread(session.id);
  const turnActivity = useSessionTurnActivity(session.id);
  const isStreaming = turnActivity !== null;
  const showUnread = !isStreaming && isUnread && (!active || markedUnread);
  const hasActivityDuration = useHasSessionTurnDuration(session.id, isStreaming);
  const showActivityDuration = (isStreaming || showUnread) && hasActivityDuration;
  const hasChildren = node.children.length > 0;
  const expanded = row.expanded === true;
  const familyIds = React.useMemo(
    () => (hasChildren && !expanded ? [session.id, ...collectDescendantIds(node)] : [session.id]),
    [expanded, hasChildren, node, session.id],
  );
  const pendingRequests = usePendingRequests(familyIds);
  const topLevel = !session.parentID;
  const pinned = useSessionPinnedStore((state) => isSessionPinned(state.ids, directory || null, session.id));
  const ownsWork = row.ownsWork && topLevel && !isChatDirectoryPath(directory) && !pinned;
  const sessionsInWork = React.useMemo(() => (ownsWork ? collectSessionWorkInWork(node) : []), [node, ownsWork]);
  const work = ownsWork
    ? { inWork: sessionsInWork.length > 0, onToggle: () => { void toggleMobileSessionWork(session, sessionsInWork, t); } }
    : undefined;
  const pin = topLevel && directory ? { pinned, onToggle: () => toggleMobileSessionPin(session, pinned, t) } : undefined;
  const inPinnedZone = isPinnedZoneRowKey(row.key);
  const showDoneHint = Boolean(work?.inWork) && !isStreaming && isDoneSuggested(session);
  const detailed = row.detailed === true || isMultiLineTimelineContext(row.renderContext);
  const project = useProjectsStore(React.useCallback(
    (state) => (detailed && row.renderContext === 'timeline-mixed' && row.projectId ? state.projects.find((entry) => entry.id === row.projectId) ?? null : null),
    [detailed, row.projectId, row.renderContext],
  ));
  const projectNamed = useZoneProjectNames();
  const branch = resolveTooltipBranchLabel(row.secondaryMeta, node.worktree?.branch ?? null);
  const toggle = hasChildren
    ? () => toggleParent(sessionExpansionKey(row.renderContext, row.archived, session.id))
    : undefined;

  const setRevealed = (next: boolean) => useMobileSidebarRowsStore.getState().setRevealed(row.key, next);
  const select = () => {
    if (revealed) {
      setRevealed(false);
      return;
    }
    selectMobileSession(session, row.projectId, actions.close);
  };
  const stopRename = () => useMobileSidebarRowsStore.getState().stopRename();
  const [deleteConfirm, setDeleteConfirm] = React.useState<DeleteSessionConfirmState>(null);
  const requestDelete = () => {
    setRevealed(false);
    const knownDescendantIds = collectSessionSubtreeIds(session.id, collectDescendantIds(node), true);
    const openConfirm = () => {
      setDeleteConfirm({
        session,
        descendantIds: knownDescendantIds,
        archivedBucket: true,
        subsessionPolicy: 'detach',
        flow: openDeletionFlow([session.id]),
      });
    };
    openConfirm();
  };
  const requestArchive = () => {
    setRevealed(false);
    const knownDescendantIds = collectSessionSubtreeIds(session.id, collectDescendantIds(node), false);
    if (knownDescendantIds.length === 0) {
      void runMobileSubtreeAction('archive', session, t);
      return;
    }
    setDeleteConfirm({
      session,
      descendantIds: knownDescendantIds,
      archivedBucket: false,
      subsessionPolicy: 'cascade',
      flow: openDeletionFlow([session.id]),
    });
  };
  const showSessionTime = useSessionDisplayStore((state) => state.showSessionTime);
  const waitingOnUser = pendingRequests.hasPermission || pendingRequests.hasForm;
  const liveState = (isStreaming || showUnread) && !waitingOnUser ? <SessionActivityIndicator state={turnActivity ?? 'unread'} /> : null;
  const unsentInputMark = hasUnsentInput && !waitingOnUser && !liveState ? <UnsentInputMark /> : null;
  const timeSlot = renderSessionRowTimeSlot({
    waitingOnUser,
    running: isStreaming,
    durationSessionId: session.id,
    showActivityDuration,
    showSessionTime,
    timestamp: getSessionActivityTime(session),
    className: 'shrink-0 typography-micro',
  });
  const pinMarker = pinned && !inPinnedZone
    ? <Icon name="pushpin" className="size-3 shrink-0 text-muted-foreground" aria-label={t('sessions.sidebar.session.status.pinned')} />
    : null;
  const doneHint = showDoneHint
    ? <Icon name="check" className="size-3.5 shrink-0 text-muted-foreground" aria-label={t('sessions.sidebar.session.work.doneSuggested')} />
    : null;
  const isLead = isActiveLeadSession(session);
  const leadMark = isLead ? (
    <span className="inline-flex size-3.5 shrink-0 items-center justify-center" role="img" aria-label={t('sessions.sidebar.session.status.lead')}>
      <Icon name="chat-ai-3" className="size-3 text-muted-foreground" aria-hidden="true" />
    </span>
  ) : null;
  const worktreeMark = row.renderContext === 'project' && node.worktree
    ? (
      <span className="inline-flex size-3.5 shrink-0 items-center justify-center">
        <Icon name="worktree" className="size-3 text-muted-foreground" aria-hidden={false} role="img" aria-label={branch ?? t('sessions.sidebar.work.worktreeMark')} />
      </span>
    )
    : null;
  const titleText = (
    <span dir="auto" className={cn('block min-w-0 flex-1 truncate tr-ui-start-align typography-ui-label', mobileSessionTitleClass({ active, repeat: row.repeat, unread: showUnread, running: isStreaming, pending: pendingRequests }))}>
      {title}
    </span>
  );
  const renameForm = (indent: number, className?: string) => (
    <MobileSessionRenameForm
      initialTitle={title}
      indent={indent}
      className={className}
      onSubmit={(next) => {
        stopRename();
        void renameMobileSession(session.id, next, t);
      }}
      onCancel={stopRename}
    />
  );

  const isTopLevel = session.parentID === undefined;
  let content: React.ReactNode;
  if (detailed) {
    const lead = project ? <>
      <MobileProjectIcon project={project} size="xs" />
      {projectNamed ? <TimelineProjectName project={project} separated={false} /> : null}
    </> : null;
    const hasSecondLine = Boolean(project || branch);
    content = (
      <MobileTwoLineLayout
        indent={geometry.detailedLeft(depth)}
        onSelect={renaming ? undefined : select}
        chevron={toggle ? <MobileRowChevron expanded={expanded} label={title} kind="session" onToggle={toggle} /> : null}
        firstLine={renaming
          ? renameForm(0, 'h-[1lh] pe-0 typography-ui-label [&_button]:size-6 [&_button>svg]:size-3.5')
          : <>
            {leadMark}
            {worktreeMark}
            {unsentInputMark}
            <MobileSessionPendingBadges {...pendingRequests} />
            {titleText}
            {doneHint}
            {pinMarker}
            {liveState}
            {timeSlot}
          </>}
        secondLine={hasSecondLine ? <>
          {lead}
          {branch ? <>
            <Icon name="git-branch" className="size-3.5 shrink-0" />
            <span className="block min-w-0 truncate typography-micro">{branch}</span>
          </> : null}
        </> : null}
      />
    );
  } else {
    content = <>
      {toggle ? (
        <MobileSlotChevron slotLeft={geometry.slotLeft(depth)}>
          <MobileRowChevron expanded={expanded} label={title} kind="session" onToggle={toggle} />
        </MobileSlotChevron>
      ) : null}
      {renaming ? renameForm(geometry.textLeft(depth)) : (
        <button
          type="button"
          className="flex h-9 min-w-0 flex-1 items-center gap-2.5 pe-3.5 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          style={{ paddingInlineStart: geometry.textLeft(depth), touchAction: 'manipulation' }}
          onClick={select}
        >
          {leadMark}
          {worktreeMark}
          {unsentInputMark}
          <MobileSessionPendingBadges {...pendingRequests} />
          {titleText}
          {doneHint}
          {pinMarker}
          {liveState}
          {timeSlot}
        </button>
      )}
    </>;
  }

  const subsessionLeadEnabled = useUIStore((state) => state.subsessionLeadEnabled);
  const entityById = useGlobalSessionsStore((state) => state.entityById);
  const leadCandidates = React.useMemo(() => [...entityById.values()]
    .filter((candidate) => candidate.parentID === undefined && isActiveLeadSession(candidate) && candidate.id !== session.id), [entityById, session.id]);
  const leadMenuItems = (!subsessionLeadEnabled || !isTopLevel || row.archived === true) ? null : (
    <>
      <ContextMenuItem
        onClick={() => {
          if (!directory) return;
          void setLeadEnabled(piClient, session.id, directory, !isLead).catch(() => toast.error(t('sessions.sidebar.session.lead.failed')));
        }}
      >
        <Icon name="chat-ai-3" className="me-1 size-4" />
        {isLead ? t('sessions.sidebar.session.lead.disable') : t('sessions.sidebar.session.lead.enable')}
      </ContextMenuItem>
      {!isLead && directory !== undefined && leadCandidates.length > 0 ? leadCandidates.map((leadSession) => (
        <ContextMenuItem
          key={leadSession.id}
          onClick={() => {
            if (!directory) return;
            void handOverSessionToLead(piClient, session.id, directory, leadSession.id).catch(() => toast.error(t('sessions.sidebar.session.lead.handOverFailed')));
          }}
        >
          <Icon name="external-link" className="me-1 size-4" />
          {t('sessions.sidebar.session.lead.handOver')}: {leadSession.title || t('sessions.sidebar.session.untitled')}
        </ContextMenuItem>
      )) : null}
    </>
  );

  const menu = (
    <>
      <SessionReadMenuItem sessionId={session.id} Item={ContextMenuItem} showShortcut={false} />
      <ContextMenuItem onClick={() => useMobileSidebarRowsStore.getState().startRename(row.key)}>
        <Icon name="edit" className="me-1 size-4" />
        {t('sessions.sidebar.session.menu.rename')}
      </ContextMenuItem>
      {pin ? (
        <ContextMenuItem onClick={pin.onToggle}>
          <Icon name={pin.pinned ? 'unpin' : 'pushpin'} className="me-1 size-4" />
          {pin.pinned ? t('sessions.sidebar.session.menu.unpin') : t('sessions.sidebar.session.menu.pin')}
        </ContextMenuItem>
      ) : null}
      {work ? (
        <ContextMenuItem onClick={work.onToggle}>
          <Icon name={work.inWork ? 'check' : 'eye'} className="me-1 size-4" />
          {work.inWork ? t('sessions.sidebar.session.work.markDone') : t('sessions.sidebar.session.work.track')}
        </ContextMenuItem>
      ) : null}
      {isOperatorChildSession(session) ? (
        <ContextMenuItem onClick={() => { void takeOverSession(session.id, directory || null).catch(() => toast.error(t('sessions.sidebar.session.takeOver.failed'))); }}>
          <Icon name="user" className="me-1 size-4" />
          {t('sessions.sidebar.session.menu.takeOver')}
        </ContextMenuItem>
      ) : null}
      {leadMenuItems}
      <ContextMenuItem onClick={requestArchive}>
        <Icon name="archive" className="me-1 size-4" />
        {t('sessions.sidebar.bulkActions.archive')}
      </ContextMenuItem>
    </>
  );

  return (
    <MobileRowMenu disabled={renaming || revealed} menu={menu}>
    <MobileSwipeActionsRow
      actionsWidth={ROW_ACTIONS_WIDTH + (work ? ROW_ACTION_SLOT_WIDTH : 0) + (pin ? ROW_ACTION_SLOT_WIDTH : 0)}
      revealed={revealed}
      onRevealedChange={setRevealed}
      dataActiveSession={active}
      sessionId={session.id}
      contentClassName={cn('relative flex w-full items-center bg-background transition-colors', active && !row.repeat && MOBILE_ACTIVE_ROW_CLASS)}
      actions={(
        <MobileSessionRowActions
          sessionId={session.id}
          title={title}
          revealed={revealed}
          confirmingDelete={armed}
          onArchive={requestArchive}
          onRequestDelete={() => useMobileSidebarRowsStore.getState().arm(row.key)}
          onConfirmDelete={requestDelete}
          onRequestRename={() => useMobileSidebarRowsStore.getState().startRename(row.key)}
          onRevealedChange={setRevealed}
          work={work}
          pin={pin}
        />
      )}
    >
      {content}
    </MobileSwipeActionsRow>
    {deleteConfirm ? (
      <SessionDeleteConfirmDialog
        value={deleteConfirm}
        setValue={setDeleteConfirm}
        onConfirm={async () => {
          if (deleteConfirm.archivedBucket) {
            const flow = deleteConfirm.flow;
            if (!flow) return;
            const outcome = await confirmDeletionFlow(flow, t, deleteConfirm.subsessionPolicy === 'cascade' ? 'delete' : 'detach');
            if (outcome.kind !== 'changed') setDeleteConfirm(null);
            return;
          }
          const policy = deleteConfirm.subsessionPolicy;
          setDeleteConfirm(null);
          await runMobileSubtreeAction('archive', deleteConfirm.session, t, { subsessionPolicy: policy });
        }}
      />
    ) : null}
    </MobileRowMenu>
  );
};
