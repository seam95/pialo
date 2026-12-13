import React from 'react';

import { isRightToLeft } from '@/lib/i18n';

interface SplitPaneResizeOptions {
  defaultPercent: number;
  minPercent: number;
  maxPercent: number;
  stepPercent?: number;
}

interface DragState {
  startX: number;
  startPercent: number;
  totalWidth: number;
  sign: number;
}

export function useSplitPaneResize({
  defaultPercent,
  minPercent,
  maxPercent,
  stepPercent = 2,
}: SplitPaneResizeOptions) {
  const [percent, setPercent] = React.useState(defaultPercent);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const dragRef = React.useRef<DragState | null>(null);

  const clamp = React.useCallback(
    (value: number) => Math.min(maxPercent, Math.max(minPercent, value)),
    [maxPercent, minPercent],
  );

  const endDrag = React.useCallback(() => {
    dragRef.current = null;
  }, []);

  React.useEffect(() => {
    window.addEventListener('blur', endDrag);
    return () => {
      window.removeEventListener('blur', endDrag);
      dragRef.current = null;
    };
  }, [endDrag]);

  const onPointerDown = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !containerRef.current) return;
    const totalWidth = containerRef.current.getBoundingClientRect().width;
    if (totalWidth <= 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      startX: event.clientX,
      startPercent: percent,
      totalWidth,
      sign: isRightToLeft(containerRef.current) ? -1 : 1,
    };
  }, [percent]);

  const onPointerMove = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    if ((event.buttons & 1) === 0) {
      dragRef.current = null;
      return;
    }
    const deltaPercent = (((event.clientX - drag.startX) * drag.sign) / drag.totalWidth) * 100;
    setPercent(clamp(drag.startPercent + deltaPercent));
  }, [clamp]);

  const onKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const sign = containerRef.current && isRightToLeft(containerRef.current) ? -1 : 1;
    const delta = (event.key === 'ArrowRight' ? stepPercent : -stepPercent) * sign;
    setPercent((current) => clamp(current + delta));
  }, [clamp, stepPercent]);

  const reset = React.useCallback(() => {
    setPercent(defaultPercent);
  }, [defaultPercent]);

  return {
    containerRef,
    percent,
    handleProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      onLostPointerCapture: endDrag,
      onDoubleClick: reset,
      onKeyDown,
    },
  };
}
