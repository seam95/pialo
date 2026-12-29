import React from 'react';

type SlidingHighlightOptions = {
  activeIndex: number;
  disabled?: boolean;
  layoutKey?: string;
};

export const useSlidingHighlight = ({
  activeIndex,
  disabled = false,
  layoutKey,
}: SlidingHighlightOptions) => {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const highlightRef = React.useRef<HTMLDivElement | null>(null);
  const itemRefs = React.useRef<Map<number, HTMLElement>>(new Map());
  const wasVisibleRef = React.useRef(false);

  const setItemRef = React.useCallback((index: number, node: HTMLElement | null) => {
    if (node) itemRefs.current.set(index, node);
    else itemRefs.current.delete(index);
  }, []);

  const scrollItemIntoView = React.useCallback((index: number) => {
    itemRefs.current.get(index)?.scrollIntoView?.({ block: 'nearest' });
  }, []);

  const sync = React.useCallback(() => {
    const highlight = highlightRef.current;
    const container = containerRef.current;
    if (!highlight || !container) {
      wasVisibleRef.current = false;
      return;
    }
    if (disabled || activeIndex < 0) {
      highlight.style.opacity = '0';
      highlight.dataset.sliding = 'false';
      wasVisibleRef.current = false;
      return;
    }
    const row = itemRefs.current.get(activeIndex);
    if (!row) {
      highlight.style.opacity = '0';
      highlight.dataset.sliding = 'false';
      wasVisibleRef.current = false;
      return;
    }
    const containerRect = container.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const y = Math.round(rowRect.top - containerRect.top);
    const height = Math.round(rowRect.height);
    highlight.dataset.sliding = wasVisibleRef.current ? 'true' : 'false';
    highlight.style.transform = `translate3d(0, ${y}px, 0)`;
    if (height > 0) {
      highlight.style.height = `${height}px`;
    }
    highlight.style.opacity = '1';
    wasVisibleRef.current = true;
  }, [activeIndex, disabled]);

  React.useLayoutEffect(() => {
    sync();
  }, [sync, layoutKey]);

  React.useEffect(() => {
    const container = containerRef.current;
    if (!container || !globalThis.ResizeObserver) return undefined;
    const observer = new globalThis.ResizeObserver(() => sync());
    observer.observe(container);
    return () => observer.disconnect();
  }, [sync, layoutKey]);

  return { containerRef, highlightRef, setItemRef, scrollItemIntoView };
};
