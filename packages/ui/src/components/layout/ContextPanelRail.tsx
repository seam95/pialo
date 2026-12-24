import React from 'react';
import { ScrollShadow, ScrollShadowBands } from '@/components/ui/ScrollShadow';
import { TooltipLabelWithShortcut } from '@/components/ui/action-toolbar';
import {
  DndContext,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
  type Modifier,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  rectSortingStrategy,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

import { Icon } from '@/components/icon/Icon';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useContextPanelVisibleTabs } from '@/hooks/useContextPanelSession';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { getInlineStartSide, useI18n } from '@/lib/i18n';
import { contextSurfaceGroup, visibleContextRailSurfaces, type ContextSurfaceDescriptor } from '@/lib/surfaces/registry';
import {
  formatShortcutForDisplay,
  getEffectiveShortcutCombo,
  getEffectiveShortcutPrefix,
  isShortcutPrefixHeld,
  UNASSIGNED_SHORTCUT,
} from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { useEffectiveGitDirectory, useGitStatus, useGitStore } from '@/stores/useGitStore';
import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';
import { runBackgroundNetworkTask } from '@/lib/background-network';
import { normalizePath } from '@/lib/pathNormalization';
import { sessionEvents } from '@/lib/sessionEvents';
import { normalizeContextPanelDirectoryKey, useUIStore } from '@/stores/useUIStore';
import { useSubagentList } from '@/hooks/useSubagentList';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useSessionMessageRecords } from '@/sync/sync-context';
import { railDockOf, shownContextModes, zoneOfMode } from '@/lib/workspace/zones';
import { ContextRailSurfacesDialog } from './ContextRailSurfacesDialog';
import { ContextRailTooltipDetails } from './ContextRailUsage';
import { ZoneMoveMenuItems } from './ZoneMoveMenuItems';
import { preloadContextSurface } from './contextSurfaceLoaders';
import { startZoneDragGesture, type ZoneDragGesture } from './zoneDrag';
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu';

const RAIL_TOOLTIP_DELAY_MS = 150;
const RAIL_SCROLL_FADE_PX = 24;
const RAIL_DRAG_OUT_PX = 16;
const RAIL_NUMBER_HOLD_DELAY_MS = 500;

const restrictToVerticalRail: Modifier = ({ transform, draggingNodeRect, containerNodeRect }) => {
  let y = transform.y;
  if (draggingNodeRect && containerNodeRect) {
    const minY = containerNodeRect.top - draggingNodeRect.top;
    const maxY = containerNodeRect.bottom - draggingNodeRect.bottom;
    y = Math.min(Math.max(y, minY), maxY);
  }
  return { ...transform, x: 0, y };
};

const restrictToHorizontalRail: Modifier = ({ transform, draggingNodeRect, containerNodeRect }) => {
  let x = transform.x;
  if (draggingNodeRect && containerNodeRect) {
    const minX = containerNodeRect.left - draggingNodeRect.left;
    const maxX = containerNodeRect.right - draggingNodeRect.right;
    x = Math.min(Math.max(x, minX), maxX);
  }
  return { ...transform, x, y: 0 };
};

type RailItemProps = {
  surface: ContextSurfaceDescriptor;
  isActive: boolean;
  showActivityDot: boolean;
  label: string;
  description: string;
  badgeCount?: number | null;
  badgeAriaLabel?: string | null;
  badgeDescription?: string | null;
  orderNumber?: number | null;
  showOrderNumber?: boolean;
  tooltipSide: 'left' | 'right' | 'top';
  onSelect: (surface: ContextSurfaceDescriptor) => void;
};


