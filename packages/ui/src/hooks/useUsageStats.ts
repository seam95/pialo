import React from 'react';

import { isSameLocalDay } from '@/components/views/usage/usageStatsModel';
import {
  getRuntimeEndpointGeneration,
  getRuntimeKey,
  subscribeRuntimeEndpointChanged,
} from '@/lib/runtime-switch';
import { createRepeatingTimer } from '@/lib/timing/repeatingTimer';
import {
  selectUsageStatsEntry,
  selectUsageToolsEntry,
  usageStatsKey,
  useUsageStatsStore,
  type UsageStatsEntry,
  type UsageStatsRequestKey,
  type UsageToolsEntry,
} from '@/stores/useUsageStatsStore';

const DAY_CHECK_INTERVAL_MS = 60_000;

export interface UseUsageStatsResult {
  entry: UsageStatsEntry | undefined;
  refresh: () => void;
  tools: {
    entry: UsageToolsEntry | undefined;
    load: () => void;
  };
}

export const useUsageStats = (request: UsageStatsRequestKey): UseUsageStatsResult => {
  const runtimeGeneration = React.useSyncExternalStore(
    subscribeRuntimeEndpointChanged,
    getRuntimeEndpointGeneration,
    getRuntimeEndpointGeneration,
  );
  const key = usageStatsKey(getRuntimeKey(), request);
  const entry = useUsageStatsStore((state) => selectUsageStatsEntry(state, key));
  const toolEntry = useUsageStatsStore((state) => selectUsageToolsEntry(state, key));
  const { range, projectId } = request;

  React.useLayoutEffect(() => {
    void useUsageStatsStore.getState().load({ range, projectId });
  }, [range, projectId, runtimeGeneration]);

  React.useLayoutEffect(() => {
    if (range !== '1d' || globalThis.document === undefined) return;
    const check = (): void => {
      const current = useUsageStatsStore.getState().entries[key];
      if (current?.fetchedAt === undefined) return;
      if (isSameLocalDay(current.fetchedAt, Date.now())) return;
      void useUsageStatsStore.getState().load({ range, projectId });
    };
    const timer = createRepeatingTimer({ onTick: check, intervalMs: DAY_CHECK_INTERVAL_MS });
    timer.start();
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      timer.stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [key, range, projectId, runtimeGeneration]);

  const refresh = React.useCallback(() => {
    void useUsageStatsStore.getState().load({ range, projectId }, { force: true });
  }, [range, projectId]);

  const loadTools = React.useCallback(() => {
    void useUsageStatsStore.getState().loadTools({ range, projectId });
  }, [range, projectId]);

  return { entry, refresh, tools: { entry: toolEntry, load: loadTools } };
};
