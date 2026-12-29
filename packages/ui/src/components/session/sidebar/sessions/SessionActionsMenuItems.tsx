import React from 'react';
import { toast } from '@/components/ui';
import { Icon } from '@/components/icon/Icon';
import { SessionReadMenuItem } from '@/components/session/SessionReadMenuItem';
import { openSessionInSidePanel } from '@/components/session/sessionSidePanel';
import { copyTextToClipboard } from '@/lib/clipboard';
import { getChatsRootFromDirectory } from '@/lib/chatDirectories';
import { useI18n } from '@/lib/i18n';
import type { Session } from '@/lib/pi/model';
import { getSessionPinList } from '@/lib/sessionPins';
import { isOperatorChildSession } from '@/lib/sessionOperatorChild';
import { takeOverSession } from '@/sync/session-take-over';
import { isActiveLeadSession } from '@/lib/sessionLead';
import { handOverSessionToLead, setLeadEnabled } from '@/lib/pi/host-api';
import { piClient } from '@/lib/pi/client';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { formatShortcutForDisplay, getEffectiveShortcutCombo } from '@/lib/shortcuts';
import { DEFAULT_PIN_LIST } from '@/lib/sidebarSections';
import { formatDirectoryName } from '@/lib/utils';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { useSessionFoldersStore } from '@/stores/useSessionFoldersStore';
import { useSessionTabsStore } from '@/stores/useSessionTabsStore';
import { useUIStore } from '@/stores/useUIStore';
import { setSessionPinList } from '@/sync/session-pins';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { SessionMenuItemHint } from '../../SessionMenuItemHint';
import type { SessionMenuSlots } from './sessionMenuSlots';
import { requestNewFolder } from '../folders/newFolderRequest';
import { PinToMenu } from '../sections/PinToMenu';
import { normalizePath } from '../utils';
import { getWorkFolderScope } from './sessionFolderIdentity';

type SessionMenuWork = {
  inWork: boolean;
  toggle: () => void;
};

export type SessionMenuFolders = {
  ownerKey: string | null;
  projectId: string | null;
  createInline?: (scope: string) => { id: string } | null;
};

type SessionActionsMenuItemsProps = {
  session: Session;
  directory: string | null;
  open: boolean;
  slots: SessionMenuSlots;
  archived: boolean;
  pinned: boolean;
  work: SessionMenuWork | null;
  folders: SessionMenuFolders | null;
  touch?: boolean;
  variant?: 'full' | 'tab-more';
  onRename: () => void;
  onExport: () => void;
  onArchive: () => void;
  onRestore: (() => void) | null;
  onDelete: () => void;
};

