import React from 'react';
import { captureRuntimeInstance } from '@/lib/runtime-switch';

export function useLazyLinkFavicon(src: string | null) {
  const hostRef = React.useRef<HTMLSpanElement | null>(null);
  const [shouldLoad, setShouldLoad] = React.useState(false);
  const [loadedSrc, setLoadedSrc] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!src || shouldLoad) return;
    const node = hostRef.current;
    const Observer = globalThis.IntersectionObserver;
    if (!node || !Observer) return;
    const observer = new Observer((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setShouldLoad(true);
        observer.disconnect();
      }
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [src, shouldLoad]);

  React.useEffect(() => {
    setLoadedSrc(null);
  }, [src]);

  React.useEffect(() => {
    if (!src || !shouldLoad) return;
    const isCurrentRuntime = captureRuntimeInstance();
    let cancelled = false;
    const image = new Image();
    image.referrerPolicy = 'no-referrer';
    image.decoding = 'async';
    image.onload = () => {
      if (cancelled || !isCurrentRuntime()) return;
      setLoadedSrc(src);
    };
    image.onerror = () => {
      void 0;
    };
    image.src = src;
    return () => {
      cancelled = true;
    };
  }, [src, shouldLoad]);

  const clearLoaded = React.useCallback(() => setLoadedSrc(null), []);
  return { hostRef, loadedSrc, clearLoaded };
}
