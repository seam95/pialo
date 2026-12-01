import * as React from "react";

const SCROLLABLE_ATTRIBUTE = "data-popup-scrollable";
const SCROLL_OVERFLOW_PX = 1;

function syncScrollable(element: HTMLElement): void {
  const scrollable = element.scrollHeight > element.clientHeight + SCROLL_OVERFLOW_PX;
  const value = String(scrollable);
  if (element.getAttribute(SCROLLABLE_ATTRIBUTE) !== value) {
    element.setAttribute(SCROLLABLE_ATTRIBUTE, value);
  }
}

export type PopupScroller = {
  scroller: HTMLElement | null;
  ref: (node: HTMLElement | null) => void;
};

export function usePopupScroller(): PopupScroller {
  const [scroller, setScroller] = React.useState<HTMLElement | null>(null);
  const ref = React.useCallback((node: HTMLElement | null) => {
    if (node) syncScrollable(node);
    setScroller(node);
  }, []);

  React.useLayoutEffect(() => {
    if (!scroller) return;
    const update = () => syncScrollable(scroller);
    const resizeObserver = globalThis.ResizeObserver ? new ResizeObserver(update) : null;
    const observeChildren = () => {
      if (!resizeObserver) return;
      resizeObserver.disconnect();
      resizeObserver.observe(scroller);
      for (const child of scroller.children) resizeObserver.observe(child);
    };
    observeChildren();
    const mutationObserver = globalThis.MutationObserver
      ? new MutationObserver(() => {
          observeChildren();
          update();
        })
      : null;
    mutationObserver?.observe(scroller, { childList: true, subtree: true });
    update();
    return () => {
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [scroller]);

  return { scroller, ref };
}
