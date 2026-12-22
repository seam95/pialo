import React from 'react';

import { getRuntimeKey } from '@/lib/runtime-switch';
import { usePlanModeStore } from '@/stores/usePlanModeStore';
import { useUIStore } from '@/stores/useUIStore';

const joinPlanPath = (directory: string, planPath: string): string => (
  `${directory.replace(/\/+$/, '')}/${planPath.replace(/^\/+/, '')}`
);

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
    void usePlanModeStore.getState().loadSessionPlan(sessionId, directory, getRuntimeKey());
  }, [sessionId, directory]);

  React.useEffect(() => {
    if (!sessionId) return;
    const planStore = usePlanModeStore.getState();
    planStore.ensureSubscribed();
    return planStore.onBoundPlanPathChanged((event) => {
      if (event.runtimeKey !== getRuntimeKey()) return;
      if (event.sessionId !== sessionId) return;
      const targetDirectory = directory ?? event.directory;
      useUIStore.getState().openContextFile(
        targetDirectory,
        joinPlanPath(targetDirectory, event.planPath),
        { markdownPreview: true },
      );
    });
  }, [sessionId, directory]);
};
