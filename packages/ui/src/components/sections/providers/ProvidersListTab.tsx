import React from 'react';

import type { CustomEndpoint, ProviderLoginMethod, ProviderStatus, WireModel } from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { ProviderLogo } from '@/components/ui/ProviderLogo';
import {
  CapabilityFilterPills,
  type CapabilityFilterOption,
} from '@/components/sections/shared/CapabilityWorkbench';
import { ProviderLoginDialog } from '@/components/sections/shared/ProviderLoginDialog';
import {
  SettingsCardChip,
  SettingsCardPill,
  SettingsCardSearch,
} from '@/components/sections/shared/SettingsCards';
import { SettingsSection, SettingsSkeletonBlock } from '@/components/sections/shared/SettingsSection';
import { matchesCapabilityQuery } from '@/components/sections/shared/capabilityQuery';
import type { CustomEndpointsController } from '@/hooks/useCustomEndpoints';
import type { PiModelsCatalog } from '@/hooks/usePiModelsCatalog';
import type { ProviderAuthController } from '@/hooks/useProviderAuth';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { ProviderModelsSection } from './ProviderModelsSection';

type ProviderFilter = 'all' | 'connected' | 'custom';

const POPULAR_PROVIDER_ORDER: readonly string[] = [
  'openai',
  'anthropic',
  'deepseek',
  'google',
  'google-ai-ultra',
  'openrouter',
  'github-copilot',
  'kimi-coding',
  'minimax',
  'minimax-cn',
  'qwen-token-plan',
  'qwen-token-plan-cn',
  'moonshotai',
  'moonshotai-cn',
  'xai',
  'groq',
  'vercel-ai-gateway',
  'amazon-bedrock',
  'google-vertex',
];

const PROTOCOL_LABEL_KEYS: Record<CustomEndpoint['api'], I18nKey> = {
  'openai-completions': 'settings.providers.page.custom.field.protocol.openaiChat',
  'openai-responses': 'settings.providers.page.custom.field.protocol.openaiResponses',
  'anthropic-messages': 'settings.providers.page.custom.field.protocol.anthropicMessages',
};

const PROVIDER_TILE_HEADER_CLASS = 'flex min-w-0 flex-1 items-center gap-3 text-start';

function compareAvailableProviders(left: ProviderStatus, right: ProviderStatus): number {
  const leftRank = POPULAR_PROVIDER_ORDER.indexOf(left.id);
  const rightRank = POPULAR_PROVIDER_ORDER.indexOf(right.id);
  if (leftRank !== -1 && rightRank !== -1) return leftRank - rightRank;
  if (leftRank !== -1) return -1;
  if (rightRank !== -1) return 1;
  return left.name.localeCompare(right.name);
}

interface ProviderTileProps {
  name: string;
  logo: React.ReactNode;
  badges: React.ReactNode;
  modelCount: number;
  detail?: string | null;
  actions: React.ReactNode;
  expandable: boolean;
  expanded: boolean;
  onToggle: () => void;
  children?: React.ReactNode;
  footer?: React.ReactNode;
}

const ProviderTile: React.FC<ProviderTileProps> = ({
  name,
  logo,
  badges,
  modelCount,
  detail,
  actions,
  expandable,
  expanded,
  onToggle,
  children,
  footer,
}) => {
  const { t } = useI18n();
  const header = (
    <>
      {expandable ? (
        <Icon
          name={expanded ? 'arrow-down-s' : 'arrow-right-s'}
          className="size-4 shrink-0 text-muted-foreground"
        />
      ) : null}
      <div className="tr-tile-inset flex size-8 shrink-0 items-center justify-center rounded-md">
        {logo}
      </div>
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="typography-ui-label font-medium text-foreground">{name}</span>
          {badges}
          <SettingsCardChip>
            {t('settings.providers.page.models.count', { count: modelCount })}
          </SettingsCardChip>
        </div>
        {detail ? (
          <p className="typography-meta truncate text-muted-foreground">{detail}</p>
        ) : null}
      </div>
    </>
  );

  return (
    <div className="tr-tile rounded-lg px-3.5 py-3">
      <div className="flex flex-col gap-3 @xl:flex-row @xl:items-center @xl:justify-between">
        {expandable ? (
          <button
            type="button"
            className={PROVIDER_TILE_HEADER_CLASS}
            aria-expanded={expanded}
            onClick={onToggle}
          >
            {header}
          </button>
        ) : (
          <div className={PROVIDER_TILE_HEADER_CLASS}>{header}</div>
        )}
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 @xl:justify-end">
          {actions}
        </div>
      </div>
      {expanded && children ? (
        <div className="mt-3 border-t border-edge-muted pt-3">{children}</div>
      ) : null}
      {footer ? (
        <div className="mt-3 border-t border-edge-muted pt-3">{footer}</div>
      ) : null}
    </div>
  );
};

