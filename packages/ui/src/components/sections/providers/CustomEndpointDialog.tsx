import React from 'react';

import type {
  CustomEndpoint,
  CustomEndpointInput,
  CustomEndpointModel,
  CustomEndpointProbeResult,
} from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { SettingsCardChip } from '@/components/sections/shared/SettingsCards';
import {
  SettingsChipGroup,
  SettingsStackedField,
  SettingsTwoColumn,
} from '@/components/sections/shared/SettingsSection';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const API_OPTIONS: ReadonlyArray<{ value: CustomEndpoint['api']; labelKey: I18nKey }> = [
  { value: 'openai-completions', labelKey: 'settings.providers.page.custom.field.protocol.openaiChat' },
  { value: 'openai-responses', labelKey: 'settings.providers.page.custom.field.protocol.openaiResponses' },
  { value: 'anthropic-messages', labelKey: 'settings.providers.page.custom.field.protocol.anthropicMessages' },
];

export interface CustomEndpointDialogProps {
  open: boolean;
  editing: CustomEndpoint | null;
  probing: boolean;
  probe: CustomEndpointProbeResult | null;
  error: string | null;
  onOpenChange: (open: boolean) => void;
  onSave: (input: CustomEndpointInput) => Promise<boolean>;
  onProbe: (input: {
    baseUrl: string;
    api: CustomEndpoint['api'];
    apiKey?: string;
    endpointId?: string;
  }) => Promise<CustomEndpointProbeResult>;
  onClearProbe: () => void;
}

function normalizeEditableModels(models: readonly CustomEndpointModel[]): CustomEndpointModel[] {
  return models.map((model) => ({
    id: model.id,
    ...(model.name ? { name: model.name } : {}),
    input: model.input && model.input.length > 0 ? [...model.input] : ['text'],
  }));
}

