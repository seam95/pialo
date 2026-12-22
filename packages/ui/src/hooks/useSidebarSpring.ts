import React from 'react';
import { createPanelSpringRunner, type PanelSpringRunner } from '@/lib/motion/panelSpring';

type UseSidebarSpringArgs = {
  sidebarRef: React.RefObject<HTMLDivElement | null>;
  asideRef: React.RefObject<HTMLElement | null>;
  getTitlebarOverlay: () => HTMLElement | null;
  targetWidth: number;
  isOpen: boolean;
  isResizing: boolean;
  peeking: boolean;
};

export function useSidebarSpring({
  sidebarRef,
  asideRef,
  getTitlebarOverlay,
  targetWidth,
  isOpen,
  isResizing,
  peeking,
}: UseSidebarSpringArgs): void {
  const runnerRef = React.useRef<PanelSpringRunner | null>(null);
  const previousOpenRef = React.useRef(isOpen);

  React.useLayoutEffect(() => {
    const apply = (size: number, opacity: number, settled: boolean, open: boolean) => {
      const sidebar = sidebarRef.current;
      const aside = asideRef.current;
      const width = Math.max(0, Math.round(size));
      if (sidebar) {
        sidebar.style.width = `${width}px`;
        sidebar.style.minWidth = `${width}px`;
        sidebar.style.maxWidth = `${width}px`;
        sidebar.dataset.targetWidth = String(isOpen ? Math.max(0, Math.round(targetWidth)) : 0);
        if (settled) {
          sidebar.removeAttribute('data-spring-animating');
        } else {
          sidebar.setAttribute('data-spring-animating', '');
        }
        sidebar.style.setProperty('--tr-left-sidebar-width', `${width}px`);
        const overlay = getTitlebarOverlay();
        if (overlay) {
          overlay.style.setProperty('--tr-left-sidebar-width', `${width}px`);
        }
      }
      if (aside && !peeking) {
        aside.style.opacity = String(opacity);
        aside.style.contentVisibility = settled && !open ? 'hidden' : '';
      }
    };

    if (!runnerRef.current) {
      runnerRef.current = createPanelSpringRunner({
        initialSize: targetWidth,
        initialOpen: isOpen,
        onFrame: (frame) => apply(frame.size, frame.opacity, frame.settled, frame.opening),
      });
    }

    const runner = runnerRef.current;
    if (isResizing) {
      runner.snap(targetWidth, isOpen);
      previousOpenRef.current = isOpen;
      return;
    }

    const openChanged = previousOpenRef.current !== isOpen;
    previousOpenRef.current = isOpen;
    if (openChanged) {
      runner.start(targetWidth, isOpen);
    } else {
      runner.snap(targetWidth, isOpen);
    }
  }, [asideRef, getTitlebarOverlay, isOpen, isResizing, peeking, sidebarRef, targetWidth]);

  React.useEffect(() => () => {
    runnerRef.current?.cancel();
    runnerRef.current = null;
  }, []);
}
