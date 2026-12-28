import React from 'react';

import { getRuntimeKey } from '@/lib/runtime-switch';
import { usePlanModeStore } from '@/stores/usePlanModeStore';

export const useObserveSessionPlan = (
  sessionId: string | null,
  directory: string | undefined,
  isBusy: boolean,
): void => {
  const prevBusyRef = React.useRef(isBusy);

  React.useEffect(() => {
    if (!sessionId) {
      prevBusyRef.current = isBusy;
      return;
    }
    const wasBusy = prevBusyRef.current;
    prevBusyRef.current = isBusy;
    if (!wasBusy || isBusy) return;
    void usePlanModeStore.getState().loadSessionPlan(sessionId, directory, getRuntimeKey());
  }, [sessionId, directory, isBusy]);

  React.useEffect(() => {
    if (!sessionId) return;
    const planStore = usePlanModeStore.getState();
    planStore.ensureSubscribed();
    void planStore.loadSessionPlan(sessionId, directory, getRuntimeKey());
  }, [sessionId, directory]);
};
