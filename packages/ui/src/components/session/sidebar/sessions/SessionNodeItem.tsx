import React from 'react';
import { ContextMenu } from '@base-ui/react/context-menu';
import { ContextMenu as ContextMenuRoot } from '@/components/ui/context-menu';
import { openContextMenuFromKeyboard } from '@/components/ui/contextMenuKeyboard';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Icon } from '@/components/icon/Icon';
import { SessionActivityIndicator } from '@/components/session/SessionActivityIndicator';
import { renderSessionRowTimeSlot } from '@/components/session/sessionRowTimeSlot';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { isActiveLeadSession } from '@/lib/sessionLead';
import { isSessionPinned } from '@/lib/sessionPins';
import { useSessionDisplayStore } from '@/stores/useSessionDisplayStore';
import { getSessionActivityTime } from '@/sync/session-ordering';
import { streamPerfCount } from '@/stores/utils/streamDebug';

import { DraggableSessionRow } from '../folders/sessionFolderDnd';
import { listedChildren } from '../listedChildren';
import { isPinnedZoneRowKey, sessionExpansionKey } from '../sessionSidebarRowModel';
import { formatSessionCompactDateLabel, formatSessionDateLabel } from '../utils';
import { DirectoryActionIndicator } from './DirectoryActionIndicator';
import { SessionLeadToggle, SessionTreeChevron } from './SessionRowChevrons';
import { SessionRowActions } from './SessionRowActions';
import { SessionRowRename } from './SessionRowRename';
import { SessionRowTooltipBody } from './SessionRowTooltipBody';
import { SessionTimelineRowBody } from './SessionTimelineRowBody';
import type { SessionNodeItemProps } from './sessionNodeItemProps';
import { resolveSessionRowActionLayout, resolveSessionRowLines } from './sessionRowLayout';
import { sessionDetailedRowPaddingLeft, sessionTreeRowPaddingLeft } from './sessionTreeGeometry';
import { useScrollDismissedTooltip } from './useScrollDismissedTooltip';
import { useSessionRowContext } from './useSessionRowContext';
import { useSessionRowInteractions } from './useSessionRowInteractions';
import { useLiveSessionNode } from './useLiveSessionNode';
import { useSessionRowLiveState } from './useSessionRowLiveState';
import { useSessionRowMenus } from './useSessionRowMenus';
import { useSessionRowPlace } from './useSessionRowPlace';
import { useSessionRowRename } from './useSessionRowRename';
import { useSessionHasUnsentInput } from './useSessionHasUnsentInput';
import { LeadMark, PendingRequestMark, PinnedMark, SessionWorktreeMoveSpinner, UnsentInputMark, WorktreeMark } from './sessionRowMarks';

export type { SessionNodeItemProps } from './sessionNodeItemProps';

