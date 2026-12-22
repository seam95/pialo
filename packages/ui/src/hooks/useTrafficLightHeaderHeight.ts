import React from 'react';
import { invokeDesktop, isMacElectronDesktop } from '@/lib/desktop';

const alwaysReady = () => true;

export const useTrafficLightHeaderHeight = (
  headerRef: React.RefObject<HTMLElement | null>,
  isReady: () => boolean = alwaysReady,
): void => {
  React.useEffect(() => {
    const header = headerRef.current;
    if (!header || !isMacElectronDesktop()) return;
    let published = 0;
    const publish = () => {
      if (!isReady()) return;
      const { height } = header.getBoundingClientRect();
      if (height <= 0 || height === published) return;
      published = height;
      void invokeDesktop('desktop_set_traffic_light_header_height', { height }).catch(() => {});
    };
    publish();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(publish);
    observer.observe(header);
    return () => observer.disconnect();
  }, [headerRef, isReady]);
};
