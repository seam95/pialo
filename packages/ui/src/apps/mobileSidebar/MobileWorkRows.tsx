import React from 'react';
import { requestPinTo } from '@/components/session/sidebar/sections/sectionActions';
import { Icon } from '@/components/icon/Icon';
import { Spinner } from '@/components/ui/spinner';
import { ContextMenuItem } from '@/components/ui/context-menu';
import { CollapsedActivityIndicator } from '@/components/session/sidebar/sessions/collapsedActivityIndicator';

import { DirectoryActionIndicator } from '@/components/session/sidebar/sessions/DirectoryActionIndicator';
import { TimelineProjectName } from '@/components/session/sidebar/sessions/SessionTimelineRowBody';
import { useZoneProjectNames } from '@/components/session/sidebar/sessions/useZoneProjectNames';
import { isPinnedZoneRowKey, type SessionSidebarRow } from '@/components/session/sidebar/sessionSidebarRowModel';
import { useSessionDraftRow } from '@/components/session/sidebar/works/useSessionDraftRow';
import { useWorktreeWork } from '@/components/session/sidebar/works/useWorktreeWork';
import { SessionRelativeTime } from '@/components/session/SessionRelativeTime';
import { renderSessionRowTimeSlot } from '@/components/session/sessionRowTimeSlot';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useGitBranchLabel } from '@/stores/useGitStore';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { useSessionDisplayStore } from '@/stores/useSessionDisplayStore';
import { MobileProjectIcon } from '../MobileProjectIcon';
import { MobileSessionRenameForm } from '../MobileSessionRenameForm';
import { MobileSwipeActionsRow, ROW_ACTION_SLOT_WIDTH } from '../MobileSessionSwipe';
import type { MobileTreeGeometry } from './mobileSidebarGeometry';
import { MobileRowMenu } from './MobileRowMenu';
import { TakeOverWorktreeItem } from '@/components/session/sidebar/works/TakeOverWorktreeItem';
import { useMobileRowSwipe, useMobileSidebarActions, useMobileSidebarRowsStore } from './mobileSidebarState';
import { MOBILE_ACTIVE_ROW_CLASS, MOBILE_ACTIVE_TITLE_CLASS, MobileRowChevron, MobileSlotChevron, MobileSwipeAction, MobileTwoLineLayout } from './mobileRowParts';

const ONE_LINE_ROW_CLASS = 'flex h-9 min-w-0 flex-1 items-center gap-2.5 pe-3.5 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring';

const useMixedRowProject = (projectId: string | null, shown: boolean) => useProjectsStore(React.useCallback(
  (state) => (shown && projectId ? state.projects.find((entry) => entry.id === projectId) ?? null : null),
  [projectId, shown],
));

const MobileSlotMark: React.FC<{ slotLeft: number; children: React.ReactNode }> = ({ slotLeft, children }) => (
  <span className="pointer-events-none absolute inset-y-0 z-10 flex w-3.5 items-center justify-center" style={{ insetInlineStart: slotLeft }}>
    {children}
  </span>
);

