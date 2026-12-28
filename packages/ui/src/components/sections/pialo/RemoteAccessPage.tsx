import React from 'react';

import { SortableTabsStrip, type SortableTabsStripItem } from '@/components/ui/sortable-tabs-strip';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { SettingsBadge, SettingsNewBadge } from '@/components/sections/shared/SettingsSection';
import { RemoteInstancesPage } from '@/components/sections/remote-instances/RemoteInstancesPage';
import { isDesktopLocalOriginActive, isDesktopShell } from '@/lib/desktop';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { DesktopNetworkSettings } from './DesktopNetworkSettings';
import { TunnelSettings } from './TunnelSettings';
import { isKnownRemoteAccessSettingsTab, settingsTabAnchors, type RemoteAccessSettingsTab } from '@/lib/settings/pageTabs';
import { useSettingsTabsStore } from '@/stores/settingsTabsStore';
import { SettingsDataCacheProvider } from '@/lib/settings/SettingsDataCacheProvider';

const TAB_LABEL_KEYS = {
  instances: 'settings.layout.remoteAccess.tab.instances',
  tunnel: 'settings.layout.remoteAccess.tab.tunnel',
} as const satisfies Record<RemoteAccessSettingsTab, I18nKey>;

export const RemoteAccessPage: React.FC = () => {
  const { t } = useI18n();
  const storedTab = useSettingsTabsStore((state) => state.remoteAccess);
  const setTab = useSettingsTabsStore((state) => state.setRemoteAccessTab);
  const isLocalDesktop = isDesktopShell() && isDesktopLocalOriginActive();

  const tabs = React.useMemo<SortableTabsStripItem[]>(
    () => (Object.keys(TAB_LABEL_KEYS) as RemoteAccessSettingsTab[]).map((id) => ({
      id,
      label: t(TAB_LABEL_KEYS[id]),
      accessory: (
        <span className="flex items-center gap-1">
          <SettingsNewBadge items={settingsTabAnchors('remote-access', id)} />
          {id === 'tunnel' ? <SettingsBadge>{t('settings.view.badge.beta')}</SettingsBadge> : null}
        </span>
      ),
    })),
    [t],
  );

  return (
    <SettingsDataCacheProvider inherit>
      <SettingsPageLayout
        title={t('settings.page.remoteAccess.title')}
        namedBySidebar
        showSaveStatus
        className="pialo-page-body"
      >
        <div className="mb-6">
          <SortableTabsStrip
            items={tabs}
            activeId={storedTab}
            onSelect={(id) => {
              if (isKnownRemoteAccessSettingsTab(id)) setTab(id);
            }}
            layoutMode="scrollable"
            variant="active-pill"
            intrinsicWidth
            pillSize="form"
            className="h-8 w-fit max-w-[32rem]"
          />
        </div>

        {storedTab === 'instances' ? <RemoteInstancesPage /> : null}

        {storedTab === 'tunnel' ? (
          <>
            {isLocalDesktop && <DesktopNetworkSettings />}
            <TunnelSettings />
          </>
        ) : null}
      </SettingsPageLayout>
    </SettingsDataCacheProvider>
  );
};
