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
  isMobile: boolean;
  onSettledClosed?: () => void;
};

export function useSidebarSpring({
  sidebarRef,
  asideRef,
  getTitlebarOverlay,
  targetWidth,
  isOpen,
  isResizing,
  peeking,
  isMobile,
  onSettledClosed,
}: UseSidebarSpringArgs): void {
  const runnerRef = React.useRef<PanelSpringRunner | null>(null);
  const previousOpenRef = React.useRef(isOpen);
  const previousTargetWidthRef = React.useRef(targetWidth);
  const previousPeekingRef = React.useRef(peeking);
  const pinnedFromPeekRef = React.useRef(false);
  const latestRef = React.useRef({
    isOpen,
    targetWidth,
    peeking,
    isResizing,
    getTitlebarOverlay,
    onSettledClosed,
  });
  latestRef.current = {
    isOpen,
    targetWidth,
    peeking,
    isResizing,
    getTitlebarOverlay,
    onSettledClosed,
  };
  const animatingRef = React.useRef(false);

  const applyFrame = React.useCallback((size: number, opacity: number, settled: boolean, open: boolean) => {
    const {
      isOpen: latestOpen,
      targetWidth: latestTarget,
      peeking: latestPeeking,
      isResizing: latestResizing,
      getTitlebarOverlay: readOverlay,
      onSettledClosed: notifySettledClosed,
    } = latestRef.current;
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
        if (!settled) {
          overlay.style.setProperty('--tr-left-sidebar-width', `${width}px`);
        } else if (!latestResizing) {
          overlay.style.removeProperty('--tr-left-sidebar-width');
        }
      }
    }
    if (aside) {
      if (latestPeeking) {
        aside.style.opacity = '';
      } else if (pinnedFromPeekRef.current && open) {
        aside.style.opacity = '1';
      } else {
        aside.style.opacity = String(opacity);
      }
    }
    if (settled) {
      pinnedFromPeekRef.current = false;
      if (!open) notifySettledClosed?.();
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
    const wasPeeking = previousPeekingRef.current;
    previousOpenRef.current = isOpen;
    previousTargetWidthRef.current = targetWidth;
    previousPeekingRef.current = peeking;

    if (isMobile) {
      runner.cancel();
      animatingRef.current = false;
      pinnedFromPeekRef.current = false;
      getTitlebarOverlay()?.style.removeProperty('--tr-left-sidebar-width');
      return;
    }
    if (isResizing) {
      runner.cancel();
      animatingRef.current = false;
      sidebarRef.current?.removeAttribute('data-spring-animating');
      return;
    }
    if (openChanged && !isOpen) {
      pinnedFromPeekRef.current = false;
      const active = document.activeElement;
      if (active instanceof HTMLElement && asideRef.current?.contains(active)) {
        active.blur();
      }
    } else if (openChanged && isOpen && wasPeeking) {
      pinnedFromPeekRef.current = true;
    }
    if (openChanged || (widthChanged && animatingRef.current)) {
      runner.start(targetWidth, isOpen);
      return;
    }
    if (widthChanged || !animatingRef.current) {
      runner.snap(targetWidth, isOpen);
      return;
    }
    if (peeking && asideRef.current) {
      asideRef.current.style.opacity = '';
    }
  }, [applyFrame, asideRef, getTitlebarOverlay, isMobile, isOpen, isResizing, peeking, sidebarRef, targetWidth]);

  React.useEffect(() => () => {
    runnerRef.current?.cancel();
    runnerRef.current = null;
    latestRef.current.getTitlebarOverlay()?.style.removeProperty('--tr-left-sidebar-width');
  }, []);
}
