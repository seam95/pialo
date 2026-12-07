import * as React from 'react';

const wideCounts = new WeakMap<Element, number>();

export function useVisualizationWideMode(
  containerRef: React.RefObject<HTMLElement | null>,
  active: boolean,
): void {
  React.useEffect(() => {
    if (!active) return;
    const viewport = containerRef.current?.closest('[data-chat-viewport]');
    if (!(viewport instanceof HTMLElement)) return;
    const count = (wideCounts.get(viewport) ?? 0) + 1;
    wideCounts.set(viewport, count);
    viewport.setAttribute('data-has-wide-viz', 'true');
    return () => {
      const next = Math.max(0, (wideCounts.get(viewport) ?? 1) - 1);
      if (next === 0) {
        wideCounts.delete(viewport);
        viewport.removeAttribute('data-has-wide-viz');
      } else {
        wideCounts.set(viewport, next);
      }
    };
  }, [active, containerRef]);
}
