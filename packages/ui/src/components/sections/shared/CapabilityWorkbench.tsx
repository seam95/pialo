import React from 'react';

import type { IconName } from '@/components/icon/icons';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SettingsChipGroup, SettingsGroupTitle } from '@/components/sections/shared/SettingsSection';
import { SettingsProjectSelector } from '@/components/sections/shared/SettingsProjectSelector';
import { openProjectTrustSettings } from '@/components/sections/shared/capabilityTrustNavigation';

export interface CapabilityFilterOption<T extends string> {
  value: T;
  label: string;
  count: number;
}

interface CapabilityToolbarProps<T extends string> {
  filterValue: T;
  filterOptions: CapabilityFilterOption<T>[];
  onFilterChange: (value: T) => void;
  filterAriaLabel: string;
  search: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder: string;
  searchAriaLabel: string;
  showProjectSelector?: boolean;
  actions?: React.ReactNode;
}

export function CapabilityToolbar<T extends string>({
  filterValue,
  filterOptions,
  onFilterChange,
  filterAriaLabel,
  search,
  onSearchChange,
  searchPlaceholder,
  searchAriaLabel,
  showProjectSelector = true,
  actions,
}: CapabilityToolbarProps<T>) {
  const showFilter = filterOptions.length > 1;
  return (
    <div className="mb-6 space-y-2.5">
      {showFilter || actions ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {showFilter ? (
            <SettingsChipGroup
              value={filterValue}
              options={filterOptions.map((option) => ({ value: option.value, label: `${option.label} ${option.count}` }))}
              onChange={onFilterChange}
              aria-label={filterAriaLabel}
            />
          ) : <span />}
          {actions ? (
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              {actions}
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative min-w-0 flex-1 max-w-[18rem]">
          <Icon
            name="search"
            className="pointer-events-none absolute inset-s-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            inputSize="compact"
            className="w-full ps-7"
            value={search}
            placeholder={searchPlaceholder}
            aria-label={searchAriaLabel}
            onChange={(event) => onSearchChange(event.target.value)}
          />
        </div>
        {showProjectSelector ? (
          <SettingsProjectSelector className="min-w-0 max-w-[16rem] shrink-0" />
        ) : null}
      </div>
    </div>
  );
}

interface CapabilityGroupHeaderProps {
  label: string;
  path?: string;
  count: number;
  action?: React.ReactNode;
}

export const CapabilityGroupHeader: React.FC<CapabilityGroupHeaderProps> = ({ label, path, count, action }) => (
  <div className="flex min-w-0 items-center justify-between gap-2">
    <div className="flex min-w-0 flex-wrap items-baseline gap-2">
      <SettingsGroupTitle>{label}</SettingsGroupTitle>
      <span className="typography-micro tabular-nums text-muted-foreground">{count}</span>
      {path ? (
        <code dir="ltr" className="typography-micro min-w-0 truncate font-mono text-muted-foreground">{path}</code>
      ) : null}
    </div>
    {action ? <div className="shrink-0">{action}</div> : null}
  </div>
);

interface CapabilityEmptyStateProps {
  icon: IconName;
  title: string;
  description?: string;
  action?: React.ReactNode;
}

export const CapabilityEmptyState: React.FC<CapabilityEmptyStateProps> = ({ icon, title, description, action }) => (
  <div className="flex flex-col items-center gap-2 py-10 text-center">
    <Icon name={icon} className="size-5 text-muted-foreground" />
    <p className="typography-ui-label font-medium text-foreground">{title}</p>
    {description ? <p className="typography-meta max-w-[32rem] text-muted-foreground">{description}</p> : null}
    {action ? <div className="pt-1">{action}</div> : null}
  </div>
);

interface ProjectTrustNoticeProps {
  directory: string | null;
  title: string;
  description: string;
  actionLabel: string;
  onManageTrust?: () => void;
}

export const ProjectTrustNotice: React.FC<ProjectTrustNoticeProps> = ({
  directory,
  title,
  description,
  actionLabel,
  onManageTrust,
}) => (
  <div className="flex flex-wrap items-center gap-3 rounded-lg bg-[var(--status-warning)]/10 px-3.5 py-3">
    <Icon name="shield" className="size-4 shrink-0 text-[var(--status-warning)]" />
    <div className="min-w-0 flex-1 space-y-0.5">
      <p className="typography-ui-label font-medium text-foreground">{title}</p>
      <p className="typography-meta text-muted-foreground">{description}</p>
    </div>
    <Button size="sm" variant="outline" onClick={onManageTrust ?? (() => { openProjectTrustSettings(directory); })}>
      {actionLabel}
    </Button>
  </div>
);
