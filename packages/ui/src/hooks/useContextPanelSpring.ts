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

  React.useLayoutEffect(() => {
    const apply = (size: number, opacity: number, settled: boolean, open: boolean) => {
      const panel = panelRef.current;
      const card = cardRef.current;
      const px = `${Math.max(0, Math.round(size))}px`;
      if (panel) {
        if (settled) {
          panel.removeAttribute('data-spring-animating');
        } else {
          panel.setAttribute('data-spring-animating', '');
        }
        if (isVertical) panel.style.height = px;
        else panel.style.width = px;
      }
      if (card) {
        card.style.opacity = String(opacity);
        card.style.contentVisibility = settled && !open ? 'hidden' : '';
      }
    };

    if (!runnerRef.current) {
      runnerRef.current = createPanelSpringRunner({
        initialSize: targetSize,
        initialOpen: isOpen,
        onFrame: (frame) => apply(frame.size, frame.opacity, frame.settled, frame.opening),
      });
    }

    const runner = runnerRef.current;
    if (isResizing || coverChanged) {
      runner.snap(targetSize, isOpen);
      previousOpenRef.current = isOpen;
      return;
    }

    const openChanged = previousOpenRef.current !== isOpen;
    previousOpenRef.current = isOpen;
    if (openChanged) {
      runner.start(targetSize, isOpen);
    } else {
      runner.snap(targetSize, isOpen);
    }
  }, [cardRef, coverChanged, isOpen, isResizing, isVertical, panelRef, targetSize]);

  React.useEffect(() => () => {
    runnerRef.current?.cancel();
    runnerRef.current = null;
  }, []);
}
