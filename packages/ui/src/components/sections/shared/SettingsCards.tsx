import React from 'react';
import { Input } from '@/components/ui/input';
import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { cn } from '@/lib/utils';

export type SettingsCardTone = 'success' | 'warning' | 'error' | 'info' | 'neutral';

const TONE_CLASS = {
  success: 'bg-[var(--status-success)]/15 text-[var(--status-success)]',
  warning: 'bg-[var(--status-warning)]/15 text-[var(--status-warning)]',
  error: 'bg-[var(--status-error)]/15 text-[var(--status-error)]',
  info: 'bg-[var(--status-info)]/15 text-[var(--status-info)]',
  neutral: 'tr-tile-inset text-muted-foreground',
} satisfies Record<SettingsCardTone, string>;

export const SettingsCardPill: React.FC<{ tone: SettingsCardTone; children: React.ReactNode }> = ({ tone, children }) => (
  <span className={cn('max-w-40 shrink-0 truncate rounded-sm px-2 py-0.5 typography-micro font-medium leading-tight', TONE_CLASS[tone])}>
    {children}
  </span>
);

export const SettingsCardChip: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span className="tr-tile-inset shrink-0 rounded-sm px-2 py-0.5 typography-micro font-medium leading-tight">
    {children}
  </span>
);

export interface SettingsCardAction {
  label: string;
  icon?: IconName;
  destructive?: boolean;
  onSelect: () => void;
}

export const SettingsCardSearch: React.FC<{
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  className?: string;
  compact?: boolean;
}> = ({ value, onChange, placeholder, className, compact = false }) => (
  <div className={cn('relative mb-4 max-w-[24rem]', className)}>
    <Icon
      name="search"
      className="pointer-events-none absolute inset-s-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
      aria-hidden
    />
    <Input
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      aria-label={placeholder}
      inputSize={compact ? 'compact' : 'default'}
      className="ps-7"
    />
  </div>
);
