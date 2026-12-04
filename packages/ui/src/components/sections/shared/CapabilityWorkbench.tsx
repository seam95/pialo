import React from 'react';

import type { IconName } from '@/components/icon/icons';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SettingsGroupTitle } from '@/components/sections/shared/SettingsSection';
import { SettingsProjectSelector } from '@/components/sections/shared/SettingsProjectSelector';
import { openProjectTrustSettings } from '@/components/sections/shared/capabilityTrustNavigation';
import { cn } from '@/lib/utils';

export interface CapabilityFilterOption<T extends string> {
  value: T;
  label: string;
  count: number;
}

interface CapabilityFilterPillsProps<T extends string> {
  value: T;
  options: CapabilityFilterOption<T>[];
  onChange: (value: T) => void;
  'aria-label': string;
}

export function CapabilityFilterPills<T extends string>({
  value,
  options,
  onChange,
  'aria-label': ariaLabel,
}: CapabilityFilterPillsProps<T>) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex max-w-full flex-wrap items-center gap-1"
    >
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <Button
            key={option.value}
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={selected}
            className={cn(
              'gap-1.5 border font-normal',
              selected
                ? 'border-edge-muted bg-interactive-selection text-interactive-selection-foreground hover:bg-interactive-selection hover:text-interactive-selection-foreground active:bg-interactive-selection active:text-interactive-selection-foreground'
                : 'border-transparent text-muted-foreground hover:bg-interactive-hover hover:text-foreground',
            )}
            onClick={() => onChange(option.value)}
          >
            <span>{option.label}</span>
            {' '}
            <span
              className={cn(
                'typography-micro tabular-nums',
                selected ? 'text-interactive-selection-foreground' : 'text-muted-foreground',
              )}
            >
              {option.count}
            </span>
          </Button>
        );
      })}
    </div>
  );
}

interface CapabilityRefreshButtonProps {
  label: string;
  loading?: boolean;
  onClick: () => void;
  settingsItem?: string;
}

export const CapabilityRefreshButton: React.FC<CapabilityRefreshButtonProps> = ({
  label,
  loading = false,
  onClick,
  settingsItem,
}) => (
  <Button
    type="button"
    variant="outline"
    size="sm"
    className="w-7 px-0 has-[>svg]:px-0 text-muted-foreground hover:text-foreground"
    data-settings-item={settingsItem}
    disabled={loading}
    aria-label={label}
    title={label}
    onClick={onClick}
  >
    <Icon name="refresh" className={cn('size-3.5', loading && 'animate-spin')} />
  </Button>
);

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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative min-w-[11rem] flex-1 max-w-[16rem]">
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
        {actions || showProjectSelector ? (
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {actions}
            {showProjectSelector ? (
              <SettingsProjectSelector className="min-w-0 max-w-[16rem] shrink-0" />
            ) : null}
          </div>
        ) : null}
      </div>
      {showFilter ? (
        <CapabilityFilterPills
          value={filterValue}
          options={filterOptions}
          onChange={onFilterChange}
          aria-label={filterAriaLabel}
        />
      ) : null}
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

export interface CapabilityTableColumn {
  key: string;
  label: React.ReactNode;
  widthClass?: string;
  align?: 'start' | 'end';
  hideInNarrowPane?: boolean;
}

export const CAPABILITY_TABLE_CELL_CLASS = 'border-b border-edge-muted py-2 pe-2 align-middle typography-micro last:pe-0';

export const CapabilityTable: React.FC<{
  columns: readonly CapabilityTableColumn[];
  children: React.ReactNode;
}> = ({ columns, children }) => (
  <table className="w-full table-fixed border-collapse">
    <thead>
      <tr>
        {columns.map((column) => (
          <th
            key={column.key}
            scope="col"
            className={cn(
              'border-b border-edge pb-1.5 pe-2 typography-micro font-medium text-muted-foreground last:pe-0',
              column.widthClass,
              column.align === 'end' ? 'text-end' : 'text-start',
              column.hideInNarrowPane && 'hidden @xl:table-cell',
            )}
          >
            {column.label}
          </th>
        ))}
      </tr>
    </thead>
    <tbody className="[&>tr:last-child>td]:border-b-0">{children}</tbody>
  </table>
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
