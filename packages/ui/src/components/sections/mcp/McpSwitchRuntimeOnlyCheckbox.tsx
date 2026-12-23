import React from 'react';
import { SettingsCheckboxRow } from '@/components/sections/shared/SettingsSection';
import { useI18n } from '@/lib/i18n';
import { useMcpSwitchModeStore } from '@/stores/useMcpSwitchModeStore';

export const McpSwitchRuntimeOnlyCheckbox: React.FC = () => {
  const { t } = useI18n();
  const runtimeOnly = useMcpSwitchModeStore((state) => state.runtimeOnly);
  const setRuntimeOnly = useMcpSwitchModeStore((state) => state.setRuntimeOnly);

  return (
    <SettingsCheckboxRow
      settingsItem="mcp.switchRuntimeOnly"
      checked={runtimeOnly}
      onChange={setRuntimeOnly}
      label={t('settings.mcp.grid.switchRuntimeOnly')}
      description={t('settings.mcp.grid.switchRuntimeOnlyInfo')}
    />
  );
};
