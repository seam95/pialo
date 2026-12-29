import React from 'react';
import { cn } from '@/lib/utils';
import { isRightToLeft, useI18n } from '@/lib/i18n';
import { holdLayoutAnimation } from '@/lib/layoutAnimation';

export type WorkspacePaneSizerProps = {
  zone: 'right' | 'bottom';
  currentSize: number;
  minSize: number;
  maxSize: number;
  defaultSize: number;
  onResize: (size: number, source?: 'drag' | 'keyboard') => void;
  onReset: () => void;
  onCollapse?: () => void;
  collapseLabel?: string;
  collapseThresholdRatio?: number;
  onDragChange?: (dragging: boolean) => void;
  onPreviewResize?: (size: number) => void;
  className?: string;
};

const KEYBOARD_STEP_PX = 20;
const DEFAULT_COLLAPSE_THRESHOLD_RATIO = 0.5;

const clampSize = (value: number, min: number, max: number): number => {
  const safeMax = Math.max(min, max);
  return Math.min(safeMax, Math.max(min, Math.round(value)));
};

export const WorkspacePaneSizer: React.FC<WorkspacePaneSizerProps> = ({
  zone,
  currentSize,
  minSize,
  maxSize,
  defaultSize,
  onResize,
  onReset,
  onCollapse,
  collapseLabel,
  collapseThresholdRatio = DEFAULT_COLLAPSE_THRESHOLD_RATIO,
  onDragChange,
  onPreviewResize,
  className,
}) => {
  const { t } = useI18n();
  const isVertical = zone === 'bottom';
  const [dragging, setDragging] = React.useState(false);
  const [collapseArmed, setCollapseArmed] = React.useState(false);
  const [previewSize, setPreviewSize] = React.useState<number | null>(null);
  const pointerIdRef = React.useRef<number | null>(null);
  const startPointerRef = React.useRef(0);
  const startSizeRef = React.useRef(currentSize);
  const latestSizeRef = React.useRef(currentSize);
  const collapseArmedRef = React.useRef(false);
  const shieldRef = React.useRef<HTMLDivElement | null>(null);
  const releaseHoldRef = React.useRef<(() => void) | null>(null);
  const rtlRef = React.useRef(false);
  const onDragChangeRef = React.useRef(onDragChange);
  onDragChangeRef.current = onDragChange;

  const cleanup = React.useCallback(() => {
    const wasDragging = pointerIdRef.current !== null;
    shieldRef.current?.remove();
    shieldRef.current = null;
    releaseHoldRef.current?.();
    releaseHoldRef.current = null;
    pointerIdRef.current = null;
    collapseArmedRef.current = false;
    setDragging(false);
    setCollapseArmed(false);
    setPreviewSize(null);
    if (wasDragging) {
      onDragChangeRef.current?.(false);
    }
  }, []);

  React.useEffect(() => cleanup, [cleanup]);

  const finishDrag = React.useCallback((allowCollapse: boolean) => {
    if (pointerIdRef.current === null) return;
    const shouldCollapse = allowCollapse && collapseArmedRef.current && Boolean(onCollapse);
    const finalSize = clampSize(latestSizeRef.current, minSize, maxSize);
    cleanup();
    if (shouldCollapse) {
      onCollapse?.();
      return;
    }
    onResize(finalSize, 'drag');
  }, [cleanup, maxSize, minSize, onCollapse, onResize]);

  React.useEffect(() => {
    if (!dragging) return undefined;
    const handleMove = (event: PointerEvent) => {
      if (pointerIdRef.current !== event.pointerId) return;
      const delta = isVertical
        ? startPointerRef.current - event.clientY
        : (startPointerRef.current - event.clientX) * (rtlRef.current ? -1 : 1);
      const rawNext = startSizeRef.current + delta;
      const armed = Boolean(onCollapse) && rawNext < minSize * collapseThresholdRatio;
      collapseArmedRef.current = armed;
      setCollapseArmed((prev) => (prev === armed ? prev : armed));
      const next = clampSize(rawNext, minSize, maxSize);
      if (latestSizeRef.current === next) return;
      latestSizeRef.current = next;
      setPreviewSize(next);
      onPreviewResize?.(next);
    };
    const handleUp = (event: PointerEvent) => {
      if (pointerIdRef.current !== event.pointerId) return;
      finishDrag(true);
    };
    const handleCancel = (event: PointerEvent) => {
      if (pointerIdRef.current !== event.pointerId) return;
      finishDrag(false);
    };
    const handleBlur = () => {
      finishDrag(false);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleCancel);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleCancel);
      window.removeEventListener('blur', handleBlur);
    };
  }, [collapseThresholdRatio, dragging, finishDrag, isVertical, maxSize, minSize, onCollapse, onPreviewResize]);

  const handlePointerDown = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    pointerIdRef.current = event.pointerId;
    startPointerRef.current = isVertical ? event.clientY : event.clientX;
    startSizeRef.current = currentSize;
    latestSizeRef.current = currentSize;
    collapseArmedRef.current = false;
    rtlRef.current = isRightToLeft(event.currentTarget);
    setCollapseArmed(false);
    setPreviewSize(currentSize);
    setDragging(true);
    onDragChangeRef.current?.(true);

    shieldRef.current?.remove();
    const shield = document.createElement('div');
    shield.style.cssText = `position:fixed;inset:0;z-index:2147483647;cursor:${isVertical ? 'row-resize' : 'col-resize'}`;
    document.body.appendChild(shield);
    shieldRef.current = shield;

    releaseHoldRef.current?.();
    releaseHoldRef.current = holdLayoutAnimation(isVertical ? 'height' : 'width');
    event.preventDefault();
  }, [currentSize, isVertical]);

  const handleKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' && onCollapse) {
      event.preventDefault();
      onCollapse();
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      const next = clampSize(minSize, minSize, maxSize);
      if (next !== currentSize) onResize(next, 'keyboard');
      return;
    }
    if (event.key === 'End') {
      if (!Number.isFinite(maxSize)) return;
      event.preventDefault();
      const next = clampSize(maxSize, minSize, maxSize);
      if (next !== currentSize) onResize(next, 'keyboard');
      return;
    }

    const rtl = isRightToLeft(event.currentTarget);
    const step = event.shiftKey ? KEYBOARD_STEP_PX * 2 : KEYBOARD_STEP_PX;
    let delta = 0;
    if (isVertical) {
      if (event.key === 'ArrowUp') delta = step;
      else if (event.key === 'ArrowDown') delta = -step;
    } else if (event.key === 'ArrowLeft') {
      delta = rtl ? -step : step;
    } else if (event.key === 'ArrowRight') {
      delta = rtl ? step : -step;
    }
    if (delta === 0) return;
    event.preventDefault();
    const next = clampSize(currentSize + delta, minSize, maxSize);
    if (next !== currentSize) onResize(next, 'keyboard');
  }, [currentSize, isVertical, maxSize, minSize, onCollapse, onResize]);

  const handleDoubleClick = React.useCallback(() => {
    onReset();
  }, [onReset]);

  const ariaLabel = t(isVertical ? 'workspace.sizer.bottomAria' : 'workspace.sizer.rightAria');
  const clampedValue = clampSize(previewSize ?? currentSize, minSize, maxSize);

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation={isVertical ? 'horizontal' : 'vertical'}
      aria-label={ariaLabel}
      aria-valuemin={minSize}
      aria-valuemax={Math.max(minSize, maxSize)}
      aria-valuenow={clampedValue}
      data-workspace-sizer={zone}
      data-default-size={defaultSize}
      data-dragging={dragging ? 'true' : undefined}
      data-collapse-armed={collapseArmed ? 'true' : undefined}
      onPointerDown={handlePointerDown}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
      onBlur={() => {
        if (!dragging) setPreviewSize(null);
      }}
      className={cn(
        'group/sizer absolute z-30 flex touch-none select-none items-center justify-center outline-none',
        isVertical
          ? 'inset-x-0 top-[-6px] h-[12px] [@media(pointer:coarse)]:top-[-11px] [@media(pointer:coarse)]:h-[22px] cursor-row-resize'
          : 'inset-y-0 inset-s-[-6px] w-[12px] [@media(pointer:coarse)]:inset-s-[-11px] [@media(pointer:coarse)]:w-[22px] cursor-col-resize',
        className,
      )}
    >
      <div
        aria-hidden="true"
        data-orientation={isVertical ? 'horizontal' : 'vertical'}
        className="workspace-pane-sizer__line pointer-events-none rounded-full"
      />
      {dragging && previewSize !== null ? (
        <div
          data-workspace-sizer-badge=""
          data-collapse-armed={collapseArmed ? 'true' : undefined}
          className={cn(
            'pointer-events-none absolute z-40 rounded-md border bg-popover px-2 py-0.5 font-mono text-2xs shadow-sm whitespace-nowrap',
            collapseArmed
              ? 'border-[var(--status-warning)] text-[var(--status-warning)]'
              : 'border-edge-muted text-popover-foreground',
            isVertical ? 'bottom-full mb-1.5' : 'inset-s-full ms-1.5',
          )}
        >
          {collapseArmed
            ? (collapseLabel ?? t(isVertical ? 'bottomTerminal.collapse' : 'contextPanel.actions.closePanel'))
            : t('workspace.sizer.pixels', { size: clampedValue })}
        </div>
      ) : null}
    </div>
  );
};
