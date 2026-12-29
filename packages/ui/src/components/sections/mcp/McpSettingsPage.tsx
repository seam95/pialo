import React from 'react';
import type { McpScope, McpServerView, McpTestServerResult } from '@pialo/contracts';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import { Switch } from '@/components/ui/switch';
import { useCapabilityDetailReset, useRuntimeKey } from '@/hooks/useCapabilityDetail';
import {
  CapabilityEmptyState,
  CapabilityGroupHeader,
  CapabilityRefreshButton,
  CapabilityToolbar,
  ProjectTrustNotice,
  type CapabilityFilterOption,
} from '@/components/sections/shared/CapabilityWorkbench';
import { matchesCapabilityQuery } from '@/components/sections/shared/capabilityQuery';
import { openGlobalCapabilitySettings, openProjectTrustSettings } from '@/components/sections/shared/capabilityTrustNavigation';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { SettingsSection, SettingsSkeletonBlock } from '@/components/sections/shared/SettingsSection';
import { ProviderLoginDialog } from '@/components/sections/shared/ProviderLoginDialog';
import { McpImportPanel } from './McpImportPanel';
import { McpSwitchRuntimeOnlyCheckbox } from './McpSwitchRuntimeOnlyCheckbox';
import { McpServerDetail, McpCreateDetail } from './McpServerDetail';
import { useMcpPendingSelection } from '@/hooks/useMcpPendingSelection';
import {
  MCP_STATE_DOT_CLASS,
  MCP_STATE_LABEL_KEY,
  MCP_STATE_TEXT_CLASS,
  MCP_TRANSPORT_ICON,
} from './mcpMeta';
import { useMcpSettings } from '@/hooks/useMcpSettings';
import { piClient } from '@/lib/pi/client';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

type ScopeFilter = 'all' | 'user' | 'project';

type McpDetailSelection =
  | { directory: string | null; runtimeKey: string; mode: 'create' }
  | { directory: string | null; runtimeKey: string; mode: 'edit'; scope: McpScope; name: string };

