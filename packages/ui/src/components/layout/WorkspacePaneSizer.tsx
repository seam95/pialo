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
  onResize: (size: number) => void;
  onReset: () => void;
  onDragChange?: (dragging: boolean) => void;
  onPreviewResize?: (size: number) => void;
  className?: string;
};

const KEYBOARD_STEP_PX = 20;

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
  onDragChange,
  onPreviewResize,
  className,
}) => {
  const { t } = useI18n();
  const isVertical = zone === 'bottom';
  const [dragging, setDragging] = React.useState(false);
  const [previewSize, setPreviewSize] = React.useState<number | null>(null);
  const pointerIdRef = React.useRef<number | null>(null);
  const startPointerRef = React.useRef(0);
  const startSizeRef = React.useRef(currentSize);
  const latestSizeRef = React.useRef(currentSize);
  const shieldRef = React.useRef<HTMLDivElement | null>(null);
  const releaseHoldRef = React.useRef<(() => void) | null>(null);
  const rtlRef = React.useRef(false);

  const cleanup = React.useCallback(() => {
    shieldRef.current?.remove();
    shieldRef.current = null;
    releaseHoldRef.current?.();
    releaseHoldRef.current = null;
    pointerIdRef.current = null;
    setDragging(false);
    setPreviewSize(null);
    onDragChange?.(false);
  }, [onDragChange]);

  React.useEffect(() => cleanup, [cleanup]);

  const finishDrag = React.useCallback(() => {
    if (pointerIdRef.current === null) return;
    const finalSize = clampSize(latestSizeRef.current, minSize, maxSize);
    cleanup();
    onResize(finalSize);
  }, [cleanup, maxSize, minSize, onResize]);

  React.useEffect(() => {
    if (!dragging) return undefined;
    const handleMove = (event: PointerEvent) => {
      if (pointerIdRef.current !== event.pointerId) return;
      const delta = isVertical
        ? startPointerRef.current - event.clientY
        : (startPointerRef.current - event.clientX) * (rtlRef.current ? -1 : 1);
      const next = clampSize(startSizeRef.current + delta, minSize, maxSize);
      if (latestSizeRef.current === next) return;
      latestSizeRef.current = next;
      setPreviewSize(next);
      onPreviewResize?.(next);
    };
    const handleUp = (event: PointerEvent) => {
      if (pointerIdRef.current !== event.pointerId) return;
      finishDrag();
    };
    const handleBlur = () => {
      finishDrag();
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [dragging, finishDrag, isVertical, maxSize, minSize, onPreviewResize]);

  const handlePointerDown = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    pointerIdRef.current = event.pointerId;
    startPointerRef.current = isVertical ? event.clientY : event.clientX;
    startSizeRef.current = currentSize;
    latestSizeRef.current = currentSize;
    rtlRef.current = isRightToLeft(event.currentTarget);
    setPreviewSize(currentSize);
    setDragging(true);
    onDragChange?.(true);

    shieldRef.current?.remove();
    const shield = document.createElement('div');
    shield.style.cssText = `position:fixed;inset:0;z-index:2147483647;cursor:${isVertical ? 'row-resize' : 'col-resize'}`;
    document.body.appendChild(shield);
    shieldRef.current = shield;

    releaseHoldRef.current?.();
    releaseHoldRef.current = holdLayoutAnimation(isVertical ? 'height' : 'width');
    event.preventDefault();
  }, [currentSize, isVertical, onDragChange]);

  const handleKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    const rtl = isRightToLeft(event.currentTarget);
    let delta = 0;
    if (isVertical) {
      if (event.key === 'ArrowUp') delta = KEYBOARD_STEP_PX;
      else if (event.key === 'ArrowDown') delta = -KEYBOARD_STEP_PX;
    } else if (event.key === 'ArrowLeft') {
      delta = rtl ? -KEYBOARD_STEP_PX : KEYBOARD_STEP_PX;
    } else if (event.key === 'ArrowRight') {
      delta = rtl ? KEYBOARD_STEP_PX : -KEYBOARD_STEP_PX;
    }
    if (delta === 0) return;
    event.preventDefault();
    const next = clampSize(currentSize + delta, minSize, maxSize);
    if (next !== currentSize) onResize(next);
  }, [currentSize, isVertical, maxSize, minSize, onResize]);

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
      onPointerDown={handlePointerDown}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
      onBlur={() => {
        if (!dragging) setPreviewSize(null);
      }}
      className={cn(
        'group/sizer absolute z-30 flex touch-none select-none items-center justify-center outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[var(--primary)]',
        isVertical
          ? 'inset-x-0 top-[-4px] h-[7px] cursor-row-resize'
          : 'inset-y-0 inset-s-[-4px] w-[7px] cursor-col-resize',
        className,
      )}
    >
      <div
        aria-hidden="true"
        className={cn(
          'pointer-events-none rounded-full transition-colors',
          isVertical ? 'h-[2px] w-full' : 'h-full w-[2px]',
          dragging
            ? 'bg-[var(--primary)]'
            : 'bg-transparent group-hover/sizer:bg-[var(--primary)]/60 group-focus-visible/sizer:bg-[var(--primary)]',
        )}
      />
      {dragging && previewSize !== null ? (
        <div
          data-workspace-sizer-badge=""
          className={cn(
            'pointer-events-none absolute z-40 rounded-md border border-edge-muted bg-popover px-2 py-0.5 font-mono text-[11px] text-popover-foreground shadow-sm whitespace-nowrap',
            isVertical ? 'bottom-full mb-1.5' : 'inset-s-full ms-1.5',
          )}
        >
          {t('workspace.sizer.pixels', { size: clampedValue })}
        </div>
      ) : null}
    </div>
  );
};
