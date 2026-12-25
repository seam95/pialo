import React from 'react';
import type {
  TrajectoryTimeRange,
  TrajectoryTimelineMode,
  TrajectoryTimelineModel,
} from '@/components/layout/context-inspector/trajectoryTypes';

const MINIMUM_DRAG_PX = 3;
const MINIMUM_ZOOM_OPERATIONS = 4;
const MINIMUM_ZOOM_MS = 20;
const EDGE_PAN_ZONE_FRACTION = 0.08;
const EDGE_PAN_STEP_FRACTION = 0.025;
const MAXIMUM_EDGE_PAN_PX = 32;

type DragGesture = {
  pointerId: number;
  anchorTime: number;
  anchorClientX: number;
  recordIndex: number | null;
};

type PanGesture = {
  pointerId: number;
  anchorClientX: number;
  anchorStart: number;
  moved: boolean;
  pannable: boolean;
};

export type TrajectoryTimelineHover = {
  fraction: number;
  recordIndex: number | null;
};

const clampFraction = (value: number): number => Math.min(1, Math.max(0, value));

const orderedRange = (left: number, right: number): TrajectoryTimeRange =>
  left <= right ? { start: left, end: right } : { start: right, end: left };

const centeredRange = (
  center: number,
  width: number,
  minimum: number,
  maximum: number,
): TrajectoryTimeRange => {
  const clampedWidth = Math.min(maximum - minimum, Math.max(0, width));
  const start = Math.min(Math.max(center - clampedWidth / 2, minimum), maximum - clampedWidth);
  return { start, end: start + clampedWidth };
};

export const fractionOfRange = (
  range: TrajectoryTimeRange,
  domainStart: number,
  domainDuration: number,
  minimum: number,
  maximum: number,
): TrajectoryTimeRange => {
  const bounded = orderedRange(
    Math.min(maximum, Math.max(minimum, range.start)),
    Math.min(maximum, Math.max(minimum, range.end)),
  );
  return {
    start: (bounded.start - domainStart) / domainDuration,
    end: (bounded.end - domainStart) / domainDuration,
  };
};

const readRecordIndexFromTarget = (target: EventTarget | null): number | null => {
  if (!(target instanceof Element)) return null;
  const host = target.closest('[data-timeline-record-index]');
  if (!(host instanceof HTMLElement)) return null;
  const raw = host.dataset.timelineRecordIndex;
  if (raw === undefined) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
};

type Options = {
  model: TrajectoryTimelineModel | null;
  mode: TrajectoryTimelineMode;
  range: TrajectoryTimeRange | null;
  selectedIndex: number | null;
  onRangeChange: (range: TrajectoryTimeRange | null) => void;
  onRecordSelect?: (index: number) => void;
  onRecordFocus?: (index: number) => void;
};

