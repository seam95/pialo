import React from 'react';
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type Modifier,
} from '@dnd-kit/core';
import {
  SortableContext,
  horizontalListSortingStrategy,
  rectSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS as DndCSS } from '@dnd-kit/utilities';

import { useI18n } from '@/lib/i18n';
import { useHorizontalOverflowAttr } from '@/hooks/useHorizontalOverflowAttr';
import { useTabCloseFocusRestore } from '@/hooks/useTabCloseFocusRestore';
import { cn } from '@/lib/utils';
import { useUIStore } from '@/stores/useUIStore';
import { useDeviceInfo } from '@/lib/device';
import { Icon } from "@/components/icon/Icon";
import { TooltipLabelWithShortcut } from '@/components/ui/action-toolbar';
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cancelWhenLayoutSettled, isLayoutAnimating, runWhenLayoutSettled } from '@/lib/layoutAnimation';
import { scrollTabsWithWheel } from './tab-strip-wheel';

export type SortableTabsStripItem = {
  id: string;
  label: string;
  icon?: React.ReactNode;
  title?: string;
  closable?: boolean;
  closeLabel?: string;
  closeShortcut?: string;
  preview?: boolean;
  labelFolder?: string;
  accessory?: React.ReactNode;
};

const TabLabelText: React.FC<{ item: SortableTabsStripItem }> = ({ item }) => (
  item.labelFolder ? (
    <span dir="ltr">
      <span className="text-muted-foreground">{item.labelFolder}/</span>{item.label}
    </span>
  ) : <>{item.label}</>
);

const TabFadeLabel: React.FC<{
  item: SortableTabsStripItem;
  plainLabel: string;
}> = ({ item, plainLabel }) => {
  const containerRef = React.useRef<HTMLSpanElement | null>(null);
  useHorizontalOverflowAttr(containerRef, plainLabel);

  return (
    <span
      ref={containerRef}
      dir={item.labelFolder ? 'ltr' : 'auto'}
      className="animated-tabs__label tab-label-fade block min-w-0 overflow-hidden whitespace-nowrap text-start"
    >
      <span className={cn('tab-label-stable', item.preview && 'italic')} data-label={plainLabel}>
        <span className="block">
          <TabLabelText item={item} />
        </span>
      </span>
    </span>
  );
};

type SortableTabsStripProps = {
  items: SortableTabsStripItem[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onClose?: (id: string) => void;
  onReorder?: (activeId: string, overId: string) => void;
  onDoubleClickTab?: (id: string) => void;
  layoutMode?: 'scrollable' | 'fit';
  scrollWithWheel?: boolean;
  variant?: 'default' | 'active-pill' | 'animated';
  activePillInsetClassName?: string;
  activePillButtonClassName?: string;
  activePillIndicatorClassName?: string;
  pillSize?: 'toolbar' | 'form';
  inactiveTabsIconOnly?: boolean;
  iconOnly?: boolean;
  animateActivePill?: boolean;
  nonCompositedIndicator?: boolean;
  intrinsicWidth?: boolean;
  showInactiveDividers?: boolean;
  elevatedActivePill?: boolean;
  fadeOverflowLabel?: boolean;
  tabContextMenu?: (args: {
    id: string;
    index: number;
    isActive: boolean;
    allIds: string[];
    close: () => void;
  }) => React.ReactNode;
  className?: string;
  onTabDragOut?: (id: string, isOutside: (point: { x: number; y: number }) => boolean) => {
    finish: () => boolean;
    cancel: () => void;
  } | null;
};

const DRAG_OUT_SLACK_PX = 16;

const PILL_SWITCH_ANIMATION_MS = 380;
const PILL_NUDGE_PX = 4;
const EDGE_FADE_PILL_PX = 32;
const EDGE_FADE_PX = 24;

type PillRect = {
  left: number;
  right: number;
  top: number;
  width: number;
  height: number;
};

const restrictToXAxis: Modifier = ({ transform }) => ({
  ...transform,
  y: 0,
});

const SortableTabWrapper: React.FC<{
  id: string;
  isActive?: boolean;
  children: React.ReactNode;
  className?: string;
}> = ({ id, isActive, children, className }) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });
  const { role: _dndRole, tabIndex: _dndTabIndex, ...dndAttributes } = attributes;

  return (
    <div
      ref={setNodeRef}
      data-sortable-tab-id={id}
      data-tab-active={isActive ? 'true' : undefined}
      style={{
        transform: DndCSS.Translate.toString(transform),
        transition,
      }}
      className={cn('h-full rounded-md', className, isDragging && 'opacity-35')}
      {...dndAttributes}
      {...listeners}
    >
      {children}
    </div>
  );
};

