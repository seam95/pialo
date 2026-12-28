import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { SettingsChipGroup } from '@/components/sections/shared/SettingsSection';
import { useProjectsInSidebarOrder } from '@/components/session/sidebar/list/useProjectsInSidebarOrder';
import { Button } from '@/components/ui/button';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { useUsageStats } from '@/hooks/useUsageStats';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { formatCompactNumber } from '@/lib/numberFormat';
import { formatDateTime, formatTime } from '@/lib/timeFormat';
import { cn } from '@/lib/utils';
import { useConfigStore } from '@/stores/useConfigStore';
import { useProjectsStore } from '@/stores/useProjectsStore';

import { UsageActivityChart } from './UsageActivityChart';
import { UsageBreakdownSections } from './UsageBreakdownSections';
import {
  averagePer,
  buildActivitySeries,
  cacheHitRate,
  costPerMillionTokens,
  formatActivityDay,
  hasAnyCost,
  isEmptyReport,
  isSameLocalDay,
  projectDisplayName,
  reasoningShare,
  tokenSegments,
  USAGE_RANGES,
  type ActivityBar,
  type TokenSegmentKey,
  type UsageRange,
} from './usageStatsModel';

const ALL_PROJECTS = '__all__';

const RANGE_LABEL_KEYS = {
  '1d': 'usageStats.range.1d',
  '7d': 'usageStats.range.7d',
  '30d': 'usageStats.range.30d',
  '90d': 'usageStats.range.90d',
  all: 'usageStats.range.all',
} satisfies Record<UsageRange, I18nKey>;

const SEGMENT_CLASS = {
  input: 'bg-chart-1',
  output: 'bg-chart-2',
  cacheRead: 'bg-chart-muted',
  cacheWrite: 'bg-chart-3',
} satisfies Record<TokenSegmentKey, string>;

const TOKEN_LABEL_KEYS = {
  input: 'usageStats.tokens.input',
  output: 'usageStats.tokens.output',
  cacheRead: 'usageStats.tokens.cacheRead',
  cacheWrite: 'usageStats.tokens.cacheWrite',
} satisfies Record<TokenSegmentKey, I18nKey>;

const TOKEN_DISPLAY_ORDER: readonly TokenSegmentKey[] = ['cacheRead', 'input', 'output', 'cacheWrite'];

const formatCost = (value: number): string => `$${value.toFixed(2)}`;

const formatPercent = (value: number | null): string => (value === null ? '—' : `${Math.round(value * 100)}%`);

const formatCostOrDash = (value: number | null): string => (value === null ? '—' : formatCost(value));

const formatCompactOrDash = (value: number | null): string => (value === null ? '—' : formatCompactNumber(value));

const formatDecimalOrDash = (value: number | null): string => (
  value === null ? '—' : (Number.isInteger(value) ? String(value) : value.toFixed(1))
);

const formatShare = (share: number, value: number): string => {
  if (value <= 0) return '0%';
  const pct = share * 100;
  return pct < 1 ? '<1%' : `${Math.round(pct)}%`;
};

interface UsageStatsViewProps {
  className?: string;
}