export const McpWorkbench: React.FC<{ directory: string | null }> = ({ directory }) => {
  const { t } = useI18n();
  const actions = useMcpSettings(directory);
  const [scopeFilter, setScopeFilter] = React.useState<ScopeFilter>('all');
  const [search, setSearch] = React.useState('');
  const [selection, setSelection] = React.useState<McpDetailSelection | null>(null);
  const [tests, setTests] = React.useState<Record<string, McpTestServerResult>>({});
  const [testing, setTesting] = React.useState<string | null>(null);
  const [reloading, setReloading] = React.useState(false);
  const runtimeKey = useRuntimeKey();

  const backToList = (): void => { setSelection(null); };
  useCapabilityDetailReset(backToList, `${directory ?? ''}\0${runtimeKey}`);

  useMcpPendingSelection(directory, actions.status, actions.loading, (scope, name) => {
    setSelection({ directory, runtimeKey, mode: 'edit', scope, name });
  });

  const servers = actions.status?.servers ?? [];
  const filtered = servers.filter((server) => (
    (scopeFilter === 'all' || server.scope === scopeFilter)
    && matchesCapabilityQuery(search, server.name, server.source, server.detail, server.target, server.targetLabel, server.transport, server.state)
  ));
  const userServers = filtered.filter((server) => server.scope === 'user');
  const projectServers = filtered.filter((server) => server.scope === 'project');
  const userCount = servers.filter((server) => server.scope === 'user').length;
  const projectCount = servers.length - userCount;
  const filterOptions: CapabilityFilterOption<ScopeFilter>[] = [
    { value: 'all', label: t('settings.capability.filter.all'), count: servers.length },
    { value: 'user', label: t('settings.capability.filter.user'), count: userCount },
    ...(directory !== null
      ? [{ value: 'project' as const, label: t('settings.capability.filter.project'), count: projectCount }]
      : []),
  ];

  const activeSelection = selection !== null
    && selection.directory === directory
    && selection.runtimeKey === runtimeKey
    ? selection
    : null;
  const creating = activeSelection?.mode === 'create';
  const selectedServer = activeSelection?.mode === 'edit'
    ? servers.find((entry) => entry.scope === activeSelection.scope && entry.name === activeSelection.name) ?? null
    : null;

  const remove = async (server: McpServerView): Promise<boolean> => {
    try {
      await actions.removeServer(server.scope, server.name, server.fingerprint);
      return true;
    } catch {
      return false;
    }
  };

  const testServer = async (server: McpServerView): Promise<void> => {
    const key = `${server.scope}:${server.name}`;
    setTesting(key);
    try {
      const result = await piClient.mcpTestServer({
        scope: server.scope,
        directory,
        name: server.name,
        expectedFingerprint: server.effectiveFingerprint ?? server.fingerprint,
      });
      setTests((current) => ({ ...current, [key]: result }));
    } catch (cause) {
      setTests((current) => ({
        ...current,
        [key]: {
          scope: server.scope,
          directory,
          name: server.name,
          fingerprint: server.effectiveFingerprint ?? server.fingerprint,
          ok: false,
          status: 'failed',
          durationMs: 0,
          toolCount: 0,
          tools: [],
          error: cause instanceof Error ? cause.message : String(cause),
        },
      }));
    } finally {
      setTesting(null);
    }
  };

  if (creating) {
    return (
      <McpCreateDetail
        key={`create:${directory ?? 'global'}`}
        directory={directory}
        onBack={backToList}
        onSave={async (input) => {
          await actions.saveServer({
            scope: input.scope,
            name: input.name,
            config: input.config,
            expectedFingerprint: input.expectedFingerprint,
            mode: input.mode,
          });
        }}
      />
    );
  }

  if (selectedServer !== null) {
    const key = `${selectedServer.scope}:${selectedServer.name}`;
    return (
      <>
        <McpServerDetail
          key={key}
          server={selectedServer}
          directory={directory}
          test={tests[key]}
          testing={testing === key}
          error={actions.error}
          login={actions.login}
          onBack={backToList}
          onGetConfig={actions.getConfig}
          onSave={async (input) => {
            await actions.saveServer({
              scope: input.scope,
              name: input.name,
              config: input.config,
              expectedFingerprint: input.expectedFingerprint,
              mode: input.mode,
            });
          }}
          onRemove={remove}
          onTest={testServer}
          onReadLog={actions.readLog}
          onSetEnabled={actions.setEnabled}
          onSignIn={actions.signIn}
          onSignOut={actions.signOut}
          onRevoke={actions.revoke}
          onReplyLogin={actions.replyLogin}
          onCancelLogin={actions.cancelLogin}
          onDismissLogin={actions.dismissLogin}
        />
      </>
    );
  }

  const renderServer = (server: McpServerView) => {
    const key = `${server.scope}:${server.name}`;
    const test = tests[key];
    const hostUnknown = directory !== null && server.globalEnabled === undefined;
    const globallyLocked = directory !== null && server.globalEnabled === false;
    const toolCount = server.tools?.length ?? 0;
    const stateLabel = t(MCP_STATE_LABEL_KEY[server.state]);
    const errorLine = test && !test.ok
      ? (test.error ?? test.status)
      : (server.state === 'failed' ? server.detail : undefined);
    const open = () => setSelection({
      directory,
      runtimeKey,
      mode: 'edit',
      scope: server.scope,
      name: server.name,
    });
    return (
      <div
        key={key}
        className="tr-tile tr-tile-hover group flex items-center gap-3 rounded-lg px-3.5 py-2.5"
      >
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)]"
          onClick={open}
        >
          <span className="tr-tile-inset flex size-8 shrink-0 items-center justify-center rounded-md">
            <Icon name={MCP_TRANSPORT_ICON[server.transport]} className="size-4 text-muted-foreground" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span className="min-w-0 truncate typography-ui-label font-medium text-foreground">
                {server.name}
              </span>
              <span
                aria-hidden
                className={cn('size-1.5 shrink-0 rounded-full', MCP_STATE_DOT_CLASS[server.state])}
              />
              <span className={cn('typography-micro', MCP_STATE_TEXT_CLASS[server.state])}>{stateLabel}</span>
              {toolCount > 0 ? (
                <span className="typography-micro text-muted-foreground">
                  {`· ${t('settings.mcp.workbench.toolsCount', { count: toolCount })}`}
                </span>
              ) : null}
              {globallyLocked ? (
                <span className="typography-micro text-[var(--status-warning)]">
                  {t('settings.capability.globalDisabled')}
                </span>
              ) : null}
              {server.temporary ? (
                <span className="typography-micro text-muted-foreground">
                  {t('settings.mcp.workbench.temporaryBadge')}
                </span>
              ) : null}
              {hostUnknown ? (
                <span className="typography-micro text-[var(--status-warning)]">
                  {t('settings.mcp.workbench.hostTooOld')}
                </span>
              ) : null}
            </span>
            <code
              dir="ltr"
              title={server.targetLabel}
              className="mt-0.5 block truncate font-mono typography-micro text-muted-foreground"
            >
              {server.targetLabel}
            </code>
            {errorLine ? (
              <span
                dir="ltr"
                title={errorLine}
                className="mt-0.5 block truncate font-mono typography-micro text-[var(--status-error)]"
              >
                {errorLine}
              </span>
            ) : server.state === 'needs-auth' ? (
              <span className="mt-0.5 block typography-micro text-[var(--status-warning)]">
                {t('settings.mcp.workbench.needsAuthHint')}
              </span>
            ) : null}
          </span>
          <span className="flex shrink-0 items-center text-muted-foreground group-hover:text-foreground">
            <Icon name="arrow-right-s" className="size-3.5" />
          </span>
        </button>
        <div className="flex shrink-0 items-center gap-1.5">
          {globallyLocked ? (
            <Button
              size="xs"
              variant="ghost"
              className="text-muted-foreground hover:text-foreground"
              onClick={() => openGlobalCapabilitySettings('mcp')}
            >
              {t('settings.capability.globalSettings')}
            </Button>
          ) : null}
          {server.state === 'needs-auth' ? (
            <Button size="sm" variant="outline" onClick={() => void actions.signIn(server.name)}>
              {t('settings.mcp.workbench.actions.signIn')}
            </Button>
          ) : null}
          <Switch
            size="sm"
            checked={server.enabled}
            disabled={globallyLocked || hostUnknown}
            aria-label={t('settings.mcp.workbench.enableAria', { name: server.name })}
            onCheckedChange={(checked: boolean) => void actions.setEnabled(server.name, checked)}
          />
        </div>
      </div>
    );
  };

  return (
    <>
      <CapabilityToolbar
        showProjectSelector={false}
        filterValue={scopeFilter}
        filterOptions={filterOptions}
        onFilterChange={setScopeFilter}
        filterAriaLabel={t('settings.mcp.workbench.filterAria')}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder={t('settings.mcp.workbench.searchPlaceholder')}
        searchAriaLabel={t('settings.mcp.workbench.searchPlaceholder')}
        actions={(
          <>
            {directory ? (
              <CapabilityRefreshButton
                label={t('settings.mcp.workbench.reloadSessions')}
                loading={reloading}
                settingsItem="mcp.reload"
                onClick={() => {
                  if (reloading) return;
                  setReloading(true);
                  void actions.reload().finally(() => { setReloading(false); });
                }}
              />
            ) : null}
            <McpImportPanel directory={directory} onImported={() => void actions.refresh()} />
            <div data-settings-item="mcp.presets" className="inline-flex">
              <Button size="sm" data-settings-item="mcp.create" onClick={() => setSelection({ directory, runtimeKey, mode: 'create' })}>
                <Icon name="add" className="size-3.5" />
                {t('settings.mcp.workbench.addServer')}
              </Button>
            </div>
          </>
        )}
      />

      {actions.login ? (
        <div className="mb-5">
          <ProviderLoginDialog
            login={actions.login}
            onReply={actions.replyLogin}
            onCancel={actions.cancelLogin}
            onDismiss={actions.dismissLogin}
          />
        </div>
      ) : null}

      {directory && actions.status?.projectTrusted === false ? (
        <div className="mb-5">
          <ProjectTrustNotice
            directory={directory}
            title={t('settings.capability.trust.title')}
            description={t('settings.capability.trust.description')}
            actionLabel={t('settings.capability.trust.action')}
            onManageTrust={() => openProjectTrustSettings(directory)}
          />
        </div>
      ) : null}

      {actions.status?.configErrors && actions.status.configErrors.length > 0 ? (
        <div className="mb-5 space-y-1 rounded-lg bg-[var(--status-warning)]/10 px-3.5 py-3">
          <p className="typography-ui-label font-medium text-foreground">{t('settings.mcp.workbench.configErrors')}</p>
          {actions.status.configErrors.map((error) => (
            <p key={`${error.scope}:${error.path}`} dir="ltr" className="typography-meta break-all text-muted-foreground">
              {error.path}: {error.message}
            </p>
          ))}
        </div>
      ) : null}

      {actions.error ? (
        <p role="alert" className="mb-5 typography-meta text-[var(--status-error)]">{actions.error}</p>
      ) : null}

      <SettingsSection settingsItem="mcp.servers">
        <div className="mb-3">
          <McpSwitchRuntimeOnlyCheckbox />
        </div>
        {actions.loading && !actions.status ? (
          <div className="space-y-2" aria-busy="true">
            {[0, 1].map((index) => (
              <div key={index} className="tr-tile flex items-center justify-between gap-3 rounded-lg px-3.5 py-2.5">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <SettingsSkeletonBlock className="size-8 shrink-0" />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <SettingsSkeletonBlock className="h-3.5 w-36" />
                    <SettingsSkeletonBlock className="h-3 w-56 max-w-full" />
                  </div>
                </div>
                <SettingsSkeletonBlock className="h-5 w-9 shrink-0 rounded-full" />
              </div>
            ))}
          </div>
        ) : servers.length === 0 ? (
          <CapabilityEmptyState icon="server" title={t('settings.mcp.workbench.empty')} />
        ) : filtered.length === 0 ? (
          <CapabilityEmptyState
            icon="server"
            title={t('settings.mcp.workbench.noMatches', { query: search.trim() })}
          />
        ) : (
          <div className="space-y-6">
            {userServers.length > 0 ? (
              <div className="space-y-2.5">
                <CapabilityGroupHeader
                  label={t('settings.mcp.workbench.group.user')}
                  path="~/.pi/agent/mcp.json"
                  count={userServers.length}
                />
                <div className="space-y-2">{userServers.map(renderServer)}</div>
              </div>
            ) : null}
            {projectServers.length > 0 ? (
              <div className="space-y-2.5">
                <CapabilityGroupHeader
                  label={t('settings.mcp.workbench.group.project')}
                  path={directory ? `${directory}/.agents/mcp.json` : undefined}
                  count={projectServers.length}
                />
                <div className="space-y-2">{projectServers.map(renderServer)}</div>
              </div>
            ) : null}
          </div>
        )}
      </SettingsSection>
    </>
  );
};

export const McpSettingsPage: React.FC = () => {
  const { t } = useI18n();
  return (
    <SettingsPageLayout title={t('settings.page.mcp.title')} namedBySidebar showSaveStatus={false}>
      <McpWorkbench directory={null} />
    </SettingsPageLayout>
  );
};
