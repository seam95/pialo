import React from 'react';

const DEFAULT_OPEN_DELAY_MS = 300;

export type RowTooltipTargetProps = {
  onPointerEnter?: React.PointerEventHandler<HTMLElement>;
  onPointerLeave?: React.PointerEventHandler<HTMLElement>;
  onPointerDown?: React.PointerEventHandler<HTMLElement>;
  onFocus?: React.FocusEventHandler<HTMLElement>;
  onBlur?: React.FocusEventHandler<HTMLElement>;
};

export function useRowTooltip(delayMs = DEFAULT_OPEN_DELAY_MS) {
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null);
  const timerRef = React.useRef<number | null>(null);

  const clearTimer = React.useCallback(() => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);

  const close = React.useCallback(() => {
    clearTimer();
    setAnchor(null);
  }, [clearTimer]);

  React.useEffect(() => clearTimer, [clearTimer]);

  const bindTarget = React.useCallback((child: RowTooltipTargetProps): RowTooltipTargetProps => ({
    onPointerEnter: (event) => {
      child.onPointerEnter?.(event);
      if (event.pointerType !== 'mouse') return;
      const target = event.currentTarget;
      clearTimer();
      timerRef.current = window.setTimeout(() => setAnchor(target), delayMs);
    },
    onPointerLeave: (event) => {
      child.onPointerLeave?.(event);
      close();
    },
    onPointerDown: (event) => {
      child.onPointerDown?.(event);
      close();
    },
    onFocus: (event) => {
      child.onFocus?.(event);
      if (event.target.matches(':focus-visible')) setAnchor(event.currentTarget);
    },
    onBlur: (event) => {
      child.onBlur?.(event);
      close();
    },
  }), [clearTimer, close, delayMs]);

  return { anchor, close, bindTarget };
}
