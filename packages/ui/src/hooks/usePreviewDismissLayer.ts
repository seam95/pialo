import * as React from 'react';

import { registerBackLayer } from '@/lib/mobileBackLayers';

const layers: Array<() => void> = [];
let listening = false;

function dismissTopLayer(): void {
  layers[layers.length - 1]?.();
}

const onEscape = (event: KeyboardEvent) => {
  if (event.key !== 'Escape' || event.isComposing || layers.length === 0) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.repeat) return;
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

export function usePreviewDismissLayer(
  open: boolean,
  onDismiss: () => void,
  stepBack?: () => boolean,
  onNavigateAway: () => void = onDismiss,
): void {
  const handlersRef = React.useRef({ onDismiss, stepBack, onNavigateAway });
  React.useLayoutEffect(() => {
    handlersRef.current = { onDismiss, stepBack, onNavigateAway };
  }, [onDismiss, onNavigateAway, stepBack]);
  React.useEffect(() => {
    if (!open) return;
    const back = () => {
      const handlers = handlersRef.current;
      if (handlers.stepBack?.()) return;
      handlers.onDismiss();
    };
    const unregisterBack = registerBackLayer(back, () => handlersRef.current.onNavigateAway());
    const unregisterEscape = pushPreviewDismissLayer(back);
    return () => {
      unregisterEscape();
      unregisterBack();
    };
  }, [open]);
}