export interface ProvidersListTabProps {
  auth: ProviderAuthController;
  endpoints: CustomEndpointsController;
  catalog: PiModelsCatalog;
  selectedProviderId: string | null;
  onStartLogin: (providerId: string, method: ProviderLoginMethod) => void;
  onDismissLogin: () => void;
  onAddCustom: () => void;
  onEditCustom: (endpoint: CustomEndpoint) => void;
  onRemoveCustom: (id: string) => void;
}

export const ProvidersListTab: React.FC<ProvidersListTabProps> = ({
  auth,
  endpoints,
  catalog,
  selectedProviderId,
  onStartLogin,
  onDismissLogin,
  onAddCustom,
  onEditCustom,
  onRemoveCustom,
}) => {
  const { t } = useI18n();
  const [query, setQuery] = React.useState('');
  const [filter, setFilter] = React.useState<ProviderFilter>('all');
  const [expandedOverrides, setExpandedOverrides] = React.useState<ReadonlyMap<string, boolean>>(new Map());

  const modelsByProvider = React.useMemo(() => {
    const map = new Map<string, WireModel[]>();
    for (const model of catalog.models) {
      const list = map.get(model.provider) ?? [];
      list.push(model);
      map.set(model.provider, list);
    }
    return map;
  }, [catalog.models]);

  const contextByKey = React.useMemo(() => {
    const map = new Map<string, number | null>();
    for (const entry of catalog.context?.models ?? []) {
      map.set(`${entry.provider}/${entry.id}`, entry.override);
    }
    return map;
  }, [catalog.context]);

  const loginStatus = auth.login?.status ?? null;

  React.useEffect(() => {
    if (loginStatus !== 'completed') return;
    onDismissLogin();
  }, [loginStatus, onDismissLogin]);

  const customIds = React.useMemo(
    () => new Set(endpoints.endpoints.map((endpoint) => endpoint.id)),
    [endpoints.endpoints],
  );

  const builtInProviders = React.useMemo(
    () => auth.providers.filter((provider) => !customIds.has(provider.id) && !provider.id.startsWith('custom-')),
    [auth.providers, customIds],
  );

  const connectedBuiltIns = React.useMemo(
    () => builtInProviders
      .filter((provider) => provider.configured)
      .sort((left, right) => left.name.localeCompare(right.name)),
    [builtInProviders],
  );

  const availableBuiltIns = React.useMemo(
    () => builtInProviders
      .filter((provider) => !provider.configured)
      .sort(compareAvailableProviders),
    [builtInProviders],
  );

  const modelsOf = React.useCallback(
    (providerId: string): readonly WireModel[] => modelsByProvider.get(providerId) ?? [],
    [modelsByProvider],
  );

  const matchedByQuery = React.useCallback(
    (providerId: string): boolean => {
      if (!query.trim()) return false;
      return modelsOf(providerId).some((model) => matchesCapabilityQuery(query, model.name, model.id));
    },
    [modelsOf, query],
  );

  const filteredConnectedBuiltIns = React.useMemo(
    () => (filter === 'custom'
      ? []
      : connectedBuiltIns.filter((provider) => matchesCapabilityQuery(
        query,
        provider.name,
        provider.id,
        provider.detail,
        ...modelsOf(provider.id).flatMap((model) => [model.name, model.id]),
      ))),
    [connectedBuiltIns, filter, modelsOf, query],
  );

  const filteredCustomEndpoints = React.useMemo(
    () => endpoints.endpoints.filter((endpoint) =>
      matchesCapabilityQuery(
        query,
        endpoint.name,
        endpoint.id,
        endpoint.baseUrl,
        ...endpoint.models.map((model) => model.id),
        ...modelsOf(endpoint.id).flatMap((model) => [model.name, model.id]),
      )),
    [endpoints.endpoints, modelsOf, query],
  );

  const filteredAvailableBuiltIns = React.useMemo(
    () => (filter === 'all'
      ? availableBuiltIns.filter((provider) => matchesCapabilityQuery(query, provider.name, provider.id))
      : []),
    [availableBuiltIns, filter, query],
  );

  const totalConnectedCount = connectedBuiltIns.length + endpoints.endpoints.length;
  const totalCount = builtInProviders.length + endpoints.endpoints.length;

  const filterOptions = React.useMemo<CapabilityFilterOption<ProviderFilter>[]>(
    () => [
      { value: 'all', label: t('settings.capability.filter.all'), count: totalCount },
      { value: 'connected', label: t('settings.providers.page.filter.connected'), count: totalConnectedCount },
      { value: 'custom', label: t('settings.providers.page.filter.custom'), count: endpoints.endpoints.length },
    ],
    [endpoints.endpoints.length, t, totalConnectedCount, totalCount],
  );

  const authKindLabel = (kind: string): string | null => {
    if (kind === 'oauth') return t('settings.providers.accounts.method.oauth');
    if (kind === 'api-key') return t('settings.providers.accounts.method.key');
    if (kind === 'env') return t('settings.providers.accounts.environment');
    return null;
  };

  const isExpandable = (providerId: string): boolean => modelsOf(providerId).length > 0;

  const isExpanded = (providerId: string): boolean =>
    isExpandable(providerId) && (expandedOverrides.get(providerId) ?? matchedByQuery(providerId));

  const toggleProvider = (providerId: string) => {
    setExpandedOverrides((current) => {
      const next = new Map(current);
      next.set(providerId, !isExpanded(providerId));
      return next;
    });
  };

  const renderModels = (providerId: string) => (
    <ProviderModelsSection
      models={modelsOf(providerId)}
      contextByKey={contextByKey}
      onSetContextWindow={(provider, id, value) => catalog.setContextWindow(provider, id, value)}
    />
  );

  const showConnectedSection = filteredConnectedBuiltIns.length > 0 || filteredCustomEndpoints.length > 0;
  const showAvailableSection = filteredAvailableBuiltIns.length > 0;
  const nothingFound = !auth.loading && !showConnectedSection && !showAvailableSection;

  return (
    <div data-settings-item="providers.models">
      <div className="mb-6 space-y-3" data-settings-item="providers.connect">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <SettingsCardSearch
            value={query}
            onChange={setQuery}
            placeholder={t('settings.providers.connect.searchPlaceholder')}
            className="mb-0 min-w-[11rem] flex-1 max-w-[16rem]"
            compact
          />
          <CapabilityFilterPills<ProviderFilter>
            value={filter}
            options={filterOptions}
            onChange={setFilter}
            aria-label={t('settings.providers.page.connect.title')}
          />
        </div>

        {auth.error ? (
          <p role="alert" className="typography-meta text-[var(--status-error)]">{auth.error}</p>
        ) : null}
        {endpoints.error ? (
          <p role="alert" className="typography-meta text-[var(--status-error)]">{endpoints.error}</p>
        ) : null}
        {catalog.error ? (
          <p role="alert" className="typography-meta text-[var(--status-error)]">{catalog.error}</p>
        ) : null}
      </div>

      {auth.loading && builtInProviders.length === 0 && endpoints.endpoints.length === 0 ? (
        <SettingsSection title={t('settings.providers.page.section.available')}>
          <div className="grid grid-cols-1 gap-2 @2xl:grid-cols-2" aria-busy="true">
            {[0, 1, 2, 3].map((index) => (
              <div key={index} className="tr-tile flex items-center justify-between gap-2.5 rounded-lg px-3.5 py-3">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <SettingsSkeletonBlock className="size-7 shrink-0" />
                  <SettingsSkeletonBlock className="h-3.5 w-28" />
                </div>
                <SettingsSkeletonBlock className="h-7 w-16 shrink-0" />
              </div>
            ))}
          </div>
        </SettingsSection>
      ) : null}

      {showConnectedSection ? (
        <SettingsSection
          title={filter === 'custom'
            ? t('settings.providers.page.custom.title')
            : t('settings.providers.page.section.connected')}
          contentClassName="space-y-2"
        >
          {filteredConnectedBuiltIns.map((provider) => {
            const isLoggingIn = selectedProviderId === provider.id && auth.login !== null;
            const models = modelsOf(provider.id);
            return (
              <ProviderTile
                key={provider.id}
                name={provider.name}
                logo={<ProviderLogo providerId={provider.id} alt="" className="size-4" />}
                badges={(
                  <>
                    <SettingsCardPill tone="success">
                      {t('settings.providers.card.status.connected')}
                    </SettingsCardPill>
                    {authKindLabel(provider.authKind) ? (
                      <SettingsCardChip>{authKindLabel(provider.authKind)}</SettingsCardChip>
                    ) : null}
                  </>
                )}
                modelCount={models.length}
                detail={provider.detail}
                expandable={isExpandable(provider.id)}
                expanded={isExpanded(provider.id)}
                onToggle={() => toggleProvider(provider.id)}
                footer={isLoggingIn && auth.login ? (
                  <ProviderLoginDialog
                    login={auth.login}
                    providerName={provider.name}
                    onReply={auth.reply}
                    onCancel={auth.cancel}
                    onDismiss={onDismissLogin}
                  />
                ) : null}
                actions={(
                  <>
                    {provider.methods.includes('oauth') && !provider.oauth ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => onStartLogin(provider.id, 'oauth')}
                      >
                        {t('settings.providers.page.actions.connect')}
                      </Button>
                    ) : null}
                    {provider.methods.includes('api_key') ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => onStartLogin(provider.id, 'api_key')}
                      >
                        {t('settings.providers.page.auth.apiKeyLabel')}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="text-muted-foreground hover:text-destructive"
                      onClick={() => void auth.logout(provider.id)}
                    >
                      {t('settings.providers.page.actions.disconnect')}
                    </Button>
                  </>
                )}
              >
                {renderModels(provider.id)}
              </ProviderTile>
            );
          })}

          {filteredCustomEndpoints.map((endpoint) => {
            const models = modelsOf(endpoint.id);
            return (
              <ProviderTile
                key={endpoint.id}
                name={endpoint.name}
                logo={(
                  <ProviderLogo
                    providerId={endpoint.id}
                    alt=""
                    className="size-4"
                    fallback={<Icon name="server" className="size-4 text-muted-foreground" />}
                  />
                )}
                badges={(
                  <>
                    <SettingsCardPill tone="info">
                      {t('settings.providers.page.custom.badge')}
                    </SettingsCardPill>
                    <SettingsCardChip>{t(PROTOCOL_LABEL_KEYS[endpoint.api])}</SettingsCardChip>
                  </>
                )}
                modelCount={models.length}
                detail={endpoint.baseUrl}
                expandable={isExpandable(endpoint.id)}
                expanded={isExpanded(endpoint.id)}
                onToggle={() => toggleProvider(endpoint.id)}
                actions={(
                  <>
                    <Button type="button" size="sm" variant="outline" onClick={() => onEditCustom(endpoint)}>
                      {t('settings.providers.page.actions.edit')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="text-muted-foreground hover:text-destructive"
                      onClick={() => onRemoveCustom(endpoint.id)}
                    >
                      {t('settings.providers.page.custom.remove')}
                    </Button>
                  </>
                )}
              >
                {renderModels(endpoint.id)}
              </ProviderTile>
            );
          })}
        </SettingsSection>
      ) : null}

      {showAvailableSection ? (
        <SettingsSection
          title={t('settings.providers.page.section.available')}
          className={showConnectedSection ? 'pt-8' : undefined}
        >
          <div className="grid grid-cols-1 gap-2 @2xl:grid-cols-2">
            {filteredAvailableBuiltIns.map((provider) => {
              const isLoggingIn = selectedProviderId === provider.id && auth.login !== null;
              return (
                <div
                  key={provider.id}
                  className={cn(
                    'tr-tile rounded-lg px-3.5 py-3',
                    isLoggingIn && '@2xl:col-span-2',
                  )}
                >
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <div className="tr-tile-inset flex size-7 shrink-0 items-center justify-center rounded-md">
                        <ProviderLogo providerId={provider.id} alt="" className="size-4" />
                      </div>
                      <span className="truncate typography-ui-label font-medium text-foreground">
                        {provider.name}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {provider.methods.includes('oauth') ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => onStartLogin(provider.id, 'oauth')}
                        >
                          {t('settings.providers.page.actions.connect')}
                        </Button>
                      ) : null}
                      {provider.methods.includes('api_key') ? (
                        <Button
                          type="button"
                          size="sm"
                          variant={provider.methods.includes('oauth') ? 'ghost' : 'outline'}
                          onClick={() => onStartLogin(provider.id, 'api_key')}
                        >
                          {t('settings.providers.page.auth.apiKeyLabel')}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  {isLoggingIn && auth.login ? (
                    <div className="mt-3 border-t border-edge-muted pt-3">
                      <ProviderLoginDialog
                        login={auth.login}
                        providerName={provider.name}
                        onReply={auth.reply}
                        onCancel={auth.cancel}
                        onDismiss={onDismissLogin}
                      />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </SettingsSection>
      ) : null}

      {nothingFound ? (
        <div className="mt-8 flex flex-col items-start gap-2.5">
          <p className="typography-meta text-muted-foreground">
            {t('settings.providers.page.connect.noProvidersFound')}
          </p>
          {filter === 'custom' && !query.trim() ? (
            <Button type="button" size="sm" variant="outline" onClick={onAddCustom}>
              <Icon name="add" className="size-3.5" />
              {t('settings.providers.page.custom.addButton')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
