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
  const loadingRef = React.useRef(false);

  React.useEffect(() => {
    if (!needed || component || loadingRef.current) {
      return;
    }
    loadingRef.current = true;
    let cancelled = false;
    importWithChunkRecovery(() => loadRef.current()).then(
      (loaded) => {
        loadingRef.current = false;
        if (!cancelled) setComponent(() => loaded);
      },
      (error) => {
        loadingRef.current = false;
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
