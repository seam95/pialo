import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { Switch } from '@/components/ui/switch';
import { CapabilityGroupHeader } from '@/components/sections/shared/CapabilityWorkbench';
import { SettingsCardChip } from '@/components/sections/shared/SettingsCards';
import { SettingsNewBadge, SettingsSection } from '@/components/sections/shared/SettingsSection';
import { useI18n } from '@/lib/i18n';
import {
  builtinPluginSettingsItem,
  builtinPluginText,
  matchingBuiltinPlugins,
  type BuiltinPluginDefinition,
} from './builtinPlugins';
import type { BuiltinPluginControls } from './builtinPluginControls';

export interface BuiltinPluginsSectionProps {
  query: string;
  controls: BuiltinPluginControls;
  onSelect: (plugin: BuiltinPluginDefinition) => void;
}

export const BuiltinPluginsSection: React.FC<BuiltinPluginsSectionProps> = ({
  query,
  controls,
  onSelect,
}) => {
  const { t } = useI18n();
  const visiblePlugins = matchingBuiltinPlugins(query, t);

  return (
    <SettingsSection settingsItem="plugins.builtin" contentClassName="space-y-2">
      <CapabilityGroupHeader label={t('settings.plugins.builtin.section')} count={visiblePlugins.length} />
      <div className="space-y-2">
        {visiblePlugins.map((plugin) => {
          const control = controls.controlOf(plugin);
          const text = builtinPluginText(plugin, t);
          const settingsItem = builtinPluginSettingsItem(plugin.id);
          return (
            <div
              key={plugin.id}
              data-settings-item={settingsItem}
              className="tr-tile tr-tile-hover group flex items-center gap-3 rounded-lg px-3.5 py-2.5"
            >
              <button
                type="button"
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)]"
                onClick={() => onSelect(plugin)}
              >
                <span className="tr-tile-inset flex size-8 shrink-0 items-center justify-center rounded-md">
                  <Icon name={plugin.icon} className="size-4 text-muted-foreground" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="truncate typography-ui-label font-medium text-foreground">{text.title}</span>
                    <SettingsCardChip>{text.originLabel}</SettingsCardChip>
                    <SettingsNewBadge items={[settingsItem]} />
                    {control.pill}
                  </span>
                  <span className="mt-0.5 block truncate typography-micro text-muted-foreground">{text.description}</span>
                </span>
                <span className="flex shrink-0 items-center gap-0.5 typography-micro tabular-nums text-muted-foreground group-hover:text-foreground">
                  {plugin.tools.length > 0
                    ? t('settings.plugins.workbench.extensionTools', { count: plugin.tools.length })
                    : null}
                  <Icon name="arrow-right-s" className="size-3.5" />
                </span>
              </button>
              <div className="shrink-0">
                <Switch
                  size="sm"
                  checked={control.checked}
                  disabled={control.disabled}
                  aria-label={text.enableAria}
                  onCheckedChange={control.toggle}
                />
              </div>
            </div>
          );
        })}
      </div>
    </SettingsSection>
  );
};
