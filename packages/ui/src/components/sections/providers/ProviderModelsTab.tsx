import React from 'react';

import type { WireModel } from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { Input } from '@/components/ui/input';
import { ProviderLogo } from '@/components/ui/ProviderLogo';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  SettingsCardChip,
  SettingsCardSearch,
} from '@/components/sections/shared/SettingsCards';
import { SettingsSection } from '@/components/sections/shared/SettingsSection';
import { matchesCapabilityQuery } from '@/components/sections/shared/capabilityQuery';
import type { PiModelsCatalog } from '@/hooks/usePiModelsCatalog';
import { useI18n } from '@/lib/i18n';

const ALL_PROVIDERS_VALUE = '__all__';

function formatContextWindow(tokens: number): string {
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000;
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    const thousands = Math.round(tokens / 1_000);
    return `${thousands}K`;
  }
  return String(tokens);
}

interface ModelConfigRowProps {
  model: WireModel;
  contextOverride: number | null;
  fallbackModels: readonly string[];
  onSetContextWindow: (value: number | null) => void;
  onSetFallbacks: (values: string[] | null) => void;
}

const ModelConfigRow: React.FC<ModelConfigRowProps> = ({
  model,
  contextOverride,
  fallbackModels,
  onSetContextWindow,
  onSetFallbacks,
}) => {
  const { t } = useI18n();
  const externalContext = contextOverride === null ? '' : String(contextOverride);
  const externalFallbacks = fallbackModels.join(', ');
  const [contextDraft, setContextDraft] = React.useState(externalContext);
  const [fallbacksDraft, setFallbacksDraft] = React.useState(externalFallbacks);

  React.useEffect(() => {
    setContextDraft(externalContext);
  }, [externalContext]);

  React.useEffect(() => {
    setFallbacksDraft(externalFallbacks);
  }, [externalFallbacks]);

  return (
    <div className="tr-tile-inset flex flex-col gap-3 rounded-md px-3 py-2.5 @2xl:flex-row @2xl:items-center @2xl:justify-between">
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="typography-ui-label font-medium text-foreground">{model.name}</span>
          <SettingsCardChip>
            {formatContextWindow(model.contextWindow)} {t('settings.providers.page.models.tokenBadge.context')}
          </SettingsCardChip>
        </div>
        <p dir="ltr" className="typography-micro truncate font-mono text-muted-foreground">
          {model.provider}/{model.id}
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap items-end gap-2">
        <div className="space-y-1">
          <span className="block typography-micro text-muted-foreground">
            {t('settings.providers.models.contextOverride')}
          </span>
          <Input
            inputSize="compact"
            dir="ltr"
            className="w-28 tabular-nums"
            value={contextDraft}
            placeholder={String(model.contextWindow)}
            aria-label={`${model.name} ${t('settings.providers.models.contextOverride')}`}
            onChange={(event) => setContextDraft(event.target.value)}
            onBlur={() => {
              const trimmed = contextDraft.trim();
              if (!trimmed) {
                setContextDraft('');
                if (contextOverride !== null) onSetContextWindow(null);
                return;
              }
              if (!/^\d+$/.test(trimmed)) {
                setContextDraft(externalContext);
                return;
              }
              const parsed = Number.parseInt(trimmed, 10);
              if (parsed < 1024) {
                setContextDraft(externalContext);
                return;
              }
              setContextDraft(String(parsed));
              if (parsed !== contextOverride) onSetContextWindow(parsed);
            }}
          />
        </div>
        <div className="min-w-0 flex-1 space-y-1 @2xl:flex-none">
          <span className="block typography-micro text-muted-foreground">
            {t('settings.providers.models.fallbacks')}
          </span>
          <Input
            inputSize="compact"
            dir="ltr"
            className="w-full @2xl:w-52"
            value={fallbacksDraft}
            placeholder="provider/model"
            aria-label={`${model.name} ${t('settings.providers.models.fallbacks')}`}
            onChange={(event) => setFallbacksDraft(event.target.value)}
            onBlur={() => {
              const values = fallbacksDraft.split(',').map((entry) => entry.trim()).filter(Boolean);
              const normalized = values.join(', ');
              if (normalized === externalFallbacks) return;
              onSetFallbacks(values.length > 0 ? values : null);
            }}
          />
        </div>
      </div>
    </div>
  );
};

export interface ProviderModelsTabProps {
  catalog: PiModelsCatalog;
  providerNames: ReadonlyMap<string, string>;
}

