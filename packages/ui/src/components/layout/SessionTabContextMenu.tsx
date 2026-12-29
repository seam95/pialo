import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { SessionMenuItemHint } from '@/components/session/SessionMenuItemHint';
import { SessionReadMenuItem } from '@/components/session/SessionReadMenuItem';
import { openSessionInSidePanel } from '@/components/session/sessionSidePanel';
import type { SessionMenuSlots } from '@/components/session/sidebar/sessions/sessionMenuSlots';
import { isDesktopShell } from '@/lib/desktop';
import { useI18n } from '@/lib/i18n';
import type { Session } from '@/lib/pi/model';
import {
  canReopenClosedSessionTab,
  closeSessionTabAndActivateNeighbour,
  closeSessionTabsAndActivateNeighbour,
  reopenClosedSessionTab,
  selectFinishedSessionTabIds,
} from '@/lib/sessionTabs';
import { formatShortcutForDisplay, getEffectiveShortcutCombo } from '@/lib/shortcuts';
import { resolveGlobalSessionDirectory, useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useSessionTabsStore } from '@/stores/useSessionTabsStore';
import { useUIStore } from '@/stores/useUIStore';
import { useBackgroundImagesStore } from '@/sync/background-images';
import { useBackgroundShellsStore } from '@/sync/background-shells';
import { useBackgroundSubagentsStore } from '@/sync/background-subagents';
import { useGlobalBlockingRequestsStore } from '@/sync/global-blocking-requests';
import { useGlobalSessionStatusStore } from '@/sync/global-session-status';
import { useSyncRuntime } from '@/sync/sync-runtime-context';
import { HeaderSessionActionsMenuItems } from './HeaderSessionActionsMenuItems';

type SessionTabContextMenuProps = {
  session: Session;
  visibleTabIds: readonly string[];
  tabIndex: number;
  isActive: boolean;
  open: boolean;
  slots: SessionMenuSlots;
  onCloseOtherTabs: () => void;
  onRename: () => void;
  onExport: (session: Session, directory: string | null) => void;
  onArchive: () => void;
  onDelete: () => void;
};

const collectTabSubtreeDirectories = (
  visibleTabIds: readonly string[],
  entityById: ReadonlyMap<string, Session>,
): string[] => {
  const byParent = new Map<string, string[]>();
  for (const session of entityById.values()) {
    if (!session.parentID) continue;
    const children = byParent.get(session.parentID);
    if (children) children.push(session.id);
    else byParent.set(session.parentID, [session.id]);
  }
  const directories = new Set<string>();
  const rootIds = new Set(visibleTabIds);
  const visited = new Set<string>();
  const stack = [...visibleTabIds];
  while (stack.length > 0) {
    const id = stack.pop();
    if (!id || visited.has(id)) continue;
    visited.add(id);
    const session = entityById.get(id);
    if (!rootIds.has(id) && session?.time?.archived !== undefined) continue;
    const directory = session ? resolveGlobalSessionDirectory(session) : null;
    if (directory) directories.add(directory);
    const children = byParent.get(id);
    if (children) {
      for (const childId of children) stack.push(childId);
    }
  }
  return [...directories];
};