function SessionNodeItemComponent(props: SessionNodeItemProps): React.ReactNode {
  streamPerfCount('ui.sidebar_session_node.render');
  const { t } = useI18n();
  const {
    node,
    depth = 0,
    ownsWork: _ownsWork,
    groupDirectory,
    folderOwnerKey,
    ownerProjectId,
    selectionScopeKey: explicitSelectionScopeKey,
    archivedBucket = false,
    pinnedSessionIds,
    collapsedParents,
    editingId,
    editingRowKey,
    setEditingId,
    setEditingRowKey,
    editTitle,
    setEditTitle,
    handleSaveEdit,
    handleCancelEdit,
    toggleParent,
    handleSessionSelect,
    handleSessionDoubleClick,
    openSidebarMenuKey,
    setOpenSidebarMenuKey,
    createFolderAndStartRename,
    handleDeleteSession,
    handleRestoreSession,
    mobileVariant,
    alwaysShowActions,
    projectId,
    secondaryMeta,
    renderContext = 'project',
    detailed = false,
    repeat = false,
    blockingBadgeSessionScopes: timelineBadgeSessionScopes,
    rowKey,
    dragKey,
    children,
  } = props;
  const rowTooltip = useScrollDismissedTooltip();
  const session = useLiveSessionNode(node);
  const { isOneLineTimelineRow, isTwoLineRow, isTimelineRow, isZoneRow } = resolveSessionRowLines(renderContext, detailed);
  const hidePinnedMarker = rowKey !== undefined && isPinnedZoneRowKey(rowKey);

  const {
    isCurrentSession,
    isActive,
    sessionDirectory,
    sessionProjectId,
    projectRootDirectory,
    selectionScopeKey,
    hasFolderMutationAuthority,
  } = useSessionRowPlace({ session, groupDirectory, projectId, ownerProjectId, selectionScopeKey: explicitSelectionScopeKey, folderOwnerKey });
  const hasUnsentInput = useSessionHasUnsentInput(sessionDirectory, session.id);
  const {
    timelineProject,
    tooltipProjectLabel,
    tooltipBranchLabel,
  } = useSessionRowContext({ node, projectId, secondaryMeta, renderContext, archivedBucket, sessionDirectory, sessionProjectId, projectRootDirectory });

  const sessionRowKey = rowKey ?? session.id;
  const isEditing = editingId === session.id && editingRowKey === sessionRowKey;
  const expansionKey = sessionExpansionKey(renderContext, archivedBucket, session.id);
  const menuInstanceKey = rowKey ? `session-menu:${rowKey}` : expansionKey;
  const contextMenuInstanceKey = rowKey ? `session-context:${rowKey}` : null;
  const sessionTitle = session.title || t('sessions.sidebar.session.untitled');
  const hasChildren = listedChildren(node).length > 0;
  const isPinnedSession = isSessionPinned(pinnedSessionIds, sessionDirectory, session.id);
  const isExpanded = hasChildren && !collapsedParents.has(expansionKey);

  const {
    isZombie,
    turnActivity,
    isStreaming,
    isMovingToWorktree,
    hasPendingPermission,
    hasPendingForm,
    needsAttention,
    showUnreadStatus,
    showStatusMarker,
    showActivityDuration,
    waitingOnUser,
  } = useSessionRowLiveState({ node, sessionDirectory, isExpanded, isActive, timelineBadgeSessionScopes });
  const menus = useSessionRowMenus({
    node,
    sessionDirectory,
    sessionTitle,
    sessionRowKey,
    menuInstanceKey,
    contextMenuInstanceKey,
    archivedBucket,
    isPinnedSession,
    sessionProjectId,
    folderOwnerKey,
    hasFolderMutationAuthority,
    isZoneRow,
    mobileVariant,
    editingId,
    openSidebarMenuKey,
    setOpenSidebarMenuKey,
    setEditingId,
    setEditingRowKey,
    setEditTitle,
    createFolderAndStartRename,
    handleDeleteSession,
    handleRestoreSession,
  });
  const { isContextMenuOpen, isSessionMenuOpen } = menus;
  const actionLayout = resolveSessionRowActionLayout({
    alwaysShowActions,
    archivedBucket,
    mobileVariant,
    canPin: !session.parentID && Boolean(sessionDirectory),
    isSessionMenuOpen,
  });
  const { formRef, renameInputRef } = useSessionRowRename({ isEditing, sessionRowKey, editTitle, handleSaveEdit });
  const interactions = useSessionRowInteractions({
    node,
    sessionDirectory,
    sessionTitle,
    sessionRowKey,
    selectionScopeKey,
    archivedBucket,
    isActive,
    mobileVariant,
    needsAttention,
    handleSessionSelect,
  });
  const { isRowSelected, selectionModeEnabled } = interactions;

  const showSessionTime = useSessionDisplayStore((state) => state.showSessionTime);
  const sessionActivityTime = getSessionActivityTime(session);
  const sessionTimestamp = sessionActivityTime || Date.now();
  const sessionUpdatedLabel = formatSessionDateLabel(sessionTimestamp);
  const sessionCompactUpdatedLabel = formatSessionCompactDateLabel(sessionTimestamp);

  if (isEditing) {
    return (
      <SessionRowRename
        sessionRowKey={sessionRowKey}
        depth={depth}
        isTwoLineRow={isTwoLineRow}
        isOneLineTimelineRow={isOneLineTimelineRow}
        isActive={isActive}
        repeat={repeat}
        timelineProject={timelineProject}
        tooltipProjectLabel={tooltipProjectLabel}
        tooltipBranchLabel={tooltipBranchLabel}
        draft={editTitle}
        setDraft={setEditTitle}
        onSave={handleSaveEdit}
        onCancel={handleCancelEdit}
        formRef={formRef}
        inputRef={renameInputRef}
      />
    );
  }

  const { alwaysActionPaddingClass, showQuickPinAction } = actionLayout;
  const activityMark = isMovingToWorktree
    ? null
    : waitingOnUser
      ? <PendingRequestMark hasPermission={hasPendingPermission} hasForm={hasPendingForm} />
      : showStatusMarker
        ? <SessionActivityIndicator state={turnActivity ?? 'unread'} tooltip />
        : null;
  const unsentInputMark = hasUnsentInput && !waitingOnUser && !showStatusMarker && !isMovingToWorktree
    ? <UnsentInputMark />
    : null;
  const slotActivityMark = !isTwoLineRow && (!hasChildren || !alwaysShowActions) ? activityMark ?? unsentInputMark : null;
  const titleLeadMark = slotActivityMark ? null : unsentInputMark;
  const rowStatusMark = isMovingToWorktree
    ? <SessionWorktreeMoveSpinner />
    : slotActivityMark ? null : activityMark;
  const toggleSubsessions = () => toggleParent(expansionKey);
  const treeChevron = hasChildren && !isTwoLineRow
    ? <SessionTreeChevron
      expanded={isExpanded}
      onToggle={toggleSubsessions}
      className={slotActivityMark ? 'absolute inset-0 opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100' : undefined}
    />
    : null;
  const leadToggle = isTwoLineRow && hasChildren
    ? <SessionLeadToggle expanded={isExpanded} alwaysShowActions={alwaysShowActions} onToggle={toggleSubsessions} />
    : null;
  const leadIconClassName = alwaysShowActions ? 'opacity-0' : 'group-hover:opacity-0 group-has-[:focus-visible]:opacity-0';
  const treeSlot = isTwoLineRow
    ? null
    : slotActivityMark
      ? (
        <span className="relative inline-flex h-3.5 w-3.5 flex-shrink-0 items-center justify-center">
          <span className={cn('inline-flex items-center justify-center', treeChevron && 'group-hover:opacity-0 group-has-[:focus-visible]:opacity-0')}>
            {slotActivityMark}
          </span>
          {treeChevron}
        </span>
      )
      : treeChevron ?? <span aria-hidden className="h-3.5 w-3.5 flex-shrink-0" />;

  const streamingIndicator = isZombie
    ? <Icon name="error-warning" className="h-4 w-4 text-status-warning" />
    : null;

  const worktreeMark = renderContext === 'project' && node.worktree
    ? <WorktreeMark label={tooltipBranchLabel ?? node.worktree.label ?? node.worktree.name ?? node.worktree.path} />
    : null;
  const leadMark = isActiveLeadSession(session) ? <LeadMark /> : null;

  const rowBody = (
    <SessionTimelineRowBody
      compact={!isTwoLineRow}
      leadToggle={leadToggle}
      leadIconClassName={leadToggle ? leadIconClassName : undefined}
      leadMaskClassName={leadToggle && !alwaysShowActions ? 'group-hover:tr-lead-mask group-has-[:focus-visible]:tr-lead-mask' : undefined}
      project={timelineProject}
      projectLabel={tooltipProjectLabel}
      title={sessionTitle}
      titleLead={<>{leadMark}{worktreeMark}{titleLeadMark}</>}
      titleClassName={cn(
        (leadMark || worktreeMark || titleLeadMark) && '[--tr-actions-inset:1rem]',
        isRowSelected || (isActive && !repeat)
          ? 'text-interactive-selection-foreground'
          : isActive
            ? 'text-foreground'
            : showUnreadStatus || hasPendingPermission || hasPendingForm
            ? 'font-semibold text-foreground'
            : isStreaming ? 'text-foreground' : 'tr-title-rest',
      )}
      branchLabel={tooltipBranchLabel}
      statusDot={rowStatusMark}
      pinnedMarker={isPinnedSession && !isMovingToWorktree && !hidePinnedMarker ? <PinnedMark /> : null}
      timeSlot={renderSessionRowTimeSlot({
        waitingOnUser,
        running: isStreaming,
        durationSessionId: session.id,
        showActivityDuration,
        showSessionTime,
        timestamp: sessionActivityTime,
        className: 'typography-micro',
      })}
      directoryIndicator={!archivedBucket && sessionDirectory && renderContext !== 'project' ? <DirectoryActionIndicator directory={sessionDirectory} /> : null}
      zombieIndicator={isTimelineRow ? streamingIndicator : null}
      metaPaddingClass={isTimelineRow && alwaysShowActions ? alwaysActionPaddingClass : undefined}
      hideMetaOnHoverClass={alwaysShowActions ? '' : actionLayout.coveredMetaFadeClass}
      actionsReserveClass={actionLayout.actionsReserveClass}
      actionsMaskClass={actionLayout.actionsMaskClass}
    />
  );

  return (
    <React.Fragment key={session.id}>
      <DraggableSessionRow sessionId={session.id} dragKey={dragKey ?? sessionRowKey} ownerKey={folderOwnerKey ?? selectionScopeKey} sessionDirectory={sessionDirectory ?? null} sessionTitle={sessionTitle} archivedBucket={archivedBucket}>
        <ContextMenuRoot open={isContextMenuOpen} onOpenChange={menus.handleContextMenuOpenChange} onOpenChangeComplete={menus.handleMenuOpenChangeComplete}>
          <ContextMenu.Trigger
            onKeyDown={openContextMenuFromKeyboard}
            render={
              <div
                data-session-row={session.id}
                data-session-row-box=""
                data-session-scope={selectionScopeKey ?? ''}
                data-session-archived={archivedBucket ? '1' : '0'}
                aria-current={isActive ? 'page' : undefined}
                onClick={interactions.handleRowBackgroundClick}
                style={{ paddingInlineStart: isTwoLineRow ? sessionDetailedRowPaddingLeft(depth) : sessionTreeRowPaddingLeft(depth) }}
                className={cn(
                  'group relative my-0.5 flex cursor-pointer items-center rounded-sm pe-2.5',
                  !isTwoLineRow && 'gap-1.5',
                  isTwoLineRow ? 'py-1.5' : 'py-[5px]',
                  !(isRowSelected || (isActive && !repeat)) && 'hover:bg-interactive-hover/60',
                  (isRowSelected || (isActive && !repeat)) && 'tr-selected text-interactive-selection-foreground',
                  isRowSelected && 'ring-1 ring-inset ring-border',
                )}
              />
            }
          >
          {treeSlot}
          <div className="flex min-w-0 flex-1 items-center">
            <Tooltip actionsRef={rowTooltip.actionsRef} onOpenChange={rowTooltip.onOpenChange}>
              <TooltipTrigger asChild closeDelay={0}>
                <div
                  role="button"
                  tabIndex={0}
                  data-session-row-main=""
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
                    event.preventDefault();
                    event.currentTarget.click();
                  }}
                  aria-pressed={selectionModeEnabled ? isRowSelected : undefined}
                  onPointerDown={interactions.handleRowPointerDown}
                  onPointerUp={interactions.handleRowPointerEnd}
                  onPointerCancel={interactions.handleRowPointerEnd}
                  onPointerEnter={interactions.handleRowPointerEnter}
                  onPointerLeave={interactions.handleRowHoverEnd}
                  onFocus={interactions.handleRowFocus}
                  onBlur={interactions.handleRowHoverEnd}
                  onMouseDown={interactions.handleRowMouseDown}
                  onClick={(event) => interactions.handleRowSelect(event)}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    handleSessionDoubleClick(session.id, sessionTitle);
                  }}
                  className={cn(
                    'flex min-w-0 flex-1 cursor-pointer flex-col gap-0 overflow-hidden text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring text-foreground select-none',
                    interactions.isTouchPressed && 'bg-interactive-hover/70',
                    isTimelineRow || !alwaysShowActions
                      ? undefined
                      : alwaysActionPaddingClass,
                  )}
                >
                  {rowBody}
                </div>
              </TooltipTrigger>
              {(
                <TooltipContent side="right" sideOffset={8} className="max-w-xs text-start">
                  <SessionRowTooltipBody
                    sessionTitle={sessionTitle}
                    updatedLabel={sessionUpdatedLabel}
                    compactUpdatedLabel={sessionCompactUpdatedLabel}
                    projectLabel={tooltipProjectLabel}
                    branchLabel={tooltipBranchLabel}
                              />
                </TooltipContent>
              )}
            </Tooltip>
          </div>

          {streamingIndicator && !mobileVariant && !isTimelineRow ? (
            <div className="absolute inset-e-1 top-1/2 -translate-y-1/2 z-10">
              {streamingIndicator}
            </div>
          ) : null}

          <SessionRowActions
            layout={actionLayout}
            session={session}
            sessionTitle={sessionTitle}
            archivedBucket={archivedBucket}
            isCurrentSession={isCurrentSession}
            isTimelineRow={isTimelineRow}
            isOneLineTimelineRow={isOneLineTimelineRow}
            alwaysShowActions={alwaysShowActions}
            setOpenSidebarMenuKey={setOpenSidebarMenuKey}
            handleDeleteSession={handleDeleteSession}
            isMenuOpen={menus.isMenuOpen}
            isSessionMenuOpen={isSessionMenuOpen}
            onMenuOpenChange={menus.handleMenuOpenChange}
            onMenuOpenChangeComplete={menus.handleMenuOpenChangeComplete}
            menuContent={menus.sessionMenuContent}
            quickPin={showQuickPinAction && sessionDirectory ? { pinned: isPinnedSession, directory: sessionDirectory } : null}
          />
          </ContextMenu.Trigger>
          {menus.contextMenuContent}
        </ContextMenuRoot>
      </DraggableSessionRow>
      {hasChildren && isExpanded ? children : null}
      {menus.dialogs}
    </React.Fragment>
  );
}

export const SessionNodeItem = React.memo(SessionNodeItemComponent);
