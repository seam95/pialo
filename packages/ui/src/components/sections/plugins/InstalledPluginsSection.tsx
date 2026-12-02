import React from 'react';
import type { WirePackageEntry } from '@pialo/contracts';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Switch } from '@/components/ui/switch';
import { CapabilityGroupHeader } from '@/components/sections/shared/CapabilityWorkbench';
import { SettingsCardChip } from '@/components/sections/shared/SettingsCards';
import { SettingsSection } from '@/components/sections/shared/SettingsSection';
import { useI18n } from '@/lib/i18n';
import { basenameOf, type InstalledItem, type InstalledScope } from './installedPlugins';

interface InstalledPluginsSectionProps {
  items: InstalledItem[];
  emptyState: React.ReactNode;
  busy: boolean;
  settingsItem?: string;
  onSetPackageEnabled: (source: string, enabled: boolean) => Promise<void>;
  onUpdate: (scope: InstalledScope, source: string) => Promise<void>;
  onRemove: (entry: WirePackageEntry) => Promise<void>;
  onSetResourceEnabled: (id: string, enabled: boolean, scope: InstalledScope) => Promise<void>;
}

export const InstalledPluginsSection: React.FC<InstalledPluginsSectionProps> = ({
  items,
  emptyState,
  busy,
  settingsItem,
  onSetPackageEnabled,
  onUpdate,
  onRemove,
  onSetResourceEnabled,
}) => {
  const { t } = useI18n();
  const scopeLabel = (scope: InstalledScope): string => (
    scope === 'project' ? t('settings.capability.filter.project') : t('settings.capability.filter.user')
  );
  const enabled = items.filter((item) => item.enabled);
  const disabled = items.filter((item) => !item.enabled);

  const renderPackage = (item: Extract<InstalledItem, { kind: 'package' }>) => {
    const toolCount = item.extensions.reduce((sum, extension) => sum + extension.tools.length, 0);
    const commandCount = item.extensions.reduce((sum, extension) => sum + extension.commands.length, 0);
    return (
      <div
        key={item.key}
        className="tr-tile flex flex-col gap-2.5 rounded-lg px-3.5 py-3 @sm:flex-row @sm:items-center @sm:gap-3"
      >
        <span className="tr-tile-inset hidden size-8 shrink-0 items-center justify-center rounded-md @sm:flex">
          <Icon name="box-3" className="size-4 text-muted-foreground" />
        </span>
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span dir="ltr" className="typography-ui-label break-all font-medium text-foreground">{item.entry.source}</span>
            <SettingsCardChip>{scopeLabel(item.scope)}</SettingsCardChip>
          </div>
          {item.extensions.length > 0 ? (
            <p className="typography-micro text-muted-foreground">
              {t('settings.plugins.workbench.extensionTools', { count: toolCount })}
              {' · '}
              {t('settings.plugins.workbench.extensionCommands', { count: commandCount })}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 @sm:justify-end">
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void onUpdate(item.scope, item.entry.source)}>
            {t('settings.plugins.workbench.update')}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                className="w-7 px-0 has-[>svg]:px-0"
                aria-label={t('settings.plugins.workbench.actions.more', { source: item.entry.source })}
              >
                <Icon name="more" className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem variant="destructive" disabled={busy} onSelect={() => void onRemove(item.entry)}>
                {t('settings.plugins.workbench.remove')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Switch
            size="sm"
            checked={item.enabled}
            disabled={busy}
            aria-label={t('settings.plugins.workbench.enableAria', { source: item.entry.source })}
            onCheckedChange={(checked: boolean) => void onSetPackageEnabled(item.entry.source, checked)}
          />
        </div>
      </div>
    );
  };

  const renderLocal = (item: Extract<InstalledItem, { kind: 'local' }>) => {
    const id = item.entry.id ?? `extension:${item.entry.path}`;
    const names = [...item.entry.tools, ...item.entry.commands];
    return (
      <div
        key={item.key}
        className="tr-tile flex flex-col gap-2.5 rounded-lg px-3.5 py-3 @sm:flex-row @sm:items-center @sm:gap-3"
      >
        <span className="tr-tile-inset hidden size-8 shrink-0 items-center justify-center rounded-md @sm:flex">
          <Icon name="file-code" className="size-4 text-muted-foreground" />
        </span>
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span dir="ltr" className="typography-ui-label break-all font-medium text-foreground">{basenameOf(item.entry.path)}</span>
            <SettingsCardChip>{scopeLabel(item.scope)}</SettingsCardChip>
            <SettingsCardChip>{t('settings.plugins.chip.local')}</SettingsCardChip>
          </div>
          <p dir="ltr" className="typography-micro break-all font-mono text-muted-foreground">{item.entry.path}</p>
          {names.length > 0 ? (
            <p dir="ltr" className="typography-micro break-all font-mono text-muted-foreground">
              {names.join(' · ')}
            </p>
          ) : null}
          {item.entry.error ? <p className="typography-meta break-all text-[var(--status-error)]">{item.entry.error}</p> : null}
        </div>
        <div className="flex shrink-0 items-center @sm:justify-end">
          <Switch
            size="sm"
            checked={item.enabled}
            disabled={busy || item.entry.readOnly === true}
            aria-label={t('settings.plugins.workbench.resourceEnabled', { id })}
            onCheckedChange={(checked: boolean) => void onSetResourceEnabled(id, checked, item.scope)}
          />
        </div>
      </div>
    );
  };

  return (
    <SettingsSection settingsItem={settingsItem} contentClassName="space-y-2.5">
      <CapabilityGroupHeader label={t('settings.plugins.workbench.group.installed')} count={items.length} />
      {items.length === 0 ? emptyState : (
        <div className="space-y-5">
          {enabled.length > 0 ? (
            <div className="space-y-2">
              {disabled.length > 0 ? (
                <CapabilityGroupHeader label={t('settings.plugins.workbench.group.enabled')} count={enabled.length} />
              ) : null}
              <div className="space-y-2">{enabled.map((item) => (item.kind === 'package' ? renderPackage(item) : renderLocal(item)))}</div>
            </div>
          ) : null}
          {disabled.length > 0 ? (
            <div className="space-y-2">
              {enabled.length > 0 ? (
                <CapabilityGroupHeader label={t('settings.plugins.workbench.group.disabled')} count={disabled.length} />
              ) : null}
              <div className="space-y-2">{disabled.map((item) => (item.kind === 'package' ? renderPackage(item) : renderLocal(item)))}</div>
            </div>
          ) : null}
        </div>
      )}
    </SettingsSection>
  );
};
