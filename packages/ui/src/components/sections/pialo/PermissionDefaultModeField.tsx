import React from 'react';
import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import {
  SettingsChipGroup,
  SettingsFieldRow,
} from '@/components/sections/shared/SettingsSection';
import { useI18n } from '@/lib/i18n';
import { updateDesktopSettings } from '@/lib/persistence';

import { useUIStore } from '@/stores/useUIStore';
import type { PermissionMode } from '@/stores/utils/permissionAutoAccept';

const MODE_ICON = {
  ask: { icon: 'shield-user', color: undefined },
  safety: { icon: 'shield-star', color: 'var(--status-success)' },
  auto: { icon: 'shield-check', color: 'var(--status-info)' },
} satisfies Record<PermissionMode, { icon: IconName; color: string | undefined }>;

export const PermissionDefaultModeField: React.FC = () => {
  const { t } = useI18n();
  const mode = useUIStore((state) => state.permissionDefaultMode);
  const setMode = useUIStore((state) => state.setPermissionDefaultMode);
  const shown = mode === 'safety' ? 'ask' : mode;

  const handleChange = React.useCallback((value: PermissionMode) => {
    setMode(value);
    void updateDesktopSettings({ permissionDefaultMode: value });
  }, [setMode]);

  const explanationText = (value: PermissionMode): string => (
    value === 'auto' ? t('settings.sessions.permissions.explain.auto') : t('settings.sessions.permissions.explain.ask')
  );

  const chip = (value: PermissionMode, label: string) => {
    const { icon } = MODE_ICON[value];
    const color = value === shown ? MODE_ICON[value].color : undefined;
    return {
      value,
      label: (
        <span className="inline-flex items-center gap-1.5">
          <Icon name={icon} className="size-3.5" style={color ? { color } : undefined} />
          {label}
        </span>
      ),
      tooltip: explanationText(value),
      disabled: false,
    };
  };

  const runsOnOwn = shown === 'auto'
    ? t('settings.sessions.permissions.preview.askTools')
    : t('settings.sessions.permissions.preview.none');
  const asksFirst = shown === 'auto'
    ? t('settings.sessions.permissions.preview.none')
    : t('settings.sessions.permissions.preview.askTools');

  return (
    <div className="space-y-2">
      <SettingsFieldRow
        settingsItem="sessions.permission-default"
        label={t('settings.sessions.permissions.defaultMode')}
        info={(
          <>
            <p>{explanationText(shown)}</p>
            <p className="mt-1.5">{t('settings.sessions.permissions.defaultModeInfo')}</p>
          </>
        )}
      >
        <SettingsChipGroup
          aria-label={t('settings.sessions.permissions.defaultMode')}
          value={shown}
          onChange={handleChange}
          options={[
            chip('ask', t('settings.sessions.permissions.mode.ask')),
            chip('auto', t('settings.sessions.permissions.mode.auto')),
          ]}
        />
      </SettingsFieldRow>
      <div
        data-settings-permission-preview={shown}
        className="space-y-1 border-s border-edge-muted ps-3 py-0.5 typography-micro"
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <span aria-hidden className="size-1.5 rounded-full bg-[var(--status-info)]" />
            {t('settings.sessions.permissions.preview.runsOnOwn')}
          </span>
          <span className="text-foreground">{runsOnOwn}</span>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <span aria-hidden className="size-1.5 rounded-full bg-[var(--status-warning)]" />
            {t('settings.sessions.permissions.preview.asksFirst')}
          </span>
          <span className="text-foreground">{asksFirst}</span>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <span aria-hidden className="size-1.5 rounded-full bg-muted-foreground" />
            {t('settings.sessions.permissions.preview.alwaysBlocked')}
          </span>
          <span className="text-foreground">{t('settings.sessions.permissions.preview.deniedTools')}</span>
        </div>
      </div>
    </div>
  );
};
