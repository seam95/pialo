import React from 'react';

import type { UsageModel, UsageStats, UsageTokens, UsageTools } from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { SettingsChipGroup } from '@/components/sections/shared/SettingsSection';
import { ProviderLogo } from '@/components/ui/ProviderLogo';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import type { UseUsageStatsResult } from '@/hooks/useUsageStats';
import { useI18n } from '@/lib/i18n';
import { getProviderModelDisplayName } from '@/lib/modelDisplay';
import { formatCompactNumber } from '@/lib/numberFormat';
import { useConfigStore } from '@/stores/useConfigStore';
import { cn } from '@/lib/utils';

import {
  groupModelsByModelID,
  hasAnyCost,
  tokenSegments,
  toolSuccessRate,
  type TokenSegmentKey,
} from './usageStatsModel';

type ModelSort = 'tokens' | 'cost' | 'steps';
type ModelGroupMode = 'model' | 'variant';

const VISIBLE_MODEL_LIMIT = 8;

const SEGMENT_CLASS = {
  input: 'bg-chart-1',
  output: 'bg-chart-2',
  cacheRead: 'bg-chart-muted',
  cacheWrite: 'bg-chart-3',
} satisfies Record<TokenSegmentKey, string>;

const formatCost = (value: number): string => `$${value.toFixed(2)}`;

const formatDuration = (value: number): string => (
  value >= 1_000 ? `${(value / 1_000).toFixed(1)} s` : `${Math.round(value)} ms`
);

const formatShare = (value: number, total: number): string => {
  if (total <= 0 || value <= 0) return '0%';
  const pct = (value / total) * 100;
  return pct < 1 ? '<1%' : `${Math.round(pct)}%`;
};

const metricValue = (item: { tokens: UsageTokens; cost: number; steps: number }, sort: ModelSort): number => {
  if (sort === 'cost') return item.cost;
  if (sort === 'steps') return item.steps;
  return item.tokens.total;
};

const metricLabel = (item: { tokens: UsageTokens; cost: number; steps: number }, sort: ModelSort): string => {
  if (sort === 'cost') return formatCost(item.cost);
  if (sort === 'steps') return formatCompactNumber(item.steps);
  return formatCompactNumber(item.tokens.total);
};

type UsageProvider = ReturnType<typeof useConfigStore.getState>['providers'][number];

interface UsageModelRow {
  key: string;
  modelID: string;
  providerID: string;
  variant: string | null;
  steps: number;
  tokens: UsageTokens;
  cost: number;
  children: UsageModel[];
}

interface UsageBreakdownSectionsProps {
  stats: UsageStats;
  tools: UseUsageStatsResult['tools'];
  resolveProvider: (providerID: string) => UsageProvider | undefined;
}

function VolumeBar({
  tokens,
  relWidth,
  sort,
  thin = false,
}: {
  tokens: UsageTokens;
  relWidth: number;
  sort: ModelSort;
  thin?: boolean;
}): React.ReactNode {
  const clampedWidth = Math.max(1.8, Math.min(100, relWidth));
  return (
    <div className={cn('w-full overflow-hidden rounded-full bg-interactive-hover', thin ? 'h-1.5' : 'h-2')}>
      {sort === 'tokens' ? (
        <div className="flex h-full overflow-hidden rounded-full" style={{ width: `${clampedWidth}%` }}>
          {tokenSegments(tokens)
            .filter((segment) => segment.value > 0)
            .map((segment) => (
              <span
                key={segment.key}
                className={cn('block h-full', SEGMENT_CLASS[segment.key])}
                style={{ width: `${segment.share * 100}%` }}
              />
            ))}
        </div>
      ) : (
        <div
          className={cn('h-full rounded-full', sort === 'steps' ? 'bg-chart-2' : 'bg-chart-1')}
          style={{ width: `${clampedWidth}%` }}
        />
      )}
    </div>
  );
}