export const ProviderModelsTab: React.FC<ProviderModelsTabProps> = ({
  catalog,
  providerNames,
}) => {
  const { t } = useI18n();
  const [query, setQuery] = React.useState('');
  const [providerFilter, setProviderFilter] = React.useState<string>(ALL_PROVIDERS_VALUE);
  const [collapsedProviders, setCollapsedProviders] = React.useState<ReadonlySet<string>>(new Set());

  const providerOptions = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const model of catalog.models) {
      counts.set(model.provider, (counts.get(model.provider) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([id, count]) => ({ id, name: providerNames.get(id) ?? id, count }))
      .sort((left, right) => left.name.localeCompare(right.name));
  }, [catalog.models, providerNames]);

  const groupedModels = React.useMemo(() => {
    const groups = new Map<string, WireModel[]>();
    for (const model of catalog.models) {
      if (providerFilter !== ALL_PROVIDERS_VALUE && model.provider !== providerFilter) continue;
      if (!matchesCapabilityQuery(query, model.name, model.provider, model.id, providerNames.get(model.provider))) {
        continue;
      }
      const list = groups.get(model.provider) ?? [];
      list.push(model);
      groups.set(model.provider, list);
    }
    return [...groups.entries()]
      .map(([providerId, models]) => ({
        providerId,
        providerName: providerNames.get(providerId) ?? providerId,
        models,
      }))
      .sort((left, right) => left.providerName.localeCompare(right.providerName));
  }, [catalog.models, providerFilter, providerNames, query]);

  const contextByKey = React.useMemo(() => {
    const map = new Map<string, number | null>();
    for (const entry of catalog.context?.models ?? []) {
      map.set(`${entry.provider}/${entry.id}`, entry.override);
    }
    return map;
  }, [catalog.context]);

  const fallbacksByKey = React.useMemo(() => {
    const map = new Map<string, readonly string[]>();
    for (const entry of catalog.context?.fallbacks ?? []) {
      map.set(`${entry.provider}/${entry.id}`, entry.allowedFallbackModels);
    }
    return map;
  }, [catalog.context]);

  const toggleGroup = (providerId: string) => {
    setCollapsedProviders((current) => {
      const next = new Set(current);
      if (next.has(providerId)) next.delete(providerId);
      else next.add(providerId);
      return next;
    });
  };

  return (
    <SettingsSection
      title={t('settings.providers.page.models.title')}
      settingsItem="providers.models"
      className="pt-0"
      contentClassName="space-y-3"
    >
      {catalog.models.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <SettingsCardSearch
            value={query}
            onChange={setQuery}
            placeholder={t('settings.providers.page.models.filterPlaceholder')}
            className="mb-0 w-56 max-w-full"
            compact
          />
          {providerOptions.length > 1 ? (
            <Select
              value={providerFilter}
              onValueChange={(value) => setProviderFilter(value || ALL_PROVIDERS_VALUE)}
            >
              <SelectTrigger
                className="w-fit min-w-[11rem] max-w-[18rem]"
                aria-label={t('settings.providers.page.models.allProviders')}
              >
                <SelectValue>
                  {(value) => {
                    if (!value || value === ALL_PROVIDERS_VALUE) {
                      return t('settings.providers.page.models.allProviders');
                    }
                    const found = providerOptions.find((entry) => entry.id === value);
                    return found ? `${found.name} (${found.count})` : value;
                  }}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_PROVIDERS_VALUE}>
                  {t('settings.providers.page.models.allProviders')}
                </SelectItem>
                {providerOptions.map((option) => (
                  <SelectItem key={option.id} value={option.id}>
                    {option.name} ({option.count})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
        </div>
      ) : null}

      {catalog.loading && catalog.models.length === 0 ? (
        <p className="typography-meta text-muted-foreground">{t('settings.providers.page.state.loading')}</p>
      ) : catalog.models.length === 0 ? (
        <p className="typography-meta text-muted-foreground">{t('settings.providers.page.models.empty')}</p>
      ) : groupedModels.length === 0 ? (
        <p className="typography-meta text-muted-foreground">{t('settings.providers.page.models.noModelsMatchFilter')}</p>
      ) : (
        <div className="space-y-2.5">
          {groupedModels.map((group) => {
            const collapsed = collapsedProviders.has(group.providerId) && !query.trim();
            return (
              <div key={group.providerId} className="tr-tile rounded-lg p-3">
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-2 text-start"
                  aria-expanded={!collapsed}
                  onClick={() => toggleGroup(group.providerId)}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <Icon
                      name={collapsed ? 'arrow-right-s' : 'arrow-down-s'}
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                    <ProviderLogo
                      providerId={group.providerId}
                      alt=""
                      className="size-4 shrink-0"
                      fallback={<Icon name="server" className="size-3.5 text-muted-foreground" />}
                    />
                    <span className="truncate typography-ui-label font-medium text-foreground">
                      {group.providerName}
                    </span>
                  </div>
                  <SettingsCardChip>
                    {t('settings.providers.page.models.count', { count: group.models.length })}
                  </SettingsCardChip>
                </button>
                {!collapsed ? (
                  <div className="mt-2.5 space-y-1.5">
                    {group.models.map((model) => {
                      const key = `${model.provider}/${model.id}`;
                      return (
                        <ModelConfigRow
                          key={key}
                          model={model}
                          contextOverride={contextByKey.get(key) ?? null}
                          fallbackModels={fallbacksByKey.get(key) ?? []}
                          onSetContextWindow={(value) => void catalog.setContextWindow(model.provider, model.id, value)}
                          onSetFallbacks={(values) => void catalog.setFallback(model.provider, model.id, values)}
                        />
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      {catalog.error ? (
        <p role="alert" className="typography-meta text-[var(--status-error)]">{catalog.error}</p>
      ) : null}
    </SettingsSection>
  );
};
