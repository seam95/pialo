import React from 'react';

import type { UsageModel, UsageStats, UsageTools } from '@pialo/contracts';

import { ProviderLogo } from '@/components/ui/ProviderLogo';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { SettingsChipGroup } from '@/components/sections/shared/SettingsSection';
import { useI18n } from '@/lib/i18n';
import { formatCompactNumber } from '@/lib/numberFormat';
import { getProviderModelDisplayName } from '@/lib/modelDisplay';
import { useConfigStore } from '@/stores/useConfigStore';
import { cn } from '@/lib/utils';

import type { UseUsageStatsResult } from '@/hooks/useUsageStats';
import { toolSuccessRate, tokenSegments, type TokenSegmentKey } from './usageStatsModel';

type ModelSort = 'tokens' | 'cost' | 'steps';

const SEGMENT_CLASS = {
  input: 'bg-chart-1',
  output: 'bg-chart-2',
  cacheRead: 'bg-chart-3',
  cacheWrite: 'bg-chart-4',
} satisfies Record<TokenSegmentKey, string>;

const formatCost = (value: number): string => `$${value.toFixed(2)}`;

const formatDuration = (value: number): string => (
  value >= 1_000 ? `${(value / 1_000).toFixed(1)} s` : `${Math.round(value)} ms`
);

const modelValue = (model: UsageModel, sort: ModelSort): number => {
  if (sort === 'cost') return model.cost;
  if (sort === 'steps') return model.steps;
  return model.tokens.total;
};

const modelValueLabel = (model: UsageModel, sort: ModelSort): string => {
  if (sort === 'cost') return formatCost(model.cost);
  if (sort === 'steps') return formatCompactNumber(model.steps);
  return formatCompactNumber(model.tokens.total);
};

interface UsageBreakdownSectionsProps {
  stats: UsageStats;
  tools: UseUsageStatsResult['tools'];
}