export const CustomEndpointDialog: React.FC<CustomEndpointDialogProps> = ({
  open,
  editing,
  probing,
  probe,
  error,
  onOpenChange,
  onSave,
  onProbe,
  onClearProbe,
}) => {
  const { t } = useI18n();
  const [name, setName] = React.useState('');
  const [baseUrl, setBaseUrl] = React.useState('');
  const [api, setApi] = React.useState<CustomEndpoint['api']>('openai-completions');
  const [apiKey, setApiKey] = React.useState('');
  const [showApiKey, setShowApiKey] = React.useState(false);
  const [models, setModels] = React.useState<CustomEndpointModel[]>([]);
  const [manualModelId, setManualModelId] = React.useState('');
  const [probeOpen, setProbeOpen] = React.useState(false);
  const [probeFilter, setProbeFilter] = React.useState('');
  const [selectedProbeIds, setSelectedProbeIds] = React.useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = React.useState(false);

  const onClearProbeRef = React.useRef(onClearProbe);
  onClearProbeRef.current = onClearProbe;
  const probeSeqRef = React.useRef(0);
  const modelsRef = React.useRef(models);
  modelsRef.current = models;

  React.useEffect(() => {
    probeSeqRef.current += 1;
    if (!open) return;
    if (editing) {
      setName(editing.name);
      setBaseUrl(editing.baseUrl);
      setApi(editing.api);
      setApiKey('');
      setModels(normalizeEditableModels(editing.models));
    } else {
      setName('');
      setBaseUrl('');
      setApi('openai-completions');
      setApiKey('');
      setModels([]);
    }
    setShowApiKey(false);
    setManualModelId('');
    setProbeOpen(false);
    setProbeFilter('');
    setSelectedProbeIds(new Set());
    onClearProbeRef.current();
  }, [editing, open]);

  const existingIds = React.useMemo(
    () => new Set(models.map((model) => model.id)),
    [models],
  );

  const filteredProbeModels = React.useMemo(() => {
    const raw = probe?.ok ? probe.models : [];
    const query = probeFilter.trim().toLowerCase();
    if (!query) return raw;
    return raw.filter((id) => id.toLowerCase().includes(query));
  }, [probe, probeFilter]);

  const selectableFilteredIds = React.useMemo(
    () => filteredProbeModels.filter((id) => !existingIds.has(id)),
    [existingIds, filteredProbeModels],
  );

  const addManualModel = () => {
    const trimmed = manualModelId.trim();
    if (!trimmed) return;
    if (!existingIds.has(trimmed)) {
      setModels((current) => [...current, { id: trimmed, input: ['text'] }]);
    }
    setManualModelId('');
  };

  const toggleModelVision = (id: string) => {
    setModels((current) =>
      current.map((model) => {
        if (model.id !== id) return model;
        const hasImage = model.input?.includes('image') ?? false;
        return { ...model, input: hasImage ? ['text'] : ['text', 'image'] };
      }),
    );
  };

  const updateModelName = (id: string, nextName: string) => {
    setModels((current) =>
      current.map((model) => {
        if (model.id !== id) return model;
        const trimmed = nextName;
        if (!trimmed) {
          const { name: _removed, ...rest } = model;
          return rest;
        }
        return { ...model, name: trimmed };
      }),
    );
  };

  const removeModel = (id: string) => {
    setModels((current) => current.filter((model) => model.id !== id));
  };

  const handleProbe = async () => {
    const trimmedUrl = baseUrl.trim();
    if (!trimmedUrl) return;
    const seq = ++probeSeqRef.current;
    const result = await onProbe({
      baseUrl: trimmedUrl,
      api,
      ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      ...(editing ? { endpointId: editing.id } : {}),
    });
    if (seq !== probeSeqRef.current) return;
    setProbeOpen(true);
    setProbeFilter('');
    if (result.ok) {
      const currentIds = new Set(modelsRef.current.map((model) => model.id));
      const candidates = result.models.filter((id) => !currentIds.has(id));
      setSelectedProbeIds(new Set(candidates.length <= 5 ? candidates : []));
    } else {
      setSelectedProbeIds(new Set());
    }
  };

  const toggleProbeSelection = (id: string) => {
    if (existingIds.has(id)) return;
    setSelectedProbeIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllFilteredProbe = () => {
    setSelectedProbeIds((current) => {
      const next = new Set(current);
      for (const id of selectableFilteredIds) next.add(id);
      return next;
    });
  };

  const importSelectedProbe = () => {
    if (selectedProbeIds.size === 0) return;
    setModels((current) => {
      const seen = new Set(current.map((model) => model.id));
      const added: CustomEndpointModel[] = [];
      for (const id of selectedProbeIds) {
        if (seen.has(id)) continue;
        added.push({ id, input: ['text'] });
      }
      return [...current, ...added];
    });
    setSelectedProbeIds(new Set());
    setProbeOpen(false);
  };

  const canSave = !saving && name.trim().length > 0 && baseUrl.trim().length > 0;

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      const cleanedModels = models
        .map((model) => {
          const trimmedId = model.id.trim();
          const trimmedName = model.name?.trim();
          const input = model.input && model.input.length > 0 ? model.input : undefined;
          return {
            id: trimmedId,
            ...(trimmedName ? { name: trimmedName } : {}),
            ...(input ? { input } : {}),
          };
        })
        .filter((model) => model.id.length > 0);

      const ok = await onSave({
        name: name.trim(),
        baseUrl: baseUrl.trim(),
        api,
        models: cleanedModels,
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        ...(editing ? { id: editing.id } : {}),
      });
      if (ok) onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {editing
              ? t('settings.providers.page.custom.editTitle')
              : t('settings.providers.page.custom.title')}
          </DialogTitle>
          <DialogDescription>
            {t('settings.providers.page.custom.description')}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <SettingsTwoColumn className="gap-4">
            <SettingsStackedField
              label={t('settings.providers.page.custom.field.name.label')}
              info={t('settings.providers.page.custom.field.name.info')}
              controlClassName="max-w-none"
            >
              <Input
                value={name}
                placeholder={t('settings.providers.page.custom.field.name.placeholder')}
                aria-label={t('settings.providers.page.custom.field.name.label')}
                onChange={(event) => setName(event.target.value)}
              />
            </SettingsStackedField>

            <SettingsStackedField
              label={t('settings.providers.page.custom.field.baseURL.label')}
              info={t('settings.providers.page.custom.field.baseURL.info')}
              controlClassName="max-w-none"
            >
              <Input
                dir="ltr"
                value={baseUrl}
                placeholder={t('settings.providers.page.custom.field.baseURL.placeholder')}
                aria-label={t('settings.providers.page.custom.field.baseURL.label')}
                onChange={(event) => setBaseUrl(event.target.value)}
              />
            </SettingsStackedField>
          </SettingsTwoColumn>

          <SettingsStackedField
            label={t('settings.providers.page.custom.field.protocol.label')}
            info={t('settings.providers.page.custom.field.protocol.info')}
            controlClassName="max-w-none"
          >
            <SettingsChipGroup<CustomEndpoint['api']>
              value={api}
              aria-label={t('settings.providers.page.custom.field.protocol.label')}
              options={API_OPTIONS.map((option) => ({ value: option.value, label: t(option.labelKey) }))}
              onChange={setApi}
            />
          </SettingsStackedField>

          <SettingsStackedField
            label={t('settings.providers.page.custom.field.apiKey.label')}
            info={editing
              ? t('settings.providers.page.custom.field.apiKey.editInfo')
              : t('settings.providers.page.custom.field.apiKey.info')}
            controlClassName="max-w-none"
          >
            <div className="relative">
              <Input
                dir="ltr"
                type={showApiKey ? 'text' : 'password'}
                value={apiKey}
                placeholder={editing
                  ? t('settings.providers.page.custom.field.apiKey.editPlaceholder')
                  : t('settings.providers.page.custom.field.apiKey.placeholder')}
                aria-label={t('settings.providers.page.custom.field.apiKey.label')}
                className="pe-9"
                onChange={(event) => setApiKey(event.target.value)}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="absolute inset-e-1 top-1/2 size-7 -translate-y-1/2"
                aria-label={
                  showApiKey
                    ? t('settings.providers.page.custom.field.apiKey.hide')
                    : t('settings.providers.page.custom.field.apiKey.show')
                }
                aria-pressed={showApiKey}
                onClick={() => setShowApiKey((visible) => !visible)}
              >
                <Icon name={showApiKey ? 'eye-off' : 'eye'} className="size-3.5" />
              </Button>
            </div>
          </SettingsStackedField>

          <div className="space-y-3 border-t border-edge-muted pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="typography-ui-label font-medium text-foreground">
                  {t('settings.providers.page.custom.models.title')}
                </span>
                <SettingsCardChip>
                  {t('settings.providers.page.custom.models.count', { count: models.length })}
                </SettingsCardChip>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={probing || !baseUrl.trim()}
                onClick={() => void handleProbe()}
              >
                <Icon name="refresh" className={cn('size-3.5', probing && 'animate-spin')} />
                {probing
                  ? t('settings.providers.page.custom.discovery.fetching')
                  : t('settings.providers.page.custom.discovery.fetch')}
              </Button>
            </div>

            {probeOpen && probe ? (
              <div className="tr-tile-inset space-y-2.5 rounded-lg p-3">
                {probe.ok ? (
                  probe.models.length === 0 ? (
                    <p className="typography-meta text-muted-foreground">
                      {t('settings.providers.page.custom.discovery.empty')}
                    </p>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="typography-meta text-muted-foreground">
                          {t('settings.providers.page.custom.discovery.foundCount', { count: probe.models.length })}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {probe.models.length > 6 ? (
                            <Input
                              inputSize="compact"
                              value={probeFilter}
                              placeholder={t('settings.providers.page.custom.discovery.filterPlaceholder')}
                              aria-label={t('settings.providers.page.custom.discovery.filterPlaceholder')}
                              className="w-44"
                              onChange={(event) => setProbeFilter(event.target.value)}
                            />
                          ) : null}
                          {selectableFilteredIds.length > 0 ? (
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              onClick={selectAllFilteredProbe}
                            >
                              {t('settings.providers.page.custom.discovery.selectAll')}
                            </Button>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto py-0.5">
                        {filteredProbeModels.map((id) => {
                          const alreadyAdded = existingIds.has(id);
                          const isSelected = !alreadyAdded && selectedProbeIds.has(id);
                          return (
                            <Button
                              key={id}
                              type="button"
                              size="xs"
                              variant="chip"
                              disabled={alreadyAdded}
                              aria-pressed={isSelected}
                              className="font-mono"
                              onClick={() => toggleProbeSelection(id)}
                            >
                              {isSelected ? <Icon name="check" className="size-3" /> : null}
                              <span>{id}</span>
                              {alreadyAdded ? (
                                <span className="text-muted-foreground">
                                  ({t('settings.providers.page.custom.discovery.added')})
                                </span>
                              ) : null}
                            </Button>
                          );
                        })}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <span className="typography-micro text-muted-foreground">
                          {t('settings.providers.page.custom.discovery.manualFallbackHint')}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setProbeOpen(false)}
                          >
                            {t('settings.providers.page.actions.cancel')}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            disabled={selectedProbeIds.size === 0}
                            onClick={importSelectedProbe}
                          >
                            {t('settings.providers.page.custom.discovery.importSelected', {
                              count: selectedProbeIds.size,
                            })}
                          </Button>
                        </div>
                      </div>
                    </>
                  )
                ) : (
                  <div className="space-y-1">
                    <p role="alert" className="typography-meta text-[var(--status-error)]">
                      {probe.error}
                    </p>
                    <p className="typography-micro text-muted-foreground">
                      {t('settings.providers.page.custom.discovery.manualFallbackHint')}
                    </p>
                  </div>
                )}
              </div>
            ) : null}

            <div className="flex items-center gap-2">
              <Input
                dir="ltr"
                value={manualModelId}
                placeholder={t('settings.providers.page.custom.models.manualPlaceholder')}
                aria-label={t('settings.providers.page.custom.models.idLabel')}
                className="flex-1 font-mono"
                onChange={(event) => setManualModelId(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    addManualModel();
                  }
                }}
              />
              <Button
                type="button"
                size="default"
                variant="outline"
                disabled={!manualModelId.trim()}
                onClick={addManualModel}
              >
                <Icon name="add" className="size-3.5" />
                {t('settings.providers.page.custom.models.add')}
              </Button>
            </div>

            {models.length === 0 ? (
              <p className="typography-meta py-2 text-muted-foreground">
                {t('settings.providers.page.custom.models.empty')}
              </p>
            ) : (
              <div className="max-h-56 space-y-1.5 overflow-y-auto pe-0.5">
                {models.map((model) => {
                  const hasImage = model.input?.includes('image') ?? false;
                  return (
                    <div
                      key={model.id}
                      className="tr-tile flex flex-wrap items-center gap-2 rounded-md px-2.5 py-2"
                    >
                      <span
                        dir="ltr"
                        className="min-w-0 flex-1 truncate font-mono typography-meta font-medium text-foreground"
                        title={model.id}
                      >
                        {model.id}
                      </span>
                      <Input
                        inputSize="compact"
                        value={model.name ?? ''}
                        placeholder={t('settings.providers.page.custom.models.namePlaceholder')}
                        aria-label={`${model.id} ${t('settings.providers.page.custom.models.nameLabel')}`}
                        className="w-36"
                        onChange={(event) => updateModelName(model.id, event.target.value)}
                      />
                      <Button
                        type="button"
                        size="xs"
                        variant="chip"
                        aria-pressed={hasImage}
                        aria-label={t('settings.providers.page.custom.models.toggleVisionAria', { model: model.id })}
                        onClick={() => toggleModelVision(model.id)}
                      >
                        <Icon name="image" className="size-3" />
                        {hasImage
                          ? t('settings.providers.page.custom.models.textAndImage')
                          : t('settings.providers.page.custom.models.textOnly')}
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="size-7 text-muted-foreground hover:text-destructive"
                        aria-label={`${t('settings.providers.page.custom.models.remove')} ${model.id}`}
                        onClick={() => removeModel(model.id)}
                      >
                        <Icon name="delete-bin" className="size-3.5" />
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {error ? (
            <p role="alert" className="typography-meta text-[var(--status-error)]">
              {error}
            </p>
          ) : null}
        </div>

        <DialogFooter>
          <Button type="button" size="sm" variant="ghost" onClick={() => onOpenChange(false)}>
            {t('settings.providers.page.actions.cancel')}
          </Button>
          <Button type="button" size="sm" disabled={!canSave} onClick={() => void handleSave()}>
            {saving
              ? t('settings.providers.page.actions.saving')
              : t('settings.providers.page.custom.actions.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
