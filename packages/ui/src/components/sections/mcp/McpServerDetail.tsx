import React from 'react';
import type {
  McpScope,
  McpScopeConfigResult,
  McpServerLogResult,
  McpServerView,
  McpTestServerResult,
  ProviderLoginState,
  WireJson,
} from '@pialo/contracts';

import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import {
  CapabilityDetailBackButton,
  CapabilityDetailHeader,
} from '@/components/sections/shared/CapabilityDetail';
import { useCapabilityDetailLeave, useKeyedEffect, useMountedRef } from '@/hooks/useCapabilityDetail';
import { openGlobalCapabilitySettings } from '@/components/sections/shared/capabilityTrustNavigation';
import { ProviderLoginDialog } from '@/components/sections/shared/ProviderLoginDialog';
import {
  SETTINGS_HELPER_CLASS,
  SettingsInlineConfirm,
  SettingsSection,
} from '@/components/sections/shared/SettingsSection';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import {
  MCP_STATE_DOT_CLASS,
  MCP_STATE_LABEL_KEY,
  MCP_STATE_TEXT_CLASS,
  MCP_TRANSPORT_ICON,
} from './mcpMeta';
import { McpServerForm, type McpServerSavePayload } from './McpServerForm';
import { serverConfigOf } from './mcpServerDraft';

interface McpServerDetailProps {
  server: McpServerView;
  directory: string | null;
  test: McpTestServerResult | undefined;
  testing: boolean;
  error: string | null;
  login: ProviderLoginState | null;
  onBack: () => void;
  onGetConfig: (scope: McpScope) => Promise<McpScopeConfigResult>;
  onSave: (input: McpServerSavePayload) => Promise<void>;
  onRemove: (server: McpServerView) => Promise<boolean>;
  onTest: (server: McpServerView) => Promise<void>;
  onReadLog: (name: string) => Promise<McpServerLogResult>;
  onSetEnabled: (name: string, enabled: boolean) => Promise<void>;
  onSignIn: (name: string) => Promise<void>;
  onSignOut: (name: string) => Promise<void>;
  onRevoke: (name: string) => Promise<void>;
  onReplyLogin: (value: string) => Promise<void>;
  onCancelLogin: () => Promise<void>;
  onDismissLogin: () => void;
}

interface LogState {
  lines: string[] | null;
  error: string | null;
}

