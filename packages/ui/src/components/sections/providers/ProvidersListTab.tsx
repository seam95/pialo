import React from 'react';

import type { CustomEndpoint, ProviderLoginMethod, ProviderStatus } from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { ProviderLogo } from '@/components/ui/ProviderLogo';
import { ProviderLoginDialog } from '@/components/sections/shared/ProviderLoginDialog';
import {
  SettingsCardChip,
  SettingsCardPill,
  SettingsCardSearch,
} from '@/components/sections/shared/SettingsCards';
import {
  SettingsChipGroup,
  SettingsSection,
} from '@/components/sections/shared/SettingsSection';
import { matchesCapabilityQuery } from '@/components/sections/shared/capabilityQuery';
import type { CustomEndpointsController } from '@/hooks/useCustomEndpoints';
import type { ProviderAuthController } from '@/hooks/useProviderAuth';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { cn } from '@/lib/utils';

type ProviderFilter = 'all' | 'connected' | 'custom';

const POPULAR_PROVIDER_ORDER: readonly string[] = [
  'openai',
  'anthropic',
  'deepseek',
  'google',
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

function compareAvailableProviders(left: ProviderStatus, right: ProviderStatus): number {
  const leftRank = POPULAR_PROVIDER_ORDER.indexOf(left.id);
  const rightRank = POPULAR_PROVIDER_ORDER.indexOf(right.id);
  if (leftRank !== -1 && rightRank !== -1) return leftRank - rightRank;
  if (leftRank !== -1) return -1;
  if (rightRank !== -1) return 1;
  return left.name.localeCompare(right.name);
}

export interface ProvidersListTabProps {
  auth: ProviderAuthController;
  endpoints: CustomEndpointsController;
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

  const filteredConnectedBuiltIns = React.useMemo(
    () => (filter === 'custom'
      ? []
      : connectedBuiltIns.filter((provider) => matchesCapabilityQuery(query, provider.name, provider.id, provider.detail))),
    [connectedBuiltIns, filter, query],
  );

  const filteredCustomEndpoints = React.useMemo(
    () => endpoints.endpoints.filter((endpoint) =>
      matchesCapabilityQuery(
        query,
        endpoint.name,
        endpoint.id,
        endpoint.baseUrl,
        ...endpoint.models.map((model) => model.id),
      )),
    [endpoints.endpoints, query],
  );

  const filteredAvailableBuiltIns = React.useMemo(
    () => (filter === 'all'
      ? availableBuiltIns.filter((provider) => matchesCapabilityQuery(query, provider.name, provider.id))
      : []),
    [availableBuiltIns, filter, query],
  );

  const totalConnectedCount = connectedBuiltIns.length + endpoints.endpoints.length;
  const totalCount = builtInProviders.length + endpoints.endpoints.length;

  const filterOptions = React.useMemo<Array<{ value: ProviderFilter; label: string }>>(
    () => [
      { value: 'all', label: `${t('settings.capability.filter.all')} (${totalCount})` },
      { value: 'connected', label: `${t('settings.providers.page.filter.connected')} (${totalConnectedCount})` },
      { value: 'custom', label: `${t('settings.providers.page.filter.custom')} (${endpoints.endpoints.length})` },
    ],
    [endpoints.endpoints.length, t, totalConnectedCount, totalCount],
  );

  const authKindLabel = (kind: string): string | null => {
    if (kind === 'oauth') return t('settings.providers.accounts.method.oauth');
    if (kind === 'api-key') return t('settings.providers.accounts.method.key');
    if (kind === 'env') return t('settings.providers.accounts.environment');
    return null;
  };

  const showConnectedSection = filteredConnectedBuiltIns.length > 0 || filteredCustomEndpoints.length > 0;
  const showAvailableSection = filteredAvailableBuiltIns.length > 0;
  const nothingFound = !auth.loading && !showConnectedSection && !showAvailableSection;

  return (
    <>
      <div className="space-y-3" data-settings-item="providers.connect">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <SettingsCardSearch
              value={query}
              onChange={setQuery}
              placeholder={t('settings.providers.connect.searchPlaceholder')}
              className="mb-0 w-56 max-w-full"
              compact
            />
            <SettingsChipGroup<ProviderFilter>
              value={filter}
              options={filterOptions}
              onChange={setFilter}
              aria-label={t('settings.providers.page.connect.title')}
            />
          </div>

          <div className="flex items-center gap-1.5" data-settings-item="providers.custom">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7"
              disabled={auth.loading || endpoints.loading}
              aria-label={t('settings.capability.actions.refresh')}
              onClick={() => {
                void auth.refresh();
                void endpoints.refresh();
              }}
            >
              <Icon name="refresh" className={cn('size-3.5', (auth.loading || endpoints.loading) && 'animate-spin')} />
            </Button>
            <Button type="button" size="sm" onClick={onAddCustom}>
              <Icon name="add" className="size-3.5" />
              {t('settings.providers.page.custom.addButton')}
            </Button>
          </div>
        </div>

        {auth.error ? (
          <p role="alert" className="typography-meta text-[var(--status-error)]">{auth.error}</p>
        ) : null}
        {endpoints.error ? (
          <p role="alert" className="typography-meta text-[var(--status-error)]">{endpoints.error}</p>
        ) : null}
      </div>

      {auth.loading && builtInProviders.length === 0 && endpoints.endpoints.length === 0 ? (
        <p className="mt-6 typography-meta text-muted-foreground">{t('settings.providers.page.state.loading')}</p>
      ) : null}

      {showConnectedSection ? (
        <SettingsSection
          title={filter === 'custom'
            ? t('settings.providers.page.custom.title')
            : t('settings.providers.page.section.connected')}
          className="pt-6"
          contentClassName="space-y-2"
        >
          {filteredConnectedBuiltIns.map((provider) => {
            const isLoggingIn = selectedProviderId === provider.id && auth.login !== null;
            return (
              <div key={provider.id} className="tr-tile rounded-lg px-3.5 py-3">
                <div className="flex flex-col gap-3 @xl:flex-row @xl:items-center @xl:justify-between">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <div className="tr-tile-inset flex size-8 shrink-0 items-center justify-center rounded-md">
                      <ProviderLogo providerId={provider.id} alt="" className="size-4" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="typography-ui-label font-medium text-foreground">{provider.name}</span>
                        <SettingsCardPill tone="success">
                          {t('settings.providers.card.status.connected')}
                        </SettingsCardPill>
                        {authKindLabel(provider.authKind) ? (
                          <SettingsCardChip>{authKindLabel(provider.authKind)}</SettingsCardChip>
                        ) : null}
                      </div>
                      {provider.detail ? (
                        <p className="typography-meta truncate text-muted-foreground">{provider.detail}</p>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5 @xl:justify-end">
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

          {filteredCustomEndpoints.map((endpoint) => (
            <div key={endpoint.id} className="tr-tile rounded-lg px-3.5 py-3">
              <div className="flex flex-col gap-3 @xl:flex-row @xl:items-center @xl:justify-between">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div className="tr-tile-inset flex size-8 shrink-0 items-center justify-center rounded-md">
                    <ProviderLogo
                      providerId={endpoint.id}
                      alt=""
                      className="size-4"
                      fallback={<Icon name="server" className="size-4 text-muted-foreground" />}
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="typography-ui-label font-medium text-foreground">{endpoint.name}</span>
                      <SettingsCardPill tone="info">
                        {t('settings.providers.page.custom.badge')}
                      </SettingsCardPill>
                      <SettingsCardChip>{t(PROTOCOL_LABEL_KEYS[endpoint.api])}</SettingsCardChip>
                    </div>
                    <p dir="ltr" className="typography-meta truncate text-muted-foreground">
                      {endpoint.baseUrl}
                    </p>
                    {endpoint.models.length > 0 ? (
                      <p dir="ltr" className="typography-micro truncate font-mono text-muted-foreground">
                        {endpoint.models.map((model) => model.id).join(', ')}
                      </p>
                    ) : null}
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5 @xl:justify-end">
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
                </div>
              </div>
            </div>
          ))}
        </SettingsSection>
      ) : null}

      {showAvailableSection ? (
        <SettingsSection
          title={t('settings.providers.page.section.available')}
          className={showConnectedSection ? 'pt-8' : 'pt-6'}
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
    </>
  );
};
