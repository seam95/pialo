import React from 'react';

import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { SettingsNewBadge, SettingsTabs, type SettingsTabItem } from '@/components/sections/shared/SettingsSection';
import { GitIdentitiesSection } from '@/components/sections/git-identities/GitIdentitiesSection';
import { isDesktopLocalOriginActive, isDesktopShell, isWebRuntime } from '@/lib/desktop';
import { isCapacitorApp } from '@/lib/platform';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { DesktopAppSettings } from './DesktopAppSettings';
import { MobileAppSettings } from './MobileAppSettings';
import { PasskeySettings } from './PasskeySettings';
import { EnvironmentVariablesSettings } from './EnvironmentVariablesSettings';
import { AppLinkSecuritySettings } from './AppLinkSecuritySettings';
import { DesktopDiagnosticsSettings } from './DesktopDiagnosticsSettings';
import { GeneralFilesAndTerminalSettings, GeneralInterfaceSettings } from './GeneralWorkspaceSettings';
import { LanguageSettings } from './LanguageSettings';
import { NotificationSettings } from './NotificationSettings';
import { settingsTabAnchors, type GeneralSettingsTab } from '@/lib/settings/pageTabs';
import { useSettingsTabsStore } from '@/stores/settingsTabsStore';

const TAB_LABEL_KEYS = {
  regular: 'settings.layout.general.tab.regular',
  development: 'settings.layout.general.tab.development',
  diagnostics: 'settings.layout.general.tab.diagnostics',
} as const satisfies Record<GeneralSettingsTab, I18nKey>;

const useRuntimeEndpointEpoch = (): number => {
  const [epoch, setEpoch] = React.useState(0);

  React.useEffect(() => subscribeRuntimeEndpointChanged(() => setEpoch((current) => current + 1)), []);

  return epoch;
};

export const GeneralSettingsPage: React.FC = () => {
  const { t } = useI18n();
  const runtimeEndpointEpoch = useRuntimeEndpointEpoch();
  const storedTab = useSettingsTabsStore((state) => state.general);
  const setTab = useSettingsTabsStore((state) => state.setGeneralTab);
  const isLocalDesktop = isDesktopShell() && isDesktopLocalOriginActive();
  const showPasskeySettings = isWebRuntime() && !isDesktopShell() && !isCapacitorApp();

  const tabs = React.useMemo<SettingsTabItem<GeneralSettingsTab>[]>(() => {
    const ids: GeneralSettingsTab[] = ['regular', 'development', ...(isLocalDesktop ? ['diagnostics' as const] : [])];
    return ids.map((id) => ({
      id,
      label: t(TAB_LABEL_KEYS[id]),
      accessory: <SettingsNewBadge items={settingsTabAnchors('general', id)} />,
    }));
  }, [isLocalDesktop, t]);

  const activeTab = tabs.some((tab) => tab.id === storedTab) ? storedTab : 'regular';

  return (
    <SettingsPageLayout
      title={t('settings.page.general.title')}
      namedBySidebar
      showSaveStatus
      className="pialo-page-body"
    >
      <SettingsTabs
        items={tabs}
        value={activeTab}
        onChange={setTab}
        className="mb-6"
      />

      {activeTab === 'regular' ? (
        <>
          {isDesktopShell() && <DesktopAppSettings />}
          <MobileAppSettings />
          {showPasskeySettings && <PasskeySettings />}
          <GeneralInterfaceSettings />
          <LanguageSettings />
          <NotificationSettings />
        </>
      ) : null}

      {activeTab === 'development' ? (
        <>
          <EnvironmentVariablesSettings key={runtimeEndpointEpoch} />
          <GeneralFilesAndTerminalSettings />
          <GitIdentitiesSection />
          <AppLinkSecuritySettings />
        </>
      ) : null}

      {activeTab === 'diagnostics' && isLocalDesktop ? <DesktopDiagnosticsSettings /> : null}
    </SettingsPageLayout>
  );
};
