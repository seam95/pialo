import React from 'react';
import { FileTypeIcon } from '@/components/icons/FileTypeIcon';
import { DiffViewIcon } from '@/components/icons/DiffIcon';
import { Icon } from '@/components/icon/Icon';
import { ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui';
import { closeBtwTab } from '@/components/chat/btw/closeBtwTab';
import { parsePiSubagentTabDedupeKey } from '@/components/chat/subagents/panel';
import { usePiSubagentTabMetaMap } from '@/hooks/usePiSubagentTabMetaMap';
import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';
import { isDesktopShell } from '@/lib/desktop';
import { useI18n } from '@/lib/i18n';
import { PROJECT_ACTION_ICONS } from '@/lib/projectActions';
import { formatShortcutForDisplay } from '@/lib/shortcuts';
import { CONTEXT_SURFACES } from '@/lib/surfaces/registry';
import { zoneOfMode, type ContextZone, type ContextZonePlacement } from '@/lib/workspace/zones';
import { ACTIVE_PROJECT_ACTION_LIFECYCLES, useTerminalStore } from '@/stores/useTerminalStore';
import {
  buildBtwTabDedupeKey,
  buildContextPanelTabID,
  isContextPanelSummaryTab,
  parseBtwTabDedupeKey,
  parseSubagentSessionTabDedupeKey,
} from '@/stores/ui/contextTabs';
import type { ContextPanelTab } from '@/stores/ui/types';
import { useUIStore, type ContextPanelMode } from '@/stores/useUIStore';
import { useChildStoreManager } from '@/sync/sync-context';
import { ChatTabIcon, PiSubagentTabIcon } from './contextPanelChatTabIcons';
import { areTitleMapsEqual, buildSessionTitleMap, EMPTY_SESSION_TITLE_MAP, getSessionIDFromDedupeKey } from './contextPanelSessionTitles';
import { getModeLabel, getTabLabel } from './contextPanelTabLabels';
import { startZoneDragGesture } from './zoneDrag';
import { ZoneMoveMenuItems } from './ZoneMoveMenuItems';

const CONTEXT_TAB_LABEL_MAX_CHARS = 24;
export const FILE_SURFACE_STRIP_ID = 'surface:file';
const TERMINAL_ITEM_PREFIX = 'terminal-item:';

export const parseTerminalStripId = (id: string): string | null => (
  id.startsWith(TERMINAL_ITEM_PREFIX) ? id.slice(TERMINAL_ITEM_PREFIX.length) : null
);

const truncateTabLabel = (value: string, maxChars: number): string => (
  value.length <= maxChars ? value : `${value.slice(0, maxChars - 3)}...`
);

const getTabIcon = (
  tab: { mode: ContextPanelMode; targetPath: string | null; dedupeKey?: string },
): React.ReactNode | undefined => {
  if (tab.mode === 'file') {
    return tab.targetPath
      ? <FileTypeIcon filePath={tab.targetPath} className="h-3.5 w-3.5" />
      : undefined;
  }

  if (tab.mode === 'diff') {
    return <DiffViewIcon className="h-3.5 w-3.5" />;
  }

  if (tab.mode === 'chat' || tab.mode === 'subagents') {
    if (tab.mode === 'subagents' && isContextPanelSummaryTab({ mode: 'subagents', dedupeKey: tab.dedupeKey ?? '' })) {
      return <Icon name="ai-agent" className="h-3.5 w-3.5" />;
    }
    if (parsePiSubagentTabDedupeKey(tab.dedupeKey)) {
      return <PiSubagentTabIcon dedupeKey={tab.dedupeKey ?? ''} />;
    }
    const sessionId = getSessionIDFromDedupeKey(tab.dedupeKey)
      ?? parseSubagentSessionTabDedupeKey(tab.dedupeKey);
    return sessionId
      ? <ChatTabIcon sessionId={sessionId} />
      : <Icon name={tab.mode === 'subagents' ? 'ai-agent' : 'chat-4'} className="h-3.5 w-3.5" />;
  }

  const surface = CONTEXT_SURFACES.find((entry) => entry.mode === tab.mode);
  return surface ? <Icon name={surface.icon} className="h-3.5 w-3.5" /> : undefined;
};

const useSessionTitleMap = (sessionIDs: readonly string[]): ReadonlyMap<string, string> => {
  const childStores = useChildStoreManager();
  const snapshotRef = React.useRef<ReadonlyMap<string, string>>(EMPTY_SESSION_TITLE_MAP);
  const sessionIDsRef = React.useRef<readonly string[]>(sessionIDs);

  sessionIDsRef.current = sessionIDs;
  const wanted = sessionIDs.length > 0;

  return React.useSyncExternalStore(
    React.useCallback(
      (notify: () => void) => (wanted ? childStores.subscribeAllSelected((state) => state.session, notify) : () => undefined),
      [childStores, wanted],
    ),
    React.useCallback(() => {
      const liveStates = Array.from(childStores.children.values(), (store) => store.getState());
      const next = buildSessionTitleMap(liveStates, sessionIDsRef.current);
      if (areTitleMapsEqual(snapshotRef.current, next)) {
        return snapshotRef.current;
      }
      snapshotRef.current = next;
      return next;
    }, [childStores]),
    () => EMPTY_SESSION_TITLE_MAP,
  );
};

type ContextZoneTabItem = {
  id: string;
  label: string;
  icon?: React.ReactNode;
  title?: string;
  closeLabel?: string;
  closeShortcut?: string;
  closable?: boolean;
  preview?: boolean;
  mode: ContextPanelMode;
};

type UseContextZoneTabsParams = {
  zone: ContextZone;
  directoryKey: string;
  isOpen: boolean;
  isRtl: boolean;
  activeTab: ContextPanelTab | null;
  visibleTabs: readonly ContextPanelTab[];
  placement: ContextZonePlacement;
};

export function useContextZoneTabs({
  zone,
  directoryKey,
  isOpen,
  isRtl,
  activeTab,
  visibleTabs,
  placement,
}: UseContextZoneTabsParams) {
  const { t } = useI18n();
  const { terminal } = useRuntimeAPIs();
  const closeContextPanelTabs = useUIStore((state) => state.closeContextPanelTabs);
  const closeContextFileSurface = useUIStore((state) => state.closeContextFileSurface);
  const openToolInZone = useUIStore((state) => state.openToolInZone);
  const setActiveContextPanelTab = useUIStore((state) => state.setActiveContextPanelTab);
  const reorderContextPanelTabs = useUIStore((state) => state.reorderContextPanelTabs);

  const zoneTabs = React.useMemo(
    () => visibleTabs.filter((tab) => zoneOfMode(placement, tab.mode) === zone),
    [placement, visibleTabs, zone],
  );
  const openModesInZone = React.useMemo(
    () => new Set(zoneTabs.map((tab) => tab.mode)),
    [zoneTabs],
  );

  const showsChatTabs = isOpen && (openModesInZone.has('chat') || openModesInZone.has('subagents'));
  const chatSessionIDs = React.useMemo(() => {
    const ids: string[] = [];
    if (!showsChatTabs) return ids;
    for (const tab of visibleTabs) {
      if (tab.mode !== 'chat' && tab.mode !== 'subagents') continue;
      const sessionID = getSessionIDFromDedupeKey(tab.dedupeKey)
        ?? parseSubagentSessionTabDedupeKey(tab.dedupeKey);
      if (sessionID && !ids.includes(sessionID)) ids.push(sessionID);
    }
    return ids;
  }, [showsChatTabs, visibleTabs]);
  const sessionTitleById = useSessionTitleMap(chatSessionIDs);
  const piSubagentMetaByKey = usePiSubagentTabMetaMap(visibleTabs, showsChatTabs);

  const terminalContextTab = React.useMemo(
    () => zoneTabs.find((tab) => tab.mode === 'terminal') ?? null,
    [zoneTabs],
  );
  const terminalDir = terminalContextTab ? (terminalContextTab.targetDirectory || directoryKey) : '';
  const directoryTerminalState = useTerminalStore((state) => (terminalDir ? state.getDirectoryState(terminalDir) : undefined));
  const terminalTabs = React.useMemo(() => directoryTerminalState?.tabs ?? [], [directoryTerminalState?.tabs]);
  const activeTerminalTabId = directoryTerminalState?.activeTabId ?? terminalTabs[0]?.id ?? null;
  const [renamingTerminalTabId, setRenamingTerminalTabId] = React.useState<string | null>(null);
  const renamingTerminalTab = renamingTerminalTabId
    ? terminalTabs.find((tab) => tab.id === renamingTerminalTabId)
    : undefined;
  const handleRenameTerminalTab = React.useCallback((label: string) => {
    if (!terminalDir || !renamingTerminalTabId) return;
    useTerminalStore.getState().setTabLabel(terminalDir, renamingTerminalTabId, label);
  }, [renamingTerminalTabId, terminalDir]);
  const closeRenameTerminalDialog = React.useCallback(() => setRenamingTerminalTabId(null), []);

  const firstFileTab = React.useMemo(
    () => zoneTabs.find((tab) => tab.mode === 'file') ?? null,
    [zoneTabs],
  );
  const lastFileTab = React.useMemo(() => {
    for (let index = zoneTabs.length - 1; index >= 0; index -= 1) {
      if (zoneTabs[index].mode === 'file') return zoneTabs[index];
    }
    return null;
  }, [zoneTabs]);
  const activeFileTabInZone = activeTab?.mode === 'file' ? activeTab : firstFileTab;
  const activeTabId = activeTab?.id;

  const tabItems = React.useMemo(() => {
    const items: ContextZoneTabItem[] = [];
    let emittedFileSurface = false;

    for (const tab of zoneTabs) {
      if (tab.mode === 'file') {
        if (emittedFileSurface) continue;
        emittedFileSurface = true;
        const label = t('contextPanel.mode.files');
        items.push({
          id: FILE_SURFACE_STRIP_ID,
          label,
          icon: <Icon name="file-edit" className="h-3.5 w-3.5" />,
          title: label,
          closeLabel: t('contextPanel.tab.closeTabAria', { label }),
          closable: true,
          mode: 'file',
        });
        continue;
      }

      if (tab.mode === 'terminal') {
        if (terminalTabs.length > 0) {
          for (const termTab of terminalTabs) {
            const matchedIcon = PROJECT_ACTION_ICONS.find((entry) => entry.key === termTab.iconKey);
            const iconName = matchedIcon?.Icon ?? 'terminal';
            const isRunningAction = termTab.purpose.type === 'project-action' && ACTIVE_PROJECT_ACTION_LIFECYCLES.has(termTab.lifecycle);
            const label = truncateTabLabel(termTab.label, CONTEXT_TAB_LABEL_MAX_CHARS);
            items.push({
              id: `${TERMINAL_ITEM_PREFIX}${termTab.id}`,
              label,
              icon: isRunningAction
                ? <Spinner className="h-3.5 w-3.5 text-muted-foreground" />
                : <Icon name={iconName} className="h-3.5 w-3.5" />,
              title: termTab.label,
              closeLabel: t('terminalView.tabs.closeTabTitle'),
              closeShortcut: activeTab?.mode === 'terminal' && termTab.id === activeTerminalTabId && isDesktopShell()
                ? formatShortcutForDisplay('mod+w', '')
                : undefined,
              closable: true,
              mode: 'terminal',
            });
          }
        } else {
          const label = getModeLabel('terminal', t);
          items.push({
            id: tab.id,
            label,
            icon: getTabIcon(tab),
            title: label,
            closeLabel: t('contextPanel.tab.closeTabAria', { label }),
            closable: true,
            mode: 'terminal',
          });
        }
        continue;
      }

      const rawLabel = getTabLabel(tab, sessionTitleById, piSubagentMetaByKey, t);
      const label = truncateTabLabel(rawLabel, CONTEXT_TAB_LABEL_MAX_CHARS);
      items.push({
        id: tab.id,
        label,
        icon: getTabIcon(tab),
        title: rawLabel,
        closeLabel: t('contextPanel.tab.closeTabAria', { label }),
        closeShortcut: tab.id === activeTabId && !isContextPanelSummaryTab(tab) && isDesktopShell()
          ? formatShortcutForDisplay('mod+w', '')
          : undefined,
        closable: !isContextPanelSummaryTab(tab),
        preview: tab.preview,
        mode: tab.mode,
      });
    }
    return items;
  }, [activeTab?.mode, activeTabId, activeTerminalTabId, piSubagentMetaByKey, sessionTitleById, t, terminalTabs, zoneTabs]);

  const activeStripId = React.useMemo(() => {
    if (!activeTab) return null;
    if (activeTab.mode === 'file') return FILE_SURFACE_STRIP_ID;
    if (activeTab.mode === 'terminal' && terminalTabs.length > 0) {
      return `${TERMINAL_ITEM_PREFIX}${activeTerminalTabId ?? terminalTabs[0].id}`;
    }
    return activeTab.id;
  }, [activeTab, activeTerminalTabId, terminalTabs]);

  const closeTabsById = React.useCallback((ids: readonly string[]) => {
    if (!directoryKey || ids.length === 0) return;
    const btwParentIds = ids
      .map((id) => visibleTabs.find((tab) => tab.id === id))
      .map((tab) => (tab ? parseBtwTabDedupeKey(tab.dedupeKey) : null))
      .filter((id): id is string => id !== null);
    for (const parentSessionId of btwParentIds) {
      void closeBtwTab(directoryKey, parentSessionId);
    }
    const otherIds = ids.filter((id) => !btwParentIds.some((parentSessionId) =>
      id === buildContextPanelTabID('chat', buildBtwTabDedupeKey(parentSessionId))));
    if (otherIds.length > 0) closeContextPanelTabs(directoryKey, otherIds);
  }, [closeContextPanelTabs, directoryKey, visibleTabs]);

  const closeStripItems = React.useCallback((stripIds: readonly string[]) => {
    if (!directoryKey || stripIds.length === 0) return;

    const terminalItemIds = stripIds
      .map(parseTerminalStripId)
      .filter((id): id is string => id !== null);
    const terminalState = terminalItemIds.length > 0 && terminalDir ? useTerminalStore.getState() : null;
    const dirTabs = terminalState ? (terminalState.getDirectoryState(terminalDir)?.tabs ?? []) : [];
    const closingAllTerminalTabs = dirTabs.length > 0 && dirTabs.every((entry) => terminalItemIds.includes(entry.id));

    if (stripIds.includes(FILE_SURFACE_STRIP_ID)) {
      closeContextFileSurface(directoryKey);
    }

    const directTabIds = stripIds.filter((id) => id !== FILE_SURFACE_STRIP_ID && !parseTerminalStripId(id));
    if (directTabIds.length > 0) {
      closeTabsById(directTabIds);
    }

    if (terminalState && terminalDir) {
      let remainingCloses = terminalItemIds.length;
      const finishOne = (termTabId: string) => {
        remainingCloses -= 1;
        if (closingAllTerminalTabs && remainingCloses === 0 && terminalContextTab) {
          closeTabsById([terminalContextTab.id]);
        }
        useTerminalStore.getState().closeTab(terminalDir, termTabId);
      };
      for (const termTabId of terminalItemIds) {
        const termTab = dirTabs.find((entry) => entry.id === termTabId);
        const sessionIdToClose = termTab?.terminalSessionId;
        if (sessionIdToClose && termTab.lifecycle !== 'exited') {
          void (async () => {
            await terminal.close(sessionIdToClose, terminalDir);
            finishOne(termTabId);
          })().catch((error) => {
            toast.error(error instanceof Error ? error.message : t('terminalView.error.sessionEnded'));
          });
        } else {
          if (sessionIdToClose) {
            void terminal.close(sessionIdToClose, terminalDir).catch(() => undefined);
          }
          finishOne(termTabId);
        }
      }
    }
  }, [closeContextFileSurface, closeTabsById, directoryKey, t, terminal, terminalContextTab, terminalDir]);

  const renderTabContextMenu = React.useCallback(
    (args: { id: string; index: number; allIds: string[]; close: () => void }): React.ReactNode => {
      if (!directoryKey) {
        return null;
      }
      const { id, index, allIds } = args;
      const itemMeta = tabItems.find((entry) => entry.id === id);
      const itemMode = itemMeta?.mode ?? activeTab?.mode;
      const termTabId = parseTerminalStripId(id);
      const terminalTab = termTabId ? terminalTabs.find((entry) => entry.id === termTabId) : undefined;
      const closeOthers = () => closeStripItems(allIds.filter((tabId) => tabId !== id));
      const before = allIds.slice(0, index);
      const after = allIds.slice(index + 1);
      const closeToLeft = () => closeStripItems(isRtl ? after : before);
      const closeToRight = () => closeStripItems(isRtl ? before : after);
      const closeAll = () => closeStripItems(allIds);
      const hasOthers = allIds.length > 1;
      const nothingToLeft = isRtl ? index === allIds.length - 1 : index === 0;
      const nothingToRight = isRtl ? index === 0 : index === allIds.length - 1;
      return (
        <>
          {terminalTab?.purpose.type === 'terminal' ? (
            <ContextMenuItem onClick={() => setRenamingTerminalTabId(terminalTab.id)}>
              <Icon name="edit" className="me-2 size-4" />
              {t('terminalView.tabs.menu.rename')}
            </ContextMenuItem>
          ) : null}
          <ContextMenuItem disabled={itemMeta?.closable === false} onClick={() => closeStripItems([id])}>
            <Icon name="close" className="me-2 size-4" />
            {t('contextPanel.tab.menu.close')}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onClick={closeOthers} disabled={!hasOthers}>
            <Icon name="expand-horizontal" className="me-2 size-4" />
            {t('contextPanel.tab.menu.closeOthers')}
          </ContextMenuItem>
          <ContextMenuItem onClick={closeToLeft} disabled={nothingToLeft}>
            <Icon name="expand-left" className="me-2 size-4" />
            {t('contextPanel.tab.menu.closeToLeft')}
          </ContextMenuItem>
          <ContextMenuItem onClick={closeToRight} disabled={nothingToRight}>
            <Icon name="expand-right" className="me-2 size-4" />
            {t('contextPanel.tab.menu.closeToRight')}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onClick={closeAll} disabled={!hasOthers}>
            <Icon name="close-circle" className="me-2 size-4" />
            {t('contextPanel.tab.menu.closeAll')}
          </ContextMenuItem>
          {itemMode ? (
            <>
              <ContextMenuSeparator />
              <ZoneMoveMenuItems mode={itemMode} />
            </>
          ) : null}
        </>
      );
    },
    [activeTab?.mode, closeStripItems, directoryKey, isRtl, t, tabItems, terminalTabs],
  );

  const handleTabDragOut = React.useCallback((stripId: string, isOutside: (point: { x: number; y: number }) => boolean) => {
    const item = tabItems.find((entry) => entry.id === stripId);
    if (!item || item.closable === false) return null;
    const gesture = startZoneDragGesture({ mode: item.mode, label: getModeLabel(item.mode, t), from: zone }, isOutside);
    return { finish: () => gesture.finish(directoryKey), cancel: gesture.cancel };
  }, [directoryKey, t, tabItems, zone]);

  const handleSelectStripTab = React.useCallback((stripId: string) => {
    if (!directoryKey) return;
    if (stripId === FILE_SURFACE_STRIP_ID) {
      if (activeFileTabInZone) {
        setActiveContextPanelTab(directoryKey, activeFileTabInZone.id);
      } else {
        openToolInZone(directoryKey, 'file', zone);
      }
      return;
    }
    const termTabId = parseTerminalStripId(stripId);
    if (termTabId) {
      if (terminalDir) {
        useTerminalStore.getState().setActiveTab(terminalDir, termTabId);
      }
      if (terminalContextTab) {
        setActiveContextPanelTab(directoryKey, terminalContextTab.id);
      }
      return;
    }
    setActiveContextPanelTab(directoryKey, stripId);
  }, [activeFileTabInZone, directoryKey, openToolInZone, setActiveContextPanelTab, terminalContextTab, terminalDir, zone]);

  const handleReorderStripTabs = React.useCallback((activeStripTabId: string, overStripTabId: string) => {
    if (!directoryKey || activeStripTabId === overStripTabId) return;
    const activeTermId = parseTerminalStripId(activeStripTabId);
    const overTermId = parseTerminalStripId(overStripTabId);
    if (activeTermId && overTermId) {
      if (terminalDir) {
        useTerminalStore.getState().moveTab(terminalDir, activeTermId, overTermId);
      }
      return;
    }
    const activeIndex = tabItems.findIndex((entry) => entry.id === activeStripTabId);
    const overIndex = tabItems.findIndex((entry) => entry.id === overStripTabId);
    const movingRight = activeIndex !== -1 && overIndex !== -1 && activeIndex < overIndex;
    const resolveRawId = (id: string, isOver: boolean): string | null => {
      if (id === FILE_SURFACE_STRIP_ID) {
        return isOver && movingRight ? (lastFileTab?.id ?? firstFileTab?.id ?? null) : (firstFileTab?.id ?? null);
      }
      if (parseTerminalStripId(id)) return terminalContextTab?.id ?? null;
      return id;
    };
    const rawActive = resolveRawId(activeStripTabId, false);
    const rawOver = resolveRawId(overStripTabId, true);
    if (rawActive && rawOver && rawActive !== rawOver) {
      reorderContextPanelTabs(directoryKey, rawActive, rawOver, {
        groupByMode: activeStripTabId === FILE_SURFACE_STRIP_ID,
      });
    }
  }, [directoryKey, firstFileTab?.id, lastFileTab?.id, reorderContextPanelTabs, tabItems, terminalContextTab?.id, terminalDir]);

  return {
    openModesInZone,
    terminalTabs,
    tabItems,
    activeStripId,
    renamingTerminalLabel: renamingTerminalTab?.label ?? null,
    handleRenameTerminalTab,
    closeRenameTerminalDialog,
    closeTabsById,
    closeStripItems,
    renderTabContextMenu,
    handleTabDragOut,
    handleSelectStripTab,
    handleReorderStripTabs,
  };
}
