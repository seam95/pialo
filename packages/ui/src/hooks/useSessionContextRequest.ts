import React from 'react';
import type { SessionContextRequestSnapshot } from '@pialo/contracts';

import { isPiWsErrorCode, piClient } from '@/lib/pi/client';
import { captureRuntimeInstance } from '@/lib/runtime-switch';

type RequestState = {
  key: string;
  snapshot: SessionContextRequestSnapshot | null;
  loading: boolean;
  error: string | null;
};

export interface SessionContextRequestResult {
  snapshot: SessionContextRequestSnapshot | null;
  loading: boolean;
  error: string | null;
}

export interface UseSessionContextRequestOptions {
  enabled: boolean;
  stepId: string | null;
  onStepReset?: () => void;
}

export function useSessionContextRequest(
  sessionId: string | null,
  directory: string | null,
  options: UseSessionContextRequestOptions,
): SessionContextRequestResult {
  const enabled = options.enabled && Boolean(sessionId) && Boolean(directory);
  const stepId = options.stepId && options.stepId !== 'current' ? options.stepId : null;
  const scopeKey = enabled && sessionId && directory ? `${directory}\0${sessionId}\0${stepId ?? 'current'}` : null;

  const [reading, setReading] = React.useState<RequestState | null>(null);
  const [reconnectTick, setReconnectTick] = React.useState(0);
  const requestSeqRef = React.useRef(0);
  const onStepResetRef = React.useRef(options.onStepReset);

  React.useEffect(() => {
    onStepResetRef.current = options.onStepReset;
  }, [options.onStepReset]);

  React.useEffect(() => piClient.subscribeStatus((status) => {
    if (status === 'open') setReconnectTick((tick) => tick + 1);
  }), []);

  React.useEffect(() => {
    if (!scopeKey || !sessionId || !directory) return undefined;
    const isCurrentRuntime = captureRuntimeInstance();
    const requestSeq = ++requestSeqRef.current;

    setReading((current) => {
      if (current?.key === scopeKey) return { ...current, loading: true, error: null };
      return { key: scopeKey, snapshot: null, loading: true, error: null };
    });

    const scope = stepId === null
      ? { directory, sessionId }
      : { directory, sessionId, stepId };

    void piClient.getSessionContextRequest(scope).then((snapshot) => {
      if (!isCurrentRuntime() || requestSeq !== requestSeqRef.current) return;
      setReading({ key: scopeKey, snapshot, loading: false, error: null });
    }).catch((error) => {
      if (!isCurrentRuntime() || requestSeq !== requestSeqRef.current) return;
      const message = error instanceof Error ? error.message : String(error);
      setReading({ key: scopeKey, snapshot: null, loading: false, error: message });
      if (stepId !== null && isPiWsErrorCode(error, 'ENTRY_NOT_FOUND')) {
        onStepResetRef.current?.();
      }
    });

    return undefined;
  }, [directory, reconnectTick, scopeKey, sessionId, stepId]);

  if (!scopeKey || reading?.key !== scopeKey) {
    return { snapshot: null, loading: false, error: null };
  }
  return { snapshot: reading.snapshot, loading: reading.loading, error: reading.error };
}
