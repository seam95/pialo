import React from 'react';
import type { McpScope, McpServerView, WireJson } from '@pialo/contracts';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { SettingsChipGroup, SettingsStackedField } from '@/components/sections/shared/SettingsSection';
import { useMountedRef, useNotifyBoolean } from '@/hooks/useCapabilityDetail';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import {
  canonicalMcpConfigJson,
  configOf,
  draftFromConfig,
  isPlainHttpUrl,
  MCP_PRESETS,
  EMPTY_DRAFT,
  hasConfiguredTransport,
  hasServerTransport,
  isValidMcpServerName,
  type ServerDraft,
} from './mcpServerDraft';
import { formatMcpJsonText, mcpJsonTextOf, parseMcpJson, type McpJsonCandidate } from './mcpImportJson';

export interface McpServerSavePayload {
  scope: McpScope;
  name: string;
  config: WireJson;
  expectedFingerprint?: string;
  mode: 'create' | 'update';
}

interface McpServerFormProps {
  mode: 'create' | 'edit';
  server?: McpServerView | null;
  rawConfig?: WireJson | null;
  expectedFingerprint?: string;
  loading?: boolean;
  loadError?: string | null;
  busy?: boolean;
  directory: string | null;
  abortRef?: React.MutableRefObject<boolean>;
  onCancel: () => void;
  onSaved: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onSavingChange?: (saving: boolean) => void;
  onSave: (input: McpServerSavePayload) => Promise<void>;
  footerClassName?: string;
  bodyClassName?: string;
}

interface JsonSaveResult {
  saved: string[];
  failed: Array<{ name: string; reason: string }>;
}

const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

const riskLabelKey = (risk: McpJsonCandidate['risk'][number]): 'settings.mcp.import.risk.credentials' | 'settings.mcp.import.risk.valueCommands' | 'settings.mcp.import.risk.plainHttp' => {
  if (risk === 'value-commands') return 'settings.mcp.import.risk.valueCommands';
  if (risk === 'plain-http') return 'settings.mcp.import.risk.plainHttp';
  return 'settings.mcp.import.risk.credentials';
};

const initialDraftOf = (
  mode: 'create' | 'edit',
  server: McpServerView | null | undefined,
  rawConfig: WireJson | null | undefined,
  directory: string | null,
): ServerDraft => {
  if (mode === 'edit' && server) {
    return rawConfig
      ? draftFromConfig(server.scope, server.name, rawConfig)
      : { ...EMPTY_DRAFT, scope: server.scope, name: server.name, transport: server.transport === 'http' ? 'http' : 'stdio' };
  }
  return { ...EMPTY_DRAFT, scope: directory ? 'project' : 'user' };
};

const EMPTY_CANDIDATES: McpJsonCandidate[] = [];

const sameDraft = (left: ServerDraft, right: ServerDraft): boolean => (
  left.scope === right.scope
  && left.name === right.name
  && left.transport === right.transport
  && left.command === right.command
  && left.args === right.args
  && left.url === right.url
  && left.headers === right.headers
  && left.env === right.env
);

