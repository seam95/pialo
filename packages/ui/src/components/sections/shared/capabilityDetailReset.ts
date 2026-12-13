import React from 'react';

const detailResetListeners = new Set<() => void>();

export function resetCapabilityDetails(): void {
  for (const listener of detailResetListeners) {
    listener();
  }
}

export function useCapabilityDetailReset(onReset: () => void): void {
  const onResetRef = React.useRef(onReset);
  onResetRef.current = onReset;

  React.useEffect(() => {
    const listener = () => { onResetRef.current(); };
    detailResetListeners.add(listener);
    return () => {
      detailResetListeners.delete(listener);
    };
  }, []);
}
