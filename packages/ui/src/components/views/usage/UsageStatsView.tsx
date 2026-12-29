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
import { getProviderModelDisplayName } from '@/lib/modelDisplay';
import { formatCompactNumber } from '@/lib/numberFormat';
import { formatDateTime, formatTime } from '@/lib/timeFormat';
import { cn } from '@/lib/utils';
import { useConfigStore } from '@/stores/useConfigStore';
import { useProjectsStore } from '@/stores/useProjectsStore';

import { UsageActivityChart } from './UsageActivityChart';
import { UsageBreakdownSections } from './UsageBreakdownSections';
import {
  activeDayLevels,
  averagePer,
  buildActivitySeries,
  cacheHitRate,
  costPerMillionTokens,
  formatActivityDay,
  hasAnyCost,
  isEmptyReport,
  isSameLocalDay,
  periodDelta,
  projectDisplayName,
  reasoningShare,
  tokenSegments,
  USAGE_RANGES,
  type ActivityBar,
  type ActivityStackKey,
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

const STACK_DOT_CLASS = {
  top1: 'size-2 rounded-none bg-chart-1',
  top2: 'size-2 rounded-full bg-chart-2',
  other: 'size-2 rounded-none border border-edge-strong bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--foreground)_18%,transparent)_0_2px,var(--chart-muted)_2px_4px)]',
} satisfies Record<ActivityStackKey, string>;

const ACTIVE_LEVEL_CLASS = [
  'bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)]',
  'bg-chart-1/35',
  'bg-chart-1/65',
  'bg-chart-1',
] as const;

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

const formatDeltaBadge = (delta: number) => {
  const pct = Math.round(delta * 100);
  if (pct === 0) return { text: '0%', positive: false };
  if (pct > 999) return { text: '+999%+', positive: true };
  if (pct < -999) return { text: '−999%', positive: false };
  return pct > 0
    ? { text: `+${pct}%`, positive: true }
    : { text: `−${Math.abs(pct)}%`, positive: false };
};

function TokenSparkline({ bars }: { bars: readonly ActivityBar[] }): React.ReactNode {
  const gradientId = React.useId();
  if (bars.length < 2) return null;
  const max = Math.max(1, ...bars.map((bar) => bar.tokens));
  const width = 96;
  const height = 24;
  const padY = 2.5;
  const plotHeight = height - padY * 2;
  const points = bars.map((bar, index) => {
    const x = (index / (bars.length - 1)) * width;
    const y = padY + plotHeight - (bar.tokens / max) * plotHeight;
    return [x, y] as const;
  });
  const line = points.map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const area = `${line} L${width} ${height} L0 ${height} Z`;
  const last = points[points.length - 1];
  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${width} ${height}`}
      className="h-5 w-full max-w-20 shrink-0 overflow-visible @[46rem]/usage:h-6 @[46rem]/usage:w-20"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="var(--chart-1)" stopOpacity="0.22" />
          <stop offset="100%" stopColor="var(--chart-1)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradientId})`} />
      <path d={line} fill="none" stroke="var(--chart-1)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      {last ? <circle cx={last[0]} cy={last[1]} r="2" fill="var(--chart-1)" /> : null}
    </svg>
  );
}

function ActiveDaysStrip({ bars, title }: { bars: readonly ActivityBar[]; title: string }): React.ReactNode {
  const levels = activeDayLevels(bars);
  if (levels.length < 2) return null;
  return (
    <div dir="ltr" role="img" aria-label={title} className="mt-1.5 flex h-1.5 w-full items-end gap-[2px]">
      {levels.map((level, index) => {
        const bar = bars[index];
        return (
          <span
            key={index}
            title={bar ? `${formatActivityDay(bar.date)} · ${formatCompactNumber(bar.tokens)}` : undefined}
            className={cn(
              'flex-1 rounded-full',
              level === 0 ? 'h-[2px]' : level === 1 ? 'h-[3px]' : level === 2 ? 'h-[4.5px]' : 'h-full',
              ACTIVE_LEVEL_CLASS[level],
            )}
          />
        );
      })}
    </div>
  );
}

interface UsageStatsViewProps {
  className?: string;
  onStartSession?: () => void;
}

