import React from 'react';

const DEFAULT_OPEN_DELAY_MS = 300;

export type RowTooltipTargetProps = {
  onPointerEnter?: React.PointerEventHandler<HTMLElement>;
  onPointerLeave?: React.PointerEventHandler<HTMLElement>;
  onPointerDown?: React.PointerEventHandler<HTMLElement>;
  onFocus?: React.FocusEventHandler<HTMLElement>;
  onBlur?: React.FocusEventHandler<HTMLElement>;
};

const isEditableFocusTarget = (target: EventTarget | null): boolean => (
  target instanceof Element
  && Boolean(target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]'))
);

export function useRowTooltip(delayMs = DEFAULT_OPEN_DELAY_MS, disabled = false) {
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
  React.useEffect(() => {
    if (disabled) close();
  }, [close, disabled]);

  const bindTarget = React.useCallback((child: RowTooltipTargetProps): RowTooltipTargetProps => ({
    onPointerEnter: (event) => {
      child.onPointerEnter?.(event);
      if (disabled || event.pointerType !== 'mouse') return;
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
      if (disabled || isEditableFocusTarget(event.target)) {
        close();
        return;
      }
      if (event.target.matches(':focus-visible')) setAnchor(event.currentTarget);
    },
    onBlur: (event) => {
      child.onBlur?.(event);
      close();
    },
  }), [clearTimer, close, delayMs, disabled]);

  return { anchor, close, bindTarget };
}
