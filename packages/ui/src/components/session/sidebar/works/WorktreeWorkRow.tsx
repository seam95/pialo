import React from 'react';
import { PinToMenu } from '../sections/PinToMenu';
import { TakeOverWorktreeItem } from './TakeOverWorktreeItem';
import { Icon } from '@/components/icon/Icon';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { Spinner } from '@/components/ui/spinner';
import { HoverTooltip } from '@/components/ui/row-tooltip';
import { FileTreeChevron } from '@/components/views/files/FileTreeRowParts';
import { handleSessionRenameKeyDown } from '@/components/session/sessionRenameKeyboard';
import { useShiftKeyHeld } from '@/hooks/useShiftKeyHeld';
import { useI18n } from '@/lib/i18n';
import { SessionReadShortcut } from '@/components/session/SessionReadMenuItem';
import { sessionEvents } from '@/lib/sessionEvents';
import { cn, formatDirectoryName } from '@/lib/utils';
import { useSessionFoldersStore } from '@/stores/useSessionFoldersStore';
import { useSessionDisplayStore } from '@/stores/useSessionDisplayStore';
import { DirectoryActionIndicator } from '../sessions/DirectoryActionIndicator';
import { CollapsedActivityIndicator } from '../sessions/collapsedActivityIndicator';
import { renderSessionRowTimeSlot } from '@/components/session/sessionRowTimeSlot';
import { RowMarkTooltip } from '../sessions/RowMarkTooltip';
import { isRowBoxClick } from '../sessions/rowBoxClick';
import { TimelineProjectIcon, TimelineProjectName } from '../sessions/SessionTimelineRowBody';
import { useZoneProjectNames } from '../sessions/useZoneProjectNames';
import { sessionDetailedRowPaddingLeft, sessionTreeRowPaddingLeft } from '../sessions/sessionTreeGeometry';
import type { SessionGroup } from '../types';
import { normalizePath } from '../utils';
import { useWorktreeWork } from './useWorktreeWork';
import { requestNewFolder } from '../folders/newFolderRequest';
import { worktreeFolderMemberId } from './sidebarWorks';

const NO_FOLDERS: never[] = [];

type WorkMenuSlots = {
  Item: React.ComponentType<{ className?: string; disabled?: boolean; onClick?: (event: React.MouseEvent) => void; children?: React.ReactNode }>;
  Separator: React.ComponentType;
  Sub: React.ComponentType<{ children?: React.ReactNode }>;
  SubTrigger: React.ComponentType<{ children?: React.ReactNode }>;
  SubContent: React.ComponentType<{ className?: string; children?: React.ReactNode }>;
};

const DROPDOWN_SLOTS: WorkMenuSlots = {
  Item: DropdownMenuItem,
  Separator: DropdownMenuSeparator,
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent,
};

const CONTEXT_MENU_SLOTS: WorkMenuSlots = {
  Item: ContextMenuItem,
  Separator: ContextMenuSeparator,
  Sub: ContextMenuSub,
  SubTrigger: ContextMenuSubTrigger,
  SubContent: ContextMenuSubContent,
};

type Props = {
  group: SessionGroup;
  groupKey: string;
  projectId: string | null;
  depth: number;
  detailed: boolean;
  mixed: boolean;
  inPinnedZone: boolean;
  collapsed: boolean;
  empty: boolean;
  alwaysShowActions: boolean;
  mobileVariant: boolean;
  onToggle: (groupKey: string) => void;
  setSessionSwitcherOpen: (open: boolean) => void;
};