export function UsageStatsView({ className }: UsageStatsViewProps): React.ReactNode {
  const { t } = useI18n();
  const [range, setRange] = React.useState<UsageRange>('30d');
  const [projectId, setProjectId] = React.useState<string | null>(null);
  const [hoveredBar, setHoveredBar] = React.useState<ActivityBar | null>(null);
  const projects = useProjectsInSidebarOrder(useProjectsStore((state) => state.projects));
  const providers = useConfigStore((state) => state.providers);
  const directoryScoped = useConfigStore((state) => state.directoryScoped);
  const settingsOnlyProviders = useConfigStore((state) => state.settingsOnlyProviders);

  const resolveProvider = React.useCallback((providerID: string) => {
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

  const activeProjectId = projectId !== null && projects.some((project) => project.id === projectId) ? projectId : null;
  const activeProject = activeProjectId === null ? undefined : projects.find((project) => project.id === activeProjectId);
  const { entry, refresh, tools } = useUsageStats({ range, projectId: activeProjectId });
  const stats = entry?.stats;
  const loadingFirst = entry === undefined || (entry.loading && stats === undefined && !entry.unsupported);
  const series = React.useMemo(
    () => (stats ? buildActivitySeries(stats) : { bars: [], weekly: false, hasBreakdown: false, topModels: [], hasOther: false }),
    [stats],
  );

  const peakBar = React.useMemo(() => {
    let peak: ActivityBar | null = null;
    for (const bar of series.bars) {
      if (peak === null || bar.tokens > peak.tokens) peak = bar;
    }
    return peak && peak.tokens > 0 ? peak : null;
  }, [series.bars]);

  const updatedLabel = stats !== undefined && entry?.fetchedAt !== undefined
    ? isSameLocalDay(entry.fetchedAt, Date.now())
      ? formatTime(entry.fetchedAt)
      : formatDateTime(entry.fetchedAt, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    : null;

  const showCost = stats !== undefined && hasAnyCost(stats);

  const kpis = stats === undefined ? [] : [
    {
      key: 'tokens',
      label: t('usageStats.metric.tokens'),
      value: formatCompactNumber(stats.tokens.total),
      detail: t('usageStats.metric.tokensBreakdown', {
        input: formatCompactNumber(stats.tokens.input),
        output: formatCompactNumber(stats.tokens.output),
        cache: formatCompactNumber(stats.tokens.cacheRead + stats.tokens.cacheWrite),
      }),
    },
    ...(showCost
      ? [
          {
            key: 'cost',
            label: t('usageStats.metric.cost'),
            value: formatCost(stats.cost),
            detail: costPerMillionTokens(stats.cost, stats.tokens) === null
              ? undefined
              : t('usageStats.metric.costPerMillion', { cost: formatCost(costPerMillionTokens(stats.cost, stats.tokens)!) }),
          },
          {
            key: 'sessions',
            label: t('usageStats.metric.sessions'),
            value: formatCompactNumber(stats.sessions),
            detail: t('usageStats.metric.sessionsDetail', { subagents: stats.subagents, prompts: stats.prompts }),
          },
        ]
      : [
          {
            key: 'sessions',
            label: t('usageStats.metric.sessions'),
            value: formatCompactNumber(stats.sessions),
            detail: stats.subagents > 0 ? t('usageStats.metric.subagents', { count: stats.subagents }) : undefined,
          },
          {
            key: 'prompts',
            label: t('usageStats.metric.prompts'),
            value: formatCompactNumber(stats.prompts),
            detail: averagePer(stats.prompts, stats.sessions) === null
              ? undefined
              : t('usageStats.metric.promptsPerSession', { count: formatDecimalOrDash(averagePer(stats.prompts, stats.sessions)) }),
          },
        ]),
    range === '1d'
      ? {
          key: 'steps',
          label: t('usageStats.metric.steps'),
          value: formatCompactNumber(stats.steps),
          detail: averagePer(stats.steps, stats.sessions) === null
            ? undefined
            : `${t('usageStats.efficiency.stepsPerSession')}: ${formatCompactNumber(Math.round(averagePer(stats.steps, stats.sessions)!))}`,
        }
      : {
          key: 'activeDays',
          label: t('usageStats.metric.activeDays'),
          value: formatCompactNumber(stats.activeDays),
          detail: `${t('usageStats.metric.streak')}: ${formatCompactNumber(stats.streak)}`,
        },
  ];

  const orderedSegments = stats === undefined
    ? []
    : TOKEN_DISPLAY_ORDER.map((key) => tokenSegments(stats.tokens).find((segment) => segment.key === key))
      .filter((segment): segment is NonNullable<typeof segment> => segment !== undefined);

  const efficiency = stats === undefined ? [] : [
    { key: 'tokensPerSession', label: t('usageStats.efficiency.tokensPerSession'), value: formatCompactOrDash(averagePer(stats.tokens.total, stats.sessions)) },
    { key: 'stepsPerSession', label: t('usageStats.efficiency.stepsPerSession'), value: formatCompactOrDash(averagePer(stats.steps, stats.sessions)) },
    { key: 'reasoningShare', label: t('usageStats.efficiency.reasoningShare'), value: formatPercent(reasoningShare(stats.tokens)) },
    showCost
      ? { key: 'costPerSession', label: t('usageStats.efficiency.costPerSession'), value: formatCostOrDash(averagePer(stats.cost, stats.sessions)) }
      : { key: 'stepsPerPrompt', label: t('usageStats.efficiency.stepsPerPrompt'), value: formatCompactOrDash(averagePer(stats.steps, stats.prompts)) },
  ];

  return (
    <div className={cn('flex h-full min-h-0 flex-col bg-background', className)}>
      <ScrollableOverlay className="min-h-0 flex-1" outerClassName="min-h-0 flex-1" disableHorizontal>
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-4 sm:px-6">
          <div className="flex flex-wrap items-center gap-2">
            <SettingsChipGroup
              aria-label={t('usageStats.range.label')}
              value={range}
              onChange={(next) => {
                setRange(next);
                setHoveredBar(null);
              }}
              options={USAGE_RANGES.map((value) => ({ value, label: t(RANGE_LABEL_KEYS[value]) }))}
            />
            <Select
              value={activeProjectId ?? ALL_PROJECTS}
              onValueChange={(value) => {
                setProjectId(value === ALL_PROJECTS ? null : value);
                setHoveredBar(null);
              }}
            >
              <SelectTrigger className="w-44" aria-label={t('usageStats.scope.label')}>
                <SelectValue>
                  {activeProject === undefined ? t('usageStats.scope.all') : projectDisplayName(activeProject)}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_PROJECTS}>{t('usageStats.scope.all')}</SelectItem>
                {projects.map((project) => (
                  <SelectItem key={project.id} value={project.id}>{projectDisplayName(project)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="ms-auto flex items-center gap-2">
              {updatedLabel !== null ? (
                <span className="typography-micro text-muted-foreground" dir="auto">
                  {entry?.error
                    ? t('usageStats.refresh.failed', { time: updatedLabel })
                    : t('usageStats.refresh.updated', { time: updatedLabel })}
                </span>
              ) : null}
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={t('usageStats.refresh.action')}
                title={t('usageStats.refresh.action')}
                disabled={entry?.loading === true}
                onClick={refresh}
              >
                <Icon name="refresh" className={cn('size-4', entry?.loading === true && 'animate-spin')} />
              </Button>
            </div>
          </div>

          {loadingFirst ? (
            <div className="flex items-center justify-center gap-2 py-16 typography-body text-muted-foreground">
              <Spinner aria-label={t('usageStats.loading')} />
              <span>{t('usageStats.loading')}</span>
            </div>
          ) : null}

          {!loadingFirst && entry?.unsupported === true ? (
            <div className="tr-tile rounded-lg p-6">
              <p className="typography-ui-label font-medium">{t('usageStats.error.title')}</p>
              <p className="mt-1 typography-body text-muted-foreground" dir="auto">{t('usageStats.error.unsupported')}</p>
            </div>
          ) : null}

          {!loadingFirst && entry?.unsupported !== true && entry?.error !== undefined && stats === undefined ? (
            <div className="tr-tile rounded-lg p-6">
              <p className="typography-ui-label font-medium">{t('usageStats.error.title')}</p>
              <p className="mt-1 typography-body text-muted-foreground" dir="auto">{entry.error}</p>
              <Button type="button" className="mt-3" size="sm" variant="secondary" onClick={refresh}>
                {t('usageStats.error.retry')}
              </Button>
            </div>
          ) : null}

          {stats !== undefined && isEmptyReport(stats) ? (
            <div className="tr-tile rounded-lg p-10 text-center">
              <p className="typography-ui-label font-medium">{t('usageStats.empty.title')}</p>
              <p className="mt-1 typography-body text-muted-foreground">{t('usageStats.empty.description')}</p>
            </div>
          ) : null}

          {stats !== undefined && !isEmptyReport(stats) ? (
            <>
              <section className="tr-tile grid grid-cols-2 overflow-hidden rounded-lg sm:grid-cols-[minmax(0,1.5fr)_minmax(0,0.75fr)_minmax(0,0.85fr)_minmax(0,0.9fr)]">
                {kpis.map((metric, index) => (
                  <div
                    key={metric.key}
                    className={cn(
                      'px-4 py-3.5',
                      index < 2 && 'border-b border-edge-muted sm:border-b-0',
                      index % 2 === 0 && 'border-e border-edge-muted',
                      index < 3 && 'sm:border-e sm:border-edge-muted',
                    )}
                  >
                    <div className="typography-micro text-muted-foreground">{metric.label}</div>
                    <div className="mt-1 typography-ui-header font-semibold tabular-nums leading-tight" dir="auto">
                      {metric.value}
                    </div>
                    {metric.detail ? (
                      <div className="mt-1 truncate typography-micro text-muted-foreground tabular-nums" dir="auto">
                        {metric.detail}
                      </div>
                    ) : null}
                  </div>
                ))}
              </section>

              {range !== '1d' && series.bars.length > 0 ? (
                <section className="tr-tile rounded-lg p-4">
                  <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                    <div className="flex flex-wrap items-baseline gap-2.5">
                      <h2 className="typography-ui-label font-medium">
                        {series.weekly ? t('usageStats.activity.titleWeekly') : t('usageStats.activity.titleDaily')}
                      </h2>
                      {peakBar ? (
                        <span className="typography-micro text-muted-foreground tabular-nums" dir="auto">
                          {t('usageStats.activity.peak', {
                            value: formatCompactNumber(peakBar.tokens),
                            date: formatActivityDay(peakBar.date),
                          })}
                        </span>
                      ) : null}
                    </div>
                    <span
                      className={cn('typography-micro tabular-nums', hoveredBar ? 'text-foreground' : 'text-muted-foreground')}
                      dir="auto"
                    >
                      {hoveredBar
                        ? t('usageStats.activity.barLabel', {
                            date: formatActivityDay(hoveredBar.date),
                            tokens: formatCompactNumber(hoveredBar.tokens),
                          })
                        : t('usageStats.activity.hoverHint')}
                    </span>
                  </div>
                  <UsageActivityChart
                    series={series}
                    resolveProvider={resolveProvider}
                    onActiveBarChange={setHoveredBar}
                  />
                </section>
              ) : null}

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                {stats.tokens.total > 0 ? (
                  <section className="tr-tile flex flex-col justify-between rounded-lg p-4 lg:col-span-7">
                    <div className="flex flex-col gap-3">
                      <div className="flex items-baseline justify-between gap-2">
                        <h2 className="typography-ui-label font-medium">{t('usageStats.tokens.title')}</h2>
                        <div className="flex items-baseline gap-1.5">
                          <span className="typography-micro text-muted-foreground">{t('usageStats.efficiency.cacheHitRate')}</span>
                          <span className="typography-ui-section font-semibold tabular-nums" dir="auto">
                            {formatPercent(cacheHitRate(stats.tokens))}
                          </span>
                        </div>
                      </div>
                      <div className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-interactive-hover">
                        {orderedSegments.filter((segment) => segment.value > 0).map((segment) => (
                          <span
                            key={segment.key}
                            className={cn('block h-full first:rounded-s-full last:rounded-e-full', SEGMENT_CLASS[segment.key])}
                            style={{ width: `${Math.max(segment.share * 100, 1.2)}%` }}
                          />
                        ))}
                      </div>
                    </div>
                    <div className="mt-4 grid grid-cols-1 gap-x-6 gap-y-2.5 sm:grid-cols-2">
                      {orderedSegments.map((segment) => (
                        <div key={segment.key} className="flex items-center justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-2">
                            <span className={cn('size-2.5 shrink-0 rounded-[3px]', SEGMENT_CLASS[segment.key])} />
                            <span className="truncate typography-micro text-muted-foreground">
                              {t(TOKEN_LABEL_KEYS[segment.key])}
                            </span>
                          </span>
                          <span className="shrink-0 typography-micro font-medium tabular-nums" dir="auto">
                            {t('usageStats.tokens.legendValue', {
                              value: formatCompactNumber(segment.value),
                              share: formatShare(segment.share, segment.value),
                            })}
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>
                ) : null}

                <section className={cn('tr-tile rounded-lg p-4', stats.tokens.total > 0 ? 'lg:col-span-5' : 'lg:col-span-12')}>
                  <div className="mb-3 flex items-baseline justify-between gap-2">
                    <h2 className="typography-ui-label font-medium">{t('usageStats.efficiency.title')}</h2>
                    {!showCost ? (
                      <span className="typography-micro text-muted-foreground">{t('usageStats.efficiency.noPricing')}</span>
                    ) : null}
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
                    {efficiency.map((item) => (
                      <div key={item.key}>
                        <div className="typography-micro text-muted-foreground">{item.label}</div>
                        <div className="mt-0.5 typography-ui-section font-semibold tabular-nums" dir="auto">{item.value}</div>
                      </div>
                    ))}
                  </div>
                </section>
              </div>

              <UsageBreakdownSections stats={stats} tools={tools} resolveProvider={resolveProvider} />
            </>
          ) : null}
        </div>
      </ScrollableOverlay>
    </div>
  );
}
