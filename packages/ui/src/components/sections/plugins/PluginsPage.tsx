import React from 'react';
import type { PackagesCatalogResult, WirePackageEntry } from '@pialo/contracts';
import { SUBAGENTS_PLUGIN_ID, SUBSESSIONS_PLUGIN_ID, TOOL_SEARCH_PLUGIN_ID } from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  CapabilityEmptyState,
  CapabilityToolbar,
  ProjectTrustNotice,
  type CapabilityFilterOption,
} from '@/components/sections/shared/CapabilityWorkbench';
import { openProjectTrustSettings } from '@/components/sections/shared/capabilityTrustNavigation';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { SettingsSection, SettingsStackedField } from '@/components/sections/shared/SettingsSection';
import { usePluginsSettings } from '@/hooks/usePluginsSettings';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { BuiltinPluginsSection } from './BuiltinPluginsSection';
import { InstalledPluginsSection } from './InstalledPluginsSection';
import { BUILTIN_PLUGINS, matchingBuiltinPlugins } from './builtinPlugins';
import { groupInstalledPlugins, installedPluginsMatch, type InstalledItem, type InstalledScope } from './installedPlugins';

type ScopeFilter = 'all' | 'builtin' | 'user';

interface PluginsWorkbenchProps {
  directory: string | null;
  scope: InstalledScope;
}

