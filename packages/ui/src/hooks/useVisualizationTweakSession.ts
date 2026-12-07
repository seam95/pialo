import * as React from 'react';

import { useVisualizationTweakStore } from '@/stores/useVisualizationTweakStore';

export const useVisualizationTweakSession = (vizKey: string): void => {
  React.useEffect(() => useVisualizationTweakStore.getState().observe(vizKey), [vizKey]);
};