export const MobileWorktreeRow: React.FC<{
  row: Extract<SessionSidebarRow, { kind: 'group-header' }>;
  geometry: MobileTreeGeometry;
  onToggle: (groupKey: string) => void;
}> = ({ row, geometry, onToggle }) => {
  const { t } = useI18n();
  const actions = useMobileSidebarActions();
  const { revealed, renaming } = useMobileRowSwipe(row.key);
  const work = useWorktreeWork({ group: row.group, projectId: row.projectId, collapsed: row.collapsed, onNavigate: actions.close });
  const { worktree, project, label, secondName, branch, title, selected, finishing, worktreeRemoving, activityState } = work;
  const projectNamed = useZoneProjectNames();
  const mixedProject = useMixedRowProject(row.projectId, row.mixed && row.detailed);
  const expandable = !row.empty;
  const expanded = !row.collapsed;
  const toggle = expandable ? () => onToggle(row.groupKey) : undefined;
  const setRevealed = (next: boolean) => useMobileSidebarRowsStore.getState().setRevealed(row.key, next);
  const after = (action: () => void) => () => {
    setRevealed(false);
    action();
  };
  const select = () => {
    if (revealed) {
      setRevealed(false);
      return;
    }
    work.open();
  };
  const stopRename = () => useMobileSidebarRowsStore.getState().stopRename();
  const stateMark = worktreeRemoving || finishing
    ? <Spinner className="size-3" />
    : activityState ? <CollapsedActivityIndicator state={activityState} /> : null;
  const branchMark = (
    <Icon
      name="git-branch"
      className="size-3.5 shrink-0 text-muted-foreground"
      aria-hidden={false}
      role="img"
      aria-label={t('sessions.sidebar.work.worktreeMark')}
    />
  );
  const showSessionTime = useSessionDisplayStore((state) => state.showSessionTime);
  const timeSlot = renderSessionRowTimeSlot({
    waitingOnUser: work.waitingOnUser,
    running: Boolean(work.runningSessionId),
    busy: work.activityState === 'active',
    durationSessionId: work.durationSessionId,
    showActivityDuration: work.showActivityDuration,
    showSessionTime,
    timestamp: work.lastActivityAt,
    className: 'shrink-0 typography-micro',
  });
  const titleText = (
    <span
      dir="auto"
      className={cn(
        'block min-w-0 flex-1 truncate tr-ui-start-align typography-ui-label',
        selected
          ? MOBILE_ACTIVE_TITLE_CLASS
          : activityState === 'unread' || activityState === 'permission' || activityState === 'form'
            ? 'font-semibold text-foreground'
            : activityState === 'active' ? 'text-foreground' : 'tr-title-rest',
      )}
    >
      {label}
    </span>
  );
  const renameForm = (indent: number, className?: string) => (
    <MobileSessionRenameForm
      initialTitle={title ?? ''}
      indent={indent}
      className={className}
      placeholder={branch ?? t('sessions.sidebar.work.rename.placeholder')}
      onSubmit={(next) => {
        stopRename();
        void work.saveTitle(next);
      }}
      onCancel={stopRename}
    />
  );
  const missing = worktree?.worktreeStatus === 'missing' ? (
    <span className="inline-flex shrink-0 items-center text-status-warning" role="img" aria-label={t('sessions.sidebar.group.worktreeMissing')}>
      <Icon name="alert" className="size-3" />
    </span>
  ) : null;
  const directoryIndicator = row.group.directory ? <DirectoryActionIndicator directory={row.group.directory} /> : null;
  const pinMark = work.pinned && !isPinnedZoneRowKey(row.key)
    ? <Icon name="pushpin" className="size-3 shrink-0 text-muted-foreground" aria-label={t('sessions.sidebar.session.status.pinned')} />
    : null;

  let content: React.ReactNode;
  if (row.detailed) {
    content = (
      <MobileTwoLineLayout
        indent={geometry.detailedLeft(row.depth)}
        onSelect={renaming ? undefined : select}
        ariaLabel={t('sessions.sidebar.work.openAria', { label })}
        chevron={toggle ? <MobileRowChevron expanded={expanded} kind="work" label={label} onToggle={toggle} /> : null}
        firstLine={renaming
          ? renameForm(0, 'h-[1lh] pe-0 typography-ui-label [&_button]:size-6 [&_button>svg]:size-3.5')
          : <>{titleText}{missing}{pinMark}{directoryIndicator}{stateMark}{timeSlot}</>}
        secondLine={<>
          {mixedProject ? <MobileProjectIcon project={mixedProject} size="xs" /> : null}
          {mixedProject && projectNamed ? <TimelineProjectName project={mixedProject} separated={false} /> : null}
          {branchMark}
          {secondName && !(mixedProject && projectNamed && secondName === title) ? <span dir="auto" className="block min-w-0 truncate typography-micro">{secondName}</span> : null}
        </>}
      />
    );
  } else {
    content = <>
      {toggle
        ? <MobileSlotChevron slotLeft={geometry.slotLeft(row.depth)}><MobileRowChevron expanded={expanded} kind="work" label={label} onToggle={toggle} /></MobileSlotChevron>
        : <MobileSlotMark slotLeft={geometry.slotLeft(row.depth)}>{branchMark}</MobileSlotMark>}
      {renaming ? renameForm(geometry.textLeft(row.depth)) : (
        <button
          type="button"
          className={ONE_LINE_ROW_CLASS}
          style={{ paddingInlineStart: geometry.textLeft(row.depth), touchAction: 'manipulation' }}
          aria-label={t('sessions.sidebar.work.openAria', { label })}
          onClick={select}
        >
          {titleText}
          {missing}
          {pinMark}
          {directoryIndicator}
          {stateMark}
          {timeSlot}
        </button>
      )}
    </>;
  }

  const slots = (work.canRename ? 1 : 0) + (work.canPin ? 1 : 0) + (work.canArchive ? 1 : 0) + (worktree && !worktreeRemoving ? 1 : 0);
  const pinWork = () => requestPinTo({ current: work.pinList, pin: (list) => { void work.setPin(true, list); }, unpin: () => { void work.setPin(false); } });
  const menu = (
    <>
      {work.canMarkUnread ? (
        <ContextMenuItem onClick={work.toggleRead}>
          <Icon name={work.hasUnread ? 'chat-check' : 'checkbox-circle'} className="me-1 size-4" />
          {work.hasUnread ? t('sessions.sidebar.session.menu.markRead') : t('sessions.sidebar.session.menu.markUnread')}
        </ContextMenuItem>
      ) : null}
      {worktree ? <TakeOverWorktreeItem path={work.directory} Item={ContextMenuItem} iconClassName="me-1 size-4" /> : null}
      {work.canRename ? (
        <ContextMenuItem onClick={() => useMobileSidebarRowsStore.getState().startRename(row.key)}>
          <Icon name="edit" className="me-1 size-4" />
          {t('sessions.sidebar.work.menu.rename')}
        </ContextMenuItem>
      ) : null}
      {work.canPin ? (
        <ContextMenuItem onClick={pinWork}>
          <Icon name={work.pinned ? 'unpin' : 'pushpin'} className="me-1 size-4" />
          {work.pinned ? t('sessions.sidebar.work.menu.unpin') : t('sessions.sidebar.work.menu.pin')}
        </ContextMenuItem>
      ) : null}
      {work.canArchive ? (
        <ContextMenuItem disabled={finishing} onClick={() => { void work.finish(true); }}>
          <Icon name="archive" className="me-1 size-4" />
          {t('sessions.sidebar.work.menu.archive')}
        </ContextMenuItem>
      ) : null}
    </>
  );

  return (
    <MobileRowMenu disabled={revealed || renaming || worktreeRemoving} menu={menu}>
    <MobileSwipeActionsRow
      actionsWidth={slots * ROW_ACTION_SLOT_WIDTH}
      revealed={revealed}
      onRevealedChange={setRevealed}
      dataActiveSession={selected}
      contentClassName={cn('relative flex w-full items-center bg-background transition-colors', selected && MOBILE_ACTIVE_ROW_CLASS, worktreeRemoving && 'opacity-60')}
      actions={<>
        {work.canRename ? (
          <MobileSwipeAction
            icon="edit"
            label={t('sessions.sidebar.work.menu.rename')}
            revealed={revealed}
            onClick={() => useMobileSidebarRowsStore.getState().startRename(row.key)}
          />
        ) : null}
        {work.canPin ? (
          <MobileSwipeAction
            icon={work.pinned ? 'unpin' : 'pushpin'}
            label={work.pinned ? t('sessions.sidebar.work.menu.unpin') : t('sessions.sidebar.work.menu.pin')}
            revealed={revealed}
            onClick={after(pinWork)}
          />
        ) : null}
        {work.canArchive ? (
          <MobileSwipeAction
            icon="archive"
            label={t('sessions.sidebar.work.menu.archive')}
            revealed={revealed}
            disabled={finishing}
            onClick={after(() => { void work.finish(true); })}
          />
        ) : null}
        {worktree && !worktreeRemoving ? (
          <MobileSwipeAction
            icon="delete-bin"
            tone="destructive"
            label={t('sessions.sidebar.group.actions.deleteWorktree')}
            revealed={revealed}
            onClick={after(() => {
              if (project) actions.requestWorktreeDelete({ id: project.id, path: project.path }, worktree);
            })}
          />
        ) : null}
      </>}
    >
      {content}
    </MobileSwipeActionsRow>
    </MobileRowMenu>
  );
};

