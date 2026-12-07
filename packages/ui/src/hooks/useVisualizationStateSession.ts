import * as React from 'react';

import { useVisualizationStateStore } from '@/stores/useVisualizationStateStore';

export const useVisualizationStateSession = (sessionId: string): void => {
  React.useEffect(() => useVisualizationStateStore.getState().observe(sessionId), [sessionId]);
};