export const McpServerForm: React.FC<McpServerFormProps> = ({
  mode,
  server,
  rawConfig,
  expectedFingerprint,
  loading = false,
  loadError = null,
  busy = false,
  directory,
  abortRef: externalAbortRef,
  onCancel,
  onSaved,
  onDirtyChange,
  onSavingChange,
  onSave,
  footerClassName,
  bodyClassName,
}) => {
  const { t } = useI18n();
  const initialDraft = React.useMemo(
    () => initialDraftOf(mode, server, rawConfig, directory),
    [directory, mode, rawConfig, server],
  );
  const initialConfigJson = React.useMemo(
    () => canonicalMcpConfigJson(configOf(initialDraft, mode === 'edit' && rawConfig ? rawConfig : undefined)),
    [initialDraft, mode, rawConfig],
  );
  const [draft, setDraft] = React.useState<ServerDraft>(initialDraft);
  const [view, setView] = React.useState<'form' | 'json'>('form');
  const [jsonText, setJsonText] = React.useState('');
  const [jsonName, setJsonName] = React.useState('');
  const [jsonBase, setJsonBase] = React.useState<WireJson>(undefined);
  const [jsonResult, setJsonResult] = React.useState<JsonSaveResult | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const localAbortRef = React.useRef(false);
  const abortRef = externalAbortRef ?? localAbortRef;
  const mountedRef = useMountedRef();

  useNotifyBoolean(saving, onSavingChange);

  const parsed = React.useMemo(() => {
    if (!jsonText.trim()) return { candidates: EMPTY_CANDIDATES, error: null };
    try {
      return { candidates: parseMcpJson(jsonText), error: null };
    } catch {
      return { candidates: EMPTY_CANDIDATES, error: t('settings.mcp.import.json.invalid') };
    }
  }, [jsonText, t]);

  const jsonCandidates = React.useMemo(
    () => parsed.candidates.map((candidate) => (
      candidate.needsName ? { ...candidate, name: jsonName.trim() } : candidate
    )),
    [parsed.candidates, jsonName],
  );

  const name = draft.name.trim();
  const nameValid = isValidMcpServerName(name);
  const formBase = jsonBase ?? (mode === 'edit' && rawConfig ? rawConfig : undefined);
  const overrideOnly = mode === 'edit' && draft.scope === 'project' && rawConfig != null && !hasServerTransport(rawConfig);
  const transportValid = overrideOnly || (draft.transport === 'http' ? draft.url.trim().length > 0 : draft.command.trim().length > 0);
  const canSaveForm = !loading && !saving && !busy && nameValid && transportValid;

  const jsonNamesValid = jsonCandidates.length > 0 && jsonCandidates.every((candidate) => isValidMcpServerName(candidate.name));
  const jsonConfigsValid = jsonCandidates.length > 0 && jsonCandidates.every((candidate) => Object.keys(candidate.config).length > 0);
  const jsonTransportsValid = jsonCandidates.length > 0 && jsonCandidates.every((candidate) => (
    hasConfiguredTransport(candidate.config) || (overrideOnly && !hasServerTransport(candidate.config))
  ));
  const jsonEditSingle = mode === 'create' || jsonCandidates.length <= 1;
  const jsonEditNameMatches = mode === 'create' || jsonCandidates.every((candidate) => candidate.needsName || candidate.name === server?.name);
  const canSaveJson = !loading
    && !saving
    && !busy
    && parsed.error === null
    && jsonNamesValid
    && jsonConfigsValid
    && jsonTransportsValid
    && jsonEditSingle
    && jsonEditNameMatches;
  const canSave = view === 'json' ? canSaveJson : canSaveForm;
  const canReturnToForm = view === 'form' || (
    parsed.error === null
    && jsonCandidates.length <= 1
    && jsonEditNameMatches
  );

  const dirty = !loading && !loadError && (
    view === 'form'
      ? !sameDraft(draft, initialDraft) || canonicalMcpConfigJson(configOf(draft, formBase)) !== initialConfigJson
      : mode === 'edit'
        ? parsed.error !== null
          || jsonCandidates.length !== 1
          || !jsonEditNameMatches
          || canonicalMcpConfigJson(jsonCandidates[0]?.config ?? null) !== initialConfigJson
        : jsonText.trim().length > 0 || jsonName.trim().length > 0
  );

  useNotifyBoolean(dirty, onDirtyChange);

  const switchView = (next: 'form' | 'json'): void => {
    if (next === view) return;
    if (next === 'form' && (parsed.error !== null || jsonCandidates.length > 1 || !jsonEditNameMatches)) return;
    if (next === 'json') {
      const config = configOf(draft, formBase);
      const entry = { name: draft.name.trim(), config };
      let nextText = '';
      if (mode === 'edit') {
        nextText = mcpJsonTextOf([{ name: server?.name ?? entry.name, config }], !hasConfiguredTransport(config));
      } else if (entry.name.length > 0 || Object.keys(config).length > 0) {
        nextText = mcpJsonTextOf([entry], entry.name.length > 0);
      }
      setJsonText(nextText);
      setJsonName(draft.name);
      setJsonResult(null);
      setError(null);
      setView('json');
      return;
    }
    const single = parsed.candidates.length === 1 ? parsed.candidates[0] : null;
    if (single) {
      setJsonBase(single.config);
      const nextName = mode === 'edit' && server
        ? server.name
        : (single.needsName ? jsonName.trim() || draft.name : single.name);
      setDraft(draftFromConfig(draft.scope, nextName, single.config));
    }
    setJsonResult(null);
    setError(null);
    setView('form');
  };

  const discardChanges = (): void => {
    setDraft(initialDraft);
    setJsonBase(undefined);
    setJsonResult(null);
    setError(null);
    if (view === 'json' && mode === 'edit') {
      const config = configOf(initialDraft, rawConfig ?? undefined);
      setJsonText(mcpJsonTextOf([{ name: server?.name ?? initialDraft.name, config }], !hasConfiguredTransport(config)));
      setJsonName(initialDraft.name);
    }
  };

  const showFooter = !loading && !loadError;

  const lockedFingerprint = mode === 'edit' ? (expectedFingerprint ?? server?.fingerprint) : undefined;

  const saveForm = async (): Promise<void> => {
    if (!canSaveForm) return;
    setSaving(true);
    setError(null);
    try {
      await onSave({
        scope: draft.scope,
        name,
        config: configOf(draft, formBase),
        expectedFingerprint: lockedFingerprint,
        mode: mode === 'edit' ? 'update' : 'create',
      });
      if (mountedRef.current) onSaved();
    } catch (cause) {
      if (mountedRef.current) setError(messageOf(cause));
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const saveJson = async (): Promise<void> => {
    if (!canSaveJson) return;
    const targets = mode === 'edit'
      ? [{ name: server?.name ?? '', config: jsonCandidates[0]?.config ?? {} }]
      : jsonCandidates.map((candidate) => ({ name: candidate.name, config: candidate.config }));
    abortRef.current = false;
    setSaving(true);
    setError(null);
    setJsonResult(null);
    const saved: string[] = [];
    const failed: Array<{ name: string; reason: string }> = [];
    for (const target of targets) {
      if (abortRef.current) break;
      try {
        await onSave({
          scope: draft.scope,
          name: target.name,
          config: target.config,
          expectedFingerprint: lockedFingerprint,
          mode: mode === 'edit' ? 'update' : 'create',
        });
        saved.push(target.name);
      } catch (cause) {
        failed.push({ name: target.name, reason: messageOf(cause) });
      }
    }
    if (!mountedRef.current) return;
    setSaving(false);
    if (abortRef.current) return;
    if (failed.length === 0) {
      onSaved();
      return;
    }
    const failedNames = new Set(failed.map((entry) => entry.name));
    const remaining = jsonCandidates.filter((candidate) => failedNames.has(candidate.name));
    setJsonText(mcpJsonTextOf(remaining.map((candidate) => ({ name: candidate.name, config: candidate.config })), true));
    setJsonResult({ saved, failed });
  };

  const save = async (): Promise<void> => {
    if (view === 'json') {
      await saveJson();
      return;
    }
    await saveForm();
  };

  const formatJson = (): void => {
    try {
      setJsonText(formatMcpJsonText(jsonText));
    } catch {
      return;
    }
  };

  const updateJsonText = (value: string): void => {
    setJsonText(value);
    setJsonResult(null);
  };

  const needsJsonName = view === 'json' && mode === 'create' && jsonCandidates.length === 1 && jsonCandidates[0]?.needsName === true;
  const jsonNameInvalid = needsJsonName && jsonName.trim().length > 0 && !isValidMcpServerName(jsonName.trim());
  const jsonEditNameMismatch = view === 'json' && mode === 'edit' && jsonCandidates.length === 1 && !jsonEditNameMatches;

  return (
    <>
      {loading ? (
        <p className="typography-meta text-muted-foreground">{t('settings.mcp.workbench.editor.loading')}</p>
      ) : loadError ? (
        <p className="typography-meta text-[var(--status-error)]">{loadError}</p>
      ) : (
        <div className={bodyClassName ?? 'space-y-4'}>
          <div className="flex flex-wrap items-start gap-4">
            <SettingsStackedField
              label={t('settings.mcp.workbench.editor.scope')}
              className="min-w-[12rem]"
              controlClassName="max-w-none"
            >
              {mode === 'edit' ? (
                <p className="typography-ui-label text-foreground">
                  {draft.scope === 'project' ? t('settings.capability.filter.project') : t('settings.capability.filter.user')}
                </p>
              ) : (
                <div id="mcp-scope">
                  <SettingsChipGroup
                    value={draft.scope}
                    options={[
                      { value: 'user', label: t('settings.capability.filter.user'), disabled: directory !== null },
                      { value: 'project', label: t('settings.capability.filter.project'), disabled: !directory },
                    ]}
                    onChange={(scope) => setDraft((current) => ({ ...current, scope }))}
                    aria-label={t('settings.mcp.workbench.editor.scope')}
                  />
                </div>
              )}
            </SettingsStackedField>

            <SettingsStackedField
              label={t('settings.mcp.workbench.editor.mode')}
              className="min-w-[10rem]"
              controlClassName="max-w-none"
            >
              <div id="mcp-editor-mode">
                <SettingsChipGroup
                  value={view}
                  options={[
                    { value: 'form', label: t('settings.mcp.workbench.editor.mode.form'), disabled: !canReturnToForm },
                    { value: 'json', label: 'JSON' },
                  ]}
                  onChange={switchView}
                  aria-label={t('settings.mcp.workbench.editor.mode')}
                />
              </div>
            </SettingsStackedField>
          </div>

          {view === 'form' ? (
            <>
              <SettingsStackedField label={t('settings.mcp.workbench.editor.name')} controlClassName="max-w-none flex-col items-stretch">
                <Input
                  id="mcp-name"
                  value={draft.name}
                  readOnly={mode === 'edit'}
                  placeholder={t('settings.mcp.workbench.editor.namePlaceholder')}
                  aria-label={t('settings.mcp.workbench.editor.name')}
                  aria-invalid={draft.name.length > 0 && !nameValid}
                  onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
                />
                {draft.name.length > 0 && !nameValid ? (
                  <p className="typography-meta text-[var(--status-error)]">{t('settings.mcp.workbench.editor.nameInvalid')}</p>
                ) : null}
              </SettingsStackedField>

              <SettingsStackedField
                label={t('settings.mcp.workbench.editor.transport')}
                description={overrideOnly ? t('settings.mcp.workbench.editor.overrideOnly') : undefined}
                descriptionPlacement="after"
              >
                <div id="mcp-transport">
                  <SettingsChipGroup
                    value={draft.transport}
                    options={[
                      { value: 'stdio', label: 'stdio', disabled: overrideOnly },
                      { value: 'http', label: 'HTTP', disabled: overrideOnly },
                    ]}
                    onChange={(transport) => setDraft((current) => ({ ...current, transport }))}
                    aria-label={t('settings.mcp.workbench.editor.transport')}
                  />
                </div>
              </SettingsStackedField>

              {mode === 'create' ? (
                <div data-settings-item="mcp.presets" className="space-y-2">
                  <p className="typography-meta text-muted-foreground">{t('settings.mcp.workbench.presetsHint')}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {MCP_PRESETS.map((preset) => (
                      <Button
                        key={preset.id}
                        size="sm"
                        variant="outline"
                        onClick={() => setDraft(draftFromConfig(draft.scope, preset.name, preset.config))}
                      >
                        {preset.name}
                      </Button>
                    ))}
                  </div>
                </div>
              ) : null}

              {draft.transport === 'stdio' ? (
                <>
                  <SettingsStackedField label={t('settings.mcp.workbench.editor.command')} controlClassName="max-w-none">
                    <Input id="mcp-command" aria-label={t('settings.mcp.workbench.editor.command')} value={draft.command} onChange={(event) => setDraft((current) => ({ ...current, command: event.target.value }))} />
                  </SettingsStackedField>
                  <SettingsStackedField label={t('settings.mcp.workbench.editor.arguments')} controlClassName="max-w-none">
                    <Input id="mcp-args" aria-label={t('settings.mcp.workbench.editor.arguments')} value={draft.args} onChange={(event) => setDraft((current) => ({ ...current, args: event.target.value }))} />
                  </SettingsStackedField>
                  <SettingsStackedField
                    label={t('settings.mcp.workbench.editor.environment')}
                    controlClassName="max-w-none"
                  >
                    <Textarea
                      id="mcp-env"
                      rows={3}
                      dir="ltr"
                      placeholder={t('settings.mcp.workbench.editor.keyValuePlaceholder')}
                      aria-label={t('settings.mcp.workbench.editor.environment')}
                      value={draft.env}
                      onChange={(event) => setDraft((current) => ({ ...current, env: event.target.value }))}
                      className="w-full font-mono typography-meta bg-transparent"
                    />
                  </SettingsStackedField>
                </>
              ) : (
                <>
                  <SettingsStackedField label={t('settings.mcp.workbench.editor.url')} controlClassName="max-w-none flex-col items-stretch">
                    <Input id="mcp-url" dir="ltr" aria-label={t('settings.mcp.workbench.editor.url')} value={draft.url} onChange={(event) => setDraft((current) => ({ ...current, url: event.target.value }))} />
                    {isPlainHttpUrl(draft.url) ? (
                      <p className="typography-meta text-[var(--status-warning)]">{t('settings.mcp.workbench.editor.plainHttp')}</p>
                    ) : null}
                  </SettingsStackedField>
                  <SettingsStackedField
                    label={t('settings.mcp.workbench.editor.headers')}
                    controlClassName="max-w-none"
                  >
                    <Textarea
                      id="mcp-headers"
                      rows={3}
                      dir="ltr"
                      placeholder={t('settings.mcp.workbench.editor.keyValuePlaceholder')}
                      aria-label={t('settings.mcp.workbench.editor.headers')}
                      value={draft.headers}
                      onChange={(event) => setDraft((current) => ({ ...current, headers: event.target.value }))}
                      className="w-full font-mono typography-meta bg-transparent"
                    />
                  </SettingsStackedField>
                </>
              )}
            </>
          ) : (
            <>
              {mode === 'edit' && server ? (
                <SettingsStackedField
                  label={t('settings.mcp.workbench.editor.name')}
                  controlClassName="max-w-none"
                >
                  <p className="typography-ui-label text-foreground">{server.name}</p>
                </SettingsStackedField>
              ) : null}

              {needsJsonName ? (
                <SettingsStackedField
                  label={t('settings.mcp.workbench.editor.name')}
                  description={t('settings.mcp.workbench.editor.json.nameNeeded')}
                  descriptionPlacement="after"
                  controlClassName="max-w-none flex-col items-stretch"
                >
                  <Input
                    id="mcp-json-name"
                    value={jsonName}
                    placeholder={t('settings.mcp.workbench.editor.namePlaceholder')}
                    aria-label={t('settings.mcp.workbench.editor.name')}
                    aria-invalid={jsonNameInvalid}
                    onChange={(event) => setJsonName(event.target.value)}
                  />
                  {jsonNameInvalid ? (
                    <p className="typography-meta text-[var(--status-error)]">{t('settings.mcp.workbench.editor.nameInvalid')}</p>
                  ) : null}
                </SettingsStackedField>
              ) : null}

              <SettingsStackedField
                label={t('settings.mcp.workbench.editor.json.label')}
                controlClassName="max-w-none flex-col items-stretch"
              >
                <Textarea
                  id="mcp-json"
                  dir="ltr"
                  rows={10}
                  outerClassName="min-h-48"
                  value={jsonText}
                  placeholder={t('settings.mcp.import.json.placeholder')}
                  aria-label={t('settings.mcp.workbench.editor.json.label')}
                  onChange={(event) => updateJsonText(event.target.value)}
                  className="w-full font-mono typography-meta bg-transparent"
                />
                <div className="flex justify-end">
                  <Button size="sm" variant="ghost" disabled={jsonText.trim().length === 0 || saving} onClick={formatJson}>
                    {t('settings.mcp.workbench.editor.json.format')}
                  </Button>
                </div>
              </SettingsStackedField>

              {parsed.error ? <p className="typography-meta text-[var(--status-error)]">{parsed.error}</p> : null}
              {jsonText.trim().length > 0 && parsed.error === null && jsonCandidates.length === 0 ? (
                <p className="typography-meta text-muted-foreground">{t('settings.mcp.import.empty')}</p>
              ) : null}

              {jsonCandidates.length > 0 ? (
                <div className="space-y-2">
                  <p className="typography-meta text-muted-foreground">
                    {t('settings.mcp.workbench.editor.json.detected', { count: jsonCandidates.length })}
                  </p>
                  {jsonCandidates.map((candidate, index) => (
                    <div key={`${candidate.name}:${index}`} className="tr-tile space-y-1 rounded-lg px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="typography-ui-label font-medium text-foreground">
                          {candidate.name || t('settings.mcp.workbench.editor.namePlaceholder')}
                        </span>
                        <span className="typography-micro text-muted-foreground">{candidate.transport}</span>
                        {candidate.disabled ? (
                          <span className="typography-micro text-muted-foreground">{t('settings.mcp.import.disabled')}</span>
                        ) : null}
                      </div>
                      {candidate.target ? (
                        <p dir="ltr" className="typography-micro break-all font-mono text-muted-foreground">{candidate.target}</p>
                      ) : null}
                      {candidate.risk.length > 0 ? (
                        <p className="typography-micro text-[var(--status-warning)]">
                          {candidate.risk.map((risk) => t(riskLabelKey(risk))).join(' · ')}
                        </p>
                      ) : null}
                      {candidate.name.length > 0 && !isValidMcpServerName(candidate.name) ? (
                        <p className="typography-micro text-[var(--status-error)]">{t('settings.mcp.workbench.editor.nameInvalid')}</p>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}

              {jsonCandidates.length > 0 && !jsonTransportsValid ? (
                <p className="typography-meta text-[var(--status-error)]">
                  {t('settings.mcp.workbench.editor.json.transportMissing')}
                </p>
              ) : null}
              {!jsonEditSingle ? (
                <p className="typography-meta text-[var(--status-error)]">{t('settings.mcp.workbench.editor.json.editSingle')}</p>
              ) : null}
              {!canReturnToForm && mode === 'create' ? (
                <p className="typography-meta text-muted-foreground">
                  {t('settings.mcp.workbench.editor.json.batchOnly')}
                </p>
              ) : null}
              {jsonEditNameMismatch && server ? (
                <p className="typography-meta text-[var(--status-error)]">
                  {t('settings.mcp.workbench.editor.json.editNameMismatch', { name: server.name })}
                </p>
              ) : null}

              {jsonResult ? (
                <div className="space-y-1">
                  {jsonResult.saved.length > 0 ? (
                    <p className="typography-meta text-[var(--status-success)]">
                      {t('settings.mcp.workbench.editor.json.saved', { names: jsonResult.saved.join(', ') })}
                    </p>
                  ) : null}
                  {jsonResult.failed.length > 0 ? (
                    <div className="space-y-0.5">
                      <p className="typography-meta font-medium text-[var(--status-error)]">
                        {t('settings.mcp.workbench.editor.json.failed')}
                      </p>
                      {jsonResult.failed.map((entry) => (
                        <p key={entry.name} className="typography-meta text-[var(--status-error)]">
                          {entry.name}: {entry.reason}
                        </p>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          )}

          {error ? <p role="alert" className="typography-meta text-[var(--status-error)]">{error}</p> : null}
        </div>
      )}

      {showFooter ? (
        mode === 'edit' ? (
          <div
            data-mcp-dirty-save-bar={dirty ? 'dirty' : 'clean'}
            className={footerClassName ?? 'mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-edge-muted pt-4'}
          >
            <span
              aria-hidden={!dirty || undefined}
              className={cn('typography-meta text-muted-foreground', !dirty && 'invisible select-none')}
            >
              {t('settings.mcp.workbench.editor.unsavedChanges')}
            </span>
            <div className="flex shrink-0 items-center gap-2">
              <Button size="sm" variant="ghost" disabled={!dirty || saving || busy} onClick={discardChanges}>
                {t('settings.capability.unsaved.discard')}
              </Button>
              <Button size="sm" disabled={!dirty || !canSave} onClick={() => void save()}>
                {saving ? t('settings.mcp.workbench.editor.saving') : t('settings.mcp.workbench.editor.save')}
              </Button>
            </div>
          </div>
        ) : (
          <div className={footerClassName ?? 'mt-6 flex flex-wrap items-center justify-end gap-2'}>
            <Button size="sm" variant="ghost" disabled={saving || busy} onClick={onCancel}>{t('settings.mcp.workbench.editor.cancel')}</Button>
            <Button size="sm" disabled={!canSave} onClick={() => void save()}>
              {saving
                ? t('settings.mcp.workbench.editor.saving')
                : view === 'json' && jsonCandidates.length > 1
                  ? t('settings.mcp.workbench.editor.json.saveMany', { count: jsonCandidates.length })
                  : t('settings.mcp.workbench.editor.save')}
            </Button>
          </div>
        )
      ) : null}
    </>
  );
};
