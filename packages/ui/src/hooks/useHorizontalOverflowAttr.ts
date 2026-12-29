import React from 'react';

export function useHorizontalOverflowAttr(
  ref: React.RefObject<HTMLElement | null>,
  key: string,
): void {
  React.useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return undefined;

    const syncOverflow = () => {
      if (element.scrollWidth > element.clientWidth + 1) {
        element.dataset.overflow = 'true';
      } else {
        delete element.dataset.overflow;
      }
    };

    syncOverflow();
    const Observer = window.ResizeObserver;
    if (!Observer) return undefined;
    const observer = new Observer(syncOverflow);
    observer.observe(element);
    return () => observer.disconnect();
  }, [key, ref]);
}
