import * as React from 'react';

import { getRuntimeKey, isTransientRuntimeKey, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { useVisualizationTweakStore } from '@/stores/useVisualizationTweakStore';

export const useVisualizationTweakSession = (vizKey: string): void => {
  const runtimeKey = React.useSyncExternalStore(subscribeRuntimeEndpointChanged, getRuntimeKey);
  React.useEffect(() => {
    if (isTransientRuntimeKey(runtimeKey)) return undefined;
    return useVisualizationTweakStore.getState().observe(vizKey, runtimeKey);
  }, [runtimeKey, vizKey]);
};

export const useVisualizationTweakPanelCompareReset = (
  open: boolean,
  hasVisibleGroups: boolean,
  comparingOriginal: boolean,
  resetCompare: (comparing: boolean) => void,
): void => {
  React.useEffect(() => {
    if (comparingOriginal && (!open || !hasVisibleGroups)) resetCompare(false);
  }, [comparingOriginal, hasVisibleGroups, open, resetCompare]);
};
