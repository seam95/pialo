import React from 'react';
import type { McpServerView, McpTestServerResult, WireJson } from '@pialo/contracts';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useConfirmDialog } from '@/components/ui/confirm-dialog';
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
import { SettingsSection } from '@/components/sections/shared/SettingsSection';
import { ProviderLoginDialog } from '@/components/sections/shared/ProviderLoginDialog';
import { McpImportPanel } from './McpImportPanel';
import type { I18nKey } from '@/lib/i18n/store';
import { useMcpSettings } from '@/hooks/useMcpSettings';
import { piClient } from '@/lib/pi/client';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { McpServerEditorDialog } from './McpServerEditorDialog';
import { serverConfigOf } from './mcpServerDraft';

type ScopeFilter = 'all' | 'user' | 'project';

const STATE_DOT_CLASS = {
  connected: 'bg-[var(--status-success)]',
  connecting: 'bg-muted-foreground',
  idle: 'border border-muted-foreground/60',
  disabled: 'bg-muted-foreground/50',
  failed: 'bg-[var(--status-error)]',
  'needs-auth': 'bg-[var(--status-warning)]',
} satisfies Record<McpServerView['state'], string>;

const STATE_TEXT_CLASS = {
  connected: 'text-muted-foreground',
  connecting: 'text-muted-foreground',
  idle: 'text-muted-foreground',
  disabled: 'text-muted-foreground',
  failed: 'text-[var(--status-error)]',
  'needs-auth': 'text-[var(--status-warning)]',
} satisfies Record<McpServerView['state'], string>;

const TRANSPORT_ICON = {
  stdio: 'terminal',
  http: 'link',
  override: 'server',
} satisfies Record<McpServerView['transport'], IconName>;

const STATE_LABEL_KEY = {
  connected: 'settings.mcp.workbench.state.connected',
  connecting: 'settings.mcp.workbench.state.connecting',
  idle: 'settings.mcp.workbench.state.idle',
  disabled: 'settings.mcp.workbench.state.disabled',
  failed: 'settings.mcp.workbench.state.failed',
  'needs-auth': 'settings.mcp.workbench.state.needsAuth',
} satisfies Record<McpServerView['state'], I18nKey>;

interface EditorState {
  mode: 'create' | 'edit';
  server?: McpServerView;
  rawConfig?: WireJson;
  loading: boolean;
  error: string | null;
}

interface LogState {
  name: string;
  lines: string[] | null;
  error: string | null;
}

