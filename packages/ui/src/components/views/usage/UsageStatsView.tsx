import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { useProjectsInSidebarOrder } from '@/components/session/sidebar/list/useProjectsInSidebarOrder';
import { SettingsChipGroup } from '@/components/sections/shared/SettingsSection';
import { Button } from '@/components/ui/button';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { useUsageStats } from '@/hooks/useUsageStats';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { formatCompactNumber } from '@/lib/numberFormat';
import { formatDateTime, formatTime } from '@/lib/timeFormat';
import { cn } from '@/lib/utils';
import { useProjectsStore } from '@/stores/useProjectsStore';

import { UsageActivityChart } from './UsageActivityChart';
import { UsageBreakdownSections } from './UsageBreakdownSections';
import {
  averagePer,
  buildActivitySeries,
  cacheHitRate,
  costPerMillionTokens,
  isEmptyReport,
  isSameLocalDay,
  projectDisplayName,
  reasoningShare,
  tokenSegments,
  USAGE_RANGES,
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
  cacheRead: 'bg-chart-3',
  cacheWrite: 'bg-chart-4',
} satisfies Record<TokenSegmentKey, string>;

const TOKEN_LABEL_KEYS = {
  input: 'usageStats.tokens.input',
  output: 'usageStats.tokens.output',
  cacheRead: 'usageStats.tokens.cacheRead',
  cacheWrite: 'usageStats.tokens.cacheWrite',
} satisfies Record<TokenSegmentKey, I18nKey>;

const formatCost = (value: number): string => `$${value.toFixed(2)}`;

const formatPercent = (value: number | null): string => (value === null ? '—' : `${Math.round(value * 100)}%`);

const formatCostOrDash = (value: number | null): string => (value === null ? '—' : formatCost(value));

const formatCompactOrDash = (value: number | null): string => (value === null ? '—' : formatCompactNumber(value));

interface UsageStatsViewProps {
  className?: string;
}

