import React from 'react';

import { useUIStore } from '@/stores/useUIStore';
import { useSessionUIStore } from '@/sync/session-ui-store';

import { UsageStatsView } from './UsageStatsView';

export function UsageStatsPage(): React.ReactNode {
  const open = useUIStore((state) => state.isUsageStatsPageOpen);
  const setUsageStatsPageOpen = useUIStore((state) => state.setUsageStatsPageOpen);
  const openNewSessionDraft = useSessionUIStore((state) => state.openNewSessionDraft);
  if (!open) return null;
  return (
    <div className="absolute inset-0 z-10 flex flex-col bg-background">
      <UsageStatsView
        className="min-h-0 flex-1"
        onStartSession={() => {
          setUsageStatsPageOpen(false);
          openNewSessionDraft();
        }}
      />
    </div>
  );
}
