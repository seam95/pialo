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
              role="button"
              tabIndex={0}
              data-settings-item={settingsItem}
              className="tr-tile tr-tile-hover group flex cursor-pointer items-center gap-3 rounded-lg px-3.5 py-2.5"
              onClick={() => onSelect(plugin)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                onSelect(plugin);
              }}
            >
              <span className="tr-tile-inset flex size-8 shrink-0 items-center justify-center rounded-md">
                <Icon name={plugin.icon} className="size-4 text-muted-foreground" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span className="truncate typography-ui-label font-medium text-foreground">{text.title}</span>
                  <SettingsCardChip>{text.originLabel}</SettingsCardChip>
                  <SettingsNewBadge items={[settingsItem]} />
                  {control.pill}
                </div>
                <p className="mt-0.5 typography-micro truncate text-muted-foreground">{text.description}</p>
                {control.secondary !== null ? (
                  <div className="mt-2">{control.secondary}</div>
                ) : null}
              </div>
              {plugin.tools.length > 0 ? (
                <span className="flex shrink-0 items-center gap-0.5 typography-micro tabular-nums text-muted-foreground group-hover:text-foreground">
                  {t('settings.plugins.workbench.extensionTools', { count: plugin.tools.length })}
                  <Icon name="arrow-right-s" className="size-3.5" />
                </span>
              ) : null}
              <div
                className="shrink-0"
                onClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => event.stopPropagation()}
              >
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
