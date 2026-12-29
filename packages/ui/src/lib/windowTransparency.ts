import { useLayoutEffect, useSyncExternalStore } from 'react';
import { readDesktopWindowTransparency, supportsDesktopWindowTransparency } from './desktop';

export const canSetWindowTransparency = (): boolean => supportsDesktopWindowTransparency();

function subscribe(onChange: () => void): () => void {
  const target = globalThis.window;
  if (!target) return () => {};
  target.addEventListener('pialo:window-transparency', onChange);
  return () => target.removeEventListener('pialo:window-transparency', onChange);
}

export const useWindowTransparency = (): boolean => (
  useSyncExternalStore(subscribe, readDesktopWindowTransparency, () => false)
);

export const useGlassWorkspace = (): boolean => {
  const enabled = useWindowTransparency();
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('tr-glass-workspace', enabled);
    return () => {
      document.documentElement.classList.remove('tr-glass-workspace');
    };
  }, [enabled]);
  return enabled;
};