const ContextPanelRailItem = React.memo(function ContextPanelRailItem({
  surface,
  isActive,
  showActivityDot,
  label,
  description,
  badgeCount,
  badgeAriaLabel,
  badgeDescription,
  orderNumber,
  showOrderNumber,
  tooltipSide,
  onSelect,
}: RailItemProps) {
  const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
  const surfacePrefix = getEffectiveShortcutPrefix('switch_context_surface', shortcutOverrides);
  const surfaceShortcut = surfacePrefix && surfacePrefix !== UNASSIGNED_SHORTCUT && orderNumber != null && orderNumber <= 10
    ? formatShortcutForDisplay(`${surfacePrefix}+${orderNumber === 10 ? '0' : orderNumber}`)
    : undefined;
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: surface.id,
  });

  const hasBadge = badgeCount != null && badgeCount > 0;

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn('relative', isDragging && 'z-10 opacity-70')}
    >
    <ContextMenu>
    <ContextMenuTrigger render={<div />}>
      <Tooltip delayDuration={RAIL_TOOLTIP_DELAY_MS}>
        <TooltipTrigger asChild>
          <button
            type="button"
            {...attributes}
            {...listeners}
            onClick={() => onSelect(surface)}
            onPointerEnter={() => preloadContextSurface(surface.mode)}
            onFocus={() => preloadContextSurface(surface.mode)}
            aria-label={badgeAriaLabel ?? label}
            aria-pressed={isActive}
            data-context-surface={surface.id}
            className={cn(
              'flex h-7 w-7 touch-none select-none items-center justify-center rounded-sm transition-colors',
              isActive
                ? 'bg-[var(--interactive-selection)] text-foreground'
                : 'text-muted-foreground hover:bg-interactive-hover hover:text-foreground',
            )}
          >
            <Icon name={surface.icon} className="h-[17px] w-[17px]" />
            {showOrderNumber && orderNumber != null ? (
              <span
                aria-hidden="true"
                className="absolute inset-e-0 top-0 flex h-4 min-w-4 items-center justify-center rounded-full bg-surface-muted px-1 text-[0.625rem] font-medium leading-none text-muted-foreground"
              >
                {orderNumber === 10 ? '0' : orderNumber}
              </span>
            ) : hasBadge ? (
              <span
                aria-hidden="true"
                className="absolute inset-e-1 top-1 h-1.5 w-1.5 rounded-full bg-[var(--status-info)]"
              />
            ) : showActivityDot ? (
              <span
                aria-hidden="true"
                className="absolute inset-e-1 top-1 h-1.5 w-1.5 rounded-full bg-[var(--status-info)]"
              />
            ) : null}
          </button>
        </TooltipTrigger>
        <TooltipContent side={tooltipSide} sideOffset={8} className="max-w-72 break-words">
          <div className="flex flex-col gap-0.5">
            <TooltipLabelWithShortcut label={label} shortcut={surface.id === 'terminal' ? formatShortcutForDisplay(getEffectiveShortcutCombo('toggle_terminal', shortcutOverrides), '') : surfaceShortcut} />
            <span className="typography-micro text-muted-foreground">{description}</span>
            {badgeDescription ? (
              <span className="typography-micro text-muted-foreground">{badgeDescription}</span>
            ) : null}
            {surface.id === 'context' ? <ContextRailTooltipDetails /> : null}
          </div>
        </TooltipContent>
      </Tooltip>
    </ContextMenuTrigger>
    <ContextMenuContent>
      <ZoneMoveMenuItems mode={surface.mode} />
    </ContextMenuContent>
    </ContextMenu>
    </div>
  );
});

