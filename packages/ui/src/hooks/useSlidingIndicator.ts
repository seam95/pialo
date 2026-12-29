import React from 'react';

import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';

export type SlidingIndicatorRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

type SlidingIndicatorState = {
  rect: SlidingIndicatorRect | null;
  animated: boolean;
};

const DEFAULT_ACTIVE_SELECTOR = '[aria-pressed="true"], [aria-selected="true"]';

const isSameRect = (
  left: SlidingIndicatorRect | null,
  right: SlidingIndicatorRect | null,
): boolean => {
  if (!left || !right) return left === right;
  return (
    Math.abs(left.left - right.left) < 0.5
    && Math.abs(left.top - right.top) < 0.5
    && Math.abs(left.width - right.width) < 0.5
    && Math.abs(left.height - right.height) < 0.5
  );
};

const measureRelativeToContainer = (
  container: HTMLElement,
  target: HTMLElement,
): SlidingIndicatorRect | null => {
  const width = target.offsetWidth;
  const height = target.offsetHeight;
  if (width <= 0 || height <= 0) return null;

  let left = 0;
  let top = 0;
  let current: HTMLElement | null = target;
  while (current && current !== container) {
    left += current.offsetLeft;
    top += current.offsetTop;
    const parent: Element | null = current.offsetParent;
    current = parent instanceof HTMLElement ? parent : null;
  }

  if (current === container) {
    return { left, top, width, height };
  }

  const containerBox = container.getBoundingClientRect();
  const targetBox = target.getBoundingClientRect();
  if (targetBox.width <= 0 || targetBox.height <= 0) return null;
  return {
    left: targetBox.left - containerBox.left - container.clientLeft + container.scrollLeft,
    top: targetBox.top - containerBox.top - container.clientTop + container.scrollTop,
    width: targetBox.width,
    height: targetBox.height,
  };
};

export function useSlidingIndicator(
  containerRef: React.RefObject<HTMLElement | null>,
  options: {
    activeSelector?: string;
    watchKey?: string | number | boolean | null;
  } = {},
): SlidingIndicatorState {
  const activeSelector = options.activeSelector ?? DEFAULT_ACTIVE_SELECTOR;
  const watchKey = options.watchKey;
  const reducedMotion = usePrefersReducedMotion();
  const [state, setState] = React.useState<SlidingIndicatorState>({ rect: null, animated: false });
  const lastActiveRef = React.useRef<HTMLElement | null>(null);
  const resizeObserverRef = React.useRef<ResizeObserver | null>(null);
  const observedTargetRef = React.useRef<HTMLElement | null>(null);

  const syncObservedTarget = React.useCallback((nextTarget: HTMLElement | null) => {
    const observer = resizeObserverRef.current;
    const previousTarget = observedTargetRef.current;
    if (previousTarget === nextTarget) return;
    if (observer && previousTarget) {
      observer.unobserve(previousTarget);
    }
    observedTargetRef.current = nextTarget;
    if (observer && nextTarget) {
      observer.observe(nextTarget);
    }
  }, []);

  const measure = React.useCallback((allowAnimation: boolean) => {
    const container = containerRef.current;
    if (!container) {
      lastActiveRef.current = null;
      syncObservedTarget(null);
      setState((previous) => (previous.rect === null ? previous : { rect: null, animated: false }));
      return;
    }

    const activeElements = container.querySelectorAll<HTMLElement>(activeSelector);
    if (activeElements.length !== 1) {
      lastActiveRef.current = null;
      syncObservedTarget(null);
      setState((previous) => (previous.rect === null ? previous : { rect: null, animated: false }));
      return;
    }

    const activeElement = activeElements[0]!;
    syncObservedTarget(activeElement);

    const nextRect = measureRelativeToContainer(container, activeElement);
    if (!nextRect) {
      setState((previous) => (previous.rect === null ? previous : { rect: null, animated: false }));
      return;
    }

    const switched = lastActiveRef.current !== null && lastActiveRef.current !== activeElement;
    lastActiveRef.current = activeElement;
    const nextAnimated = allowAnimation && switched && !reducedMotion;

    setState((previous) => {
      if (isSameRect(previous.rect, nextRect) && previous.animated === nextAnimated) {
        return previous;
      }
      return { rect: nextRect, animated: nextAnimated };
    });
  }, [activeSelector, containerRef, reducedMotion, syncObservedTarget]);

  React.useLayoutEffect(() => {
    measure(true);
  }, [measure, watchKey]);

  React.useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const ResizeObs = globalThis.ResizeObserver;
    const resizeObserver = ResizeObs ? new ResizeObs(() => measure(false)) : null;
    resizeObserverRef.current = resizeObserver;
    resizeObserver?.observe(container);
    if (observedTargetRef.current) {
      resizeObserver?.observe(observedTargetRef.current);
    }

    const MutationObs = globalThis.MutationObserver;
    const mutationObserver = MutationObs ? new MutationObs(() => measure(true)) : null;
    mutationObserver?.observe(container, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['aria-pressed', 'aria-selected', 'data-sliding-chip-active'],
    });

    return () => {
      resizeObserver?.disconnect();
      resizeObserverRef.current = null;
      observedTargetRef.current = null;
      mutationObserver?.disconnect();
    };
  }, [containerRef, measure]);

  return state;
}
