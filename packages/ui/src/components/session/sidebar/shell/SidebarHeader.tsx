import React from 'react';
import { createPortal } from 'react-dom';
import { closeSectionsManager, openSectionsManager, useSidebarSectionsUiStore } from '../sections/sectionActions';

import { useOnDemandComponent } from '@/hooks/useOnDemandComponent';

const loadSectionsManager = () => import('../sections/SidebarSectionsManager').then((module) => module.SidebarSectionsManager);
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
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { Icon } from "@/components/icon/Icon";
import type { IconName } from "@/components/icon/icons";
import { resolveSidebarGrouping, useSessionDisplayStore } from '@/stores/useSessionDisplayStore';
import { useSessionMultiSelectStore } from '@/stores/useSessionMultiSelectStore';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { updateDesktopSettings } from '@/lib/persistence';
import { markAllSessionsViewed } from '@/sync/notification-store';
import { useHasUnreadSession } from '@/sync/session-unread';

type Props = {
  hideDirectoryControls: boolean;
  headerActionIconClass: string;
  headerActionButtonClass: string;
  listControlsSlot?: HTMLElement | null;
  collapseAll: () => void;
  expandAll: () => void;
};

const IDLE_BUTTON_CLASS = 'text-muted-foreground hover:text-foreground hover:bg-transparent';

function MarkAllReadItem(): React.ReactNode {
  const { t } = useI18n();
  const hasUnread = useHasUnreadSession();
  return (
    <DropdownMenuItem disabled={!hasUnread} onClick={markAllSessionsViewed} className="flex items-center gap-2">
      <Icon name="check-double" className="h-4 w-4" />
      <span>{t('sessions.sidebar.header.actions.markAllRead')}</span>
    </DropdownMenuItem>
  );
}

