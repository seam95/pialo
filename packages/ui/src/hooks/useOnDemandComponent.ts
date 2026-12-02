import React from 'react';
import { importWithChunkRecovery } from '@/lib/chunkLoadRecovery';

export function useOnDemandComponent<Props extends object>(
  needed: boolean,
  load: () => Promise<React.ComponentType<Props>>,
  onFailure: () => void,
): React.ComponentType<Props> | null {
  const [component, setComponent] = React.useState<React.ComponentType<Props> | null>(null);
  const onFailureRef = React.useRef(onFailure);
  onFailureRef.current = onFailure;
  const loadRef = React.useRef(load);
  loadRef.current = load;
  const inFlightRef = React.useRef<Promise<React.ComponentType<Props>> | null>(null);

  React.useEffect(() => {
    if (!needed || component) {
      return;
    }
    let cancelled = false;
    let promise = inFlightRef.current;
    if (!promise) {
      const started = importWithChunkRecovery(() => loadRef.current()).finally(() => {
        if (inFlightRef.current === started) {
          inFlightRef.current = null;
        }
      });
      inFlightRef.current = started;
      promise = started;
    }
    promise.then(
      (loaded) => {
        if (!cancelled) setComponent(() => loaded);
      },
      (error) => {
        console.error('[on-demand] failed to load component', error);
        if (!cancelled) onFailureRef.current();
      },
    );
    return () => {
      cancelled = true;
    };
  }, [component, needed]);

  return component;
}