export const MobileDraftRow: React.FC<{
  row: Extract<SessionSidebarRow, { kind: 'draft' }>;
  geometry: MobileTreeGeometry;
}> = ({ row, geometry }) => {
  const { t } = useI18n();
  const actions = useMobileSidebarActions();
  const { draft } = row;
  const { revealed } = useMobileRowSwipe(row.key);
  const { isOpen, firstLine, attachmentCount, label, open, discard } = useSessionDraftRow(draft, actions.close);
  const projectNamed = useZoneProjectNames();
  const showSessionTime = useSessionDisplayStore((state) => state.showSessionTime);
  const mixedProject = useMixedRowProject(draft.projectId ?? null, row.detailed && row.mixed);
  const branch = useGitBranchLabel(row.detailed ? draft.directory : null);
  const timeSlot = showSessionTime && draft.updatedAt > 0
    ? <SessionRelativeTime timestamp={draft.updatedAt} className="shrink-0 typography-micro" />
    : null;
  const setRevealed = (next: boolean) => useMobileSidebarRowsStore.getState().setRevealed(row.key, next);
  const select = () => {
    if (revealed) {
      setRevealed(false);
      return;
    }
    open();
  };
  const pen = <Icon name="edit" className="size-3 shrink-0 text-muted-foreground" />;
  const attachment = firstLine && attachmentCount > 0 ? <Icon name="attachment-2" className="size-3 shrink-0 text-muted-foreground" /> : null;
  const detailed = row.detailed && Boolean(mixedProject || branch || attachment);
  const titleText = (
    <span dir="auto" className={cn('block min-w-0 flex-1 truncate tr-ui-start-align typography-ui-label italic', isOpen ? MOBILE_ACTIVE_TITLE_CLASS : 'tr-title-rest')}>
      {label}
    </span>
  );
  const ariaLabel = t('sessions.sidebar.draft.openAria', { label });

  return (
    <MobileSwipeActionsRow
      actionsWidth={ROW_ACTION_SLOT_WIDTH}
      revealed={revealed}
      onRevealedChange={setRevealed}
      dataActiveSession={isOpen}
      contentClassName={cn('relative flex w-full items-center bg-background transition-colors', isOpen && MOBILE_ACTIVE_ROW_CLASS)}
      actions={(
        <MobileSwipeAction
          icon="close"
          tone="destructive"
          label={t('sessions.sidebar.draft.discard')}
          revealed={revealed}
          onClick={() => {
            setRevealed(false);
            discard();
          }}
        />
      )}
    >
      {detailed ? (
        <MobileTwoLineLayout
          indent={geometry.detailedLeft(row.depth)}
          onSelect={select}
          ariaLabel={ariaLabel}
          chevron={null}
          firstLine={<>{titleText}{timeSlot}</>}
          secondLine={<>
            {mixedProject ? <MobileProjectIcon project={mixedProject} size="xs" /> : null}
          {mixedProject && projectNamed ? <TimelineProjectName project={mixedProject} separated={false} /> : null}
            {pen}
            {branch ? <span className="block min-w-0 truncate typography-micro">{branch}</span> : null}
            {attachment ? <span className="ms-auto flex shrink-0 items-center">{attachment}</span> : null}
          </>}
        />
      ) : <>
        <MobileSlotMark slotLeft={geometry.slotLeft(row.depth)}>{pen}</MobileSlotMark>
        <button
          type="button"
          className={ONE_LINE_ROW_CLASS}
          style={{ paddingInlineStart: geometry.textLeft(row.depth), touchAction: 'manipulation' }}
          aria-label={ariaLabel}
          onClick={select}
        >
          {titleText}
          {attachment}
          {timeSlot}
        </button>
      </>}
    </MobileSwipeActionsRow>
  );
};