export const McpWorkbench: React.FC<{ directory: string | null }> = ({ directory }) => {
  const { t } = useI18n();
  const actions = useMcpSettings(directory);
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const [scopeFilter, setScopeFilter] = React.useState<ScopeFilter>('all');
  const [search, setSearch] = React.useState('');
  const [editor, setEditor] = React.useState<EditorState | null>(null);
  const [log, setLog] = React.useState<LogState | null>(null);
  const [tests, setTests] = React.useState<Record<string, McpTestServerResult>>({});
  const [testing, setTesting] = React.useState<string | null>(null);
  const [reloading, setReloading] = React.useState(false);
  const [expandedKey, setExpandedKey] = React.useState<string | null>(null);
  const editorSeq = React.useRef(0);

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

  const openCreate = () => setEditor({ mode: 'create', loading: false, error: null });

  const openEdit = (server: McpServerView) => {
    const seq = ++editorSeq.current;
    setEditor({ mode: 'edit', server, loading: true, error: null });
    void actions.getConfig(server.scope)
      .then((result) => {
        if (seq !== editorSeq.current) return;
        setEditor((current) => current?.mode === 'edit' && current.server === server
          ? { ...current, rawConfig: serverConfigOf(result.raw, server.name), loading: false }
          : current);
      })
      .catch((cause: unknown) => {
        if (seq !== editorSeq.current) return;
        setEditor((current) => current?.mode === 'edit' && current.server === server
          ? { ...current, loading: false, error: cause instanceof Error ? cause.message : String(cause) }
          : current);
      });
  };

  const openLog = async (name: string): Promise<void> => {
    setLog({ name, lines: null, error: null });
    try {
      const result = await actions.readLog(name);
      setLog((current) => current?.name === name ? { name, lines: result.lines, error: null } : current);
    } catch (cause) {
      setLog((current) => current?.name === name
        ? { name, lines: [], error: cause instanceof Error ? cause.message : String(cause) }
        : current);
    }
  };

  const remove = async (server: McpServerView): Promise<void> => {
    const confirmed = await confirm({
      title: t('settings.mcp.workbench.delete.title', { name: server.name }),
      message: t('settings.mcp.workbench.delete.message'),
      action: t('settings.mcp.workbench.actions.delete'),
      destructive: true,
    });
    if (!confirmed) return;
    try {
      await actions.removeServer(server.scope, server.name, server.fingerprint);
    } catch {
      return;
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

  const renderServer = (server: McpServerView) => {
    const key = `${server.scope}:${server.name}`;
    const test = tests[key];
    const hostUnknown = directory !== null && server.globalEnabled === undefined;
    const globallyLocked = directory !== null && server.globalEnabled === false;
    const expanded = expandedKey === key;
    const approvedTools = server.grantedTools?.length ?? 0;
    const toolCount = server.tools?.length ?? 0;
    const stateLabel = t(STATE_LABEL_KEY[server.state]);
    const errorLine = test && !test.ok
      ? (test.error ?? test.status)
      : (server.state === 'failed' ? server.detail : undefined);
    return (
      <div key={key} className="tr-tile rounded-lg">
        <div className="flex items-center gap-2 py-2 ps-3.5 pe-2.5">
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpandedKey(expanded ? null : key)}
            className="flex min-w-0 flex-1 items-center gap-3 text-start"
          >
            <span className="tr-tile-inset flex size-8 shrink-0 items-center justify-center rounded-md">
              <Icon name={TRANSPORT_ICON[server.transport]} className="size-4 text-muted-foreground" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <span className="min-w-0 truncate typography-ui-label font-medium text-foreground">
                  {server.name}
                </span>
                <span
                  aria-hidden
                  className={cn('size-1.5 shrink-0 rounded-full', STATE_DOT_CLASS[server.state])}
                />
                <span className={cn('typography-micro', STATE_TEXT_CLASS[server.state])}>{stateLabel}</span>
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
              ) : null}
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
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  size="sm"
                  variant="ghost"
                  className="w-7 px-0"
                  aria-label={t('settings.mcp.workbench.actions.more', { name: server.name })}
                >
                  <Icon name="more" className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => openEdit(server)}>
                  {t('settings.mcp.workbench.actions.edit')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void openLog(server.name)}>
                  {t('settings.mcp.workbench.actions.viewLog')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {directory ? (
                  <DropdownMenuItem onSelect={() => void actions.revoke(server.name)}>
                    {t('settings.mcp.workbench.actions.revoke')}
                  </DropdownMenuItem>
                ) : null}
                {directory ? (
                  <DropdownMenuItem onSelect={() => void actions.signOut(server.name)}>
                    {t('settings.mcp.workbench.actions.signOut')}
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem variant="destructive" onSelect={() => void remove(server)}>
                  {t('settings.mcp.workbench.actions.delete')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Switch
              size="sm"
              checked={server.enabled}
              disabled={globallyLocked || hostUnknown}
              aria-label={t('settings.mcp.workbench.enableAria', { name: server.name })}
              onCheckedChange={(checked: boolean) => void actions.setEnabled(server.name, checked)}
            />
          </div>
        </div>
        {expanded ? (
          <div className="border-t border-edge-muted px-3.5 py-3">
            <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
              <div className="min-w-0 space-y-0.5 typography-micro">
                <p className="flex gap-2">
                  <span className="w-16 shrink-0 text-muted-foreground">
                    {t('settings.mcp.workbench.detail.transport')}
                  </span>
                  <span className="min-w-0 text-foreground">
                    {server.transport}
                    {server.exposure ? ` · ${server.exposure}` : ''}
                  </span>
                </p>
                <p className="flex gap-2">
                  <span className="w-16 shrink-0 text-muted-foreground">
                    {t('settings.mcp.workbench.detail.source')}
                  </span>
                  <code dir="ltr" className="min-w-0 break-all font-mono text-foreground">{server.source}</code>
                </p>
                {approvedTools > 0 ? (
                  <p dir="ltr" className="text-muted-foreground">
                    {t('settings.mcp.workbench.grantedTools', { tools: server.grantedTools?.join(', ') ?? '' })}
                  </p>
                ) : null}
                {server.detail && server.detail !== errorLine ? <p className="text-muted-foreground">{server.detail}</p> : null}
                {server.hasValueCommands ? (
                  <p className="text-[var(--status-warning)]">{t('settings.mcp.workbench.valueCommands')}</p>
                ) : null}
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={testing === key}
                onClick={() => void testServer(server)}
              >
                {testing === key ? t('settings.mcp.workbench.test.running') : t('settings.mcp.workbench.actions.test')}
              </Button>
            </div>
            {test ? (
              <div className="mt-2 space-y-1 border-t border-edge-muted pt-2">
                <p className={cn(
                  'typography-micro',
                  test.ok ? 'text-[var(--status-success)]' : 'text-[var(--status-error)]',
                )}>
                  {test.ok
                    ? (test.toolCount > 0
                      ? t('settings.mcp.workbench.test.ok', { count: test.toolCount })
                      : t('settings.mcp.workbench.test.empty'))
                    : t('settings.mcp.workbench.test.failed', { status: test.status, error: test.error ?? '' })}
                </p>
                {test.tools.length > 0 ? (
                  <details>
                    <summary className="cursor-pointer typography-micro text-muted-foreground">
                      {t('settings.mcp.workbench.test.tools')}
                    </summary>
                    <ul dir="ltr" className="mt-1 space-y-0.5">
                      {test.tools.slice(0, 24).map((tool) => (
                        <li key={tool} className="typography-code text-muted-foreground">{tool}</li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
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
              <Button size="sm" variant="outline" data-settings-item="mcp.create" onClick={openCreate}>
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
        {actions.loading && !actions.status ? (
          <p className="typography-meta text-muted-foreground">{t('settings.capability.state.loading')}</p>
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

      {editor ? (
        <McpServerEditorDialog
          key={`${editor.mode}:${editor.server?.scope ?? 'new'}:${editor.server?.name ?? ''}:${editor.loading ? 'loading' : 'ready'}`}
          open
          mode={editor.mode}
          server={editor.server}
          rawConfig={editor.rawConfig}
          loading={editor.loading}
          loadError={editor.error}
          directory={directory}
          onOpenChange={(open) => {
            if (!open) {
              editorSeq.current += 1;
              setEditor(null);
            }
          }}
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
      ) : null}

      <Dialog open={log !== null} onOpenChange={(open: boolean) => { if (!open) setLog(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('settings.mcp.workbench.log.title', { name: log?.name ?? '' })}</DialogTitle>
            <DialogDescription>{t('settings.mcp.workbench.log.description')}</DialogDescription>
          </DialogHeader>
          {log?.lines === null ? (
            <p className="typography-meta text-muted-foreground">{t('settings.mcp.workbench.log.loading')}</p>
          ) : log?.error ? (
            <p className="typography-meta text-[var(--status-error)]">{log.error}</p>
          ) : (
            <pre dir="ltr" className="max-h-80 overflow-auto rounded-md bg-muted/30 p-2 typography-code text-muted-foreground">
              {log?.lines.join('\n') || t('settings.mcp.workbench.log.empty')}
            </pre>
          )}
        </DialogContent>
      </Dialog>

      {confirmDialog}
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
