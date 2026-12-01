import * as React from 'react';

const layers: Array<() => void> = [];
let listening = false;

function dismissTopLayer(): void {
  layers[layers.length - 1]?.();
}

const onEscape = (event: KeyboardEvent) => {
  if (event.key !== 'Escape' || layers.length === 0) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  dismissTopLayer();
};

function syncListener(): void {
  if (typeof window === 'undefined') return;
  if (layers.length > 0 && !listening) {
    window.addEventListener('keydown', onEscape, true);
    listening = true;
  } else if (layers.length === 0 && listening) {
    window.removeEventListener('keydown', onEscape, true);
    listening = false;
  }
}

export function pushPreviewDismissLayer(dismiss: () => void): () => void {
  layers.push(dismiss);
  syncListener();
  return () => {
    const index = layers.lastIndexOf(dismiss);
    if (index >= 0) layers.splice(index, 1);
    syncListener();
  };
}

export function hasPreviewDismissLayer(): boolean {
  return layers.length > 0;
}

export function usePreviewDismissLayer(open: boolean, onDismiss: () => void): void {
  const dismissRef = React.useRef(onDismiss);
  dismissRef.current = onDismiss;
  React.useEffect(() => {
    if (!open) return;
    return pushPreviewDismissLayer(() => dismissRef.current());
  }, [open]);
}