export function SidebarHeader(props: Props): React.ReactNode {
  const { t } = useI18n();
  const headerRef = React.useRef<HTMLDivElement | null>(null);
  const sectionsTriggerRef = React.useRef<HTMLButtonElement | null>(null);
  const sectionsManagerOpen = useSidebarSectionsUiStore((state) => state.managerOpen);
  const _sidebarSections = useSessionDisplayStore((state) => state.sections);
  const SectionsManager = useOnDemandComponent(sectionsManagerOpen, loadSectionsManager, closeSectionsManager);
  const {
    hideDirectoryControls: _hideDirectoryControls,
    headerActionIconClass,
    headerActionButtonClass,
    listControlsSlot = null,
    collapseAll,
    expandAll,
  } = props;

  const selectionModeEnabled = useSessionMultiSelectStore((state) => state.enabled);
  const toggleSelectionMode = useSessionMultiSelectStore((state) => state.toggleMode);


  const detailedZoneRows = useSessionDisplayStore((state) => state.detailedZoneRows);
  const setDetailedZoneRows = useSessionDisplayStore((state) => state.setDetailedZoneRows);
  const showSessionTime = useSessionDisplayStore((state) => state.showSessionTime);
  const setShowSessionTime = useSessionDisplayStore((state) => state.setShowSessionTime);
  const worktreeNameByBranch = useSessionDisplayStore((state) => state.worktreeNameByBranch);
  const setWorktreeNameByBranch = useSessionDisplayStore((state) => state.setWorktreeNameByBranch);
  const groupWorktreeSessions = useSessionDisplayStore((state) => state.groupWorktreeSessions);
  const setGroupWorktreeSessions = useSessionDisplayStore((state) => state.setGroupWorktreeSessions);
  const projectSortOrder = useSessionDisplayStore((state) => state.projectSortOrder);
  const setProjectSortOrder = useSessionDisplayStore((state) => state.setProjectSortOrder);
  const sidebarGrouping = useSessionDisplayStore(resolveSidebarGrouping);
  const setSidebarGrouping = useSessionDisplayStore((state) => state.setSidebarGrouping);
  const projectDisplayMode = useSessionDisplayStore((state) => state.projectDisplayMode);
  const setProjectDisplayMode = useSessionDisplayStore((state) => state.setProjectDisplayMode);
  const timeGrouping = sidebarGrouping === 'time';
  const isSingleProjectMode = projectDisplayMode === 'single' && !timeGrouping;

  const checkMark = <Icon name="check" className="h-4 w-4 text-primary" />;
  const choiceSubmenu = <T extends string>(
    { labelKey, icon }: { labelKey: I18nKey; icon: IconName },
    options: readonly (readonly [T, I18nKey])[],
    current: T,
    onSelect: (value: T) => void,
  ) => {
    const currentLabelKey = options.find(([value]) => value === current)?.[1];
    return (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger className="gap-2">
          <Icon name={icon} className="h-4 w-4" />
          <span className="flex-1">{t(labelKey)}</span>
          {currentLabelKey ? <span className="ms-4 text-muted-foreground">{t(currentLabelKey)}</span> : null}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="min-w-[160px]">
          {options.map(([value, optionLabelKey]) => (
            <DropdownMenuItem key={value} closeOnClick={false} onClick={() => onSelect(value)} className="flex items-center justify-between">
              <span>{t(optionLabelKey)}</span>
              {current === value ? checkMark : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    );
  };
  const toggleItem = ({ labelKey, icon }: { labelKey: I18nKey; icon: IconName }, checked: boolean, onToggle: () => void) => (
    <DropdownMenuItem closeOnClick={false} onClick={onToggle} className="flex items-center gap-2">
      <Icon name={icon} className="h-4 w-4" />
      <span className="flex-1">{t(labelKey)}</span>
      {checked ? checkMark : null}
    </DropdownMenuItem>
  );
  const displayMenuSections: React.ReactNode[] = [
    <>
      <DropdownMenuItem onClick={toggleSelectionMode} className="flex items-center gap-2">
        <Icon name="checkbox-multiple" className="h-4 w-4" />
        <span>{selectionModeEnabled
          ? t('sessions.sidebar.header.actions.exitSelection')
          : t('sessions.sidebar.header.actions.selectSessions')}</span>
      </DropdownMenuItem>
    </>,
  ];
    displayMenuSections.push(choiceSubmenu({ labelKey: 'sessions.sidebar.header.listGrouping.label', icon: sidebarGrouping === 'time' ? 'time' : 'folders' }, [
      ['project', 'sessions.sidebar.header.listGrouping.project'],
      ['time', 'sessions.sidebar.header.listGrouping.time'],
    ] as const, sidebarGrouping, (grouping) => {
      setSidebarGrouping(grouping);
      void updateDesktopSettings({ sidebarGrouping: grouping });
    }));
  if (!timeGrouping) displayMenuSections.push(<>
    {choiceSubmenu({ labelKey: 'sessions.sidebar.header.actions.sortProjects', icon: 'arrow-up-down' }, [
      ['manual', 'sessions.sidebar.header.projectSort.manual'],
      ['a-z', 'sessions.sidebar.header.projectSort.aToZ'],
      ['z-a', 'sessions.sidebar.header.projectSort.zToA'],
      ['date-added', 'sessions.sidebar.header.projectSort.dateAdded'],
      ['recent', 'sessions.sidebar.header.projectSort.recent'],
    ] as const, projectSortOrder, (order) => {
      setProjectSortOrder(order);
      void updateDesktopSettings({ sidebarProjectSortOrder: order });
    })}
    {choiceSubmenu({ labelKey: 'sessions.sidebar.header.projectDisplay.label', icon: 'folder-open' }, [
      ['all', 'sessions.sidebar.header.projectDisplay.all'],
      ['single', 'sessions.sidebar.header.projectDisplay.single'],
    ] as const, projectDisplayMode, (mode) => {
      setProjectDisplayMode(mode);
      void updateDesktopSettings({ sidebarProjectDisplayMode: mode });
    })}
  </>);
    displayMenuSections.push(<>
      {toggleItem({ labelKey: 'sessions.sidebar.header.displayMode.detailedZoneRows', icon: 'list-check-2' }, detailedZoneRows, () => {
        setDetailedZoneRows(!detailedZoneRows);
        void updateDesktopSettings({ sidebarDetailedZoneRows: !detailedZoneRows });
      })}
      {toggleItem({ labelKey: 'sessions.sidebar.header.displayMode.showSessionTime', icon: 'time' }, showSessionTime, () => {
        setShowSessionTime(!showSessionTime);
        void updateDesktopSettings({ sidebarShowSessionTime: !showSessionTime });
      })}
      {toggleItem({ labelKey: 'sessions.sidebar.header.displayMode.groupWorktreeSessions', icon: 'worktree' }, groupWorktreeSessions, () => {
        setGroupWorktreeSessions(!groupWorktreeSessions);
        void updateDesktopSettings({ sidebarGroupWorktreeSessions: !groupWorktreeSessions });
      })}
      {toggleItem({ labelKey: 'sessions.sidebar.header.displayMode.worktreeNameByBranch', icon: 'git-branch' }, worktreeNameByBranch, () => {
        setWorktreeNameByBranch(!worktreeNameByBranch);
        void updateDesktopSettings({ sidebarWorktreeNameByBranch: !worktreeNameByBranch });
      })}
    </>);
  if (!isSingleProjectMode) {
    displayMenuSections.push(<>
      <DropdownMenuItem onClick={collapseAll} className="flex items-center gap-2">
        <Icon name="contract-up-down" className="h-4 w-4" />
        <span>{t('sessions.sidebar.header.displayMode.collapseAll')}</span>
      </DropdownMenuItem>
      <DropdownMenuItem onClick={expandAll} className="flex items-center gap-2">
        <Icon name="expand-up-down" className="h-4 w-4" />
        <span>{t('sessions.sidebar.header.displayMode.expandAll')}</span>
      </DropdownMenuItem>
    </>);
  }
  displayMenuSections.push(<MarkAllReadItem />);

  const listControls = (
    <>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  ref={sectionsTriggerRef}
                  type="button"
                  onClick={sectionsManagerOpen ? closeSectionsManager : openSectionsManager}
                  className={cn(headerActionButtonClass, IDLE_BUTTON_CLASS, sectionsManagerOpen && 'text-foreground')}
                  aria-label={t('sessions.sidebar.sections.customize')}
                  aria-expanded={sectionsManagerOpen}
                >
                  <Icon name="list-settings" className={headerActionIconClass} />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={4}><p>{t('sessions.sidebar.sections.customize')}</p></TooltipContent>
            </Tooltip>
          {SectionsManager ? <SectionsManager anchor={headerRef} trigger={sectionsTriggerRef} /> : null}

          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className={cn(headerActionButtonClass, IDLE_BUTTON_CLASS)}
                    aria-label={t('sessions.sidebar.header.displayMode.label')}
                  >
                    <Icon name="more" className={headerActionIconClass} />
                  </button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={4}><p>{t('sessions.sidebar.header.displayMode.label')}</p></TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" className="min-w-[200px]">
              {displayMenuSections.map((section, index) => (
                <React.Fragment key={index}>
                  {index > 0 ? <DropdownMenuSeparator /> : null}
                  {section}
                </React.Fragment>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
    </>
  );

  const portaledControls = <div className="flex items-center gap-1.5 pe-2.5">{listControls}</div>;

  if (listControlsSlot) {
    return (
      <>
        <div ref={headerRef} />
        {createPortal(portaledControls, listControlsSlot)}
      </>
    );
  }

  return (
    <div ref={headerRef} className="select-none flex-shrink-0 px-2.5 py-1">
      <div className="ms-[3px] flex min-h-8 items-center gap-1.5">
        {listControls}
      </div>
    </div>
  );
}
