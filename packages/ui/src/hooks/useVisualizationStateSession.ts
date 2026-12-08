import * as React from 'react';

import { getRuntimeKey, isTransientRuntimeKey, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { useVisualizationStateStore } from '@/stores/useVisualizationStateStore';

export const useVisualizationStateSession = (sessionId: string): void => {
  const runtimeKey = React.useSyncExternalStore(subscribeRuntimeEndpointChanged, getRuntimeKey);
  React.useEffect(() => {
    if (isTransientRuntimeKey(runtimeKey)) return undefined;
    return useVisualizationStateStore.getState().observe(sessionId, runtimeKey);
  }, [runtimeKey, sessionId]);
};
