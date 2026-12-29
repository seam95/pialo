import React from 'react';

export function useSegmentedIndicator(activeKey: string, itemsKey: string, direction: 'ltr' | 'rtl') {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const itemRefs = React.useRef(new Map<string, HTMLElement>());
  const [indicator, setIndicator] = React.useState<{ x: number; width: number } | null>(null);
  const [animate, setAnimate] = React.useState(false);

  const setItemRef = React.useCallback((key: string, node: HTMLElement | null) => {
    if (node) itemRefs.current.set(key, node);
    else itemRefs.current.delete(key);
  }, []);

  const measure = React.useCallback(() => {
    const element = itemRefs.current.get(activeKey);
    if (!element) {
      setIndicator(null);
      return;
    }
    const width = element.offsetWidth;
    const x = element.offsetLeft;
    if (width <= 0) return;
    setIndicator((previous) => (
      previous && previous.x === x && previous.width === width ? previous : { x, width }
    ));
  }, [activeKey]);

  React.useLayoutEffect(() => {
    measure();
    setAnimate(true);
  }, [measure, itemsKey, direction]);

  React.useEffect(() => {
    const container = containerRef.current;
    if (!container || !globalThis.ResizeObserver) return;
    const observer = new globalThis.ResizeObserver(measure);
    observer.observe(container);
    for (const node of itemRefs.current.values()) observer.observe(node);
    return () => observer.disconnect();
  }, [measure, itemsKey]);

  return { containerRef, setItemRef, indicator, animate };
}
