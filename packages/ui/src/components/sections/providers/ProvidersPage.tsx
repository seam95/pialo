import React from 'react';

import type { CustomEndpoint, CustomEndpointInput, ProviderLoginMethod } from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { SortableTabsStrip, type SortableTabsStripItem } from '@/components/ui/sortable-tabs-strip';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { SettingsNewBadge } from '@/components/sections/shared/SettingsSection';
import { useCustomEndpoints } from '@/hooks/useCustomEndpoints';
import { usePiHostSettings } from '@/hooks/usePiHostSettings';
import { usePiModelsCatalog } from '@/hooks/usePiModelsCatalog';
import { useProviderAuth } from '@/hooks/useProviderAuth';
import { useI18n, type I18nKey } from '@/lib/i18n';
import {
  isKnownProvidersSettingsTab,
  settingsTabAnchors,
  type ProvidersSettingsTab,
} from '@/lib/settings/pageTabs';
import { cn } from '@/lib/utils';
import { useSettingsTabsStore } from '@/stores/settingsTabsStore';
import { CustomEndpointDialog } from './CustomEndpointDialog';
import { ProviderHostTab } from './ProviderHostTab';
import { ProviderModelsTab } from './ProviderModelsTab';
import { ProvidersListTab } from './ProvidersListTab';

const TAB_LABEL_KEYS = {
  providers: 'settings.layout.providers.tab.providers',
  models: 'settings.layout.providers.tab.models',
  host: 'settings.layout.providers.tab.host',
} as const satisfies Record<ProvidersSettingsTab, I18nKey>;

export const ProvidersPage: React.FC = () => {
  const { t } = useI18n();
  const auth = useProviderAuth();
  const endpoints = useCustomEndpoints();
  const catalog = usePiModelsCatalog();
  const host = usePiHostSettings();
  const storedTab = useSettingsTabsStore((state) => state.providers);
  const setTab = useSettingsTabsStore((state) => state.setProvidersTab);

  const [selectedProviderId, setSelectedProviderId] = React.useState<string | null>(null);
  const [customDialogOpen, setCustomDialogOpen] = React.useState(false);
  const [editingEndpoint, setEditingEndpoint] = React.useState<CustomEndpoint | null>(null);

  const tabs = React.useMemo<SortableTabsStripItem[]>(
    () => (Object.keys(TAB_LABEL_KEYS) as ProvidersSettingsTab[]).map((id) => ({
      id,
      label: t(TAB_LABEL_KEYS[id]),
      accessory: <SettingsNewBadge items={settingsTabAnchors('providers', id)} />,
    })),
    [t],
  );

  const providerNames = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const provider of auth.providers) map.set(provider.id, provider.name);
    for (const endpoint of endpoints.endpoints) map.set(endpoint.id, endpoint.name);
    return map;
  }, [auth.providers, endpoints.endpoints]);

  const handleStartLogin = React.useCallback((providerId: string, method: ProviderLoginMethod) => {
    setSelectedProviderId(providerId);
    void auth.start(providerId, method);
  }, [auth]);

  const handleDismissLogin = React.useCallback(() => {
    auth.dismiss();
    setSelectedProviderId(null);
    void auth.refresh();
  }, [auth]);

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
      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-2.5',
          storedTab === 'providers' ? 'mb-4' : 'mb-6',
        )}
      >
        <SortableTabsStrip
          items={tabs}
          activeId={storedTab}
          onSelect={(id) => {
            if (isKnownProvidersSettingsTab(id)) setTab(id);
          }}
          layoutMode="scrollable"
          variant="active-pill"
          intrinsicWidth
          pillSize="form"
          className="h-8 w-fit max-w-[32rem]"
        />
        {storedTab === 'providers' ? (
          <div className="flex items-center gap-1.5" data-settings-item="providers.custom">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-7 px-0 text-muted-foreground hover:text-foreground"
              disabled={auth.loading || endpoints.loading}
              aria-label={t('settings.capability.actions.refresh')}
              title={t('settings.capability.actions.refresh')}
              onClick={() => {
                void auth.refresh();
                void endpoints.refresh();
              }}
            >
              <Icon name="refresh" className={cn('size-3.5', (auth.loading || endpoints.loading) && 'animate-spin')} />
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={handleAddCustom}>
              <Icon name="add" className="size-3.5" />
              {t('settings.providers.page.custom.addButton')}
            </Button>
          </div>
        ) : null}
      </div>

      {storedTab === 'providers' ? (
        <ProvidersListTab
          auth={auth}
          endpoints={endpoints}
          selectedProviderId={selectedProviderId}
          onStartLogin={handleStartLogin}
          onDismissLogin={handleDismissLogin}
          onAddCustom={handleAddCustom}
          onEditCustom={handleEditCustom}
          onRemoveCustom={handleRemoveCustom}
        />
      ) : null}

      {storedTab === 'models' ? (
        <ProviderModelsTab catalog={catalog} providerNames={providerNames} />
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