export function UsageBreakdownSections({ stats, tools }: UsageBreakdownSectionsProps): React.ReactNode {
  const { t } = useI18n();
  const [sort, setSort] = React.useState<ModelSort>('tokens');
  const providers = useConfigStore((state) => state.providers);
  const directoryScoped = useConfigStore((state) => state.directoryScoped);
  const settingsOnlyProviders = useConfigStore((state) => state.settingsOnlyProviders);

  const providerFor = React.useCallback((providerID: string) => {
    const direct = providers.find((provider) => provider.id === providerID);
    if (direct) return direct;
    for (const scope of Object.values(directoryScoped)) {
      const found = scope.providers.find((provider) => provider.id === providerID);
      if (found) return found;
    }
    for (const list of Object.values(settingsOnlyProviders)) {
      const found = list.find((provider) => provider.id === providerID);
      if (found) return found;
    }
    return undefined;
  }, [directoryScoped, providers, settingsOnlyProviders]);

  const models = React.useMemo(
    () => [...stats.models].sort((left, right) => modelValue(right, sort) - modelValue(left, sort)),
    [sort, stats.models],
  );
  const maxValue = Math.max(1, ...models.map((model) => modelValue(model, sort)));
  const toolDetail: UsageTools | undefined = tools.entry?.tools;
  const totals = toolDetail?.mode === 'detail' ? toolDetail.totals : undefined;
  const successRate = totals ? toolSuccessRate(totals) : null;

  return (
    <div className="flex flex-col gap-6">
      <section className="tr-tile rounded-lg p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="typography-ui-label font-medium">{t('usageStats.models.title')}</h2>
          <SettingsChipGroup
            aria-label={t('usageStats.models.compareBy')}
            value={sort}
            onChange={setSort}
            options={[
              { value: 'tokens', label: t('usageStats.models.byTokens') },
              { value: 'cost', label: t('usageStats.models.byCost') },
              { value: 'steps', label: t('usageStats.models.bySteps') },
            ]}
          />
        </div>
        {models.length === 0 ? (
          <p className="typography-body text-muted-foreground">{t('usageStats.models.empty')}</p>
        ) : (
          <div className="flex flex-col gap-2.5">
            {models.map((model) => {
              const provider = providerFor(model.providerID);
              const displayName = getProviderModelDisplayName(provider, model.modelID);
              const value = modelValue(model, sort);
              const share = (value / maxValue) * 100;
              return (
                <div key={`${model.providerID}:${model.modelID}:${model.variant ?? ''}`} className="flex flex-col gap-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <ProviderLogo providerId={model.providerID} className="size-4" alt={provider?.name ?? model.providerID} />
                    <span className="min-w-0 truncate typography-ui-label" dir="auto">{displayName}</span>
                    {model.variant ? (
                      <span className="shrink-0 rounded bg-interactive-hover/60 px-1 typography-micro text-muted-foreground" dir="auto">
                        {model.variant}
                      </span>
                    ) : null}
                    {provider ? (
                      <span className="hidden min-w-0 truncate typography-micro text-muted-foreground md:inline" dir="auto">
                        {provider.name}
                      </span>
                    ) : null}
                    <span className="ms-auto shrink-0 typography-ui-label tabular-nums" dir="auto">{modelValueLabel(model, sort)}</span>
                    {sort === 'tokens' ? (
                      <span className="w-16 shrink-0 text-end typography-micro text-muted-foreground tabular-nums" dir="auto">
                        {formatCost(model.cost)}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-edge">
                    {sort === 'tokens' ? tokenSegments(model.tokens).filter((segment) => segment.value > 0).map((segment) => (
                      <span
                        key={segment.key}
                        className={cn('block h-full', SEGMENT_CLASS[segment.key])}
                        style={{ width: `${segment.share * 100}%` }}
                      />
                    )) : (
                      <span className="block h-full bg-chart-1" style={{ width: `${share}%` }} />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="tr-tile rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="typography-ui-label font-medium">{t('usageStats.tools.title')}</h2>
          {tools.entry === undefined ? (
            <Button type="button" size="sm" variant="secondary" onClick={tools.load}>
              {t('usageStats.tools.load')}
            </Button>
          ) : null}
        </div>
        {tools.entry === undefined ? (
          <p className="mt-1 typography-body text-muted-foreground">{t('usageStats.tools.caption')}</p>
        ) : null}
        {tools.entry?.loading === true ? (
          <div className="mt-3 flex items-center gap-2 typography-body text-muted-foreground">
            <Spinner aria-label={t('usageStats.tools.load')} />
            <span>{t('usageStats.loading')}</span>
          </div>
        ) : null}
        {tools.entry?.error ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="typography-body text-status-error" dir="auto">{t('usageStats.tools.loadFailed')}</span>
            <span className="typography-body text-muted-foreground" dir="auto">{tools.entry.error}</span>
            <Button type="button" size="sm" variant="secondary" onClick={tools.load}>
              {t('usageStats.error.retry')}
            </Button>
          </div>
        ) : null}
        {totals && !tools.entry?.loading && !tools.entry?.error ? (
          <div className="mt-3 flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                { label: t('usageStats.tools.calls'), value: formatCompactNumber(totals.calls) },
                { label: t('usageStats.tools.successRate'), value: successRate === null ? '—' : `${Math.round(successRate * 100)}%` },
                { label: t('usageStats.tools.failed'), value: formatCompactNumber(totals.failed) },
                { label: t('usageStats.tools.unfinished'), value: formatCompactNumber(totals.unfinished) },
              ].map((item) => (
                <div key={item.label} className="tr-tile-inset rounded-md px-2 py-1.5">
                  <div className="typography-micro text-muted-foreground">{item.label}</div>
                  <div className="typography-ui-label tabular-nums" dir="auto">{item.value}</div>
                </div>
              ))}
            </div>
            {toolDetail?.mode === 'detail' && toolDetail.usage.length > 0 ? (
              <div className="flex flex-col gap-2">
                {toolDetail.usage.slice(0, 8).map((tool) => {
                  const succeeded = tool.calls > 0 ? tool.succeeded / tool.calls : 0;
                  const failed = tool.calls > 0 ? tool.failed / tool.calls : 0;
                  return (
                    <div key={tool.name} className="flex flex-col gap-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="min-w-0 flex-1 truncate font-mono typography-ui-label" dir="auto">{tool.name}</span>
                        <span className="shrink-0 typography-micro text-muted-foreground" dir="auto">
                          {tool.durationP50 === null
                            ? t('usageStats.tools.rowStatsNoDuration', { count: tool.calls })
                            : t('usageStats.tools.rowStats', { count: tool.calls, duration: formatDuration(tool.durationP50) })}
                        </span>
                      </div>
                      <div className="flex h-1 w-full overflow-hidden rounded-full bg-edge">
                        <span className="block h-full bg-status-success" style={{ width: `${succeeded * 100}%` }} />
                        <span className="block h-full bg-status-error" style={{ width: `${failed * 100}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}