export function UsageBreakdownSections({
  stats,
  tools,
  resolveProvider,
}: UsageBreakdownSectionsProps): React.ReactNode {
  const { t } = useI18n();
  const [groupMode, setGroupMode] = React.useState<ModelGroupMode>('model');
  const [sort, setSort] = React.useState<ModelSort>('tokens');
  const [showAll, setShowAll] = React.useState(false);
  const [expandedKeys, setExpandedKeys] = React.useState<ReadonlySet<string>>(() => new Set());

  const showCost = hasAnyCost(stats);
  const activeSort: ModelSort = !showCost && sort === 'cost' ? 'tokens' : sort;

  const rows = React.useMemo<UsageModelRow[]>(() => {
    if (groupMode === 'model') {
      return groupModelsByModelID(stats.models)
        .map((group) => ({
          key: group.key,
          modelID: group.modelID,
          providerID: group.primaryProviderID,
          variant: group.children.length === 1 ? group.children[0]?.variant ?? null : null,
          steps: group.steps,
          tokens: group.tokens,
          cost: group.cost,
          children: [...group.children].sort((left, right) => metricValue(right, activeSort) - metricValue(left, activeSort)),
        }))
        .sort((left, right) => metricValue(right, activeSort) - metricValue(left, activeSort));
    }
    return [...stats.models]
      .sort((left, right) => metricValue(right, activeSort) - metricValue(left, activeSort))
      .map((model: UsageModel) => ({
        key: `${model.providerID}:${model.modelID}:${model.variant ?? ''}`,
        modelID: model.modelID,
        providerID: model.providerID,
        variant: model.variant,
        steps: model.steps,
        tokens: model.tokens,
        cost: model.cost,
        children: [],
      }));
  }, [activeSort, groupMode, stats.models]);

  const totalMetric = Math.max(1, rows.reduce((sum, row) => sum + metricValue(row, activeSort), 0));
  const maxMetric = Math.max(1, ...rows.map((row) => metricValue(row, activeSort)));
  const visibleRows = showAll ? rows : rows.slice(0, VISIBLE_MODEL_LIMIT);
  const hiddenCount = Math.max(0, rows.length - VISIBLE_MODEL_LIMIT);

  const toggleExpanded = (key: string): void => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const sortOptions: Array<{ value: ModelSort; label: string }> = [
    { value: 'tokens', label: t('usageStats.models.byTokens') },
    ...(showCost ? [{ value: 'cost' as const, label: t('usageStats.models.byCost') }] : []),
    { value: 'steps', label: t('usageStats.models.bySteps') },
  ];

  const desktopGridClass = showCost
    ? '@[38rem]/usage:grid-cols-[minmax(220px,310px)_minmax(100px,1fr)_72px_48px_68px]'
    : '@[38rem]/usage:grid-cols-[minmax(220px,310px)_minmax(100px,1fr)_72px_48px]';
  const childGridClass = showCost
    ? '@[38rem]/usage:grid-cols-[minmax(196px,286px)_minmax(100px,1fr)_72px_48px_68px]'
    : '@[38rem]/usage:grid-cols-[minmax(196px,286px)_minmax(100px,1fr)_72px_48px]';

  const toolDetail: UsageTools | undefined = tools.entry?.tools;
  const totals = toolDetail?.mode === 'detail' ? toolDetail.totals : undefined;
  const successRate = totals ? toolSuccessRate(totals) : null;
  const maxToolCalls = toolDetail?.mode === 'detail'
    ? Math.max(1, ...toolDetail.usage.map((tool) => tool.calls))
    : 1;

  return (
    <div className="flex flex-col gap-4">
      <section className="tr-tile overflow-hidden rounded-lg">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge-muted px-4 py-3">
          <div className="flex flex-wrap items-baseline gap-2">
            <h2 className="typography-ui-label font-medium">{t('usageStats.models.title')}</h2>
            {rows.length > 0 ? (
              <span className="typography-micro text-muted-foreground tabular-nums">
                {groupMode === 'model'
                  ? t('usageStats.models.summaryMerged', { models: rows.length, rows: stats.models.length })
                  : t('usageStats.models.summaryFlat', { rows: rows.length })}
              </span>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SettingsChipGroup
              aria-label={t('usageStats.models.groupBy')}
              value={groupMode}
              onChange={(next) => {
                setGroupMode(next);
                setShowAll(false);
              }}
              options={[
                { value: 'model', label: t('usageStats.models.byModel') },
                { value: 'variant', label: t('usageStats.models.byVariant') },
              ]}
            />
            <SettingsChipGroup
              aria-label={t('usageStats.models.compareBy')}
              value={activeSort}
              onChange={setSort}
              options={sortOptions}
            />
          </div>
        </div>

        {rows.length === 0 ? (
          <p className="px-4 py-6 typography-ui-label text-muted-foreground">{t('usageStats.models.empty')}</p>
        ) : (
          <>
            <div className="border-b border-edge-muted px-4 py-2 typography-micro text-muted-foreground">
              {t('usageStats.models.barHint')}
            </div>
            <div>
              {visibleRows.map((row, index) => {
                const provider = resolveProvider(row.providerID);
                const displayName = getProviderModelDisplayName(provider, row.modelID);
                const value = metricValue(row, activeSort);
                const relWidth = (value / maxMetric) * 100;
                const isGroup = groupMode === 'model' && row.children.length > 1;
                const isExpanded = isGroup && expandedKeys.has(row.key);
                const providerLabel = provider?.name ?? row.providerID;

                return (
                  <div key={row.key} className={cn(index > 0 && 'border-t border-edge-muted')}>
                    <div
                      className={cn(
                        'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 px-4 py-2.5',
                        desktopGridClass,
                        isGroup && 'hover:bg-interactive-hover',
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <ProviderLogo
                          providerId={row.providerID}
                          className="size-4 shrink-0"
                          alt={providerLabel}
                        />
                        {isGroup ? (
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            aria-label={t('usageStats.models.expandGroup', { model: displayName })}
                            onClick={() => toggleExpanded(row.key)}
                            className="flex min-w-0 items-center gap-1.5 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 rounded-sm"
                          >
                            <span className="truncate typography-ui-label font-medium" dir="auto">{displayName}</span>
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-interactive-hover px-1.5 py-0.5 typography-micro leading-none text-muted-foreground">
                              {t('usageStats.models.variantCount', { count: row.children.length })}
                              <Icon name={isExpanded ? 'arrow-up-s' : 'arrow-down-s'} className="size-3" />
                            </span>
                          </button>
                        ) : (
                          <>
                            <span className="min-w-0 truncate typography-ui-label font-medium" dir="auto">{displayName}</span>
                            {row.variant ? (
                              <span className="shrink-0 rounded bg-interactive-hover px-1.5 py-0.5 typography-micro leading-none text-muted-foreground" dir="auto">
                                {row.variant}
                              </span>
                            ) : null}
                            {groupMode === 'variant' ? (
                              <span className="hidden min-w-0 truncate typography-micro text-muted-foreground @[48rem]/usage:inline" dir="auto">
                                {providerLabel}
                              </span>
                            ) : null}
                          </>
                        )}
                      </div>

                      <div className="order-3 col-span-2 @[38rem]/usage:order-2 @[38rem]/usage:col-span-1">
                        <VolumeBar tokens={row.tokens} relWidth={relWidth} sort={activeSort} />
                      </div>

                      <div className="order-2 flex items-center gap-3 @[38rem]/usage:order-3 @[38rem]/usage:contents">
                        <span className="text-end typography-ui-label font-medium tabular-nums" dir="auto">
                          {metricLabel(row, activeSort)}
                        </span>
                        <span className="text-end typography-micro text-muted-foreground tabular-nums" dir="auto">
                          {formatShare(value, totalMetric)}
                        </span>
                        {showCost ? (
                          <span className="text-end typography-micro text-muted-foreground tabular-nums" dir="auto">
                            {formatCost(row.cost)}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {isExpanded ? (
                      <div className="border-t border-edge-muted bg-muted/40 px-4 py-2 ps-10">
                        {row.children.map((child) => {
                          const childProvider = resolveProvider(child.providerID);
                          const childProviderLabel = childProvider?.name ?? child.providerID;
                          const childValue = metricValue(child, activeSort);
                          const childRelWidth = (childValue / maxMetric) * 100;
                          return (
                            <div
                              key={`${child.providerID}:${child.modelID}:${child.variant ?? ''}`}
                              className={cn(
                                'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-1',
                                childGridClass,
                              )}
                            >
                              <div className="flex min-w-0 items-center gap-1.5">
                                {child.variant ? (
                                  <span className="shrink-0 rounded bg-interactive-hover px-1.5 py-0.5 typography-micro leading-none text-muted-foreground" dir="auto">
                                    {child.variant}
                                  </span>
                                ) : null}
                                <span className="truncate typography-micro text-muted-foreground" dir="auto">
                                  {childProviderLabel}
                                </span>
                              </div>
                              <div className="order-3 col-span-2 @[38rem]/usage:order-2 @[38rem]/usage:col-span-1">
                                <VolumeBar tokens={child.tokens} relWidth={childRelWidth} sort={activeSort} thin />
                              </div>
                              <div className="order-2 flex items-center gap-3 @[38rem]/usage:order-3 @[38rem]/usage:contents">
                                <span className="text-end typography-micro tabular-nums" dir="auto">
                                  {metricLabel(child, activeSort)}
                                </span>
                                <span className="text-end typography-micro text-muted-foreground tabular-nums" dir="auto">
                                  {formatShare(childValue, totalMetric)}
                                </span>
                                {showCost ? (
                                  <span className="text-end typography-micro text-muted-foreground tabular-nums" dir="auto">
                                    {formatCost(child.cost)}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {hiddenCount > 0 ? (
              <div className="flex justify-center border-t border-edge-muted px-4 py-2">
                <Button type="button" size="sm" variant="ghost" onClick={() => setShowAll((prev) => !prev)}>
                  {showAll
                    ? t('usageStats.models.showLess')
                    : t('usageStats.models.showMore', { count: hiddenCount })}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </section>

      <section className="tr-tile rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-2">
            <h2 className="typography-ui-label font-medium">{t('usageStats.tools.title')}</h2>
            {tools.entry === undefined ? (
              <span className="typography-micro text-muted-foreground">{t('usageStats.tools.caption')}</span>
            ) : null}
          </div>
          {tools.entry === undefined ? (
            <Button type="button" size="sm" variant="outline" onClick={tools.load}>
              {t('usageStats.tools.load')}
            </Button>
          ) : null}
        </div>
        {tools.entry?.loading === true ? (
          <div className="mt-3 flex items-center gap-2 typography-ui-label text-muted-foreground">
            <Spinner aria-label={t('usageStats.tools.load')} />
            <span>{t('usageStats.loading')}</span>
          </div>
        ) : null}
        {tools.entry?.error ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="typography-ui-label text-status-error" dir="auto">{t('usageStats.tools.loadFailed')}</span>
            <span className="typography-ui-label text-muted-foreground" dir="auto">{tools.entry.error}</span>
            <Button type="button" size="sm" variant="secondary" onClick={tools.load}>
              {t('usageStats.error.retry')}
            </Button>
          </div>
        ) : null}
        {totals && !tools.entry?.error ? (
          <div className="mt-3 flex flex-col gap-3">
            <div className="border-y border-edge-muted">
              <div className="grid grid-cols-2 @[38rem]/usage:grid-cols-4">
                {[
                  { label: t('usageStats.tools.calls'), value: formatCompactNumber(totals.calls) },
                  { label: t('usageStats.tools.successRate'), value: successRate === null ? '—' : `${Math.round(successRate * 100)}%` },
                  { label: t('usageStats.tools.failed'), value: formatCompactNumber(totals.failed) },
                  { label: t('usageStats.tools.unfinished'), value: formatCompactNumber(totals.unfinished) },
                ].map((item, index) => (
                  <div
                    key={item.label}
                    className={cn(
                      'py-2.5',
                      index > 0 && '@[38rem]/usage:ps-3.5',
                      index < 3 && '@[38rem]/usage:pe-3.5 @[38rem]/usage:border-e @[38rem]/usage:border-edge-muted',
                      index % 2 === 0 ? 'pe-3 border-e border-edge-muted' : 'ps-3',
                      index < 2 && 'border-b border-edge-muted @[38rem]/usage:border-b-0',
                    )}
                  >
                    <div className="typography-micro text-muted-foreground">{item.label}</div>
                    <div className="mt-0.5 typography-ui-label font-semibold tabular-nums" dir="auto">{item.value}</div>
                  </div>
                ))}
              </div>
              {totals.calls > 0 ? (
                <div className="pb-2.5">
                  <div className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)]">
                    <span
                      className="block h-full bg-status-success"
                      style={{ width: `${(totals.succeeded / totals.calls) * 100}%` }}
                    />
                    <span
                      className="block h-full bg-status-error"
                      style={{ width: `${(totals.failed / totals.calls) * 100}%` }}
                    />
                  </div>
                </div>
              ) : null}
            </div>
            {toolDetail?.mode === 'detail' && toolDetail.usage.length > 0 ? (
              <div className="flex flex-col gap-2 pt-1">
                {toolDetail.usage.slice(0, 8).map((tool) => {
                  const widthPct = (tool.calls / maxToolCalls) * 100;
                  const succeededPct = tool.calls > 0 ? (tool.succeeded / tool.calls) * 100 : 0;
                  const failedPct = tool.calls > 0 ? (tool.failed / tool.calls) * 100 : 0;
                  return (
                    <div key={tool.name} className="grid grid-cols-[minmax(96px,140px)_1fr_auto] items-center gap-3">
                      <span className="truncate font-mono typography-micro" dir="auto">{tool.name}</span>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-interactive-hover">
                        <div className="flex h-full gap-0.5 overflow-hidden rounded-full" style={{ width: `${Math.max(1.8, widthPct)}%` }}>
                          <span className="block h-full bg-status-success" style={{ width: `${succeededPct}%` }} />
                          <span className="block h-full bg-status-error" style={{ width: `${failedPct}%` }} />
                        </div>
                      </div>
                      <span className="shrink-0 text-end typography-micro text-muted-foreground tabular-nums" dir="auto">
                        {tool.durationP50 === null
                          ? t('usageStats.tools.rowStatsNoDuration', { count: tool.calls })
                          : t('usageStats.tools.rowStats', { count: tool.calls, duration: formatDuration(tool.durationP50) })}
                      </span>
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
