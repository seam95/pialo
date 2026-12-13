import React from 'react';

import { cn } from '@/lib/utils';

export const SegmentedGroup: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className }) => (
  <div className={cn('tr-recessed inline-flex items-center gap-0.5 rounded-md p-0.5', className)}>
    {children}
  </div>
);

export const SegmentedButton: React.FC<{
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ active, onClick, children }) => (
  <button
    type="button"
    aria-pressed={active}
    onClick={onClick}
    className={cn(
      'rounded-[5px] px-2 py-0.5 typography-micro transition-colors',
      active
        ? 'tr-raised bg-[var(--surface-elevated)] font-medium text-foreground'
        : 'text-muted-foreground hover:text-foreground',
    )}
  >
    {children}
  </button>
);

export const OverviewCard: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className }) => (
  <section className={cn('tr-tile rounded-[10px] p-4', className)}>{children}</section>
);
