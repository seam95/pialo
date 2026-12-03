import React from 'react';

import type { CustomEndpoint, CustomEndpointInput, ProviderLoginMethod } from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { CapabilityRefreshButton } from '@/components/sections/shared/CapabilityWorkbench';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { SettingsNewBadge, SettingsTabs, type SettingsTabItem } from '@/components/sections/shared/SettingsSection';
import { useCustomEndpoints } from '@/hooks/useCustomEndpoints';
import { usePiHostSettings } from '@/hooks/usePiHostSettings';
import { usePiModelsCatalog } from '@/hooks/usePiModelsCatalog';
import { useProviderAuth } from '@/hooks/useProviderAuth';
import { useI18n, type I18nKey } from '@/lib/i18n';
import {
  normalizeProvidersSettingsTab,
  settingsTabAnchors,
  type ProvidersSettingsTab,
} from '@/lib/settings/pageTabs';
import { useSettingsTabsStore } from '@/stores/settingsTabsStore';
import { CustomEndpointDialog } from './CustomEndpointDialog';
import { ProviderHostTab } from './ProviderHostTab';
import { ProvidersListTab } from './ProvidersListTab';

const TAB_LABEL_KEYS = {
  providers: 'settings.layout.providers.tab.providers',
  host: 'settings.layout.providers.tab.host',
} as const satisfies Record<ProvidersSettingsTab, I18nKey>;

export const ProvidersPage: React.FC = () => {
  const { t } = useI18n();
  const auth = useProviderAuth();
  const endpoints = useCustomEndpoints();
  const catalog = usePiModelsCatalog();
  const host = usePiHostSettings();
  const storedTab = normalizeProvidersSettingsTab(
    useSettingsTabsStore((state) => state.providers),
  );
  const setTab = useSettingsTabsStore((state) => state.setProvidersTab);

  const [selectedProviderId, setSelectedProviderId] = React.useState<string | null>(null);
  const [customDialogOpen, setCustomDialogOpen] = React.useState(false);
  const [editingEndpoint, setEditingEndpoint] = React.useState<CustomEndpoint | null>(null);

  const tabs = React.useMemo<SettingsTabItem<ProvidersSettingsTab>[]>(
    () => (Object.keys(TAB_LABEL_KEYS) as ProvidersSettingsTab[]).map((id) => ({
      id,
      label: t(TAB_LABEL_KEYS[id]),
      accessory: <SettingsNewBadge items={settingsTabAnchors('providers', id)} />,
    })),
    [t],
  );

  const handleStartLogin = React.useCallback((providerId: string, method: ProviderLoginMethod) => {
    setSelectedProviderId(providerId);
    void auth.start(providerId, method);
  }, [auth]);

  const dismissLogin = auth.dismiss;
  const refreshProviders = auth.refresh;

  const handleDismissLogin = React.useCallback(() => {
    dismissLogin();
    setSelectedProviderId(null);
    void refreshProviders();
  }, [dismissLogin, refreshProviders]);

  const handleAddCustom = React.useCallback(() => {
    endpoints.clearError();
    setEditingEndpoint(null);
    setCustomDialogOpen(true);
  }, [endpoints]);

  const handleEditCustom = React.useCallback((endpoint: CustomEndpoint) => {
    endpoints.clearError();
    setEditingEndpoint(endpoint);
    setCustomDialogOpen(true);
  }, [endpoints]);

  const handleSaveCustom = React.useCallback(async (input: CustomEndpointInput): Promise<boolean> => {
    const saved = await endpoints.save(input);
    if (!saved) return false;
    endpoints.clearProbe();
    await catalog.refresh();
    return true;
  }, [catalog, endpoints]);

  const handleRemoveCustom = React.useCallback((id: string) => {
    void endpoints.remove(id).then(() => catalog.refresh());
    if (editingEndpoint?.id === id) {
      setCustomDialogOpen(false);
      setEditingEndpoint(null);
    }
  }, [catalog, editingEndpoint, endpoints]);

  return (
    <SettingsPageLayout
      title={t('settings.page.providers.title')}
      namedBySidebar
      className="pialo-page-body"
    >
      <SettingsTabs
        items={tabs}
        value={storedTab}
        onChange={setTab}
        className={storedTab === 'providers' ? 'mb-4' : 'mb-6'}
        end={storedTab === 'providers' ? (
          <>
            <CapabilityRefreshButton
              label={t('settings.capability.actions.refresh')}
              loading={auth.loading || endpoints.loading || catalog.loading}
              onClick={() => {
                void auth.refresh();
                void endpoints.refresh();
                void catalog.refresh();
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-settings-item="providers.custom"
              onClick={handleAddCustom}
            >
              <Icon name="add" className="size-3.5" />
              {t('settings.providers.page.custom.addButton')}
            </Button>
          </>
        ) : undefined}
      />

      {storedTab === 'providers' ? (
        <ProvidersListTab
          auth={auth}
          endpoints={endpoints}
          catalog={catalog}
          selectedProviderId={selectedProviderId}
          onStartLogin={handleStartLogin}
          onDismissLogin={handleDismissLogin}
          onAddCustom={handleAddCustom}
          onEditCustom={handleEditCustom}
          onRemoveCustom={handleRemoveCustom}
        />
      ) : null}

      {storedTab === 'host' ? (
        <ProviderHostTab host={host} />
      ) : null}

      <CustomEndpointDialog
        open={customDialogOpen}
        editing={editingEndpoint}
        probing={endpoints.probing}
        probe={endpoints.probe}
        error={endpoints.error}
        onOpenChange={(nextOpen) => {
          setCustomDialogOpen(nextOpen);
          if (!nextOpen) {
            setEditingEndpoint(null);
            endpoints.clearProbe();
          }
        }}
        onSave={handleSaveCustom}
        onProbe={endpoints.probeEndpoint}
        onClearProbe={endpoints.clearProbe}
      />
    </SettingsPageLayout>
  );
};