export function UsageStatsView({ className, onStartSession }: UsageStatsViewProps): React.ReactNode {
  const { t } = useI18n();
  const [range, setRange] = React.useState<UsageRange>('30d');
  const [projectId, setProjectId] = React.useState<string | null>(null);
  const [activeBarDate, setActiveBarDate] = React.useState<string | null>(null);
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
  const previousStats = entry?.previousStats;
  const loadingFirst = entry === undefined || (entry.loading && stats === undefined && !entry.unsupported);
  const series = React.useMemo(
    () => (stats ? buildActivitySeries(stats) : { bars: [], weekly: false, hasBreakdown: false, topModels: [], hasOther: false }),
    [stats],
  );

  const hoveredBar = React.useMemo(
    () => (activeBarDate === null ? null : (series.bars.find((bar) => bar.date === activeBarDate) ?? null)),
    [activeBarDate, series.bars],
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
      delta: periodDelta(stats.tokens.total, previousStats?.tokens.total),
      previousLabel: previousStats ? formatCompactNumber(previousStats.tokens.total) : undefined,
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
            delta: periodDelta(stats.cost, previousStats?.cost),
            previousLabel: previousStats ? formatCost(previousStats.cost) : undefined,
            detail: costPerMillionTokens(stats.cost, stats.tokens) === null
              ? undefined
              : t('usageStats.metric.costPerMillion', { cost: formatCost(costPerMillionTokens(stats.cost, stats.tokens)!) }),
          },
          {
            key: 'sessions',
            label: t('usageStats.metric.sessions'),
            value: formatCompactNumber(stats.sessions),
            delta: periodDelta(stats.sessions, previousStats?.sessions),
            previousLabel: previousStats ? formatCompactNumber(previousStats.sessions) : undefined,
            detail: t('usageStats.metric.sessionsDetail', { subagents: stats.subagents, prompts: stats.prompts }),
          },
        ]
      : [
          {
            key: 'sessions',
            label: t('usageStats.metric.sessions'),
            value: formatCompactNumber(stats.sessions),
            delta: periodDelta(stats.sessions, previousStats?.sessions),
            previousLabel: previousStats ? formatCompactNumber(previousStats.sessions) : undefined,
            detail: stats.subagents > 0 ? t('usageStats.metric.subagents', { count: stats.subagents }) : undefined,
          },
          {
            key: 'prompts',
            label: t('usageStats.metric.prompts'),
            value: formatCompactNumber(stats.prompts),
            delta: periodDelta(stats.prompts, previousStats?.prompts),
            previousLabel: previousStats ? formatCompactNumber(previousStats.prompts) : undefined,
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
          delta: periodDelta(stats.steps, previousStats?.steps),
          previousLabel: previousStats ? formatCompactNumber(previousStats.steps) : undefined,
          detail: averagePer(stats.steps, stats.sessions) === null
            ? undefined
            : `${t('usageStats.efficiency.stepsPerSession')}: ${formatCompactNumber(Math.round(averagePer(stats.steps, stats.sessions)!))}`,
        }
      : {
          key: 'activeDays',
          label: t('usageStats.metric.activeDays'),
          value: formatCompactNumber(stats.activeDays),
          delta: periodDelta(stats.activeDays, previousStats?.activeDays),
          previousLabel: previousStats ? formatCompactNumber(previousStats.activeDays) : undefined,
          detail: `${t('usageStats.metric.streak')}: ${formatCompactNumber(stats.streak)}`,
        },
  ];

  const hoveredSegments = React.useMemo(() => {
    if (!hoveredBar || !series.hasBreakdown || hoveredBar.segments.length === 0) return [];
    const modelByKey = new Map(series.topModels.map((model) => [model.key, model]));
    return hoveredBar.segments.map((segment) => {
      const model = segment.key === 'other' ? undefined : modelByKey.get(segment.key);
      const label = model
        ? getProviderModelDisplayName(resolveProvider(model.providerID), model.modelID)
        : t('usageStats.activity.otherModels');
      return {
        key: segment.key,
        label,
        tokens: segment.tokens,
        share: hoveredBar.tokens > 0 ? segment.tokens / hoveredBar.tokens : 0,
      };
    });
  }, [hoveredBar, resolveProvider, series.hasBreakdown, series.topModels, t]);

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
      <ScrollableOverlay className="min-h-0 flex-1 @container/usage" outerClassName="min-h-0 flex-1" disableHorizontal>
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-4 @[36rem]/usage:px-6">
          <div className="flex flex-wrap items-center gap-2">
            <SettingsChipGroup
              aria-label={t('usageStats.range.label')}
              value={range}
              onChange={(next) => {
                setRange(next);
                setActiveBarDate(null);
              }}
              options={USAGE_RANGES.map((value) => ({ value, label: t(RANGE_LABEL_KEYS[value]) }))}
            />
            <Select
              value={activeProjectId ?? ALL_PROJECTS}
              onValueChange={(value) => {
                setProjectId(value === ALL_PROJECTS ? null : value);
                setActiveBarDate(null);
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
            <div className="flex items-center justify-center gap-2 py-16 typography-ui-label text-muted-foreground">
              <Spinner aria-label={t('usageStats.loading')} />
              <span>{t('usageStats.loading')}</span>
            </div>
          ) : null}

          {!loadingFirst && entry?.unsupported === true ? (
            <div className="tr-tile rounded-lg p-6">
              <p className="typography-ui-label font-medium">{t('usageStats.error.title')}</p>
              <p className="mt-1 typography-ui-label text-muted-foreground" dir="auto">{t('usageStats.error.unsupported')}</p>
            </div>
          ) : null}

          {!loadingFirst && entry?.unsupported !== true && entry?.error !== undefined && stats === undefined ? (
            <div className="tr-tile rounded-lg p-6">
              <p className="typography-ui-label font-medium">{t('usageStats.error.title')}</p>
              <p className="mt-1 typography-ui-label text-muted-foreground" dir="auto">{entry.error}</p>
              <Button type="button" className="mt-3" size="sm" variant="secondary" onClick={refresh}>
                {t('usageStats.error.retry')}
              </Button>
            </div>
          ) : null}

          {stats !== undefined && isEmptyReport(stats) ? (
            <div className="tr-tile flex flex-col items-center rounded-lg px-6 py-10 text-center">
              <p className="typography-ui-label font-medium text-foreground">{t('usageStats.empty.title')}</p>
              <p className="mt-1.5 max-w-md typography-ui-label text-muted-foreground">
                {t(range === 'all' && activeProjectId === null
                  ? 'usageStats.empty.allTimeDescription'
                  : 'usageStats.empty.description')}
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {range !== 'all' ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setRange('all');
                      setActiveBarDate(null);
                    }}
                  >
                    {t('usageStats.empty.showAllTime')}
                  </Button>
                ) : null}
                {activeProjectId !== null ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setProjectId(null);
                      setActiveBarDate(null);
                    }}
                  >
                    {t('usageStats.empty.showAllProjects')}
                  </Button>
                ) : null}
                {onStartSession ? (
                  <Button
                    type="button"
                    size="sm"
                    variant={range === 'all' && activeProjectId === null ? 'default' : 'ghost'}
                    onClick={onStartSession}
                  >
                    <Icon name="chat-new" className="size-3.5" />
                    {t('usageStats.empty.startSession')}
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}

          {stats !== undefined && !isEmptyReport(stats) ? (
            <>
              <section className="tr-tile grid grid-cols-1 overflow-hidden rounded-lg @[26rem]/usage:grid-cols-2 @[46rem]/usage:grid-cols-[minmax(0,1.5fr)_minmax(0,0.75fr)_minmax(0,0.85fr)_minmax(0,0.9fr)]">
                {kpis.map((metric, index) => {
                  const badge = metric.delta !== null && metric.previousLabel !== undefined
                    ? formatDeltaBadge(metric.delta)
                    : null;
                  return (
                  <div
                    key={metric.key}
                    className={cn(
                      'flex flex-col justify-between px-4 py-3.5',
                      index < 3 && 'border-b border-edge-muted @[26rem]/usage:border-b-0',
                      index < 2 && '@[26rem]/usage:border-b @[46rem]/usage:border-b-0',
                      index % 2 === 0 && '@[26rem]/usage:border-e @[26rem]/usage:border-edge-muted',
                      index < 3 && '@[46rem]/usage:border-e @[46rem]/usage:border-edge-muted',
                    )}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate typography-micro text-muted-foreground">{metric.label}</span>
                        {badge && metric.previousLabel !== undefined ? (
                          <span
                            data-kpi-delta={metric.key}
                            title={t('usageStats.metric.previousValue', { value: metric.previousLabel })}
                            className={cn(
                              'tr-tile-inset shrink-0 rounded-sm px-1.5 py-0.5 typography-micro leading-none tabular-nums',
                              badge.positive ? 'font-medium text-foreground' : 'text-muted-foreground',
                            )}
                            dir="ltr"
                          >
                            {badge.text}
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-1 flex flex-col items-start gap-1.5 @[46rem]/usage:flex-row @[46rem]/usage:items-end @[46rem]/usage:justify-between @[46rem]/usage:gap-3">
                        <div className="min-w-0 max-w-full truncate text-xl font-semibold tabular-nums leading-tight tracking-[-0.015em]" dir="auto">
                          {metric.value}
                        </div>
                        {metric.key === 'tokens' && range !== '1d' ? (
                          <TokenSparkline bars={series.bars} />
                        ) : null}
                      </div>
                      {metric.key === 'activeDays' && range !== '1d' && !series.weekly ? (
                        <ActiveDaysStrip bars={series.bars} title={metric.label} />
                      ) : null}
                    </div>
                    {metric.detail ? (
                      <div className="mt-1 truncate typography-micro text-muted-foreground tabular-nums" dir="auto">
                        {metric.detail}
                      </div>
                    ) : null}
                  </div>
                  );
                })}
              </section>

              {range !== '1d' && series.bars.length > 0 ? (
                <section className="tr-tile rounded-lg p-4">
                  <div className="mb-3 flex flex-col gap-1 @[34rem]/usage:flex-row @[34rem]/usage:items-baseline @[34rem]/usage:justify-between @[34rem]/usage:gap-3">
                    <div className="flex shrink-0 flex-wrap items-baseline gap-2.5">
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
                    <div className="flex h-5 min-w-0 items-center overflow-hidden @[34rem]/usage:justify-end">
                      {hoveredBar && hoveredSegments.length > 0 ? (
                        <div className="flex min-w-0 items-center gap-x-2.5 overflow-hidden whitespace-nowrap typography-micro tabular-nums">
                          {hoveredSegments.map((segment) => (
                            <span
                              key={segment.key}
                              title={`${segment.label} · ${formatCompactNumber(segment.tokens)} (${formatShare(segment.share, segment.tokens)})`}
                              className="inline-flex min-w-0 items-center gap-1"
                            >
                              <span className={cn('shrink-0', STACK_DOT_CLASS[segment.key])} />
                              <span className="max-w-24 truncate text-muted-foreground" dir="auto">{segment.label}</span>
                              <span className="shrink-0 font-medium text-foreground" dir="ltr">
                                {formatCompactNumber(segment.tokens)}
                              </span>
                              <span className="shrink-0 text-muted-foreground" dir="ltr">
                                {formatShare(segment.share, segment.tokens)}
                              </span>
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span
                          className={cn('truncate typography-micro tabular-nums', hoveredBar ? 'text-foreground' : 'text-muted-foreground')}
                          dir="auto"
                        >
                          {hoveredBar
                            ? `${formatActivityDay(hoveredBar.date)} · ${formatShare(stats.tokens.total > 0 ? hoveredBar.tokens / stats.tokens.total : 0, hoveredBar.tokens)}`
                            : t('usageStats.activity.hoverHint')}
                        </span>
                      )}
                    </div>
                  </div>
                  <UsageActivityChart
                    series={series}
                    resolveProvider={resolveProvider}
                    onActiveBarChange={(bar) => setActiveBarDate(bar?.date ?? null)}
                  />
                </section>
              ) : null}

              <div className="grid grid-cols-1 gap-4 @[48rem]/usage:grid-cols-12">
                {stats.tokens.total > 0 ? (
                  <section className="tr-tile flex flex-col justify-between rounded-lg p-4 @[48rem]/usage:col-span-7">
                    <div className="flex flex-col gap-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h2 className="typography-ui-label font-medium">{t('usageStats.tokens.title')}</h2>
                        <div className="flex shrink-0 items-baseline gap-1.5">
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
                    <div className="mt-4 grid grid-cols-1 gap-x-6 gap-y-2.5 @[28rem]/usage:grid-cols-2">
                      {orderedSegments.map((segment) => (
                        <div key={segment.key} className="flex items-center justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-2">
                            <span className={cn('size-2.5 shrink-0 rounded-sm', SEGMENT_CLASS[segment.key])} />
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

                <section className={cn('tr-tile rounded-lg p-4', stats.tokens.total > 0 ? '@[48rem]/usage:col-span-5' : '@[48rem]/usage:col-span-12')}>
                  <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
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
