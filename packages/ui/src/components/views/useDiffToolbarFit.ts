import React from 'react';

interface ToolbarFit {
  steps: readonly string[];
  clippedText?: string;
  overflowSteps?: readonly string[];
}

const DIFF_TOOLBAR_FIT: ToolbarFit = {
  steps: [
    'data-diff-toolbar-compact',
    'data-git-header-branch-shrinks',
    'data-git-header-compact',
    'data-git-header-tight',
  ],
  clippedText: '.truncate',
  overflowSteps: [
    'data-git-header-branch-shrinks',
    'data-git-header-compact',
    'data-git-header-tight',
  ],
};

export const useToolbarFit = (ref: React.RefObject<HTMLElement | null>, fit: ToolbarFit): void => {
  const fittedRef = React.useRef<{ container: HTMLElement; signature: string } | null>(null);
  const observedRef = React.useRef<{ container: HTMLElement; release: () => void } | null>(null);
  const fitRef = React.useRef(fit);
  fitRef.current = fit;

  React.useLayoutEffect(() => {
    const container = ref.current;
    if (observedRef.current?.container !== container) {
      observedRef.current?.release();
      observedRef.current = container ? { container, release: observeResizes(container, () => fitRef.current) } : null;
    }
    if (!container) return;
    const signature = `${container.childElementCount}\0${container.textContent ?? ''}`;
    const fitted = fittedRef.current;
    if (fitted?.container === container && fitted.signature === signature) return;
    fittedRef.current = { container, signature };
    fitToolbar(container, fitRef.current);
  });

  React.useEffect(() => () => {
    observedRef.current?.release();
    observedRef.current = null;
  }, []);
};

export const useDiffToolbarFit = (ref: React.RefObject<HTMLElement | null>): void => useToolbarFit(ref, DIFF_TOOLBAR_FIT);

const fits = (container: HTMLElement, clippedText: string | undefined): boolean => {
  if (container.scrollWidth > container.clientWidth + 1) return false;
  if (!clippedText) return true;
  for (const text of container.querySelectorAll<HTMLElement>(clippedText)) {
    if (text.scrollWidth > text.clientWidth + 1) return false;
  }
  return true;
};

export const fitToolbar = (container: HTMLElement, { steps, clippedText, overflowSteps }: ToolbarFit = DIFF_TOOLBAR_FIT): void => {
  for (const step of steps) container.removeAttribute(step);
  for (const step of steps) {
    if (fits(container, overflowSteps?.includes(step) ? undefined : clippedText)) return;
    container.setAttribute(step, '');
  }
};

const observeResizes = (container: HTMLElement, currentFit: () => ToolbarFit): (() => void) => {
  let inCallback = false;
  const refit = () => {
    if (inCallback) return;
    inCallback = true;
    fitToolbar(container, currentFit());
    inCallback = false;
  };
  const fonts = globalThis.document?.fonts ?? null;
  fonts?.addEventListener('loadingdone', refit);
  const observer = new ResizeObserver(refit);
  observer.observe(container);
  return () => {
    fonts?.removeEventListener('loadingdone', refit);
    observer.disconnect();
  };
};
