import React from 'react';
import { createPanelSpringRunner, type PanelSpringRunner } from '@/lib/motion/panelSpring';

type UseContextPanelSpringArgs = {
  panelRef: React.RefObject<HTMLElement | null>;
  cardRef: React.RefObject<HTMLDivElement | null>;
  targetSize: number;
  isOpen: boolean;
  isVertical: boolean;
  isResizing: boolean;
  coverChanged: boolean;
};

export function useContextPanelSpring({
  panelRef,
  cardRef,
  targetSize,
  isOpen,
  isVertical,
  isResizing,
  coverChanged,
}: UseContextPanelSpringArgs): void {
  const runnerRef = React.useRef<PanelSpringRunner | null>(null);
  const previousOpenRef = React.useRef(isOpen);
  const previousTargetSizeRef = React.useRef(targetSize);
  const latestRef = React.useRef({ isVertical });
  latestRef.current = { isVertical };
  const animatingRef = React.useRef(false);

  const applyFrame = React.useCallback((size: number, opacity: number, settled: boolean, open: boolean) => {
    const panel = panelRef.current;
    const card = cardRef.current;
    const px = `${Math.max(0, Math.round(size))}px`;
    animatingRef.current = !settled;
    if (panel) {
      if (settled) {
        panel.removeAttribute('data-spring-animating');
      } else {
        panel.setAttribute('data-spring-animating', '');
      }
      if (latestRef.current.isVertical) panel.style.height = px;
      else panel.style.width = px;
    }
    if (card) {
      card.style.opacity = String(opacity);
      card.style.contentVisibility = settled && !open ? 'hidden' : '';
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

    if (isResizing || coverChanged) {
      runner.snap(targetSize, isOpen);
      return;
    }
    if (openChanged || (sizeChanged && animatingRef.current)) {
      runner.start(targetSize, isOpen);
      return;
    }
    if (sizeChanged || !animatingRef.current) {
      runner.snap(targetSize, isOpen);
    }
  }, [applyFrame, coverChanged, isOpen, isResizing, isVertical, targetSize]);

  React.useEffect(() => () => {
    runnerRef.current?.cancel();
    runnerRef.current = null;
  }, []);
}