export const McpServerDetail: React.FC<McpServerDetailProps> = ({
  server,
  directory,
  test,
  testing,
  error,
  login,
  onBack,
  onGetConfig,
  onSave,
  onRemove,
  onTest,
  onReadLog,
  onSetEnabled,
  onSignIn,
  onSignOut,
  onRevoke,
  onReplyLogin,
  onCancelLogin,
  onDismissLogin,
}) => {
  const { t } = useI18n();
  const [configState, setConfigState] = React.useState<{
    loading: boolean;
    rawConfig: WireJson;
    fingerprint: string | undefined;
    error: string | null;
  }>({ loading: true, rawConfig: undefined, fingerprint: server.fingerprint, error: null });
  const [formDirty, setFormDirty] = React.useState(false);
  const [formSaving, setFormSaving] = React.useState(false);
  const [log, setLog] = React.useState<LogState | null>(null);
  const [confirmingDelete, setConfirmingDelete] = React.useState(false);
  const [removing, setRemoving] = React.useState(false);
  const restoreDeleteFocusRef = React.useRef(false);
  const focusDeleteOnRestore = React.useCallback((node: HTMLButtonElement | null) => {
    if (node && restoreDeleteFocusRef.current) {
      restoreDeleteFocusRef.current = false;
      node.focus({ preventScroll: true });
    }
  }, []);
  const configSeqRef = React.useRef(0);
  const logSeqRef = React.useRef(0);
  const mountedRef = useMountedRef();
  const formDirtyRef = React.useRef(false);
  formDirtyRef.current = formDirty;
  const formSavingRef = React.useRef(false);
  formSavingRef.current = formSaving;
  const getConfigRef = React.useRef(onGetConfig);
  getConfigRef.current = onGetConfig;

  const { requestLeave, unsavedDialog } = useCapabilityDetailLeave({
    dirty: formDirty,
    onLeave: onBack,
  });

  const loadConfig = React.useCallback((scope: McpScope, name: string, fingerprint: string | undefined) => {
    const seq = configSeqRef.current + 1;
    configSeqRef.current = seq;
    setConfigState({ loading: true, rawConfig: undefined, fingerprint, error: null });
    void getConfigRef.current(scope)
      .then((result) => {
        if (configSeqRef.current !== seq) return;
        setConfigState({
          loading: false,
          rawConfig: serverConfigOf(result.raw, name),
          fingerprint,
          error: null,
        });
      })
      .catch((cause: unknown) => {
        if (configSeqRef.current !== seq) return;
        setConfigState({
          loading: false,
          rawConfig: undefined,
          fingerprint,
          error: cause instanceof Error ? cause.message : String(cause),
        });
      });
  }, []);

  const loadedIdentityRef = React.useRef<string | null>(null);
  useKeyedEffect(`${server.scope}\0${server.name}\0${server.fingerprint ?? ''}`, () => {
    const identity = `${server.scope}:${server.name}`;
    const isInitialOrSwitched = loadedIdentityRef.current !== identity;
    if (!isInitialOrSwitched && (formDirtyRef.current || formSavingRef.current)) {
      return;
    }
    loadedIdentityRef.current = identity;
    loadConfig(server.scope, server.name, server.fingerprint);
    return () => {
      configSeqRef.current += 1;
      logSeqRef.current += 1;
    };
  });

  const loadLog = async (): Promise<void> => {
    const seq = logSeqRef.current + 1;
    logSeqRef.current = seq;
    setLog({ lines: null, error: null });
    try {
      const result = await onReadLog(server.name);
      if (logSeqRef.current !== seq) return;
      setLog({ lines: result.lines, error: null });
    } catch (cause) {
      if (logSeqRef.current !== seq) return;
      setLog({ lines: [], error: cause instanceof Error ? cause.message : String(cause) });
    }
  };

  const handleRemove = async (): Promise<void> => {
    setRemoving(true);
    try {
      const removed = await onRemove(server);
      if (removed && mountedRef.current) onBack();
      else if (mountedRef.current) setConfirmingDelete(false);
    } finally {
      if (mountedRef.current) setRemoving(false);
    }
  };

  const busy = removing || formSaving;
  const logLoading = log !== null && log.lines === null;

  const hostUnknown = directory !== null && server.globalEnabled === undefined;
  const globallyLocked = directory !== null && server.globalEnabled === false;
  const approvedTools = server.grantedTools?.length ?? 0;
  const toolCount = server.tools?.length ?? 0;
  const stateLabel = t(MCP_STATE_LABEL_KEY[server.state]);
  const errorLine = test && !test.ok
    ? (test.error ?? test.status)
    : (server.state === 'failed' ? server.detail : undefined);

  return (
    <div>
      <CapabilityDetailBackButton label={t('settings.page.mcp.title')} disabled={busy} onBack={requestLeave} />
      <CapabilityDetailHeader
        icon={MCP_TRANSPORT_ICON[server.transport]}
        title={server.name}
        titleDir="ltr"
        badges={(
          <>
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
            {hostUnknown ? (
              <span className="typography-micro text-[var(--status-warning)]">
                {t('settings.mcp.workbench.hostTooOld')}
              </span>
            ) : null}
          </>
        )}
        description={(
          <div className="space-y-0.5">
            {server.targetLabel ? (
              <code dir="ltr" className="block break-all font-mono typography-micro text-muted-foreground">
                {server.targetLabel}
              </code>
            ) : null}
            {errorLine ? (
              <span dir="ltr" className="block break-all font-mono typography-micro text-[var(--status-error)]">
                {errorLine}
              </span>
            ) : null}
          </div>
        )}
        actions={(
          <>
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
              <Button size="sm" variant="outline" onClick={() => void onSignIn(server.name)}>
                {t('settings.mcp.workbench.actions.signIn')}
              </Button>
            ) : null}
            <Switch
              size="sm"
              checked={server.enabled}
              disabled={globallyLocked || hostUnknown || busy}
              aria-label={t('settings.mcp.workbench.enableAria', { name: server.name })}
              onCheckedChange={(checked: boolean) => void onSetEnabled(server.name, checked)}
            />
          </>
        )}
      />

      {error ? (
        <p role="alert" className="mt-3 typography-meta break-all text-[var(--status-error)]">{error}</p>
      ) : null}

      {login ? (
        <div className="mt-5">
          <ProviderLoginDialog
            login={login}
            onReply={onReplyLogin}
            onCancel={onCancelLogin}
            onDismiss={onDismissLogin}
          />
        </div>
      ) : null}

      <SettingsSection
        title={t('settings.plugins.detail.source')}
        headerAction={(
          <Button
            size="sm"
            variant="outline"
            disabled={testing}
            onClick={() => void onTest(server)}
          >
            {testing ? t('settings.mcp.workbench.test.running') : t('settings.mcp.workbench.actions.test')}
          </Button>
        )}
      >
        <div className="space-y-1 typography-micro">
          <p className="flex gap-3">
            <span className="w-20 shrink-0 text-muted-foreground">
              {t('settings.mcp.workbench.detail.transport')}
            </span>
            <span className="min-w-0 text-foreground">
              {server.transport}
              {server.exposure ? ` · ${server.exposure}` : ''}
            </span>
          </p>
          <p className="flex gap-3">
            <span className="w-20 shrink-0 text-muted-foreground">
              {t('settings.mcp.workbench.detail.source')}
            </span>
            <code dir="ltr" className="min-w-0 break-all font-mono text-foreground">{server.source}</code>
          </p>
          {approvedTools > 0 ? (
            <p dir="ltr" className="text-muted-foreground">
              {t('settings.mcp.workbench.grantedTools', { tools: server.grantedTools?.join(', ') ?? '' })}
            </p>
          ) : null}
          {server.detail && server.detail !== errorLine ? (
            <p className="text-muted-foreground">{server.detail}</p>
          ) : null}
          {server.hasValueCommands ? (
            <p className="text-[var(--status-warning)]">{t('settings.mcp.workbench.valueCommands')}</p>
          ) : null}
        </div>
        {test ? (
          <div className="mt-3 space-y-1 border-t border-edge-muted pt-3">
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
      </SettingsSection>

      <SettingsSection title={t('settings.mcp.workbench.editor.editTitle')}>
        <McpServerForm
          key={`${server.scope}:${server.name}:${configState.fingerprint ?? ''}:${configState.loading ? 'loading' : 'ready'}`}
          mode="edit"
          server={server}
          rawConfig={configState.rawConfig}
          expectedFingerprint={configState.fingerprint}
          loading={configState.loading}
          loadError={configState.error}
          busy={removing}
          directory={directory}
          onCancel={requestLeave}
          onSaved={onBack}
          onDirtyChange={setFormDirty}
          onSavingChange={setFormSaving}
          onSave={onSave}
        />
      </SettingsSection>

      <SettingsSection
        title={t('settings.mcp.workbench.actions.viewLog')}
        headerAction={(
          <div className="flex flex-wrap items-center gap-1.5">
            {directory ? (
              <>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void onRevoke(server.name)}>
                  {t('settings.mcp.workbench.actions.revoke')}
                </Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void onSignOut(server.name)}>
                  {t('settings.mcp.workbench.actions.signOut')}
                </Button>
              </>
            ) : null}
            <Button size="sm" variant="outline" disabled={logLoading} onClick={() => void loadLog()}>
              {t('settings.mcp.workbench.actions.viewLog')}
            </Button>
          </div>
        )}
      >
        <p className={SETTINGS_HELPER_CLASS}>{t('settings.mcp.workbench.log.description')}</p>
        {log !== null ? (
          <div className="mt-3">
            {log.lines === null ? (
              <p className="typography-meta text-muted-foreground">{t('settings.mcp.workbench.log.loading')}</p>
            ) : log.error ? (
              <p className="typography-meta text-[var(--status-error)]">{log.error}</p>
            ) : (
              <pre dir="ltr" className="max-h-80 overflow-auto rounded-md bg-muted/30 p-2 typography-code text-muted-foreground">
                {log.lines.join('\n') || t('settings.mcp.workbench.log.empty')}
              </pre>
            )}
          </div>
        ) : null}
      </SettingsSection>

      <div className="mt-8 border-t border-edge-muted pt-4">
        {confirmingDelete ? (
          <SettingsInlineConfirm
            message={t('settings.mcp.workbench.delete.title', { name: server.name })}
            cancelLabel={t('settings.mcp.workbench.editor.cancel')}
            confirmLabel={t('settings.mcp.workbench.actions.delete')}
            busy={busy}
            onCancel={() => {
              restoreDeleteFocusRef.current = true;
              setConfirmingDelete(false);
            }}
            onConfirm={() => void handleRemove()}
          />
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className={`${SETTINGS_HELPER_CLASS} max-w-[46ch]`}>{t('settings.mcp.workbench.delete.message')}</p>
            <Button
              ref={focusDeleteOnRestore}
              size="sm"
              variant="destructive"
              disabled={busy}
              onClick={() => setConfirmingDelete(true)}
            >
              {t('settings.mcp.workbench.actions.delete')}
            </Button>
          </div>
        )}
      </div>

      {unsavedDialog}
    </div>
  );
};

interface McpCreateDetailProps {
  directory: string | null;
  onBack: () => void;
  onSave: (input: McpServerSavePayload) => Promise<void>;
}

export const McpCreateDetail: React.FC<McpCreateDetailProps> = ({
  directory,
  onBack,
  onSave,
}) => {
  const { t } = useI18n();
  const [formDirty, setFormDirty] = React.useState(false);
  const [formSaving, setFormSaving] = React.useState(false);
  const { requestLeave, unsavedDialog } = useCapabilityDetailLeave({
    dirty: formDirty,
    onLeave: onBack,
  });

  return (
    <div>
      <CapabilityDetailBackButton label={t('settings.page.mcp.title')} disabled={formSaving} onBack={requestLeave} />
      <CapabilityDetailHeader
        icon="server"
        title={t('settings.mcp.workbench.editor.createTitle')}
        description={<p>{t('settings.mcp.workbench.editor.description')}</p>}
      />
      <div className="mt-6">
        <McpServerForm
          mode="create"
          directory={directory}
          onCancel={requestLeave}
          onSaved={onBack}
          onDirtyChange={setFormDirty}
          onSavingChange={setFormSaving}
          onSave={onSave}
        />
      </div>
      {unsavedDialog}
    </div>
  );
};