export function SessionTabContextMenu({
  session,
  visibleTabIds,
  tabIndex,
  isActive,
  open,
  slots,
  onCloseOtherTabs,
  onRename,
  onExport,
  onArchive,
  onDelete,
}: SessionTabContextMenuProps): React.ReactNode {
  const { Item, Separator, Sub, SubTrigger, SubContent } = slots;
  const { t, direction } = useI18n();
  const { childStores } = useSyncRuntime();
  const isRtl = direction === 'rtl';

  const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
  const renameShortcut = formatShortcutForDisplay(getEffectiveShortcutCombo('rename_current_session', shortcutOverrides), '');
  const closeTabShortcut = formatShortcutForDisplay(
    isDesktopShell() ? 'mod+w' : getEffectiveShortcutCombo('close_session_tab', shortcutOverrides),
    '',
  );
  const openSidePanelShortcut = t('sessions.sidebar.session.menu.markUnreadShortcut', {
    modifier: formatShortcutForDisplay('shift', ''),
  });

  const directory = resolveGlobalSessionDirectory(session) ?? null;
  const sessionTitle = session.title?.trim() || t('sessions.sidebar.session.untitled');

  const entityById = useGlobalSessionsStore((state) => state.entityById);
  const activeSessions = useGlobalSessionsStore((state) => state.activeSessions);
  const activeSessionIds = useGlobalSessionStatusStore((state) => state.activeSessionIds);
  const waitingSubagentIds = useBackgroundSubagentsStore((state) => state.sessionIds);
  const waitingShellIds = useBackgroundShellsStore((state) => state.sessionIds);
  const waitingImageIds = useBackgroundImagesStore((state) => state.sessionIds);
  const globalBlockingBySession = useGlobalBlockingRequestsStore((state) => state.bySession);
  const tabIds = useSessionTabsStore((state) => state.tabIds);
  const closedTabs = useSessionTabsStore((state) => state.closedTabs);

  const childStoreVersionRef = React.useRef(0);
  const directoryKey = React.useMemo(
    () => (open ? collectTabSubtreeDirectories(visibleTabIds, entityById).sort().join('\0') : ''),
    [entityById, open, visibleTabIds],
  );
  const subscribeChildStores = React.useCallback((notify: () => void) => {
    if (!open || !directoryKey) return () => undefined;
    const directories = directoryKey.split('\0');
    const subscriptions = new Map<string, { store: ReturnType<typeof childStores.getChild>; unsubscribe: () => void }>();
    const bump = () => {
      childStoreVersionRef.current += 1;
      notify();
    };
    const syncSubscriptions = (notifyOnChange: boolean) => {
      let changed = false;
      for (const dir of directories) {
        const store = childStores.getChild(dir);
        const existing = subscriptions.get(dir);
        if (existing?.store === store) continue;
        if (existing) {
          existing.unsubscribe();
          subscriptions.delete(dir);
          changed = true;
        }
        if (!store) continue;
        const unsubscribe = store.subscribe((state, previous) => {
          if (state.permission !== previous.permission || state.form !== previous.form || state.status !== previous.status) {
            bump();
          }
        });
        subscriptions.set(dir, { store, unsubscribe });
        changed = true;
      }
      if (notifyOnChange && changed) bump();
    };
    syncSubscriptions(false);
    const unsubscribeRegistry = childStores.subscribeRegistry(() => syncSubscriptions(true));
    return () => {
      unsubscribeRegistry();
      for (const entry of subscriptions.values()) entry.unsubscribe();
    };
  }, [childStores, directoryKey, open]);
  const getChildStoreVersion = React.useCallback(() => childStoreVersionRef.current, []);
  const childStoreVersion = React.useSyncExternalStore(subscribeChildStores, getChildStoreVersion, getChildStoreVersion);

  const getChildStoreState = React.useCallback((dir: string) => childStores.getChild(dir)?.getState(), [childStores]);

  const finishedTabIds = React.useMemo(() => {
    void childStoreVersion;
    return selectFinishedSessionTabIds(visibleTabIds, {
      entityById,
      activeSessionIds,
      waitingSubagentIds,
      waitingShellIds,
      waitingImageIds,
      globalBlockingBySession,
      getChildStoreState,
    });
  }, [
    activeSessionIds,
    childStoreVersion,
    entityById,
    getChildStoreState,
    globalBlockingBySession,
    visibleTabIds,
    waitingImageIds,
    waitingShellIds,
    waitingSubagentIds,
  ]);

  const canReopen = React.useMemo(() => {
    const sessionsById = new Map(activeSessions.map((entry) => [entry.id, entry] as const));
    return canReopenClosedSessionTab(closedTabs, tabIds, sessionsById);
  }, [activeSessions, closedTabs, tabIds]);

  const before = tabIndex >= 0 ? visibleTabIds.slice(0, tabIndex) : [];
  const after = tabIndex >= 0 ? visibleTabIds.slice(tabIndex + 1) : [];
  const tabsToLeft = isRtl ? after : before;
  const tabsToRight = isRtl ? before : after;
  const hasOthers = visibleTabIds.length > 1;

  const handleCloseFinished = () => {
    const latestFinished = selectFinishedSessionTabIds(visibleTabIds, {
      entityById: useGlobalSessionsStore.getState().entityById,
      activeSessionIds: useGlobalSessionStatusStore.getState().activeSessionIds,
      waitingSubagentIds: useBackgroundSubagentsStore.getState().sessionIds,
      waitingShellIds: useBackgroundShellsStore.getState().sessionIds,
      waitingImageIds: useBackgroundImagesStore.getState().sessionIds,
      globalBlockingBySession: useGlobalBlockingRequestsStore.getState().bySession,
      getChildStoreState,
    });
    closeSessionTabsAndActivateNeighbour(latestFinished);
  };

  return (
    <>
      <SessionMenuItemHint hint={t('sessions.sidebar.session.menuHint.openInSidePanel')}>
        <Item
          disabled={!directory}
          onClick={() => { if (directory) openSessionInSidePanel(session.id, directory, sessionTitle); }}
          className="[&>svg]:me-1"
        >
          <Icon name="chat-4" className="me-1 h-4 w-4" />
          <span className="truncate">{t('sessions.sidebar.session.menu.openInSidePanel')}</span>
          <span className="ms-auto ps-3 typography-meta text-muted-foreground">{openSidePanelShortcut}</span>
        </Item>
      </SessionMenuItemHint>
      <SessionMenuItemHint hint={t('sessions.sidebar.session.menuHint.rename')}>
        <Item onClick={onRename} className="[&>svg]:me-1">
          <Icon name="pencil-ai" className="me-1 h-4 w-4" />
          {t('sessions.sidebar.session.menu.rename')}
          {isActive && renameShortcut ? <span className="ms-auto ps-3 typography-meta text-muted-foreground">{renameShortcut}</span> : null}
        </Item>
      </SessionMenuItemHint>
      <SessionReadMenuItem sessionId={session.id} Item={Item} className="[&>svg]:me-1" iconClassName="me-1 h-4 w-4" />
      <Separator />

      <SessionMenuItemHint hint={t('sessions.sidebar.session.menuHint.closeTab')}>
        <Item onClick={() => closeSessionTabAndActivateNeighbour(session.id)} className="[&>svg]:me-1">
          <Icon name="close" className="me-1 h-4 w-4" />
          {t('header.sessionTabs.closeTab')}
          {isActive && closeTabShortcut ? <span className="ms-auto ps-3 typography-meta text-muted-foreground">{closeTabShortcut}</span> : null}
        </Item>
      </SessionMenuItemHint>
      <SessionMenuItemHint hint={t('sessions.sidebar.session.menuHint.closeFinishedTabs')}>
        <Item disabled={finishedTabIds.length === 0} onClick={handleCloseFinished} className="[&>svg]:me-1">
          <Icon name="check-double" className="me-1 h-4 w-4" />
          {t('header.sessionTabs.closeFinishedTabs')}
        </Item>
      </SessionMenuItemHint>
      <SessionMenuItemHint hint={t('sessions.sidebar.session.menuHint.closeOtherTabs')}>
        <Item disabled={!hasOthers} onClick={onCloseOtherTabs} className="[&>svg]:me-1">
          <Icon name="expand-horizontal" className="me-1 h-4 w-4" />
          {t('header.sessionTabs.closeOtherTabs')}
        </Item>
      </SessionMenuItemHint>
      <SessionMenuItemHint hint={t('sessions.sidebar.session.menuHint.closeTabsToLeft')}>
        <Item
          disabled={tabsToLeft.length === 0}
          onClick={() => closeSessionTabsAndActivateNeighbour(tabsToLeft)}
          className="[&>svg]:me-1"
        >
          <Icon name="expand-left" className="me-1 h-4 w-4" />
          {t('contextPanel.tab.menu.closeToLeft')}
        </Item>
      </SessionMenuItemHint>
      <SessionMenuItemHint hint={t('sessions.sidebar.session.menuHint.closeTabsToRight')}>
        <Item
          disabled={tabsToRight.length === 0}
          onClick={() => closeSessionTabsAndActivateNeighbour(tabsToRight)}
          className="[&>svg]:me-1"
        >
          <Icon name="expand-right" className="me-1 h-4 w-4" />
          {t('contextPanel.tab.menu.closeToRight')}
        </Item>
      </SessionMenuItemHint>
      <SessionMenuItemHint hint={t('sessions.sidebar.session.menuHint.closeAllTabs')}>
        <Item
          disabled={visibleTabIds.length === 0}
          onClick={() => closeSessionTabsAndActivateNeighbour(visibleTabIds)}
          className="[&>svg]:me-1"
        >
          <Icon name="close-circle" className="me-1 h-4 w-4" />
          {t('contextPanel.tab.menu.closeAll')}
        </Item>
      </SessionMenuItemHint>
      <SessionMenuItemHint hint={t('sessions.sidebar.session.menuHint.reopenClosedTab')}>
        <Item disabled={!canReopen} onClick={() => { reopenClosedSessionTab(); }} className="[&>svg]:me-1">
          <Icon name="history" className="me-1 h-4 w-4" />
          {t('header.sessionTabs.reopenClosedTab')}
        </Item>
      </SessionMenuItemHint>
      <Separator />

      <Sub>
        <SubTrigger className="[&>svg]:me-1">
          <Icon name="more" className="h-4 w-4" />
          {t('header.sessionTabs.moreSessionActions')}
        </SubTrigger>
        <SubContent className="min-w-[190px]">
          <HeaderSessionActionsMenuItems
            sessionId={session.id}
            open={open}
            slots={slots}
            variant="tab-more"
            onRename={onRename}
            onExport={onExport}
            onArchive={onArchive}
            onDelete={onDelete}
          />
        </SubContent>
      </Sub>
    </>
  );
}
