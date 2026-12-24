import React from 'react';

import { runBackgroundNetworkTask } from '@/lib/background-network';
import { captureRuntimeInstance } from '@/lib/runtime-switch';

export function useProtectedImageBytes(load: ((signal?: AbortSignal) => Promise<Blob>) | undefined) {
  const [state, setState] = React.useState<{
    load: ((signal?: AbortSignal) => Promise<Blob>) | undefined;
    blob?: Blob;
    failed: boolean;
  }>({ load, failed: false });

  React.useEffect(() => {
    if (!load) return undefined;
    const controller = new AbortController();
    const isCurrent = captureRuntimeInstance();
    void runBackgroundNetworkTask(async () => {
      controller.signal.throwIfAborted();
      if (!isCurrent()) throw new DOMException('Runtime changed', 'AbortError');
      return load(controller.signal);
    }).then((blob) => {
      if (controller.signal.aborted || !isCurrent()) return;
      if (!blob) {
        setState({ load, failed: true });
        return;
      }
      setState({ load, blob, failed: false });
    }, () => {
      if (!controller.signal.aborted && isCurrent()) {
        setState({ load, failed: true });
      }
    });
    return () => {
      controller.abort();
    };
  }, [load]);

  if (!load || state.load !== load) return { blob: undefined, failed: false };
  return { blob: state.blob, failed: state.failed };
}
