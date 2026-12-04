import React from 'react';

import { useUIStore } from '@/stores/useUIStore';

import { UsageStatsView } from './UsageStatsView';

export function UsageStatsPage(): React.ReactNode {
  const open = useUIStore((state) => state.isUsageStatsPageOpen);
  if (!open) return null;
  return (
    <div className="absolute inset-0 z-10 flex flex-col bg-background">
      <UsageStatsView className="min-h-0 flex-1" />
    </div>
  );
}