export const PluginsWorkbench: React.FC<PluginsWorkbenchProps> = ({ directory, scope }) => {
  const { t } = useI18n();
  const targetDirectory = scope === 'project' ? directory : null;
  const controller = usePluginsSettings(targetDirectory);
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const [scopeFilter, setScopeFilter] = React.useState<ScopeFilter>('all');
  const [search, setSearch] = React.useState('');
  const [installOpen, setInstallOpen] = React.useState(false);
  const [installSource, setInstallSource] = React.useState('');
  const [installing, setInstalling] = React.useState(false);
  const [installError, setInstallError] = React.useState<string | null>(null);

  const catalog: PackagesCatalogResult | null = controller.catalog;
  const packages = catalog?.packages ?? [];
  const extensions = catalog?.extensions ?? [];
  const failures = (catalog?.installFailures ?? []).filter((failure) => failure.scope === scope);
  const extensionErrors = extensions.filter((extension) => (
    Boolean(extension.error) && (extension.scope ?? 'user') === scope
  ));
  const attention = failures.length > 0 || extensionErrors.length > 0;
  const installed = groupInstalledPlugins(packages, extensions).filter((item) => item.scope === scope);
  const counts = {
    all: BUILTIN_PLUGINS.length + installed.length,
    builtin: BUILTIN_PLUGINS.length,
    user: installed.length,
  };
  const filterOptions: CapabilityFilterOption<ScopeFilter>[] = scope === 'user'
    ? [
        { value: 'all', label: t('settings.capability.filter.all'), count: counts.all },
        { value: 'builtin', label: t('settings.capability.filter.builtin'), count: counts.builtin },
        { value: 'user', label: t('settings.capability.filter.user'), count: counts.user },
      ]
    : [];
  const query = search.trim();
  const builtinMatches = scope === 'user' && matchingBuiltinPlugins(query, t).length > 0;
  const installedMatches = installed.filter((item) => installedPluginsMatch(query, item));
  const showBuiltin = scope === 'user' && (scopeFilter === 'all' || scopeFilter === 'builtin') && builtinMatches;
  const showInstalled = scope === 'project' || (scopeFilter !== 'builtin' && (query === '' || installedMatches.length > 0));
  const searchMiss = !showBuiltin && !showInstalled;
  const busy = controller.busyKey !== null;
  const showTrustNotice = scope === 'project'
    && targetDirectory !== null
    && controller.trust !== null
    && controller.trust.piResourceTrust !== 'granted';
  const catalogDriven = {
    subagents: extensions.find((entry) => entry.id === SUBAGENTS_PLUGIN_ID) ?? null,
    subsessions: extensions.find((entry) => entry.id === SUBSESSIONS_PLUGIN_ID) ?? null,
    toolSearch: extensions.find((entry) => entry.id === TOOL_SEARCH_PLUGIN_ID) ?? null,
  };
  const scopedUpdates = (controller.updates?.updates ?? []).filter((update) => update.scope === scope);
  const canInstall = scope === 'user' || targetDirectory !== null;

  const openInstall = () => {
    setInstallSource('');
    setInstallError(null);
    setInstallOpen(true);
  };

  const install = async (): Promise<void> => {
    const source = installSource.trim();
    if (!source || installing || !canInstall) return;
    setInstalling(true);
    setInstallError(null);
    const failure = await controller.install(scope, source);
    setInstalling(false);
    if (failure === null) setInstallOpen(false);
    else setInstallError(failure || t('settings.plugins.workbench.installFailed', { source }));
  };

  const remove = async (entry: WirePackageEntry): Promise<void> => {
    const confirmed = await confirm({
      title: t('settings.plugins.workbench.removeTitle', { source: entry.source }),
      message: t('settings.plugins.workbench.removeMessage'),
      action: t('settings.plugins.workbench.remove'),
      destructive: true,
    });
    if (!confirmed) return;
    await controller.remove(entry.scope, entry.source);
  };

  const installedEmptyState = (): React.ReactNode => {
    if (query !== '') {
      return <CapabilityEmptyState icon="plug-2" title={t('settings.plugins.workbench.noMatches', { query })} />;
    }
    if (scope === 'project') {
      return <CapabilityEmptyState icon="plug-2" title={t('settings.plugins.workbench.emptyScopeProject')} />;
    }
    return (
      <CapabilityEmptyState
        icon="plug-2"
        title={t(scopeFilter === 'user' ? 'settings.plugins.workbench.emptyScopeUser' : 'settings.plugins.workbench.emptyInstalled')}
      />
    );
  };

  const renderInstalled = (items: InstalledItem[]) => (
    <InstalledPluginsSection
      items={items}
      emptyState={installedEmptyState()}
      busy={busy}
      settingsItem={scope === 'user' ? 'plugins.packages' : undefined}
      onSetPackageEnabled={async (source, enabled) => { await controller.setPackageEnabled(source, enabled); }}
      onUpdate={async (itemScope, source) => { await controller.update(itemScope, source); }}
      onRemove={remove}
      onSetResourceEnabled={async (id, enabled, itemScope: InstalledScope) => { await controller.setResourceEnabled(id, enabled, itemScope); }}
    />
  );

  return (
    <>
      <CapabilityToolbar
        filterValue={scopeFilter}
        filterOptions={filterOptions}
        onFilterChange={setScopeFilter}
        filterAriaLabel={t('settings.capability.filterAria')}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder={t('settings.plugins.workbench.searchPlaceholder')}
        searchAriaLabel={t('settings.plugins.workbench.searchPlaceholder')}
        showProjectSelector={false}
        actions={(
          <>
            <Button
              size="sm"
              variant="outline"
              className="w-7 px-0 text-muted-foreground hover:text-foreground"
              disabled={controller.loading}
              aria-label={t('settings.capability.actions.refresh')}
              title={t('settings.capability.actions.refresh')}
              onClick={() => void controller.refresh()}
            >
              <Icon name="refresh" className={cn('size-3.5', controller.loading && 'animate-spin')} />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              data-settings-item={scope === 'user' ? 'plugins.updates' : undefined}
              disabled={controller.checkingUpdates}
              onClick={() => void controller.checkUpdates()}
            >
              {controller.checkingUpdates
                ? t('settings.plugins.workbench.updates.checking')
                : t('settings.plugins.workbench.updates.check')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              data-settings-item={scope === 'user' ? 'plugins.install' : undefined}
              disabled={!canInstall}
              onClick={openInstall}
            >
              <Icon name="add" className="size-3.5" />
              {t('settings.plugins.workbench.install')}
            </Button>
          </>
        )}
      />

      {showTrustNotice && targetDirectory ? (
        <div className="mb-5">
          <ProjectTrustNotice
            directory={targetDirectory}
            title={t('settings.plugins.workbench.trust.title')}
            description={t('settings.plugins.workbench.trust.description')}
            actionLabel={t('settings.capability.trust.action')}
            onManageTrust={() => openProjectTrustSettings(targetDirectory)}
          />
        </div>
      ) : null}

      {controller.error ? (
        <p role="alert" className="mb-5 typography-meta text-[var(--status-error)]">{controller.error}</p>
      ) : null}

      {controller.updates ? (
        <SettingsSection title={t('settings.plugins.workbench.updates.title')}>
          {controller.updates.offline ? (
            <p className="typography-meta text-muted-foreground">{t('settings.plugins.workbench.updates.offline')}</p>
          ) : controller.updates.error ? (
            <p className="typography-meta text-[var(--status-error)]">
              {t('settings.plugins.workbench.updates.failed', { error: controller.updates.error })}
            </p>
          ) : scopedUpdates.length === 0 ? (
            <p className="typography-meta text-muted-foreground">{t('settings.plugins.workbench.updates.empty')}</p>
          ) : (
            <div className="space-y-2">
              {scopedUpdates.map((update) => (
                <div
                  key={`${update.scope}:${update.source}`}
                  className="tr-tile flex flex-wrap items-center justify-between gap-2 rounded-lg px-3.5 py-3"
                >
                  <span dir="ltr" className="typography-code break-all text-foreground">{update.displayName}</span>
                  <Button size="sm" variant="outline" onClick={() => void controller.update(update.scope, update.source)}>
                    {t('settings.plugins.workbench.updates.update')}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </SettingsSection>
      ) : null}

      {attention ? (
        <SettingsSection title={t('settings.plugins.workbench.attention')}>
          <div className="space-y-2">
            {failures.map((failure) => (
              <div key={`${failure.scope}:${failure.source}`} className="rounded-lg bg-[var(--status-warning)]/10 px-3.5 py-3">
                <p className="typography-ui-label font-medium text-foreground">
                  {t('settings.plugins.workbench.installFailed', { source: failure.source })}
                </p>
                <p className="typography-meta break-all text-muted-foreground">{failure.message}</p>
              </div>
            ))}
            {extensionErrors.map((extension) => (
              <div key={extension.path} className="rounded-lg bg-[var(--status-error)]/10 px-3.5 py-3">
                <p className="typography-ui-label font-medium text-foreground">
                  {t('settings.plugins.workbench.extensionFailed')}
                </p>
                <p dir="ltr" className="typography-meta break-all text-muted-foreground">{extension.path}</p>
                <p className="typography-meta text-[var(--status-error)]">{extension.error}</p>
              </div>
            ))}
          </div>
        </SettingsSection>
      ) : null}

      {searchMiss ? (
        <SettingsSection title={t('settings.plugins.workbench.group.installed')} settingsItem={scope === 'user' ? 'plugins.packages' : undefined}>
          <CapabilityEmptyState icon="plug-2" title={t('settings.plugins.workbench.noMatches', { query })} />
        </SettingsSection>
      ) : (
        <>
          {showBuiltin ? (
            <BuiltinPluginsSection
              query={query}
              catalogDriven={catalogDriven}
              busyKey={controller.busyKey}
              onSetResourceEnabled={async (id, enabled, resourceScope) => { await controller.setResourceEnabled(id, enabled, resourceScope); }}
            />
          ) : null}
          {showInstalled ? renderInstalled(installedMatches) : null}
        </>
      )}

      <Dialog open={installOpen} onOpenChange={setInstallOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('settings.plugins.workbench.installTitle')}</DialogTitle>
            <DialogDescription>{t('settings.plugins.workbench.installDescription')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <SettingsStackedField label={t('settings.plugins.workbench.source')} controlClassName="max-w-none">
              <Input
                id="plugins-source"
                dir="ltr"
                value={installSource}
                placeholder={t('settings.plugins.workbench.sourcePlaceholder')}
                aria-label={t('settings.plugins.workbench.source')}
                onChange={(event) => setInstallSource(event.target.value)}
              />
            </SettingsStackedField>
            {installError ? <p role="alert" className="typography-meta text-[var(--status-error)]">{installError}</p> : null}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setInstallOpen(false)}>{t('settings.common.actions.cancel')}</Button>
            <Button disabled={installing || busy || !installSource.trim() || !canInstall} onClick={() => void install()}>
              {installing ? t('settings.common.actions.saving') : t('settings.plugins.workbench.installAction')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {confirmDialog}
    </>
  );
};

export const PluginsPage: React.FC = () => {
  const { t } = useI18n();
  return (
    <SettingsPageLayout title={t('settings.page.plugins.title')} namedBySidebar showSaveStatus>
      <PluginsWorkbench directory={null} scope="user" />
    </SettingsPageLayout>
  );
};
