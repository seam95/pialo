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
  const previousTargetWidthRef = React.useRef(targetWidth);
  const latestRef = React.useRef({ isOpen, targetWidth, peeking, getTitlebarOverlay });
  latestRef.current = { isOpen, targetWidth, peeking, getTitlebarOverlay };
  const animatingRef = React.useRef(false);

  const applyFrame = React.useCallback((size: number, opacity: number, settled: boolean, open: boolean) => {
    const { isOpen: latestOpen, targetWidth: latestTarget, peeking: latestPeeking, getTitlebarOverlay: readOverlay } = latestRef.current;
    const sidebar = sidebarRef.current;
    const aside = asideRef.current;
    const width = Math.max(0, Math.round(size));
    animatingRef.current = !settled;
    if (sidebar) {
      sidebar.style.width = `${width}px`;
      sidebar.style.minWidth = `${width}px`;
      sidebar.style.maxWidth = `${width}px`;
      sidebar.dataset.targetWidth = String(latestOpen ? Math.max(0, Math.round(latestTarget)) : 0);
      if (settled) {
        sidebar.removeAttribute('data-spring-animating');
      } else {
        sidebar.setAttribute('data-spring-animating', '');
      }
      const overlay = readOverlay();
      if (overlay) {
        overlay.style.setProperty('--tr-left-sidebar-width', `${width}px`);
      }
    }
    if (aside) {
      if (latestPeeking) {
        aside.style.opacity = '';
        aside.style.contentVisibility = '';
      } else {
        aside.style.opacity = String(opacity);
        aside.style.contentVisibility = settled && !open ? 'hidden' : '';
      }
    }
  }, [asideRef, sidebarRef]);

  React.useLayoutEffect(() => {
    if (!runnerRef.current) {
      runnerRef.current = createPanelSpringRunner({
        initialSize: targetWidth,
        initialOpen: isOpen,
        onFrame: (frame) => applyFrame(frame.size, frame.opacity, frame.settled, frame.opening),
      });
    }

    const runner = runnerRef.current;
    const openChanged = previousOpenRef.current !== isOpen;
    const widthChanged = previousTargetWidthRef.current !== targetWidth;
    previousOpenRef.current = isOpen;
    previousTargetWidthRef.current = targetWidth;

    if (isResizing) {
      runner.snap(targetWidth, isOpen);
      return;
    }
    if (openChanged || (widthChanged && animatingRef.current)) {
      runner.start(targetWidth, isOpen);
      return;
    }
    if (widthChanged) {
      runner.snap(targetWidth, isOpen);
      return;
    }
    if (!animatingRef.current) {
      applyFrame(targetWidth, isOpen ? 1 : 0, true, isOpen);
    } else if (peeking && asideRef.current) {
      asideRef.current.style.opacity = '';
      asideRef.current.style.contentVisibility = '';
    }
  }, [applyFrame, asideRef, isOpen, isResizing, peeking, targetWidth]);

  React.useEffect(() => () => {
    runnerRef.current?.cancel();
    runnerRef.current = null;
  }, []);
}