export function UsageStatsView({ className }: UsageStatsViewProps): React.ReactNode {
  const { t } = useI18n();
  const [range, setRange] = React.useState<UsageRange>('30d');
  const [projectId, setProjectId] = React.useState<string | null>(null);
  const projects = useProjectsInSidebarOrder(useProjectsStore((state) => state.projects));
  const activeProjectId = projectId !== null && projects.some((project) => project.id === projectId) ? projectId : null;
  const activeProject = activeProjectId === null ? undefined : projects.find((project) => project.id === activeProjectId);
  const { entry, refresh, tools } = useUsageStats({ range, projectId: activeProjectId });
  const stats = entry?.stats;
  const loadingFirst = entry === undefined || (entry.loading && stats === undefined && !entry.unsupported);
  const series = React.useMemo(
    () => (stats ? buildActivitySeries(stats) : { bars: [], weekly: false }),
    [stats],
  );

  const updatedLabel = stats !== undefined && entry?.fetchedAt !== undefined
    ? isSameLocalDay(entry.fetchedAt, Date.now())
      ? formatTime(entry.fetchedAt)
      : formatDateTime(entry.fetchedAt, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    : null;

  const metrics = stats === undefined ? [] : [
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
      detail: undefined,
    },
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
    {
      key: 'cost',
      label: t('usageStats.metric.cost'),
      value: formatCost(stats.cost),
      detail: undefined,
    },
    ...(range === '1d' ? [] : [
      {
        key: 'activeDays',
        label: t('usageStats.metric.activeDays'),
        value: formatCompactNumber(stats.activeDays),
        detail: undefined,
      },
      {
        key: 'streak',
        label: t('usageStats.metric.streak'),
        value: formatCompactNumber(stats.streak),
        detail: undefined,
      },
    ]),
  ];

  const efficiency = stats === undefined ? [] : [
    { key: 'cacheHitRate', label: t('usageStats.efficiency.cacheHitRate'), value: formatPercent(cacheHitRate(stats.tokens)) },
    { key: 'costPerSession', label: t('usageStats.efficiency.costPerSession'), value: formatCostOrDash(averagePer(stats.cost, stats.sessions)) },
    { key: 'costPerMillion', label: t('usageStats.efficiency.costPerMillion'), value: formatCostOrDash(costPerMillionTokens(stats.cost, stats.tokens)) },
    { key: 'tokensPerSession', label: t('usageStats.efficiency.tokensPerSession'), value: formatCompactOrDash(averagePer(stats.tokens.total, stats.sessions)) },
    { key: 'stepsPerSession', label: t('usageStats.efficiency.stepsPerSession'), value: formatCompactOrDash(averagePer(stats.steps, stats.sessions)) },
    { key: 'reasoningShare', label: t('usageStats.efficiency.reasoningShare'), value: formatPercent(reasoningShare(stats.tokens)) },
  ];

  return (
    <div className={cn('flex h-full min-h-0 flex-col bg-background', className)}>
      <ScrollableOverlay className="min-h-0 flex-1" outerClassName="min-h-0 flex-1" disableHorizontal>
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-4">
          <div className="flex flex-wrap items-center gap-2">
            <SettingsChipGroup
              aria-label={t('usageStats.range.label')}
              value={range}
              onChange={setRange}
              options={USAGE_RANGES.map((value) => ({ value, label: t(RANGE_LABEL_KEYS[value]) }))}
            />
            <Select
              value={activeProjectId ?? ALL_PROJECTS}
              onValueChange={(value) => setProjectId(value === ALL_PROJECTS ? null : value)}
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
              <div className={cn('grid grid-cols-2 gap-3', range === '1d' ? 'md:grid-cols-2' : 'md:grid-cols-3')}>
                {metrics.map((metric) => (
                  <div key={metric.key} className="tr-tile rounded-lg p-3">
                    <div className="typography-micro text-muted-foreground">{metric.label}</div>
                    <div className="mt-0.5 typography-ui-section font-semibold tabular-nums" dir="auto">{metric.value}</div>
                    {metric.detail ? (
                      <div className="mt-0.5 typography-micro text-muted-foreground" dir="auto">{metric.detail}</div>
                    ) : null}
                  </div>
                ))}
              </div>

              {range !== '1d' && series.bars.length > 0 ? (
                <section className="tr-tile rounded-lg p-4">
                  <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="typography-ui-label font-medium">
                      {series.weekly ? t('usageStats.activity.titleWeekly') : t('usageStats.activity.titleDaily')}
                    </h2>
                    <span className="typography-micro text-muted-foreground">
                      {series.weekly ? t('usageStats.activity.captionWeekly') : t('usageStats.activity.captionDaily')}
                    </span>
                  </div>
                  <UsageActivityChart series={series} />
                </section>
              ) : null}

              {stats.tokens.total > 0 ? (
                <section className="tr-tile rounded-lg p-4">
                  <h2 className="typography-ui-label font-medium">{t('usageStats.tokens.title')}</h2>
                  <div className="mt-3 flex h-2 w-full overflow-hidden rounded-full bg-edge">
                    {tokenSegments(stats.tokens).filter((segment) => segment.value > 0).map((segment) => (
                      <span
                        key={segment.key}
                        className={cn('block h-full', SEGMENT_CLASS[segment.key])}
                        style={{ width: `${segment.share * 100}%` }}
                      />
                    ))}
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {tokenSegments(stats.tokens).map((segment) => (
                      <div key={segment.key} className="flex items-center gap-1.5">
                        <span className={cn('size-2 shrink-0 rounded-full', SEGMENT_CLASS[segment.key])} />
                        <span className="min-w-0 truncate typography-micro text-muted-foreground">
                          {t(TOKEN_LABEL_KEYS[segment.key])}
                        </span>
                        <span className="ms-auto shrink-0 typography-micro tabular-nums text-muted-foreground" dir="auto">
                          {t('usageStats.tokens.legendValue', {
                            value: formatCompactNumber(segment.value),
                            share: `${Math.round(segment.share * 100)}%`,
                          })}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}

              <section className="tr-tile rounded-lg p-4">
                <h2 className="typography-ui-label font-medium">{t('usageStats.efficiency.title')}</h2>
                <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3">
                  {efficiency.map((item) => (
                    <div key={item.key}>
                      <div className="typography-micro text-muted-foreground">{item.label}</div>
                      <div className="mt-0.5 typography-ui-label tabular-nums" dir="auto">{item.value}</div>
                    </div>
                  ))}
                </div>
              </section>

              <UsageBreakdownSections stats={stats} tools={tools} />
            </>
          ) : null}
        </div>
      </ScrollableOverlay>
    </div>
  );
}