export function WorktreeWorkRow(props: Props): React.ReactNode {
  const {
    group,
    groupKey,
    projectId,
    depth,
    detailed,
    mixed,
    inPinnedZone,
    collapsed,
    empty,
    alwaysShowActions,
    mobileVariant,
    onToggle,
    setSessionSwitcherOpen,
  } = props;
  const { t } = useI18n();
  const shiftHeld = useShiftKeyHeld();
  const work = useWorktreeWork({
    group,
    projectId,
    collapsed,
    onNavigate: () => {
      if (mobileVariant) setSessionSwitcherOpen(false);
    },
  });
  const {
    worktree, directory, openDirectory: _openDirectory, worktreeRemoving, sessions, project, projectLabel, selected,
    title, branch, label, secondName, finishing, canArchive, canRename, canNewChat, pinned, canPin, activityState,
    waitingOnUser, runningSessionId, durationSessionId, showActivityDuration, lastActivityAt,
  } = work;
  const showSessionTime = useSessionDisplayStore((state) => state.showSessionTime);
  const timeSlot = renderSessionRowTimeSlot({
    waitingOnUser,
    running: Boolean(runningSessionId),
    busy: activityState === 'active',
    durationSessionId,
    showActivityDuration,
    showSessionTime,
    timestamp: lastActivityAt,
    className: 'typography-micro',
  });
  const projectNamed = useZoneProjectNames();
  const namesProject = mixed && projectNamed && project !== null && project !== undefined;
  const lineName = namesProject && secondName === title ? null : secondName;
  const pinnedLabel = t('sessions.sidebar.session.status.pinned');
  const pinnedMark = pinned && !inPinnedZone ? (
    <RowMarkTooltip label={pinnedLabel}>
      <span className="inline-flex flex-shrink-0 items-center" aria-label={pinnedLabel}>
        <Icon name="pushpin" className="h-3 w-3 text-muted-foreground" />
      </span>
    </RowMarkTooltip>
  ) : null;
  const folderScopeKey = normalizePath(project?.path ?? null);
  const folderMemberId = worktreeFolderMemberId(directory);
  const projectFolders = useSessionFoldersStore((state) => (folderScopeKey ? state.foldersMap[folderScopeKey] ?? NO_FOLDERS : NO_FOLDERS));
  const currentFolderId = folderMemberId ? projectFolders.find((folder) => folder.sessionIds.includes(folderMemberId))?.id ?? null : null;
  const canFile = Boolean(folderScopeKey && folderMemberId);
  const moveToFolder = (folderId: string | null): void => {
    if (!folderScopeKey || !folderMemberId) return;
    const folders = useSessionFoldersStore.getState();
    if (folderId) folders.addSessionToFolder(folderScopeKey, folderId, folderMemberId);
    else folders.removeSessionFromFolder(folderScopeKey, folderMemberId);
  };
  const [renaming, setRenaming] = React.useState(false);
  const renameInputRef = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (!renaming) return;
    const frame = requestAnimationFrame(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [renaming]);
  const [renameDraft, setRenameDraft] = React.useState('');
  const expandable = !empty;
  const expanded = !collapsed;

  const openWork = (event?: React.MouseEvent): void => {
    if (renaming) return;
    if (event?.altKey && work.canMarkUnread) {
      work.toggleRead();
      return;
    }
    work.open();
  };
  const newChat = (event: React.MouseEvent): void => {
    event.stopPropagation();
    work.newChat();
  };
  const startRename = (): void => {
    if (!canRename) return;
    setRenameDraft(title ?? '');
    setRenaming(true);
  };
  const saveRename = async (): Promise<void> => {
    setRenaming(false);
    await work.saveTitle(renameDraft);
  };
  const finish = work.finish;
  const shiftArchive = shiftHeld && canArchive;
  const deleteWorktree = (event: { shiftKey?: boolean }): void => {
    if (!worktree) return;
    sessionEvents.requestDelete({ sessions, mode: 'worktree', worktree, skipDialogIfSafe: shiftHeld || event.shiftKey === true });
  };

  const stateMark = worktreeRemoving || finishing
    ? <Spinner className="h-3 w-3" />
    : activityState ? <CollapsedActivityIndicator state={activityState} /> : null;
  const workMark = (className: string) => (
    <Icon
      name="worktree"
      className={cn(className, 'flex-shrink-0 text-muted-foreground')}
      aria-hidden={false}
      role="img"
      aria-label={t('sessions.sidebar.work.worktreeMark')}
    />
  );
  const slotMark = (
    <span className="inline-flex size-4 flex-shrink-0 items-center justify-center">
      {workMark('size-3')}
    </span>
  );
  const chevron = expandable ? (
    <span
      role="button"
      tabIndex={0}
      className={cn(
        'absolute inset-0 inline-flex items-center justify-center rounded-md opacity-0 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        !alwaysShowActions && 'group-hover/work:opacity-100 group-has-[:focus-visible]/work:opacity-100',
      )}
      aria-label={expanded ? t('sessions.sidebar.group.collapseAria', { label }) : t('sessions.sidebar.group.expandAria', { label })}
      aria-expanded={expanded}
      onClick={(event) => {
        event.stopPropagation();
        onToggle(groupKey);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        event.stopPropagation();
        onToggle(groupKey);
      }}
    >
      <FileTreeChevron expanded={expanded} />
    </span>
  ) : null;
  const leadIcon = mixed && project
    ? <TimelineProjectIcon project={project} label={namesProject ? null : projectLabel} />
    : workMark('size-3');
  const lead = expandable ? (
    <span className="relative inline-flex size-3 flex-shrink-0 items-center justify-center">
      <span className={cn('inline-flex', alwaysShowActions ? 'opacity-0' : 'group-hover/work:opacity-0 group-has-[:focus-visible]/work:opacity-0')}>{leadIcon}</span>
      <span
        role="button"
        tabIndex={0}
        className={cn(
          'absolute inset-0 inline-flex items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none',
          !alwaysShowActions && 'opacity-0 group-hover/work:opacity-100 group-has-[:focus-visible]/work:opacity-100',
        )}
        aria-label={expanded ? t('sessions.sidebar.group.collapseAria', { label }) : t('sessions.sidebar.group.expandAria', { label })}
        aria-expanded={expanded}
        onClick={(event) => {
          event.stopPropagation();
          onToggle(groupKey);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          event.stopPropagation();
          onToggle(groupKey);
        }}
      >
        <FileTreeChevron expanded={expanded} />
      </span>
    </span>
  ) : leadIcon;
  const slot = (
    <span className="relative inline-flex size-4 flex-shrink-0 items-center justify-center">
      <span className={cn('inline-flex items-center justify-center', expandable && !alwaysShowActions && 'group-hover/work:opacity-0 group-has-[:focus-visible]/work:opacity-0')}>{slotMark}</span>
      {chevron}
    </span>
  );
  const showMenuButton = alwaysShowActions;
  const hoverButtons = (shiftArchive || canNewChat ? 1 : 0) + (showMenuButton ? 1 : 0);
  const actionsReserve = [undefined, '[--tr-actions-reserve:1.5rem]', '[--tr-actions-reserve:3.125rem]', '[--tr-actions-reserve:4.75rem]'][hoverButtons];
  const maskOnHover = alwaysShowActions || hoverButtons === 0 ? undefined : 'group-hover/work:tr-actions-mask group-has-[:focus-visible]/work:tr-actions-mask';
  const actionButtonClass = 'inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  const actionIconClass = 'h-3.5 w-3.5';

  const renderMenuItems = (Slots: WorkMenuSlots): React.ReactNode => (
    <>
      {canRename ? (
        <Slots.Item onClick={startRename}>
          <Icon name="edit" className="h-4 w-4" />
          <span>{t('sessions.sidebar.work.menu.rename')}</span>
        </Slots.Item>
      ) : null}
      {work.canMarkUnread ? (
        <Slots.Item onClick={work.toggleRead}>
          <Icon name={work.hasUnread ? 'chat-check' : 'checkbox-circle'} className="h-4 w-4" />
          <span>{work.hasUnread ? t('sessions.sidebar.session.menu.markRead') : t('sessions.sidebar.session.menu.markUnread')}</span>
          {alwaysShowActions ? null : <SessionReadShortcut />}
        </Slots.Item>
      ) : null}
      {canPin ? (
        <PinToMenu
          slots={Slots}
          current={work.pinList}
          onPin={(list) => { void work.setPin(true, list); }}
          onUnpin={() => { void work.setPin(false); }}
        />
      ) : null}
      {worktree ? <TakeOverWorktreeItem path={directory} Item={Slots.Item} /> : null}
      {canFile ? (
        <Slots.Sub>
          <Slots.SubTrigger>
            <Icon name="folder" className="h-4 w-4" />
            <span>{t('sessions.sidebar.folders.moveToFolder')}</span>
          </Slots.SubTrigger>
          <Slots.SubContent className="min-w-[160px]">
            {projectFolders.map((folder) => (
              <Slots.Item key={folder.id} onClick={() => moveToFolder(folder.id)} className="flex items-center justify-between">
                <span dir="auto" className="min-w-0 truncate">{folder.name}</span>
                {folder.id === currentFolderId ? <Icon name="check" className="h-4 w-4 text-primary" /> : null}
              </Slots.Item>
            ))}
            {projectFolders.length > 0 ? <Slots.Separator /> : null}
            <Slots.Item onClick={() => requestNewFolder({
              projectLabel: project?.label?.trim() || (project ? formatDirectoryName(project.path, null) : null),
              create: (name) => { if (folderScopeKey) moveToFolder(useSessionFoldersStore.getState().createFolder(folderScopeKey, name).id); },
            })}>
              <Icon name="add" className="h-4 w-4" />
              <span>{t('sessions.sidebar.folders.newFolderEllipsis')}</span>
            </Slots.Item>
            {currentFolderId ? (
              <Slots.Item onClick={() => moveToFolder(null)}>
                <span>{t('sessions.sidebar.folders.removeFromFolder')}</span>
              </Slots.Item>
            ) : null}
          </Slots.SubContent>
        </Slots.Sub>
      ) : null}
      {worktree && !worktreeRemoving ? <>
        <Slots.Separator />
        {canArchive ? (
          <Slots.Item onClick={() => { void finish(true); }}>
            <Icon name="archive" className="h-4 w-4" />
            <span>{t('sessions.sidebar.work.menu.archive')}</span>
          </Slots.Item>
        ) : null}
        <Slots.Item
          className={cn(shiftHeld && 'text-destructive')}
          onClick={(event) => deleteWorktree(event)}
        >
          <Icon name="delete-bin" className="h-4 w-4" />
          <span>{shiftHeld ? t('sessions.sidebar.group.actions.deleteWorktreeAndBranch') : t('sessions.sidebar.group.actions.deleteWorktree')}</span>
        </Slots.Item>
      </> : null}
    </>
  );
  const titleNode = renaming ? (
    <form
      role="presentation"
      className="flex min-w-0 flex-1 items-center gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        void saveRename();
      }}
      onClick={(event) => event.stopPropagation()}
    >
      <input
        ref={renameInputRef}
        value={renameDraft}
        onChange={(event) => setRenameDraft(event.target.value)}
        onKeyDown={(event) => handleSessionRenameKeyDown(event, () => setRenaming(false))}
        className="min-w-0 flex-1 bg-transparent typography-ui-label text-foreground outline-none placeholder:text-muted-foreground"
        placeholder={branch ?? t('sessions.sidebar.work.rename.placeholder')}
        aria-label={t('sessions.sidebar.work.rename.aria')}
      />
      <button
        type="submit"
        aria-label={t('sessions.sidebar.session.rename.save')}
        title={t('sessions.sidebar.session.rename.save')}
        className="shrink-0 text-muted-foreground hover:text-foreground"
      >
        <Icon name="check" className="size-3.5" />
      </button>
      <button
        type="button"
        onClick={() => setRenaming(false)}
        aria-label={t('sessions.sidebar.session.rename.cancel')}
        title={t('sessions.sidebar.session.rename.cancel')}
        className="shrink-0 text-muted-foreground hover:text-foreground"
      >
        <Icon name="close" className="size-3.5" />
      </button>
    </form>
  ) : (
    <span
      dir="auto"
      className={cn(
        'tr-ui-start-align min-w-0 flex-1 truncate',
        'typography-ui-label',
        selected
          ? 'text-interactive-selection-foreground'
          : activityState === 'unread' || activityState === 'permission' || activityState === 'form'
            ? 'font-semibold text-foreground'
            : activityState === 'active' ? 'text-foreground' : 'tr-title-rest',
        maskOnHover,
      )}
    >
      {label}
    </span>
  );

  return (
    <ContextMenu disabled={renaming}>
    <ContextMenuTrigger render={<div className={cn(worktreeRemoving && 'opacity-60')} aria-busy={worktreeRemoving || undefined} />}>
      <div
        role="presentation"
        style={{ paddingInlineStart: detailed ? sessionDetailedRowPaddingLeft(depth) : sessionTreeRowPaddingLeft(depth) }}
        onClick={(event) => {
          if (isRowBoxClick(event)) openWork(event);
        }}
        className={cn(
          'group/work relative my-0.5 flex cursor-pointer select-none rounded-md pe-2 transition-[background-color,color] duration-150 ease-out motion-reduce:transition-none',
          detailed ? 'py-1.5' : 'py-[5px]',
          detailed ? 'flex-col gap-px' : 'items-center gap-1.5',
          selected ? 'tr-selected' : 'hover:bg-interactive-hover/60',
          '[&:has([role="button"]:focus-visible)]:ring-2 [&:has([role="button"]:focus-visible)]:ring-inset [&:has([role="button"]:focus-visible)]:ring-ring',
        )}
      >
        <div className={cn('flex w-full min-w-0 flex-1 items-center gap-1.5', detailed && 'h-5')}>
        {detailed ? null : <span className="inline-flex flex-none items-center"><span aria-hidden className="w-3.5 flex-shrink-0" />{slot}</span>}
          <div className={cn('flex min-w-0 flex-1 items-center gap-2')}>
            <div className={cn('@container relative flex min-w-0 flex-1 items-center', actionsReserve)}>
        <HoverTooltip
          side="right"
          sideOffset={8}
          contentClassName="max-w-xs text-start"
          disabled={renaming}
          label={(
            <div className="flex min-w-44 flex-col gap-1.5 text-start text-xs">
              <span dir="auto" className="tr-ui-start-align min-w-0 truncate font-medium text-foreground">{title ?? label}</span>
              {projectLabel ? (
                <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                  <Icon name="folder" className="h-3 w-3 flex-shrink-0" />
                  <span className="min-w-0 truncate">{projectLabel}</span>
                </div>
              ) : null}
              {branch && branch !== (title ?? label) ? (
                <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                  <Icon name="git-branch" className="h-3 w-3 flex-shrink-0" />
                  <span className="min-w-0 truncate">{branch}</span>
                </div>
              ) : null}
            </div>
          )}
        >
          <div
            role="button"
            tabIndex={0}
            className={cn('flex h-5 min-w-0 flex-1 items-center gap-1 focus-visible:outline-none', alwaysShowActions && 'pe-14')}
            aria-label={t('sessions.sidebar.work.openAria', { label })}
            onClick={openWork}
            onDoubleClick={(event) => {
              event.stopPropagation();
              startRename();
            }}
            onKeyDown={(event) => {
              if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
              event.preventDefault();
              openWork();
            }}
          >
            {titleNode}
            </div>
        </HoverTooltip>
        <div className={cn(
          'absolute inset-e-0 top-1/2 z-10 flex -translate-y-1/2 items-center gap-0.5',
          detailed ? 'h-5' : undefined,
          renaming && 'hidden',
          alwaysShowActions
            ? 'opacity-100'
            : 'pointer-events-none opacity-0 group-hover/work:pointer-events-auto group-hover/work:opacity-100 group-has-[:focus-visible]/work:pointer-events-auto group-has-[:focus-visible]/work:opacity-100 has-[[data-popup-open]]:pointer-events-auto has-[[data-popup-open]]:opacity-100',
        )}>
            {shiftArchive ? (
              <HoverTooltip side="top" sideOffset={6} label={t('sessions.sidebar.work.menu.archive')}>
                <button
                  type="button"
                  className={actionButtonClass}
                  aria-label={t('sessions.sidebar.work.menu.archive')}
                  disabled={finishing}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    void finish(true);
                  }}
                  onKeyDown={(event) => event.stopPropagation()}
                >
                  <Icon name="archive" className="h-3.5 w-3.5" />
                </button>
              </HoverTooltip>
            ) : canNewChat ? (
              <HoverTooltip side="top" sideOffset={6} label={t('sessions.sidebar.project.actions.newDraftSession')}>
                <button
                  type="button"
                  className={actionButtonClass}
                  aria-label={t('sessions.sidebar.group.actions.newDraftInGroupAria', { label })}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={newChat}
                  onKeyDown={(event) => event.stopPropagation()}
                >
                  <Icon name="add" className="h-3.5 w-3.5" />
                </button>
              </HoverTooltip>
            ) : null}
            {(
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className={cn(actionButtonClass, !showMenuButton && 'pointer-fine:hidden')}
                    aria-label={t('sessions.sidebar.work.menu.label', { label })}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => event.stopPropagation()}
                    onKeyDown={(event) => event.stopPropagation()}
                  >
                    <Icon name="more-2" className={actionIconClass} />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-[180px]">
                  {renderMenuItems(DROPDOWN_SLOTS)}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
        </div>
            </div>
            <span className={cn('flex flex-shrink-0 items-center gap-1', renaming && 'hidden')}>
              {group.worktree?.worktreeStatus === 'missing' ? (
                <span className="inline-flex items-center text-status-warning" title={t('sessions.sidebar.group.worktreeMissing')} aria-label={t('sessions.sidebar.group.worktreeMissing')}>
                  <Icon name="alert" className="h-3 w-3" />
                </span>
              ) : null}
              {pinnedMark}
              {group.directory ? <DirectoryActionIndicator directory={group.directory} /> : null}
              {stateMark ? <span className="inline-flex">{stateMark}</span> : null}
              {timeSlot ? <span className="typography-micro leading-none text-muted-foreground tabular-nums">{timeSlot}</span> : null}
            </span>
          </div>
        </div>
        {detailed ? (
          <div className="flex h-4 w-full min-w-0 items-center gap-1">
            {lead}
            {namesProject ? <TimelineProjectName project={project} fallback={projectLabel} separated={false} /> : null}
            {mixed && project && lineName && lineName === branch ? workMark('size-3') : null}
            {lineName ? (
              <span dir="auto" className="min-w-0 truncate typography-micro text-muted-foreground">{lineName}</span>
            ) : null}
            <span className="ms-auto flex flex-shrink-0 items-center gap-1" />
          </div>
        ) : null}
      </div>
    </ContextMenuTrigger>
    <ContextMenuContent className="min-w-[180px]">
      {renderMenuItems(CONTEXT_MENU_SLOTS)}
    </ContextMenuContent>
    </ContextMenu>
  );
}