const StaticTabWrapper: React.FC<{
  id: string;
  isActive?: boolean;
  children: React.ReactNode;
  className?: string;
}> = ({ id, isActive, children, className }) => (
  <div
    className={cn('h-full', className)}
    data-sortable-tab-id={id}
    data-tab-active={isActive ? 'true' : undefined}
  >
    {children}
  </div>
);

export const SortableTabsStrip: React.FC<SortableTabsStripProps> = ({
  items,
  activeId,
  onSelect,
  onClose,
  onReorder,
  onDoubleClickTab,
  layoutMode = 'scrollable',
  scrollWithWheel = false,
  variant = 'default',
  activePillInsetClassName,
  activePillButtonClassName,
  activePillIndicatorClassName,
  pillSize = 'toolbar',
  inactiveTabsIconOnly = false,
  animateActivePill,
  nonCompositedIndicator = false,
  intrinsicWidth = false,
  iconOnly = false,
  showInactiveDividers = false,
  elevatedActivePill = false,
  fadeOverflowLabel = false,
  tabContextMenu,
  className,
  onTabDragOut,
}) => {
  const { t, direction } = useI18n();
  const isRtl = direction === 'rtl';
  const isMobile = useUIStore((state) => state.isMobile);
  const { isTablet } = useDeviceInfo();
  const alwaysShowCloseControls = isMobile || isTablet;
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const trackRef = React.useRef<HTMLDivElement>(null);
  const itemIDs = React.useMemo(() => items.map((item) => item.id), [items]);
  const isScrollable = layoutMode === 'scrollable';
  const isDefaultVariant = variant === 'default';
  const isActivePillVariant = variant === 'active-pill';
  const isAnimatedVariant = variant === 'animated';
  const usesActivePillIndicator = isActivePillVariant || isAnimatedVariant;
  const useUnderlineIndicator = isDefaultVariant;
  const usesIndicator = usesActivePillIndicator || useUnderlineIndicator;
  const useIntrinsicPillSizing = isActivePillVariant && isScrollable;
  const shouldAnimateActivePill = animateActivePill ?? usesActivePillIndicator;
  const reorderEnabled = typeof onReorder === 'function';
  const Wrapper = reorderEnabled ? SortableTabWrapper : StaticTabWrapper;
  const tabRefs = React.useRef<Map<string, HTMLElement>>(new Map());
  const tabButtonRefs = React.useRef<Map<string, HTMLButtonElement>>(new Map());
  const [pillRect, setPillRect] = React.useState<PillRect | null>(null);
  const [pillDir, setPillDir] = React.useState<'left' | 'right' | null>(null);
  const [pillTransitionEnabled, setPillTransitionEnabled] = React.useState(false);
  const [pressedId, setPressedId] = React.useState<string | null>(null);
  const [draggingId, setDraggingId] = React.useState<string | null>(null);
  const pillTransitionReadyRef = React.useRef(false);
  const lastSwitchAtRef = React.useRef(0);
  const previousActiveIdRef = React.useRef<string | null>(activeId);
  const previousOrderKeyRef = React.useRef<string | null>(null);
  const previousPillRectRef = React.useRef<PillRect | null>(null);
  const pendingCloseFocusRef = React.useRef<{ closedId: string; fallbackId: string | null } | null>(null);

  const rovingTabId = React.useMemo(() => {
    if (activeId && items.some((item) => item.id === activeId)) {
      return activeId;
    }
    return items[0]?.id ?? null;
  }, [activeId, items]);

  const pillNudge = React.useMemo(() => {
    if (!usesIndicator || !pressedId || !activeId || pressedId === activeId) {
      return 0;
    }
    const pressedIndex = items.findIndex((item) => item.id === pressedId);
    const activeIndex = items.findIndex((item) => item.id === activeId);
    if (pressedIndex < 0 || activeIndex < 0) {
      return 0;
    }
    const towardLater = isRtl ? -PILL_NUDGE_PX : PILL_NUDGE_PX;
    return pressedIndex > activeIndex ? towardLater : -towardLater;
  }, [activeId, isRtl, items, pressedId, usesIndicator]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
  );

  const isSamePillRect = React.useCallback((a: PillRect | null, b: PillRect | null) => {
    if (!a || !b) {
      return a === b;
    }
    return Math.abs(a.left - b.left) < 0.5
      && Math.abs(a.right - b.right) < 0.5
      && Math.abs(a.top - b.top) < 0.5
      && Math.abs(a.width - b.width) < 0.5
      && Math.abs(a.height - b.height) < 0.5;
  }, []);

  const setTabRef = React.useCallback((id: string, element: HTMLElement | null) => {
    if (element) {
      tabRefs.current.set(id, element);
      return;
    }
    tabRefs.current.delete(id);
  }, []);

  const setTabButtonRef = React.useCallback((id: string, element: HTMLButtonElement | null) => {
    if (element) {
      tabButtonRefs.current.set(id, element);
      return;
    }
    tabButtonRefs.current.delete(id);
  }, []);

  const updateActivePillRect = React.useCallback(() => {
    if (!usesIndicator || !activeId) {
      previousPillRectRef.current = null;
      setPillRect((prev) => (prev === null ? prev : null));
      return;
    }

    const container = trackRef.current;
    const activeTab = tabRefs.current.get(activeId);
    if (!container || !activeTab) {
      previousPillRectRef.current = null;
      setPillRect((prev) => (prev === null ? prev : null));
      return;
    }

    let left = 0;
    let top = 0;
    let el: HTMLElement | null = activeTab;
    while (el && el !== container) {
      left += el.offsetLeft;
      top += el.offsetTop;
      el = el.offsetParent as HTMLElement | null;
    }

    const width = activeTab.offsetWidth;
    const trackWidth = container.clientWidth || (left + width);
    const nextRect: PillRect = {
      left,
      right: Math.max(0, trackWidth - left - width),
      top,
      width,
      height: activeTab.offsetHeight,
    };

    const prevRect = previousPillRectRef.current;
    if (prevRect && !isSamePillRect(prevRect, nextRect)) {
      const prevCenter = prevRect.left + prevRect.width / 2;
      const nextCenter = nextRect.left + nextRect.width / 2;
      if (Math.abs(nextCenter - prevCenter) >= 0.5) {
        setPillDir(nextCenter > prevCenter ? 'right' : 'left');
      }
    }
    previousPillRectRef.current = nextRect;

    setPillRect((prev) => (isSamePillRect(prev, nextRect) ? prev : nextRect));
  }, [activeId, isSamePillRect, usesIndicator]);

  const updateOverflow = React.useCallback(() => {
    const element = scrollRef.current;
    if (!element) {
      return;
    }
    if (!isScrollable) {
      element.style.removeProperty('--tr-tab-fade-start');
      element.style.removeProperty('--tr-tab-fade-end');
      delete element.dataset.overflowStart;
      delete element.dataset.overflowEnd;
      return;
    }

    const maxFade = usesActivePillIndicator ? EDGE_FADE_PILL_PX : EDGE_FADE_PX;
    const fromStart = Math.abs(element.scrollLeft);
    const fromEnd = Math.max(0, element.scrollWidth - element.clientWidth - fromStart);
    const startFade = fromStart > 2 ? Math.min(fromStart, maxFade) : 0;
    const endFade = fromEnd > 2 ? Math.min(fromEnd, maxFade) : 0;
    element.style.setProperty('--tr-tab-fade-start', `${Math.round(startFade)}px`);
    element.style.setProperty('--tr-tab-fade-end', `${Math.round(endFade)}px`);
    if (startFade > 0) element.dataset.overflowStart = 'true';
    else delete element.dataset.overflowStart;
    if (endFade > 0) element.dataset.overflowEnd = 'true';
    else delete element.dataset.overflowEnd;
  }, [isScrollable, usesActivePillIndicator]);

  React.useEffect(() => {
    if (!isScrollable) {
      updateOverflow();
      return;
    }

    const element = scrollRef.current;
    const track = trackRef.current;
    if (!element) {
      return;
    }

    const scheduleOverflow = () => {
      if (isLayoutAnimating()) {
        runWhenLayoutSettled(updateOverflow);
        return;
      }
      updateOverflow();
    };
    scheduleOverflow();
    element.addEventListener('scroll', updateOverflow, { passive: true });
    const observer = new ResizeObserver(scheduleOverflow);
    observer.observe(element);
    if (track) {
      observer.observe(track);
    }

    return () => {
      cancelWhenLayoutSettled(updateOverflow);
      element.removeEventListener('scroll', updateOverflow);
      observer.disconnect();
    };
  }, [isScrollable, items.length, updateOverflow]);

  React.useEffect(() => {
    if (!usesIndicator) {
      previousPillRectRef.current = null;
      setPillRect(null);
      return;
    }

    updateActivePillRect();

    const element = trackRef.current;
    if (!element) {
      return;
    }

    const observer = new ResizeObserver(() => {
      if (performance.now() - lastSwitchAtRef.current > PILL_SWITCH_ANIMATION_MS) {
        setPillTransitionEnabled(false);
      }
      updateActivePillRect();
    });
    observer.observe(element);

    if (activeId) {
      const activeTab = tabRefs.current.get(activeId);
      if (activeTab) {
        observer.observe(activeTab);
      }
    }

    return () => {
      observer.disconnect();
    };
  }, [activeId, items.length, updateActivePillRect, usesIndicator]);

  React.useLayoutEffect(() => {
    updateActivePillRect();
  });

  const itemOrderKey = itemIDs.join('\u0000');

  useTabCloseFocusRestore(pendingCloseFocusRef, itemIDs, itemOrderKey, rovingTabId, tabButtonRefs);

  React.useLayoutEffect(() => {
    if (!usesIndicator) {
      pillTransitionReadyRef.current = false;
      setPillTransitionEnabled(false);
      return;
    }

    const orderChanged = previousOrderKeyRef.current !== itemOrderKey;
    previousOrderKeyRef.current = itemOrderKey;

    if (!pillTransitionReadyRef.current) {
      pillTransitionReadyRef.current = true;
      previousActiveIdRef.current = activeId;
      return;
    }

    const switched = previousActiveIdRef.current !== activeId;
    previousActiveIdRef.current = activeId;

    if (!switched || orderChanged) {
      setPillTransitionEnabled(false);
      return;
    }

    lastSwitchAtRef.current = performance.now();
    setPillTransitionEnabled(true);
  }, [activeId, itemOrderKey, usesIndicator]);

  React.useEffect(() => {
    if (!isScrollable || !activeId) {
      return;
    }

    const element = scrollRef.current;
    if (!element) {
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      const escapedID = typeof window.CSS?.escape === 'function'
        ? window.CSS.escape(activeId)
        : activeId.replace(/"/g, '\\"');
      const target = element.querySelector<HTMLElement>(`[data-sortable-tab-id="${escapedID}"]`);
      if (!target) {
        return;
      }

      const fade = usesActivePillIndicator ? EDGE_FADE_PILL_PX : EDGE_FADE_PX;
      const strip = element.getBoundingClientRect();
      const tab = target.getBoundingClientRect();
      if (tab.width > strip.width - 2 * fade) {
        target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        updateOverflow();
        return;
      }
      const overStart = tab.left - (strip.left + fade);
      const overEnd = tab.right - (strip.right - fade);
      const delta = overStart < 0 ? overStart : overEnd > 0 ? overEnd : 0;
      const tabs = element.querySelectorAll('[data-sortable-tab-id]');
      const outermost = target === tabs[0] || target === tabs[tabs.length - 1];
      if (delta !== 0) element.scrollBy({ left: outermost ? Math.sign(delta) * element.scrollWidth : delta });
      updateOverflow();
    });

    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [activeId, isScrollable, items.length, updateOverflow, usesActivePillIndicator]);

  const handleTabListKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || items.length === 0) {
      return;
    }
    const target = event.target instanceof HTMLElement ? event.target.closest<HTMLButtonElement>('[role="tab"][data-tab-id]') : null;
    if (!target || !scrollRef.current?.contains(target)) {
      return;
    }
    const currentId = target.dataset.tabId;
    if (!currentId) return;
    const currentIndex = items.findIndex((item) => item.id === currentId);
    if (currentIndex < 0) return;

    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      const step = isRtl ? -1 : 1;
      nextIndex = (currentIndex + step + items.length) % items.length;
    } else if (event.key === 'ArrowLeft') {
      const step = isRtl ? 1 : -1;
      nextIndex = (currentIndex + step + items.length) % items.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = items.length - 1;
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      const currentItem = items[currentIndex];
      if (currentItem && currentItem.closable !== false && onClose) {
        event.preventDefault();
        const fallbackNeighbor = items[currentIndex + 1] ?? items[currentIndex - 1] ?? null;
        pendingCloseFocusRef.current = {
          closedId: currentItem.id,
          fallbackId: fallbackNeighbor?.id ?? null,
        };
        onClose(currentItem.id);
      }
      return;
    }

    if (nextIndex === null) return;
    const nextItem = items[nextIndex];
    if (!nextItem) return;
    event.preventDefault();
    pendingCloseFocusRef.current = null;
    setPillTransitionEnabled(true);
    onSelect(nextItem.id);
    tabButtonRefs.current.get(nextItem.id)?.focus();
  }, [isRtl, items, onClose, onSelect]);

  const dragOutRef = React.useRef<ReturnType<NonNullable<typeof onTabDragOut>> | null>(null);
  const handleDragStart = React.useCallback((event: DragStartEvent) => {
    const dragged = String(event.active.id);
    setDraggingId(dragged);
    dragOutRef.current?.cancel();
    dragOutRef.current = null;
    const strip = scrollRef.current;
    if (!onTabDragOut || !strip) return;
    const rect = strip.getBoundingClientRect();
    dragOutRef.current = onTabDragOut(dragged, (point) => (
      point.x < rect.left || point.x > rect.right
      || point.y < rect.top - DRAG_OUT_SLACK_PX || point.y > rect.bottom + DRAG_OUT_SLACK_PX
    ));
  }, [onTabDragOut]);
  const handleDragCancel = React.useCallback(() => {
    setDraggingId(null);
    dragOutRef.current?.cancel();
    dragOutRef.current = null;
  }, []);
  React.useEffect(() => () => dragOutRef.current?.cancel(), []);

  const handleDragEnd = React.useCallback((event: DragEndEvent) => {
    setDraggingId(null);
    const dragOut = dragOutRef.current;
    dragOutRef.current = null;
    if (dragOut?.finish()) {
      return;
    }
    if (!onReorder) {
      return;
    }

    const { active, over } = event;
    if (!over || active.id === over.id) {
      return;
    }

    onReorder(String(active.id), String(over.id));
  }, [onReorder]);

  const draggingItem = React.useMemo(
    () => (draggingId ? items.find((item) => item.id === draggingId) ?? null : null),
    [draggingId, items],
  );

  const list = (
    <div className={cn('relative flex h-full min-w-0', intrinsicWidth ? 'flex-none' : 'flex-1', className)}>
      <div
        ref={scrollRef}
        onWheel={isScrollable && scrollWithWheel ? scrollTabsWithWheel : undefined}
        onKeyDown={handleTabListKeyDown}
        className={cn(
          'relative flex min-w-0 flex-1',
          elevatedActivePill ? 'h-[calc(100%+12px)] -my-1.5 py-1.5 px-1 -mx-1' : 'h-full',
          usesActivePillIndicator ? 'items-center overflow-y-hidden' : 'items-stretch',
          usesActivePillIndicator && !intrinsicWidth && '@container/pill-tabs',
          useUnderlineIndicator && 'items-center overflow-y-hidden',
          isScrollable
            ? 'sortable-tabs-scroller--fade overflow-x-auto scrollbar-none'
            : 'overflow-x-hidden',
        )}
        style={isScrollable ? { scrollbarWidth: 'none', msOverflowStyle: 'none' } : undefined}
        role="tablist"
        aria-label={t('sortableTabsStrip.aria.tabs')}
      >
        <div
          ref={trackRef}
          role="presentation"
          className={cn(
            'relative flex h-full',
            isScrollable ? 'w-max min-w-full' : 'w-full min-w-0',
            usesActivePillIndicator ? 'items-center' : 'items-stretch',
            usesActivePillIndicator && 'pill-tabs__track',
            usesActivePillIndicator && (activePillInsetClassName ?? 'gap-0.5 py-0.5'),
            useUnderlineIndicator && 'items-center',
            showInactiveDividers && 'tab-strip-dividers',
          )}
        >
          {usesActivePillIndicator && pillRect ? (
            <div
              data-dir={pillDir ?? undefined}
              className={cn(
                'pointer-events-none absolute top-0 z-0',
                activePillIndicatorClassName ?? 'rounded-sm bg-interactive-selection',
                shouldAnimateActivePill && pillTransitionEnabled
                  && (nonCompositedIndicator ? 'pill-tabs__indicator--is-animated-layout' : 'pill-tabs__indicator--is-animated')
              )}
              style={nonCompositedIndicator
                ? {
                    left: `${pillRect.left + pillNudge}px`,
                    right: `${Math.max(0, pillRect.right - pillNudge)}px`,
                    top: `${pillRect.top}px`,
                    height: `${pillRect.height}px`,
                  }
                : {
                    left: `${pillRect.left}px`,
                    right: `${pillRect.right}px`,
                    top: `${pillRect.top}px`,
                    height: `${pillRect.height}px`,
                    transform: pillNudge !== 0 ? `translate3d(${pillNudge}px, 0, 0)` : undefined,
                  }}
            />
          ) : null}
          {useUnderlineIndicator && pillRect ? (
            <div
              data-dir={pillDir ?? undefined}
              className={cn(
                'pointer-events-none absolute -bottom-px z-10 h-[2px] rounded-t-sm bg-foreground',
                pillTransitionEnabled && 'underline-tabs__indicator--is-animated'
              )}
              style={{
                left: `${pillRect.left}px`,
                right: `${pillRect.right}px`,
                transform: pillNudge !== 0 ? `translate3d(${pillNudge}px, 0, 0)` : undefined,
              }}
              aria-hidden
            />
          ) : null}
          {items.map((item, index) => {
            const isActive = item.id === activeId;
            const isRoving = item.id === rovingTabId;
            const showInactiveIconOnly = (iconOnly || (inactiveTabsIconOnly && !isActive)) && usesActivePillIndicator && Boolean(item.icon);
            const shouldShowLabel = !showInactiveIconOnly;
            const shouldShowIcon = Boolean(item.icon);
            const useIntrinsicActiveTab = inactiveTabsIconOnly && usesActivePillIndicator && isActive && !isScrollable && !useIntrinsicPillSizing;
            const closable = item.closable !== false && Boolean(onClose);
            const closeReplacesIcon = closable && Boolean(item.icon);
            const closeLabel = item.closeLabel ?? t('contextPanel.tab.closeTabAria', { label: item.label });
            const plainLabel = item.labelFolder ? `${item.labelFolder}/${item.label}` : item.label;
            const withCloseTooltip = (control: React.ReactElement) => (
              <Tooltip>
                <TooltipTrigger asChild>{control}</TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={6}><TooltipLabelWithShortcut label={closeLabel} shortcut={item.closeShortcut} /></TooltipContent>
              </Tooltip>
            );
            const closeInsideTab = withCloseTooltip(
              <span
                role="button"
                tabIndex={-1}
                className={cn(
                  'absolute inset-0 z-20 flex !min-h-0 !min-w-0 items-center justify-center rounded-sm transition-opacity hover:text-foreground',
                  alwaysShowCloseControls ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100',
                )}
                onPointerDown={(event) => {
                  event.stopPropagation();
                }}
                onClick={(event) => {
                  event.stopPropagation();
                  pendingCloseFocusRef.current = null;
                  onClose?.(item.id);
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return;
                  event.preventDefault();
                  event.stopPropagation();
                  onClose?.(item.id);
                }}
                aria-label={closeLabel}
                title=""
              >
                <Icon name="close" className="h-3.5 w-3.5" />
              </span>,
            );
            const wrapperClassName = (isScrollable || useIntrinsicPillSizing)
              ? (useIntrinsicPillSizing ? 'shrink-0' : undefined)
              : usesActivePillIndicator
                ? (useIntrinsicActiveTab
                  ? 'flex-none basis-auto'
                  : (isMobile ? 'flex-1 basis-0 min-w-0' : 'flex-1 basis-0 min-w-fit'))
                : 'min-w-0 flex-1 basis-0';
            const handleAuxClick = closable
              ? (event: React.MouseEvent<HTMLDivElement>) => {
                  if (event.button !== 1) {
                    return;
                  }
                  event.preventDefault();
                  event.stopPropagation();
                  onClose?.(item.id);
                }
              : undefined;
            const handleMouseDown = closable
              ? (event: React.MouseEvent<HTMLDivElement>) => {
                  if (event.button === 1) {
                    event.preventDefault();
                  }
                }
              : undefined;
            const tabMenuItems = !isMobile && tabContextMenu
              ? tabContextMenu({
                id: item.id,
                index,
                isActive,
                allIds: itemIDs,
                close: () => onClose?.(item.id),
              })
              : null;

            const tabElement = (
              <div
                role="presentation"
                ref={(element) => setTabRef(item.id, element)}
                onAuxClick={handleAuxClick}
                onMouseDown={handleMouseDown}
                className={cn(
                  'group flex h-full min-w-0 flex-nowrap items-center',
                  (isScrollable || useIntrinsicPillSizing)
                    ? 'shrink-0'
                    : usesActivePillIndicator
                      ? 'w-full'
                      : 'w-full min-w-0',
                  usesActivePillIndicator
                    ? 'relative z-10 bg-transparent'
                    : isActive
                      ? 'relative z-10 bg-transparent text-foreground'
                      : 'relative z-10 bg-transparent text-muted-foreground hover:text-foreground'
                )}
              >
                <button
                  ref={(element) => setTabButtonRef(item.id, element)}
                  type="button"
                  role="tab"
                  data-tab-id={item.id}
                  tabIndex={isRoving ? 0 : -1}
                  aria-selected={isActive}
                  aria-label={showInactiveIconOnly ? (item.title ?? item.label) : undefined}
                  onClick={() => {
                    pendingCloseFocusRef.current = null;
                    onSelect(item.id);
                  }}
                  onDoubleClick={onDoubleClickTab ? () => onDoubleClickTab(item.id) : undefined}
                  onPointerDown={usesIndicator ? () => {
                    setPillTransitionEnabled(true);
                    setPressedId(item.id);
                  } : undefined}
                  onPointerUp={usesIndicator ? () => setPressedId(null) : undefined}
                  onPointerLeave={usesIndicator ? () => setPressedId(null) : undefined}
                  onPointerCancel={usesIndicator ? () => setPressedId(null) : undefined}
                  className={cn(
                    usesActivePillIndicator
                      ? 'animated-tabs__button pill-tabs__button relative z-10 flex flex-1 min-w-0 flex-nowrap items-center justify-center rounded-md text-sm transition-colors duration-150 !min-h-0'
                      : 'flex h-full min-w-0 flex-nowrap items-center typography-micro',
                    usesActivePillIndicator && (showInactiveIconOnly ? 'gap-0' : 'gap-1.5'),
                    usesActivePillIndicator
                      ? useIntrinsicPillSizing
                        ? 'shrink-0 whitespace-nowrap px-3 text-center'
                        : isScrollable
                          ? cn(!item.labelFolder && 'max-w-56', 'shrink-0 px-3 text-center')
                          : (showInactiveIconOnly
                            ? 'px-2 !min-w-0 text-center'
                            : useIntrinsicActiveTab
                              ? 'shrink-0 whitespace-nowrap px-3 text-center'
                              : 'px-3 text-center')
                      : isScrollable
                        ? cn(!item.labelFolder && 'max-w-56', 'justify-start truncate px-3 text-start')
                        : 'w-full justify-center truncate px-3 text-center',
                    usesActivePillIndicator
                      ? cn(isActivePillVariant ? (isMobile ? 'h-[38px]' : pillSize === 'form' ? 'h-7' : 'h-6') : 'h-7', activePillButtonClassName)
                      : null,
                    usesActivePillIndicator
                      ? isActive
                        ? 'font-medium text-foreground'
                        : 'font-normal text-muted-foreground hover:text-foreground'
                      : null,
                    usesActivePillIndicator
                      ? 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)] focus-visible:ring-offset-1 focus-visible:ring-offset-background'
                      : null
                  )}
                  title={item.title ?? item.label}
                >
                  {usesActivePillIndicator ? (
                    <>
                      {shouldShowIcon ? (
                        <span className="relative flex h-4 w-4 shrink-0 items-center justify-center">
                          <span className={cn('flex items-center justify-center transition-opacity', closeReplacesIcon && (alwaysShowCloseControls ? 'opacity-0' : 'group-hover:opacity-0 group-has-[:focus-visible]:opacity-0'))}>{item.icon}</span>
                          {closeReplacesIcon ? closeInsideTab : null}
                        </span>
                      ) : null}
                      {shouldShowLabel ? (
                        fadeOverflowLabel ? (
                          <TabFadeLabel item={item} plainLabel={plainLabel} />
                        ) : (
                          <span className={cn('animated-tabs__label tab-label-stable max-w-full', item.preview && 'italic')} data-label={plainLabel}>
                            <span className="block max-w-full truncate">
                              <TabLabelText item={item} />
                            </span>
                          </span>
                        )
                      ) : null}
                      {shouldShowLabel ? item.accessory : null}
                    </>
                  ) : (
                    <span className={cn('flex min-w-0 flex-nowrap items-center gap-1.5', !isScrollable && 'justify-center')}>
                      {shouldShowIcon ? (
                        <span
                          className={cn(
                            'relative flex h-4 w-4 shrink-0 items-center justify-center transition-colors duration-200 ease-out',
                            isActive ? 'text-foreground' : 'text-muted-foreground'
                          )}
                        >
                          <span className={cn('flex items-center justify-center transition-opacity', closeReplacesIcon && (alwaysShowCloseControls ? 'opacity-0' : 'group-hover:opacity-0 group-has-[:focus-visible]:opacity-0'))}>{item.icon}</span>
                          {closeReplacesIcon ? closeInsideTab : null}
                        </span>
                      ) : null}
                      <span className={cn('tr-truncate leading-[1.2]', item.preview && 'italic')}><TabLabelText item={item} /></span>
                      {item.accessory}
                    </span>
                  )}
                </button>
                {closable && !closeReplacesIcon ? withCloseTooltip(
                  <button
                    type="button"
                    tabIndex={-1}
                    onPointerDown={(event) => {
                      event.stopPropagation();
                    }}
                    onClick={(event) => {
                      event.stopPropagation();
                      pendingCloseFocusRef.current = null;
                      onClose?.(item.id);
                    }}
                    className={cn(
                      'relative z-20 inline-flex !min-h-0 !min-w-0 items-center justify-center transition-opacity',
                      usesActivePillIndicator
                        ? '-ms-2.5 me-1 h-[88%] w-5 self-center !aspect-auto rounded-md'
                        : 'aspect-square h-[65%] min-h-4 max-h-5 rounded-sm me-1',
                      usesActivePillIndicator
                        ? (isActive
                          ? 'text-muted-foreground hover:bg-transparent hover:text-foreground'
                          : 'opacity-0 hover:bg-transparent hover:text-foreground group-hover:opacity-100 group-has-[:focus-visible]:opacity-100')
                        : (isActive
                          ? 'text-muted-foreground hover:bg-interactive-hover/60 hover:text-foreground'
                          : 'opacity-0 hover:bg-interactive-hover/80 hover:text-foreground group-hover:opacity-100 group-has-[:focus-visible]:opacity-100')
                    )}
                    aria-label={closeLabel}
                  >
                    <Icon name="close" className="h-3 w-3" />
                  </button>
                ) : null}
              </div>
            );

            return (
              <Wrapper key={item.id} id={item.id} isActive={isActive} className={wrapperClassName}>
                {tabMenuItems ? (
                  <ContextMenu>
                    <ContextMenuTrigger
                      render={(triggerProps) => (
                        <div {...triggerProps} className={cn('flex h-full min-w-0', triggerProps.className)}>
                          {tabElement}
                        </div>
                      )}
                    />
                    <ContextMenuContent className="w-52">{tabMenuItems}</ContextMenuContent>
                  </ContextMenu>
                ) : (
                  tabElement
                )}
              </Wrapper>
            );
          })}
        </div>
      </div>
    </div>
  );

  if (!reorderEnabled) {
    return list;
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragCancel={handleDragCancel}
      onDragEnd={handleDragEnd}
      modifiers={[restrictToXAxis]}
    >
      <SortableContext items={itemIDs} strategy={isRtl ? rectSortingStrategy : horizontalListSortingStrategy}>
        {list}
      </SortableContext>
      <DragOverlay dropAnimation={null}>
        {draggingItem ? (
          <div
            aria-hidden="true"
            data-tab-drag-overlay="true"
            className={cn(
              'pointer-events-none inline-flex max-w-[168px] cursor-grabbing select-none items-center gap-1.5 rounded-md bg-[var(--surface-elevated)] px-2.5 text-foreground shadow-[var(--tr-elevation-floating)] typography-ui-label font-medium',
              usesActivePillIndicator
                ? (isActivePillVariant ? (isMobile ? 'h-[38px]' : pillSize === 'form' ? 'h-7' : 'h-6') : 'h-7')
                : 'h-7',
            )}
          >
            {draggingItem.icon ? (
              <span className="flex h-4 w-4 shrink-0 items-center justify-center">{draggingItem.icon}</span>
            ) : null}
            <span className={cn('truncate', draggingItem.preview && 'italic')}>
              <TabLabelText item={draggingItem} />
            </span>
            {draggingItem.accessory}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
};