export const ContextPanelRail: React.FC = () => {
  const { t, direction } = useI18n();
  const horizontal = useUIStore((state) => railDockOf(state.contextSurfaceZones) === 'bottom');
  const tooltipSide: 'left' | 'right' | 'top' = horizontal ? 'top' : getInlineStartSide(direction);
  const effectiveDirectory = useEffectiveDirectory();
  const directoryKey = effectiveDirectory ? normalizeContextPanelDirectoryKey(effectiveDirectory) : '';

  const panelState = useUIStore((state) => (directoryKey ? state.contextPanelByDirectory[directoryKey] : undefined));
  const tabs = useContextPanelVisibleTabs();
  const workStatusPanelVisible = useUIStore((state) => state.workStatusPanelVisible);
  const contextRailOrder = useUIStore((state) => state.contextRailOrder);
  const contextRailHiddenSurfaces = useUIStore((state) => state.contextRailHiddenSurfaces);
  const setContextRailOrder = useUIStore((state) => state.setContextRailOrder);
  const openContextSurface = useUIStore((state) => state.openContextSurface);
  const contextSurfaceZones = useUIStore((state) => state.contextSurfaceZones);
  const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
  const gitRoot = effectiveDirectory ?? null;
  const gitDirectory = useEffectiveGitDirectory(gitRoot);
  const gitStatus = useGitStatus(gitDirectory);
  const { git } = useRuntimeAPIs();
  const ensureGitStatus = useGitStore((state) => state.ensureStatus);
  const fetchGitStatus = useGitStore((state) => state.fetchStatus);
  React.useEffect(() => {
    if (!git || !gitRoot || !gitDirectory || gitDirectory === gitRoot) return;
    void runBackgroundNetworkTask(() => ensureGitStatus(gitDirectory, git));
    const root = normalizePath(gitRoot);
    const repository = normalizePath(gitDirectory);
    return sessionEvents.onGitRefreshHint((hint) => {
      const hinted = normalizePath(hint.directory);
      if (hinted !== root && hinted !== repository) return;
      void runBackgroundNetworkTask(() => fetchGitStatus(gitDirectory, git, { silent: true }));
    });
  }, [ensureGitStatus, fetchGitStatus, git, gitDirectory, gitRoot]);

  const sessionId = useSessionUIStore((state) => state.currentSessionId ?? null);
  const subagentList = useSubagentList(sessionId);
  const subagentsPresent = subagentList.count > 0;
  const chatMessages = useSessionMessageRecords(sessionId ?? '', effectiveDirectory);
  const chatHasMessages = chatMessages.length > 0;

  const surfaceSwitchPrefix = React.useMemo(
    () => getEffectiveShortcutPrefix('switch_context_surface', shortcutOverrides),
    [shortcutOverrides],
  );
  const [revealNumbers, setRevealNumbers] = React.useState(false);

  React.useEffect(() => {
    const held = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let consumedWhileHeld = false;

    const isDigitKey = (key: string) => key.length === 1 && key >= '0' && key <= '9';

    const update = () => {
      const armed = isShortcutPrefixHeld(surfaceSwitchPrefix, held);
      if (armed) {
        if (!consumedWhileHeld && timer === null) {
          timer = setTimeout(() => setRevealNumbers(true), RAIL_NUMBER_HOLD_DELAY_MS);
        }
      } else {
        consumedWhileHeld = false;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        setRevealNumbers(false);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      held.add(e.key.toLowerCase());
      if (isDigitKey(e.key) && isShortcutPrefixHeld(surfaceSwitchPrefix, held)) {
        consumedWhileHeld = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        setRevealNumbers(false);
        return;
      }
      update();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      held.delete(e.key.toLowerCase());
      update();
    };
    const onWindowBlur = () => {
      held.clear();
      consumedWhileHeld = false;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      setRevealNumbers(false);
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onWindowBlur);

    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onWindowBlur);
      if (timer !== null) {
        clearTimeout(timer);
      }
    };
  }, [surfaceSwitchPrefix]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
  );

  const shownModes = React.useMemo(
    () => shownContextModes(panelState ? { ...panelState, tabs } : undefined, contextSurfaceZones),
    [contextSurfaceZones, panelState, tabs],
  );
  const changedFilesCount = gitStatus?.files.length ?? 0;

  const surfaces = React.useMemo(
    () => visibleContextRailSurfaces(contextRailOrder, contextRailHiddenSurfaces, tabs, {
      chat: chatHasMessages,
      subagents: subagentsPresent,
    }),
    [chatHasMessages, contextRailHiddenSurfaces, contextRailOrder, subagentsPresent, tabs],
  );

  const [isSurfacesDialogOpen, setIsSurfacesDialogOpen] = React.useState(false);

  const railRef = React.useRef<HTMLElement | null>(null);
  const zoneGestureRef = React.useRef<ZoneDragGesture | null>(null);
  const handleDragStart = React.useCallback((event: DragStartEvent) => {
    const surface = surfaces.find((entry) => entry.id === event.active.id);
    const rail = railRef.current?.getBoundingClientRect();
    if (!surface || !rail) return;
    zoneGestureRef.current?.cancel();
    zoneGestureRef.current = startZoneDragGesture({
      mode: surface.mode,
      label: surface.label ?? t(surface.labelKey),
      icon: surface.icon,
      from: zoneOfMode(useUIStore.getState().contextSurfaceZones, surface.mode),
    }, (point) => (horizontal
      ? point.y < rail.top - RAIL_DRAG_OUT_PX || point.y > rail.bottom + RAIL_DRAG_OUT_PX
      : point.x < rail.left - RAIL_DRAG_OUT_PX || point.x > rail.right + RAIL_DRAG_OUT_PX
    ));
  }, [horizontal, surfaces, t]);
  const handleDragCancel = React.useCallback(() => {
    zoneGestureRef.current?.cancel();
    zoneGestureRef.current = null;
  }, []);
  React.useEffect(() => () => zoneGestureRef.current?.cancel(), []);

  const handleDragEnd = React.useCallback((event: DragEndEvent) => {
    const gesture = zoneGestureRef.current;
    zoneGestureRef.current = null;
    if (gesture?.finish(directoryKey)) {
      return;
    }

    const { active, over } = event;
    if (!over || active.id === over.id) {
      return;
    }

    const orderedIds = surfaces.map((surface) => surface.id);
    const fromIndex = orderedIds.indexOf(active.id as (typeof orderedIds)[number]);
    const toIndex = orderedIds.indexOf(over.id as (typeof orderedIds)[number]);
    if (fromIndex === -1 || toIndex === -1) {
      return;
    }
    if (contextSurfaceGroup(surfaces[fromIndex]) !== contextSurfaceGroup(surfaces[toIndex])) {
      return;
    }

    setContextRailOrder(arrayMove([...orderedIds], fromIndex, toIndex));
  }, [directoryKey, setContextRailOrder, surfaces]);

  const groups = React.useMemo(() => {
    const runs: ContextSurfaceDescriptor[][] = [];
    for (const surface of surfaces) {
      const last = runs.at(-1);
      if (last && contextSurfaceGroup(last[0]) === contextSurfaceGroup(surface)) last.push(surface);
      else runs.push([surface]);
    }
    return runs;
  }, [surfaces]);
  const groupIds = React.useMemo(() => groups.map((group) => group.map((surface) => surface.id)), [groups]);
  const selectSurface = React.useCallback((selected: ContextSurfaceDescriptor) => {
    openContextSurface(directoryKey, selected.mode);
  }, [directoryKey, openContextSurface]);
  const collisionDetection = React.useCallback<CollisionDetection>((args) => {
    const activeSurface = surfaces.find((surface) => surface.id === args.active.id);
    if (!activeSurface) return closestCenter(args);
    const activeGroup = contextSurfaceGroup(activeSurface);
    return closestCenter({
      ...args,
      droppableContainers: args.droppableContainers.filter((container) => {
        const surface = surfaces.find((entry) => entry.id === container.id);
        return surface !== undefined && contextSurfaceGroup(surface) === activeGroup;
      }),
    });
  }, [surfaces]);

  if (!directoryKey) {
    return null;
  }

  let orderNumber = 0;
  const sortingStrategy = !horizontal
    ? verticalListSortingStrategy
    : direction === 'rtl' ? rectSortingStrategy : horizontalListSortingStrategy;

  return (
    <nav
      ref={railRef}
      aria-label={t('contextRail.aria.rail')}
      data-rail-dock={horizontal ? 'bottom' : 'right'}
      className={cn(
        'flex flex-shrink-0 items-center gap-2 bg-background',
        horizontal ? 'h-11 w-full flex-row pe-2' : 'h-full w-11 flex-col pb-2',
      )}
    >
      <div className={cn('relative flex flex-1', horizontal ? 'h-full min-w-0 flex-row' : 'min-h-0 w-full flex-col')}>
      <ScrollShadow
        surface="var(--background)"
        size={RAIL_SCROLL_FADE_PX}
        orientation={horizontal ? 'horizontal' : 'vertical'}
        className={cn(
          'scrollbar-none flex flex-1 items-center gap-2.5',
          horizontal
            ? 'h-full min-w-0 flex-row overflow-x-auto overflow-y-hidden ps-2'
            : 'min-h-0 w-full flex-col overflow-y-auto overflow-x-hidden pt-2',
        )}
      >
      <DndContext sensors={sensors} collisionDetection={collisionDetection} modifiers={[horizontal ? restrictToHorizontalRail : restrictToVerticalRail]} onDragStart={handleDragStart} onDragCancel={handleDragCancel} onDragEnd={handleDragEnd}>
        {groups.map((group, groupIndex) => (
          <div key={contextSurfaceGroup(group[0])} className={cn('flex items-center gap-2.5', horizontal ? 'flex-row' : 'flex-col')}>
          <SortableContext items={groupIds[groupIndex]} strategy={sortingStrategy}>
          {group.map((surface) => {
            orderNumber += 1;
            const label = surface.label ?? t(surface.labelKey);
            const gitChangedCount = surface.id === 'diff' && !workStatusPanelVisible ? changedFilesCount : 0;
            const badgeCount = gitChangedCount > 0 ? gitChangedCount : null;
            return (
              <ContextPanelRailItem
                key={surface.id}
                surface={surface}
                isActive={shownModes.has(surface.mode)}
                showActivityDot={false}
                label={label}
                description={t(surface.descriptionKey)}
                badgeCount={badgeCount}
                badgeAriaLabel={badgeCount !== null
                  ? t(
                      badgeCount === 1 ? 'contextRail.surface.git.changesCountAriaSingle' : 'contextRail.surface.git.changesCountAriaPlural',
                      { label, count: badgeCount },
                    )
                  : null}
                badgeDescription={badgeCount !== null
                  ? t(
                      badgeCount === 1 ? 'contextRail.surface.git.changesCountTooltipSingle' : 'contextRail.surface.git.changesCountTooltipPlural',
                      { count: badgeCount },
                    )
                  : null}
                orderNumber={orderNumber}
                showOrderNumber={revealNumbers}
                tooltipSide={tooltipSide}
                onSelect={selectSurface}
              />
            );
          })}
          </SortableContext>
          </div>
        ))}
      </DndContext>
      </ScrollShadow>
      <ScrollShadowBands surface="var(--background)" size={RAIL_SCROLL_FADE_PX} orientation={horizontal ? 'horizontal' : 'vertical'} />
      </div>
      <Tooltip delayDuration={RAIL_TOOLTIP_DELAY_MS}>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={t('contextRail.configure.open')}
            onClick={() => setIsSurfacesDialogOpen(true)}
            className="flex h-7 w-7 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground"
          >
            <Icon name="list-settings" className="h-[17px] w-[17px]" />
          </button>
        </TooltipTrigger>
        <TooltipContent side={tooltipSide} sideOffset={8}>
          {t('contextRail.configure.open')}
        </TooltipContent>
      </Tooltip>
      <ContextRailSurfacesDialog open={isSurfacesDialogOpen} onOpenChange={setIsSurfacesDialogOpen} />
    </nav>
  );
};