export function useTrajectoryTimelineInteraction({
  model,
  mode,
  range,
  selectedIndex,
  onRangeChange,
  onRecordSelect,
  onRecordFocus,
}: Options) {
  const rootRef = React.useRef<HTMLElement | null>(null);
  const trackRef = React.useRef<HTMLDivElement | null>(null);
  const dragRef = React.useRef<DragGesture | null>(null);
  const panRef = React.useRef<PanGesture | null>(null);

  const [draft, setDraft] = React.useState<TrajectoryTimeRange | null>(null);
  const [hover, setHover] = React.useState<TrajectoryTimelineHover | null>(null);
  const [panning, setPanning] = React.useState(false);
  const [viewport, setViewport] = React.useState<TrajectoryTimeRange | null>(null);
  const [animateViewport, setAnimateViewport] = React.useState(false);

  const fullDuration = Math.max(1, (model?.end ?? 0) - (model?.start ?? 0));
  const viewportDuration = Math.min(
    fullDuration,
    Math.max(1, (viewport?.end ?? 0) - (viewport?.start ?? 0)),
  );
  const viewportStart = model === null || viewport === null
    ? (model?.start ?? 0)
    : Math.min(Math.max(viewport.start, model.start), model.end - viewportDuration);
  const domainDuration = viewport === null ? fullDuration : viewportDuration;
  const domainStart = viewport === null ? (model?.start ?? 0) : viewportStart;

  React.useEffect(() => {
    if (model !== null && range !== null && (range.end < model.start || range.start > model.end)) {
      onRangeChange(null);
    }
  }, [model, onRangeChange, range]);

  React.useEffect(() => {
    if (model === null) return;
    setAnimateViewport(false);
    setViewport((current) =>
      current !== null && (current.end < model.start || current.start > model.end)
        ? null
        : current,
    );
  }, [model]);

  const lastSelectedIndexRef = React.useRef<number | null>(null);
  const wheelStateRef = React.useRef({
    domainDuration,
    domainStart,
    fullDuration,
    mode,
    model,
  });

  React.useLayoutEffect(() => {
    wheelStateRef.current = {
      domainDuration,
      domainStart,
      fullDuration,
      mode,
      model,
    };
  }, [domainDuration, domainStart, fullDuration, mode, model]);

  React.useEffect(() => {
    const prevSelected = lastSelectedIndexRef.current;
    lastSelectedIndexRef.current = selectedIndex;
    if (selectedIndex === null || selectedIndex === prevSelected || model === null) return;
    const selectedSpan = model.spans.find((span) => span.index === selectedIndex);
    if (!selectedSpan) return;
    setAnimateViewport(true);
    setViewport((current) => {
      if (current === null) return current;
      if (selectedSpan.end > current.start && selectedSpan.start < current.end) return current;
      const duration = Math.max(1, current.end - current.start);
      const desiredStart = selectedSpan.end <= current.start
        ? selectedSpan.start
        : selectedSpan.end - duration;
      const nextStart = Math.min(
        Math.max(desiredStart, model.start),
        Math.max(model.start, model.end - duration),
      );
      if (nextStart === current.start) return current;
      return { start: nextStart, end: nextStart + duration };
    });
  }, [model, selectedIndex]);

  React.useEffect(() => {
    const root = rootRef.current;
    if (root === null) return undefined;
    const handleWheel = (event: WheelEvent) => {
      const track = trackRef.current;
      const current = wheelStateRef.current;
      if (track === null || current.model === null) return;
      event.preventDefault();
      setAnimateViewport(false);
      const rect = track.getBoundingClientRect();
      const anchorFraction = clampFraction((event.clientX - rect.left) / Math.max(1, rect.width));
      const minDomain = Math.min(current.mode === 'sequence' ? MINIMUM_ZOOM_OPERATIONS : MINIMUM_ZOOM_MS, current.fullDuration);
      const nextDuration = Math.min(
        current.fullDuration,
        Math.max(minDomain, current.domainDuration * Math.exp(event.deltaY * 0.0015)),
      );
      if (nextDuration >= current.fullDuration * 0.999) {
        setViewport(null);
        return;
      }
      const anchorTime = current.domainStart + anchorFraction * current.domainDuration;
      const nextStart = Math.min(
        Math.max(anchorTime - anchorFraction * nextDuration, current.model.start),
        current.model.end - nextDuration,
      );
      setViewport({ start: nextStart, end: nextStart + nextDuration });
    };
    root.addEventListener('wheel', handleWheel, { passive: false });
    return () => root.removeEventListener('wheel', handleWheel);
  }, []);

  const fractionAt = (event: React.PointerEvent<HTMLDivElement>): number => {
    const rect = event.currentTarget.getBoundingClientRect();
    return clampFraction((event.clientX - rect.left) / Math.max(1, rect.width));
  };

  const capturePointer = (element: HTMLDivElement, pointerId: number) => {
    if (element.setPointerCapture) {
      try {
        element.setPointerCapture(pointerId);
      } catch {
        return;
      }
    }
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (model === null) return;
    if (event.button === 2) {
      panRef.current = {
        pointerId: event.pointerId,
        anchorClientX: event.clientX,
        anchorStart: domainStart,
        moved: false,
        pannable: viewport !== null,
      };
      if (viewport !== null) setAnimateViewport(false);
      setPanning(true);
      capturePointer(event.currentTarget, event.pointerId);
      return;
    }
    if (event.button !== 0) return;
    const anchor = fractionAt(event);
    const anchorTime = domainStart + anchor * domainDuration;
    const recordIndex = readRecordIndexFromTarget(event.target);
    setHover({ fraction: anchor, recordIndex });
    dragRef.current = {
      pointerId: event.pointerId,
      anchorTime,
      anchorClientX: event.clientX,
      recordIndex,
    };
    capturePointer(event.currentTarget, event.pointerId);
    setDraft({ start: anchorTime, end: anchorTime });
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (model === null) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const fraction = fractionAt(event);
    const recordIndex = readRecordIndexFromTarget(event.target);
    setHover((current) => {
      if (recordIndex !== null) {
        if (current?.recordIndex === recordIndex) return current;
        return { fraction, recordIndex };
      }
      if (current === null || current.recordIndex !== null || Math.abs(current.fraction - fraction) >= 0.01) {
        return { fraction, recordIndex: null };
      }
      return current;
    });
    const pan = panRef.current;
    if (pan !== null && pan.pointerId === event.pointerId) {
      if (Math.abs(event.clientX - pan.anchorClientX) >= MINIMUM_DRAG_PX) {
        pan.moved = true;
      }
      if (!pan.pannable) return;
      const delta = (event.clientX - pan.anchorClientX) / Math.max(1, rect.width);
      const nextStart = Math.min(
        Math.max(pan.anchorStart - delta * domainDuration, model.start),
        model.end - domainDuration,
      );
      setViewport({ start: nextStart, end: nextStart + domainDuration });
      return;
    }
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    let nextDomainStart = domainStart;
    if (viewport !== null) {
      const localX = event.clientX - rect.left;
      const edgeWidth = Math.min(MAXIMUM_EDGE_PAN_PX, Math.max(1, rect.width * EDGE_PAN_ZONE_FRACTION));
      const direction = localX < edgeWidth ? -1 : localX > rect.width - edgeWidth ? 1 : 0;
      if (direction !== 0) {
        const edgeDistance = direction < 0 ? edgeWidth - localX : localX - (rect.width - edgeWidth);
        const strength = clampFraction(edgeDistance / edgeWidth);
        const desiredStart = domainStart + direction * domainDuration * EDGE_PAN_STEP_FRACTION * Math.max(0.2, strength);
        nextDomainStart = Math.min(Math.max(desiredStart, model.start), model.end - domainDuration);
        if (nextDomainStart !== domainStart) {
          setAnimateViewport(false);
          setViewport({ start: nextDomainStart, end: nextDomainStart + domainDuration });
        }
      }
    }
    const pointTime = nextDomainStart + fraction * domainDuration;
    setDraft(orderedRange(drag.anchorTime, pointTime));
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (model === null) return;
    const pan = panRef.current;
    if (pan !== null && pan.pointerId === event.pointerId) {
      const moved = pan.moved || Math.abs(event.clientX - pan.anchorClientX) >= MINIMUM_DRAG_PX;
      panRef.current = null;
      setPanning(false);
      if (!moved) onRangeChange(null);
      return;
    }
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    const pointFraction = fractionAt(event);
    const pointTime = domainStart + pointFraction * domainDuration;
    const selected = orderedRange(drag.anchorTime, pointTime);
    setHover({ fraction: pointFraction, recordIndex: readRecordIndexFromTarget(event.target) });
    dragRef.current = null;
    setDraft(null);
    const isClick = Math.abs(event.clientX - drag.anchorClientX) < MINIMUM_DRAG_PX;
    const clickedSpan = isClick && drag.recordIndex !== null
      ? model.spans.find((span) => span.index === drag.recordIndex)
      : undefined;
    if (clickedSpan) {
      onRangeChange(null);
      onRecordSelect?.(clickedSpan.index);
      return;
    }
    const minSelectionDuration = Math.min(domainDuration, fullDuration / Math.max(1, model.spans.length));
    const committed = selected.end - selected.start < minSelectionDuration
      ? centeredRange(
        isClick ? selected.start : (selected.start + selected.end) / 2,
        minSelectionDuration,
        model.start,
        model.end,
      )
      : selected;
    onRangeChange(committed);
    if (isClick && model.spans.length > 0) {
      const point = selected.start;
      const nearest = model.spans.reduce((best, span) => {
        const bestDist = point < best.start ? best.start - point : point > best.end ? point - best.end : 0;
        const spanDist = point < span.start ? span.start - point : point > span.end ? span.end - point : 0;
        return spanDist < bestDist ? span : best;
      });
      onRecordFocus?.(nearest.index);
    }
  };

  const onPointerCancel = () => {
    dragRef.current = null;
    panRef.current = null;
    setDraft(null);
    setHover(null);
    setPanning(false);
  };

  const onPointerLeave = () => {
    if (dragRef.current === null && panRef.current === null) setHover(null);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || range === null) return;
    event.preventDefault();
    onRangeChange(null);
  };

  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    onRangeChange(null);
  };

  const onContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
  };

  const clearHover = React.useCallback(() => setHover(null), []);

  return {
    rootRef,
    trackRef,
    draft,
    hover,
    panning,
    viewport,
    animateViewport,
    fullDuration,
    domainStart,
    domainDuration,
    clearHover,
    trackHandlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onPointerLeave,
      onKeyDown,
      onDoubleClick,
      onContextMenu,
    },
  };
}
