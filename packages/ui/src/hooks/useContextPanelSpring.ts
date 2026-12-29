import React from 'react';
import { createPanelSpringRunner, type PanelSpringRunner } from '@/lib/motion/panelSpring';

type UseContextPanelSpringArgs = {
  panelRef: React.RefObject<HTMLElement | null>;
  cardRef: React.RefObject<HTMLDivElement | null>;
  targetSize: number;
  cardSize: number;
  slotSize: string;
  sizeVariable: string;
  cardOffsetPx: number;
  isOpen: boolean;
  isVertical: boolean;
  isResizing: boolean;
  skipAnimation: boolean;
  onFrameSize?: (size: number, settled: boolean, open: boolean) => void;
};

export function useContextPanelSpring({
  panelRef,
  cardRef,
  targetSize,
  cardSize,
  slotSize,
  sizeVariable,
  cardOffsetPx,
  isOpen,
  isVertical,
  isResizing,
  skipAnimation,
  onFrameSize,
}: UseContextPanelSpringArgs): void {
  const runnerRef = React.useRef<PanelSpringRunner | null>(null);
  const previousOpenRef = React.useRef(isOpen);
  const previousTargetSizeRef = React.useRef(targetSize);
  const latestRef = React.useRef({
    isVertical,
    slotSize,
    cardSize,
    sizeVariable,
    cardOffsetPx,
    targetSize,
    onFrameSize,
  });
  latestRef.current = {
    isVertical,
    slotSize,
    cardSize,
    sizeVariable,
    cardOffsetPx,
    targetSize,
    onFrameSize,
  };
  const animatingRef = React.useRef(false);
  const animateCardSizeRef = React.useRef(false);

  const applyFrame = React.useCallback((size: number, opacity: number, settled: boolean, open: boolean) => {
    const latest = latestRef.current;
    const panel = panelRef.current;
    const card = cardRef.current;
    const rounded = Math.max(0, Math.round(size));
    const prop = latest.isVertical ? 'height' : 'width';
    animatingRef.current = !settled;
    if (panel) {
      panel.dataset.targetWidth = String(Math.max(0, Math.round(latest.targetSize)));
      if (settled) {
        panel.removeAttribute('data-spring-animating');
        panel.style[prop] = latest.slotSize;
        panel.style.setProperty(latest.sizeVariable, `${Math.max(0, Math.round(latest.cardSize))}px`);
      } else {
        panel.setAttribute('data-spring-animating', '');
        panel.style[prop] = `${rounded}px`;
        if (animateCardSizeRef.current) {
          panel.style.setProperty(latest.sizeVariable, `${Math.max(0, rounded - latest.cardOffsetPx)}px`);
        }
      }
    }
    if (card) {
      card.style.opacity = animateCardSizeRef.current && open ? '1' : String(opacity);
    }
    latest.onFrameSize?.(rounded, settled, open);
    if (settled) {
      animateCardSizeRef.current = false;
    }
  }, [cardRef, panelRef]);

  React.useLayoutEffect(() => {
    if (!runnerRef.current) {
      runnerRef.current = createPanelSpringRunner({
        initialSize: targetSize,
        initialOpen: isOpen,
        onFrame: (frame) => applyFrame(frame.size, frame.opacity, frame.settled, frame.opening),
      });
    }

    const runner = runnerRef.current;
    const openChanged = previousOpenRef.current !== isOpen;
    const sizeChanged = previousTargetSizeRef.current !== targetSize;
    previousOpenRef.current = isOpen;
    previousTargetSizeRef.current = targetSize;

    if (isResizing) {
      runner.syncSize(targetSize);
      animatingRef.current = false;
      animateCardSizeRef.current = false;
      panelRef.current?.removeAttribute('data-spring-animating');
      return;
    }
    if (skipAnimation) {
      animateCardSizeRef.current = false;
      runner.snap(targetSize, isOpen);
      return;
    }
    if (openChanged && !isOpen) {
      const active = document.activeElement;
      if (active instanceof HTMLElement && cardRef.current?.contains(active)) {
        active.blur();
      }
    }
    if (openChanged || (isOpen && sizeChanged) || (sizeChanged && animatingRef.current)) {
      animateCardSizeRef.current = !openChanged && isOpen && sizeChanged;
      runner.start(targetSize, isOpen);
      return;
    }
    if (sizeChanged || !animatingRef.current) {
      animateCardSizeRef.current = false;
      runner.snap(targetSize, isOpen);
    }
  }, [applyFrame, cardRef, isOpen, isResizing, isVertical, panelRef, skipAnimation, targetSize]);

  React.useEffect(() => () => {
    runnerRef.current?.cancel();
    runnerRef.current = null;
  }, []);
}