export function SessionActionsMenuItems({
  session,
  directory,
  open: _open,
  slots,
  archived,
  pinned,
  work,
  folders,
  touch = false,
  variant = 'full',
  onRename,
  onExport,
  onArchive,
  onRestore,
  onDelete,
}: SessionActionsMenuItemsProps): React.ReactNode {
  const { Item, Separator, Sub, SubTrigger, SubContent } = slots;
  const { t } = useI18n();
  const sessionTitle = session.title || t('sessions.sidebar.session.untitled');
  const isCurrentSession = useSessionUIStore((state) => state.currentSessionId === session.id);
  const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
  const renameShortcut = formatShortcutForDisplay(getEffectiveShortcutCombo('rename_current_session', shortcutOverrides), '');
  const archiveShortcut = formatShortcutForDisplay(getEffectiveShortcutCombo('archive_current_session', shortcutOverrides), '');
  const takeOver = () => {
    void takeOverSession(session.id, directory).catch(() => toast.error(t('sessions.sidebar.session.takeOver.failed')));
  };
  const isLead = isActiveLeadSession(session);
  const isTopLevel = session.parentID === undefined;
  const setLead = (enabled: boolean) => {
    if (!directory) return;
    void setLeadEnabled(piClient, session.id, directory, enabled).catch(() => toast.error(t('sessions.sidebar.session.lead.failed')));
  };
  const entityById = useGlobalSessionsStore((state) => state.entityById);
  const leadsInProject = React.useMemo(() => [...entityById.values()]
    .filter((candidate) => candidate.directory === directory && isActiveLeadSession(candidate)), [entityById, directory]);
  const handOver = (leadSessionId: string) => {
    if (!directory) return;
    void handOverSessionToLead(piClient, session.id, directory, leadSessionId).catch(() => toast.error(t('sessions.sidebar.session.lead.handOverFailed')));
  };

  const copySessionId = () => {
    void copyTextToClipboard(session.id)
      .then((result) => {
        toast[result.ok ? 'success' : 'error'](t(result.ok
          ? 'sessions.sidebar.session.copyId.success'
          : 'sessions.sidebar.session.copyId.error'));
      })
      .catch(() => toast.error(t('sessions.sidebar.session.copyId.error')));
  };

  const getFoldersForScope = useSessionFoldersStore((state) => state.getFoldersForScope);
  const getSessionFolderId = useSessionFoldersStore((state) => state.getSessionFolderId);
  const removeSessionFromFolder = useSessionFoldersStore((state) => state.removeSessionFromFolder);
  const addSessionToFolder = useSessionFoldersStore((state) => state.addSessionToFolder);

  const renderFolderMenu = (placement: SessionMenuFolders, sessionDirectory: string) => {
    const workScope = getWorkFolderScope(placement.ownerKey);
    const scopes: string[] = [];
    const pushScope = (candidate: string | null | undefined) => {
      const normalized = normalizePath(candidate ?? null);
      if (normalized && !scopes.includes(normalized)) scopes.push(normalized);
    };
    const project = placement.projectId
      ? useProjectsStore.getState().projects.find((entry) => entry.id === placement.projectId)
      : undefined;
    const projectRoot = normalizePath(project?.path ?? null);
    if (workScope) pushScope(workScope);
    else if (projectRoot) pushScope(projectRoot);
    else {
      pushScope(getChatsRootFromDirectory(sessionDirectory));
      pushScope(sessionDirectory);
    }
    const offeredScopes = [...scopes];
    pushScope(projectRoot);
    pushScope(sessionDirectory);
    if (projectRoot) {
      (useSessionUIStore.getState().availableWorktreesByProject.get(projectRoot) ?? [])
        .forEach((worktree) => pushScope(worktree.path));
    }
    const allEntries = scopes.flatMap((scope) =>
      getFoldersForScope(scope).map((folder) => ({ scope, folder })));
    const currentEntry = allEntries.find(({ scope, folder }) =>
      getSessionFolderId(scope, session.id) === folder.id) ?? null;
    const folderEntries = allEntries.filter((entry) => offeredScopes.includes(entry.scope) || entry === currentEntry);
    const defaultScope = offeredScopes[0] ?? sessionDirectory;
    const fileInNewFolder = (folderId: string): void => {
      for (const scope of scopes) {
        if (scope !== defaultScope) removeSessionFromFolder(scope, session.id);
      }
      addSessionToFolder(defaultScope, folderId, session.id);
    };
    if (workScope && folderEntries.length === 0) return null;
    return (
      <>
        <Sub>
          <SessionMenuItemHint hint={t('sessions.sidebar.session.menuHint.moveToFolder')}>
            <SubTrigger className="[&>svg]:me-1"><Icon name="folder" className="h-4 w-4" />{t('sessions.sidebar.folders.moveToFolder')}</SubTrigger>
          </SessionMenuItemHint>
          <SubContent className="min-w-[180px]">
            {folderEntries.length === 0 ? (
              <Item disabled className="text-muted-foreground">{t('sessions.sidebar.folders.none')}</Item>
            ) : (
              folderEntries.map(({ scope, folder }) => {
                const isCurrent = currentEntry?.folder.id === folder.id;
                return (
                  <Item key={folder.id} onClick={() => {
                    if (isCurrent) {
                      removeSessionFromFolder(scope, session.id);
                      return;
                    }
                    for (const candidateScope of scopes) {
                      if (candidateScope !== scope) removeSessionFromFolder(candidateScope, session.id);
                    }
                    addSessionToFolder(scope, folder.id, session.id);
                  }}>
                    <span dir="auto" className="tr-ui-start-align flex-1 truncate">{folder.name}</span>
                    {isCurrent ? <Icon name="check" className="ms-2 h-3.5 w-3.5 text-primary flex-shrink-0" /> : null}
                  </Item>
                );
              })
            )}
            {!workScope ? <>
              <Separator />
              <Item onClick={() => {
                if (!placement.createInline) {
                  requestNewFolder({
                    projectLabel: project?.label?.trim() || (project ? formatDirectoryName(project.path, null) : null),
                    create: (name) => fileInNewFolder(useSessionFoldersStore.getState().createFolder(defaultScope, name).id),
                  });
                  return;
                }
                const newFolder = placement.createInline(defaultScope);
                if (newFolder) fileInNewFolder(newFolder.id);
              }}>
                <Icon name="add" className="me-1 h-4 w-4" />
                {t('sessions.sidebar.folders.newFolderEllipsis')}
              </Item>
            </> : null}
            {currentEntry ? (
              <Item onClick={() => { removeSessionFromFolder(currentEntry.scope, session.id); }} className="text-destructive focus:text-destructive">
                <Icon name="close" className="me-1 h-4 w-4" />
                {t('sessions.sidebar.folders.removeFromFolder')}
              </Item>
            ) : null}
          </SubContent>
        </Sub>
      </>
    );
  };

  const sessionTabsEnabled = useUIStore((state) => state.sessionTabsEnabled);
  const hasKeptTab = useSessionTabsStore((state) => state.tabIds.includes(session.id) && state.previewTabId !== session.id);
  const canOpenInNewTab = !archived && sessionTabsEnabled && !hasKeptTab;
  const openInNewTab = () => {
    useUIStore.getState().closeMainSurfaces();
    useSessionTabsStore.getState().pinTab(session.id);
    if (!isCurrentSession) useSessionUIStore.getState().setCurrentSession(session.id, directory);
  };

  const openTargets = [
    canOpenInNewTab ? {
      key: 'new-tab',
      icon: <Icon name="add" className="me-1 h-4 w-4" />,
      label: t('sessions.sidebar.session.menu.openInNewTabTarget'),
      targetLabel: t('sessions.sidebar.session.menu.openInNewTabTarget'),
      hint: t('sessions.sidebar.session.menuHint.openInNewTab'),
      disabled: false,
      run: openInNewTab,
    } : null,
    {
      key: 'side-panel',
      icon: <Icon name="chat-4" className="me-1 h-4 w-4" />,
      label: t('sessions.sidebar.session.menu.openInSidePanel'),
      targetLabel: t('sessions.sidebar.session.menu.openInSidePanelTarget'),
      hint: t('sessions.sidebar.session.menuHint.openInSidePanel'),
      disabled: !directory,
      run: () => { if (directory) openSessionInSidePanel(session.id, directory, sessionTitle); },
    },
  ].filter((target) => target !== null);
  const renderOpenTarget = (target: (typeof openTargets)[number], inSubmenu: boolean) => (
    <SessionMenuItemHint key={target.key} hint={target.hint}>
      <Item disabled={target.disabled} onClick={target.run} className="[&>svg]:me-1">
        {target.icon}
        <span className="truncate">{inSubmenu ? target.targetLabel : target.label}</span>
      </Item>
    </SessionMenuItemHint>
  );

  const exportMarkdownItem = (inSubmenu: boolean) => (
    <SessionMenuItemHint hint={t('sessions.sidebar.session.menuHint.exportMarkdown')}>
      <Item onClick={onExport} className="[&>svg]:me-1">
        <Icon name="download" className="me-1 h-4 w-4" />
        {inSubmenu ? t('sessions.sidebar.session.menu.exportMarkdownFile') : t('sessions.sidebar.session.menu.exportMarkdown')}
      </Item>
    </SessionMenuItemHint>
  );

  const isTabMore = variant === 'tab-more';
  return (
    <>
      {!isTabMore ? (
        <>
          {openTargets.length > 1 ? (
            <Sub>
              <SubTrigger className="[&>svg]:me-1">
                <Icon name="external-link" className="me-1 h-4 w-4" />
                {t('sessions.sidebar.session.menu.openIn')}
              </SubTrigger>
              <SubContent className="min-w-[180px]">
                {openTargets.map((target) => renderOpenTarget(target, true))}
              </SubContent>
            </Sub>
          ) : openTargets.map((target) => renderOpenTarget(target, false))}
          {openTargets.length > 0 ? <Separator /> : null}

          <SessionMenuItemHint hint={t('sessions.sidebar.session.menuHint.rename')}>
            <Item onClick={onRename} className="[&>svg]:me-1">
              <Icon name="pencil-ai" className="me-1 h-4 w-4" />
              {t('sessions.sidebar.session.menu.rename')}
              {isCurrentSession && renameShortcut ? <span className="ms-auto ps-3 typography-meta text-muted-foreground">{renameShortcut}</span> : null}
            </Item>
          </SessionMenuItemHint>
          <Separator />
        </>
      ) : null}

      {work ? (
        <SessionMenuItemHint hint={work.inWork ? t('sessions.sidebar.session.menuHint.markDone') : t('sessions.sidebar.session.menuHint.track')}>
          <Item onClick={work.toggle} className="[&>svg]:me-1">
            <Icon name={work.inWork ? 'check' : 'eye'} className="me-1 h-4 w-4" />
            {work.inWork ? t('sessions.sidebar.session.work.markDone') : t('sessions.sidebar.session.work.track')}
          </Item>
        </SessionMenuItemHint>
      ) : null}
      {!archived && isOperatorChildSession(session) ? (
        <SessionMenuItemHint hint={t('sessions.sidebar.session.menuHint.takeOver')}>
          <Item onClick={takeOver} className="[&>svg]:me-1" data-session-take-over={session.id}>
            <Icon name="user" className="me-1 h-4 w-4" />
            {t('sessions.sidebar.session.menu.takeOver')}
          </Item>
        </SessionMenuItemHint>
      ) : null}
      {!archived && isTopLevel ? (
        <Item onClick={() => setLead(!isLead)} className="[&>svg]:me-1" data-session-set-lead={session.id}>
          <Icon name="chat-ai-3" className="me-1 h-4 w-4" />
          {isLead ? t('sessions.sidebar.session.lead.disable') : t('sessions.sidebar.session.lead.enable')}
        </Item>
      ) : null}
      {!archived && isTopLevel && !isLead && leadsInProject.length > 0 ? (
        <Sub>
          <SubTrigger className="[&>svg]:me-1">
            <Icon name="external-link" className="me-1 h-4 w-4" />
            {t('sessions.sidebar.session.lead.handOver')}
          </SubTrigger>
          <SubContent>
            {leadsInProject.map((leadSession) => (
              <Item key={leadSession.id} onClick={() => handOver(leadSession.id)} data-session-hand-over={leadSession.id}>
                {leadSession.title}
              </Item>
            ))}
          </SubContent>
        </Sub>
      ) : null}
      <PinToMenu
        slots={slots}
        current={pinned ? getSessionPinList(session) ?? DEFAULT_PIN_LIST : null}
        triggerClassName="[&>svg]:me-1"
        itemClassName="[&>svg]:me-1"
        onPin={(list) => {
          if (!directory) return;
          setSessionPinList({ directory, sessionId: session.id }, true, list)
            .catch(() => toast.error(t('sessions.sidebar.session.pin.pinFailed')));
        }}
        onUnpin={() => {
          if (!directory) return;
          setSessionPinList({ directory, sessionId: session.id }, false, null)
            .catch(() => toast.error(t('sessions.sidebar.session.pin.unpinFailed')));
        }}
      />
      {directory && !archived && folders ? renderFolderMenu(folders, directory) : null}
      {!isTabMore ? (
        <SessionReadMenuItem sessionId={session.id} Item={Item} className="[&>svg]:me-1" iconClassName="me-1 h-4 w-4" showShortcut={!touch} />
      ) : null}
      <Separator />

      {exportMarkdownItem(false)}
      <SessionMenuItemHint hint={t('sessions.sidebar.session.menuHint.copyId')}>
        <Item onClick={copySessionId} className="[&>svg]:me-1">
          <Icon name="file-copy" className="me-1 h-4 w-4" />
          {t('sessions.sidebar.session.menu.copyId')}
        </Item>
      </SessionMenuItemHint>
      <Separator />

      {!archived ? (
        <SessionMenuItemHint hint={t('sessions.sidebar.session.menuHint.archive')}>
          <Item className="[&>svg]:me-1" onClick={onArchive}>
            <Icon name="inbox-archive" className="me-1 h-4 w-4" />
            {t('sessions.sidebar.bulkActions.archive')}
            {isCurrentSession && archiveShortcut ? <span className="ms-auto ps-3 typography-meta text-muted-foreground">{archiveShortcut}</span> : null}
          </Item>
        </SessionMenuItemHint>
      ) : null}
      {archived && onRestore ? (
        <SessionMenuItemHint hint={t('sessions.sidebar.session.menuHint.restore')}>
          <Item className="[&>svg]:me-1" onClick={onRestore}>
            <Icon name="inbox-unarchive" className="me-1 h-4 w-4" />
            {t('sessions.sidebar.bulkActions.restore')}
          </Item>
        </SessionMenuItemHint>
      ) : null}
      <SessionMenuItemHint hint={t('sessions.sidebar.session.menuHint.delete')}>
        <Item className="text-destructive focus:text-destructive [&>svg]:me-1" onClick={onDelete}>
          <Icon name="delete-bin" className="me-1 h-4 w-4" />
          {t('sessions.sidebar.bulkActions.delete')}
        </Item>
      </SessionMenuItemHint>
    </>
  );
}
