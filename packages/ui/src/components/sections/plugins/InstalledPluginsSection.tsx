import React from 'react';
import type { PackageUpdateEntry } from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { Switch } from '@/components/ui/switch';
import { CapabilityGroupHeader } from '@/components/sections/shared/CapabilityWorkbench';
import { SettingsCardChip, SettingsCardPill } from '@/components/sections/shared/SettingsCards';
import { SettingsSection } from '@/components/sections/shared/SettingsSection';
import { useI18n } from '@/lib/i18n';
import {
  basenameOf,
  capabilitiesOf,
  resourceIdOf,
  type InstalledItem,
  type InstalledScope,
} from './installedPlugins';

interface InstalledPluginsSectionProps {
  items: InstalledItem[];
  emptyState: React.ReactNode;
  loading?: boolean;
  busy: boolean;
  settingsItem?: string;
  updateOf: (item: InstalledItem) => PackageUpdateEntry | null;
  onSelect: (item: InstalledItem) => void;
  onSetPackageEnabled: (source: string, enabled: boolean) => Promise<void>;
  onSetResourceEnabled: (id: string, enabled: boolean, scope: InstalledScope) => Promise<void>;
}

export const InstalledPluginsSection: React.FC<InstalledPluginsSectionProps> = ({
  items,
  emptyState,
  loading = false,
  busy,
  settingsItem,
  updateOf,
  onSelect,
  onSetPackageEnabled,
  onSetResourceEnabled,
}) => {
  const { t } = useI18n();
  const scopeLabel = (scope: InstalledScope): string => (
    scope === 'project' ? t('settings.capability.filter.project') : t('settings.capability.filter.user')
  );
  const countLabelOf = (item: InstalledItem): string => {
    const { tools, commands } = capabilitiesOf(item);
    return [
      tools.length > 0 ? t('settings.plugins.workbench.extensionTools', { count: tools.length }) : null,
      commands.length > 0 ? t('settings.plugins.workbench.extensionCommands', { count: commands.length }) : null,
    ].filter((part): part is string => part !== null).join(' · ');
  };
  const setEnabled = (item: InstalledItem, checked: boolean): void => {
    if (item.kind === 'package') void onSetPackageEnabled(item.entry.source, checked);
    else void onSetResourceEnabled(resourceIdOf(item.entry), checked, item.scope);
  };

  return (
    <SettingsSection settingsItem={settingsItem} contentClassName="space-y-2">
      <CapabilityGroupHeader label={t('settings.plugins.workbench.group.installed')} count={items.length} />
      {loading && items.length === 0 ? (
        <p className="typography-meta text-muted-foreground">{t('settings.capability.state.loading')}</p>
      ) : items.length === 0 ? emptyState : (
        <div className="space-y-2">
          {items.map((item) => {
            const isPackage = item.kind === 'package';
            const update = updateOf(item);
            const title = isPackage ? item.entry.source : basenameOf(item.entry.path);
            const location = isPackage ? item.entry.installedPath : item.entry.path;
            const readOnly = !isPackage && item.entry.readOnly === true;
            const enableAria = isPackage
              ? t('settings.plugins.workbench.enableAria', { source: item.entry.source })
              : t('settings.plugins.workbench.resourceEnabled', { id: resourceIdOf(item.entry) });
            return (
              <div
                key={item.key}
                data-plugin-key={item.key}
                className="tr-tile tr-tile-hover group flex items-center gap-3 rounded-lg px-3.5 py-2.5"
              >
                <button
                  type="button"
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)]"
                  onClick={() => onSelect(item)}
                >
                  <span className="tr-tile-inset flex size-8 shrink-0 items-center justify-center rounded-md">
                    <Icon name={isPackage ? 'box-3' : 'file-code'} className="size-4 text-muted-foreground" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span dir="ltr" className="truncate typography-ui-label font-medium text-foreground">{title}</span>
                      <SettingsCardChip>{scopeLabel(item.scope)}</SettingsCardChip>
                      {isPackage ? null : <SettingsCardChip>{t('settings.plugins.chip.local')}</SettingsCardChip>}
                      {update !== null ? (
                        <SettingsCardPill tone="info">{t('settings.plugins.workbench.updates.available')}</SettingsCardPill>
                      ) : null}
                    </span>
                    {location ? (
                      <span dir="ltr" className="mt-0.5 block truncate font-mono typography-micro text-muted-foreground">{location}</span>
                    ) : null}
                  </span>
                  <span className="flex shrink-0 items-center gap-0.5 typography-micro tabular-nums text-muted-foreground group-hover:text-foreground">
                    {countLabelOf(item)}
                    <Icon name="arrow-right-s" className="size-3.5" />
                  </span>
                </button>
                <div className="shrink-0">
                  <Switch
                    size="sm"
                    checked={item.enabled}
                    disabled={busy || readOnly}
                    aria-label={enableAria}
                    onCheckedChange={(checked: boolean) => setEnabled(item, checked)}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </SettingsSection>
  );
};
