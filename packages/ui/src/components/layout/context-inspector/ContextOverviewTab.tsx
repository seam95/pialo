import React from 'react';

import type {
  SessionContextBreakdown,
  SessionStats,
} from '@pialo/contracts';
import { Icon } from '@/components/icon/Icon';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { WorkStatusSegmentedMeter } from '@/components/chat/work-status/WorkStatusSegmentedMeter';
import { formatContextTokens } from '@/components/chat/work-status/contextUsage';
import {
  formatTelemetryDuration,
  formatTelemetryTokens,
} from '@/components/chat/work-status/telemetry';
import type { ContextBreakdownSegment, ContextBreakdownView } from '@/components/chat/work-status/contextBreakdownView';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { formatMoney } from '@/lib/money';
import { cn } from '@/lib/utils';
import {
  aggregateCommandActivity,
  aggregateFileActivity,
  buildOverviewBreakdownGroups,
  buildTrendSeries,
  mergeContextEvents,
  type OverviewBreakdownGroup,
  type OverviewBreakdownGroupId,
  type OverviewBreakdownItem,
  type RequestInspectTarget,
  type SessionMessageRecord,
  type TrendStepPoint,
} from './contextInspectorModel';
import { ContextTrendChart, type TrendMode } from './ContextTrendChart';

type Props = {
  records: readonly SessionMessageRecord[];
  view: ContextBreakdownView | null;
  serverBreakdown: SessionContextBreakdown | null;
  stats: SessionStats | null;
  statsError: string | null;
  reserveTokens: number | null;
  contextWindow: number;
  loadedSkillCount: number;
  partialTailCount: number | null;
  familySlot?: React.ReactNode;
  onInspectTarget: (target: RequestInspectTarget) => void;
  onOpenFile: (path: string) => void;
  onOpenSettings: (page: string) => void;
};

const GROUP_LABEL_KEYS = {
  tool_results: 'contextInspector.overview.group.toolResults',
  assistant: 'contextInspector.overview.group.assistant',
  system: 'contextInspector.overview.group.system',
  tool_defs: 'contextInspector.overview.group.toolDefs',
  user: 'contextInspector.overview.group.user',
} satisfies Record<OverviewBreakdownGroupId, I18nKey>;

const groupLabel = (id: OverviewBreakdownGroupId): I18nKey => GROUP_LABEL_KEYS[id];

const percentText = (value: number | null): string => (
  value === null || !Number.isFinite(value) ? '--' : `${value.toFixed(1)}%`
);

const tokenText = (value: number | null | undefined): string => (
  value === null || value === undefined || !Number.isFinite(value) ? '--' : formatTelemetryTokens(value)
);

const ToggleButton: React.FC<{
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ active, onClick, children }) => (
  <button
    type="button"
    aria-pressed={active}
    onClick={onClick}
    className={cn(
      'rounded-sm px-2 py-0.5 typography-micro transition-colors',
      active
        ? 'bg-[var(--surface-elevated)] text-foreground'
        : 'text-muted-foreground hover:text-foreground',
    )}
  >
    {children}
  </button>
);

const Card: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <section className="tr-tile rounded-[10px] p-3.5">{children}</section>
);

const GroupItemRow: React.FC<{
  item: OverviewBreakdownItem;
  onInspectTarget: (target: RequestInspectTarget) => void;
  onOpenFile: (path: string) => void;
  onOpenSettings: (page: string) => void;
}> = ({ item, onInspectTarget, onOpenFile, onOpenSettings }) => {
  const { t } = useI18n();
  const activeLabel = item.loaded === undefined
    ? null
    : item.loaded
      ? t('contextInspector.overview.active')
      : t('contextInspector.overview.onDemand');
  const detail = item.kind === 'top_tool' && item.calls !== undefined
    ? t('contextInspector.overview.calls', { count: item.calls })
    : activeLabel;

  const content = (
    <>
      <span dir={item.kind === 'instruction_file' || item.kind === 'skill' ? 'ltr' : undefined} className="min-w-0 flex-1 truncate tr-ui-start-align">
        {item.name}
      </span>
      {detail ? <span className="shrink-0 typography-micro text-muted-foreground">{detail}</span> : null}
      <span className="shrink-0 tabular-nums text-muted-foreground">{formatContextTokens(item.tokens)}</span>
    </>
  );
  const className = 'flex w-full items-center gap-2 py-0.5 text-start typography-micro text-muted-foreground hover:text-foreground';

  if (item.kind === 'instruction_file' || item.kind === 'skill') {
    return (
      <button type="button" className={className} onClick={() => onOpenFile(item.name)}>
        {content}
      </button>
    );
  }
  if (item.kind === 'mcp_instruction' || item.kind === 'mcp_server') {
    return (
      <button type="button" className={className} onClick={() => onOpenSettings('mcp')}>
        {content}
      </button>
    );
  }
  if (item.kind === 'system_tool' || item.kind === 'top_tool') {
    return (
      <button type="button" className={className} onClick={() => onInspectTarget({ toolName: item.name })}>
        {content}
      </button>
    );
  }
  return <div className={className}>{content}</div>;
};

const GroupRow: React.FC<{
  group: OverviewBreakdownGroup;
  expanded: boolean;
  onToggle: () => void;
  onInspectTarget: (target: RequestInspectTarget) => void;
  onOpenFile: (path: string) => void;
  onOpenSettings: (page: string) => void;
}> = ({ group, expanded, onToggle, onInspectTarget, onOpenFile, onOpenSettings }) => {
  const { t } = useI18n();
  const label = t(groupLabel(group.id));
  const hasItems = group.items.length > 0;
  const isUserGroup = group.id === 'user';
  return (
    <div>
      <button
        type="button"
        aria-label={label}
        aria-expanded={hasItems ? expanded : undefined}
        className="flex w-full items-center gap-2 py-0.5 text-start typography-micro text-muted-foreground hover:text-foreground"
        onClick={() => {
          if (isUserGroup) {
            onInspectTarget({ category: 'user' });
            return;
          }
          if (hasItems) onToggle();
        }}
      >
        {hasItems && !isUserGroup ? (
          <Icon name={expanded ? 'arrow-down-s' : 'arrow-right-s'} className="size-3 shrink-0" />
        ) : (
          <span className="size-3 shrink-0" />
        )}
        <span className="size-2.5 shrink-0 rounded-[2.5px]" style={{ backgroundColor: group.color }} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="shrink-0 tabular-nums">{formatContextTokens(group.tokens)}</span>
        <span className="w-11 shrink-0 text-end tabular-nums">{percentText(group.percent)}</span>
      </button>
      {expanded && hasItems ? (
        <div className="mt-1 space-y-0.5 ps-7">
          {group.items.map((item) => (
            <GroupItemRow
              key={item.id}
              item={item}
              onInspectTarget={onInspectTarget}
              onOpenFile={onOpenFile}
              onOpenSettings={onOpenSettings}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
};

const CurrentContextCard: React.FC<Omit<Props, 'stats' | 'statsError' | 'partialTailCount' | 'events' | 'familySlot'>> = ({
  view,
  serverBreakdown,
  reserveTokens,
  contextWindow,
  loadedSkillCount,
  onInspectTarget,
  onOpenFile,
  onOpenSettings,
}) => {
  const { t } = useI18n();
  const [expanded, setExpanded] = React.useState<Partial<Record<OverviewBreakdownGroupId, boolean>>>({});
  const [focusedSegment, setFocusedSegment] = React.useState<string | null>(null);
  const model = React.useMemo(
    () => buildOverviewBreakdownGroups(view, serverBreakdown, loadedSkillCount),
    [loadedSkillCount, serverBreakdown, view],
  );
  const compacted = view?.compacted ?? false;
  const usedTokens = view?.totalTokens ?? 0;
  const windowTokens = view?.contextWindow ?? contextWindow;
  const percentUsed = view?.percentUsed ?? null;
  const reserve = reserveTokens !== null && windowTokens > 0 ? (reserveTokens / windowTokens) * 100 : 0;
  const segments = React.useMemo<ContextBreakdownSegment[]>(() => {
    const groups = model.groups.map((group) => ({
      // SAFETY: the segment meter only reads the id as a key and a hover target, and these ids are unique group names.
      id: group.id as ContextBreakdownSegment['id'],
      tokens: group.tokens,
      percent: windowTokens > 0 ? (group.tokens / windowTokens) * 100 : 0,
      color: group.color,
    }));
    if (model.sinceLastUpdateTokens > 0 && windowTokens > 0) {
      groups.push({
        id: 'since_last_update',
        tokens: model.sinceLastUpdateTokens,
        percent: (model.sinceLastUpdateTokens / windowTokens) * 100,
        color: 'color-mix(in srgb, var(--foreground) 32%, transparent)',
      });
    }
    return groups;
  }, [model.groups, model.sinceLastUpdateTokens, windowTokens]);
  const remaining = Math.max(0, windowTokens - usedTokens);

  return (
    <Card>
      {compacted ? (
        <div className="typography-ui-label text-foreground">{t('contextInspector.window.compacted')}</div>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="typography-ui-label tabular-nums text-foreground">
              {formatContextTokens(usedTokens)} / {formatContextTokens(windowTokens)}
            </span>
            <span
              className={cn(
                'typography-ui-label tabular-nums',
                percentUsed !== null && percentUsed >= 92
                  ? 'text-[var(--status-error)]'
                  : percentUsed !== null && percentUsed >= 85
                    ? 'text-[var(--status-warning)]'
                    : 'text-muted-foreground',
              )}
            >
              {t('contextInspector.window.percent', { percent: percentText(percentUsed).replace('%', '') })}
            </span>
          </div>
          <div className="mt-3">
            <WorkStatusSegmentedMeter
              segments={segments}
              className="mx-0 my-0"
              barHeightClass="h-2"
              reservePercent={reserve}
              reserveTooltip={t('contextInspector.window.reserve')}
              focusedSegmentId={focusedSegment}
              onSegmentHover={setFocusedSegment}
              formatTooltip={(segment) => {
                // SAFETY: this meter receives only the group segments created above, so its ids are group names.
                const groupId = segment.id as OverviewBreakdownGroupId;
                return `${t(groupLabel(groupId))} · ${formatContextTokens(segment.tokens)} (${percentText(segment.percent)})`;
              }}
            />
          </div>
          <div className="mt-1 flex items-center justify-between gap-2 typography-micro text-muted-foreground">
            <span>{model.fallback ? t('contextInspector.overview.fallback') : ''}</span>
            <span className="tabular-nums">
              {t('contextInspector.window.free', { tokens: formatContextTokens(remaining) })}
            </span>
          </div>
          <div className="mt-2 space-y-0.5">
            {model.groups.map((group) => (
              <GroupRow
                key={group.id}
                group={group}
                expanded={expanded[group.id] === true}
                onToggle={() => setExpanded((current) => ({ ...current, [group.id]: !(current[group.id] === true) }))}
                onInspectTarget={onInspectTarget}
                onOpenFile={onOpenFile}
                onOpenSettings={onOpenSettings}
              />
            ))}
            {model.sinceLastUpdateTokens > 0 ? (
              <div className="flex items-center gap-2 py-0.5 typography-micro text-muted-foreground">
                <span className="size-3 shrink-0" />
                <span className="size-2.5 shrink-0 rounded-[2.5px] bg-[color-mix(in_srgb,var(--foreground)_32%,transparent)]" />
                <span className="min-w-0 flex-1 truncate">{t('contextInspector.overview.sinceLastUpdate')}</span>
                <span className="shrink-0 tabular-nums">{formatContextTokens(model.sinceLastUpdateTokens)}</span>
                <span className="w-11 shrink-0 text-end tabular-nums">
                  {percentText(windowTokens > 0 ? (model.sinceLastUpdateTokens / windowTokens) * 100 : null)}
                </span>
              </div>
            ) : null}
          </div>
        </>
      )}
    </Card>
  );
};

const lastTrendStep = (steps: readonly TrendStepPoint[]): TrendStepPoint | null => (
  steps.length > 0 ? steps[steps.length - 1] ?? null : null
);

const UsageTrendCard: React.FC<Pick<Props, 'records' | 'serverBreakdown' | 'stats' | 'statsError' | 'reserveTokens' | 'contextWindow' | 'partialTailCount' | 'onInspectTarget'>> = ({
  records,
  serverBreakdown,
  stats,
  statsError,
  reserveTokens,
  contextWindow,
  partialTailCount,
  onInspectTarget,
}) => {
  const { t } = useI18n();
  const [mode, setMode] = React.useState<'session' | 'recent'>('session');
  const [trendMode, setTrendMode] = React.useState<TrendMode>('stack');
  const [selectedStepId, setSelectedStepId] = React.useState<string | null>(null);
  const steps = React.useMemo(() => buildTrendSeries(records, serverBreakdown), [records, serverBreakdown]);
  const recent = lastTrendStep(steps);
  const cacheMissCount = serverBreakdown?.cacheWaste?.missCount ?? 0;
  const rangeLabel = partialTailCount !== null
    ? t('contextInspector.overview.recentRange', { count: partialTailCount })
    : null;

  const sessionCacheHit = stats !== null
    ? (() => {
        const totalInput = stats.tokens.input + stats.tokens.cacheRead + stats.tokens.cacheWrite;
        return totalInput > 0 ? (stats.tokens.cacheRead / totalInput) * 100 : null;
      })()
    : null;

  const cacheHit = mode === 'session' ? sessionCacheHit : recent?.cacheHitPercent ?? null;
  const cost = mode === 'session' ? stats?.cost ?? null : recent?.cost ?? null;
  const inputTokens = mode === 'session'
    ? stats !== null ? stats.tokens.input + stats.tokens.cacheRead + stats.tokens.cacheWrite : null
    : recent !== null
      ? (recent.cacheReadTokens ?? 0) + (recent.cacheWriteTokens ?? 0) + (recent.uncachedInputTokens ?? 0)
      : null;
  const outputTokens = mode === 'session' ? stats?.tokens.output ?? null : null;
  const duration = mode === 'session' ? null : recent?.durationMs ?? null;

  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <span className="typography-micro text-muted-foreground">{t('contextInspector.usage.title')}</span>
        <div className="flex items-center gap-1">
          <ToggleButton active={mode === 'session'} onClick={() => setMode('session')}>
            {t('contextInspector.overview.total')}
          </ToggleButton>
          <ToggleButton active={mode === 'recent'} onClick={() => setMode('recent')}>
            {t('contextInspector.overview.recent')}
          </ToggleButton>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 @[28rem]:grid-cols-4">
        <button
          type="button"
          className="text-start"
          onClick={() => {
            if (cacheMissCount > 0) onInspectTarget({ latestCacheMiss: true });
          }}
        >
          <div className="typography-micro text-muted-foreground">{t('contextInspector.usage.cacheHit')}</div>
          <div className="mt-0.5 typography-ui-label tabular-nums text-foreground">{percentText(cacheHit)}</div>
          {cacheMissCount > 0 ? (
            <div className="typography-micro tabular-nums text-[var(--status-warning)]">
              {t('contextInspector.overview.cacheMisses', { count: cacheMissCount })}
            </div>
          ) : null}
        </button>
        <div>
          <div className="typography-micro text-muted-foreground">{t('contextInspector.usage.cost')}</div>
          <div className="mt-0.5 typography-ui-label tabular-nums text-foreground">
            {cost === null ? '--' : formatMoney(cost)}
          </div>
        </div>
        <div>
          <div className="typography-micro text-muted-foreground">{t('contextInspector.overview.inOut')}</div>
          <div className="mt-0.5 typography-ui-label tabular-nums text-foreground">
            {tokenText(inputTokens)} / {tokenText(outputTokens)}
          </div>
        </div>
        <div>
          <div className="typography-micro text-muted-foreground">{t('contextInspector.overview.timingRate')}</div>
          <div className="mt-0.5 typography-ui-label tabular-nums text-foreground">
            {mode === 'session'
              ? rangeLabel ?? '--'
              : `${duration === null ? '--' : formatTelemetryDuration(duration)}${
                duration !== null && duration > 0 && recent?.outputTokens !== null && recent?.outputTokens !== undefined
                  ? ` · ${Math.round((recent.outputTokens / duration) * 1_000)} tok/s`
                  : ''
              }`}
          </div>
        </div>
      </div>
      {statsError ? (
        <div className="mt-2 typography-micro text-[var(--status-warning)]">{statsError}</div>
      ) : null}
      <div className="mt-3 flex items-center justify-between gap-3 border-t border-[var(--surface-subtle)] pt-2.5">
        <div className="flex items-center gap-1">
          <ToggleButton active={trendMode === 'stack'} onClick={() => setTrendMode('stack')}>
            {t('contextInspector.overview.trend.composition')}
          </ToggleButton>
          <ToggleButton active={trendMode === 'cache'} onClick={() => setTrendMode('cache')}>
            {t('contextInspector.overview.trend.cache')}
          </ToggleButton>
          <ToggleButton active={trendMode === 'latency'} onClick={() => setTrendMode('latency')}>
            {t('contextInspector.overview.trend.latency')}
          </ToggleButton>
        </div>
        {rangeLabel && mode === 'session' ? (
          <span className="typography-micro text-muted-foreground">{rangeLabel}</span>
        ) : null}
      </div>
      <div className="mt-2">
        <ContextTrendChart
          steps={steps}
          mode={trendMode}
          contextWindow={contextWindow}
          reserveTokens={reserveTokens}
          selectedStepId={selectedStepId}
          onSelectStep={(stepId) => {
            setSelectedStepId(stepId);
            onInspectTarget({ stepId, entryId: stepId });
          }}
        />
      </div>
    </Card>
  );
};

type ActivityTab = 'files' | 'commands' | 'events' | 'family';

const ActivityCard: React.FC<Pick<Props, 'records' | 'serverBreakdown' | 'partialTailCount' | 'familySlot' | 'onInspectTarget' | 'onOpenFile'>> = ({
  records,
  serverBreakdown,
  partialTailCount,
  familySlot,
  onInspectTarget,
  onOpenFile,
}) => {
  const { t } = useI18n();
  const [tab, setTab] = React.useState<ActivityTab>('files');
  const events = React.useMemo(
    () => mergeContextEvents(serverBreakdown?.events, records),
    [records, serverBreakdown?.events],
  );
  const files = React.useMemo(() => aggregateFileActivity(records), [records]);
  const commands = React.useMemo(() => aggregateCommandActivity(records), [records]);
  const hasFamily = familySlot !== undefined;
  const effectiveTab = tab === 'family' && !hasFamily ? 'files' : tab;
  const rangeLabel = partialTailCount !== null
    ? t('contextInspector.overview.recentRange', { count: partialTailCount })
    : null;

  const tabs: Array<{ id: ActivityTab; label: string; count: number | null }> = [
    { id: 'files', label: t('contextInspector.overview.activity.files'), count: files.length },
    { id: 'commands', label: t('contextInspector.overview.activity.commands'), count: commands.entries.length },
    { id: 'events', label: t('contextInspector.overview.activity.events'), count: events.length },
  ];
  if (hasFamily) tabs.push({ id: 'family', label: t('contextInspector.tab.family'), count: null });

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex items-center gap-1">
          {tabs.map((entry) => (
            <ToggleButton key={entry.id} active={effectiveTab === entry.id} onClick={() => setTab(entry.id)}>
              {entry.label}
            </ToggleButton>
          ))}
        </div>
        <span className="typography-micro tabular-nums text-muted-foreground">
          {effectiveTab === 'files' ? files.length : null}
          {effectiveTab === 'commands' ? commands.entries.length : null}
          {effectiveTab === 'events' ? events.length : null}
          {rangeLabel ? ` · ${rangeLabel}` : ''}
        </span>
      </div>
      <div className="mt-2 max-h-56">
        {effectiveTab === 'files' ? (
          files.length > 0 ? (
            <ScrollableOverlay outerClassName="max-h-56" disableHorizontal>
              {files.map((file) => (
                <button
                  key={file.path}
                  type="button"
                  aria-label={file.path}
                  onClick={() => onOpenFile(file.path)}
                  className="flex w-full items-center gap-2 py-0.5 text-start typography-micro text-muted-foreground hover:text-foreground"
                >
                  <span dir="ltr" className="min-w-0 flex-1 truncate tr-ui-start-align">{file.path}</span>
                  <span className="shrink-0 tabular-nums">{formatContextTokens(file.tokens)}</span>
                </button>
              ))}
            </ScrollableOverlay>
          ) : <div className="typography-micro text-muted-foreground">{t('contextInspector.overview.activity.empty')}</div>
        ) : null}
        {effectiveTab === 'commands' ? (
          commands.entries.length > 0 ? (
            <ScrollableOverlay outerClassName="max-h-56" disableHorizontal>
              {commands.entries.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  aria-label={entry.command}
                  onClick={() => {
                    if (entry.toolCallId !== undefined) onInspectTarget({ toolCallId: entry.toolCallId });
                    else if (entry.entryId !== undefined) onInspectTarget({ entryId: entry.entryId });
                  }}
                  className="flex w-full items-center gap-2 py-0.5 text-start typography-micro text-muted-foreground hover:text-foreground"
                >
                  <span dir="ltr" className="min-w-0 flex-1 truncate tr-ui-start-align">{entry.command}</span>
                  <span className={cn(
                    'shrink-0',
                    entry.status === 'error' ? 'text-[var(--status-error)]' : 'text-muted-foreground',
                  )}
                  >
                    {entry.status}
                  </span>
                </button>
              ))}
            </ScrollableOverlay>
          ) : <div className="typography-micro text-muted-foreground">{t('contextInspector.overview.activity.empty')}</div>
        ) : null}
        {effectiveTab === 'events' ? (
          events.length > 0 ? (
            <ScrollableOverlay outerClassName="max-h-56" disableHorizontal>
              {events.map((event) => (
                <button
                  key={event.id}
                  type="button"
                  aria-label={event.kind}
                  onClick={() => {
                    if (event.kind === 'cache_miss') onInspectTarget({ latestCacheMiss: true });
                    else if (event.entryId !== undefined) onInspectTarget({ entryId: event.entryId });
                  }}
                  className="flex w-full items-center gap-2 py-0.5 text-start typography-micro text-muted-foreground hover:text-foreground"
                >
                  <span className="min-w-0 flex-1 truncate">{event.kind}</span>
                  <span className="shrink-0 tabular-nums">{event.summary ?? ''}</span>
                </button>
              ))}
            </ScrollableOverlay>
          ) : <div className="typography-micro text-muted-foreground">{t('contextInspector.overview.activity.empty')}</div>
        ) : null}
        {effectiveTab === 'family' ? familySlot : null}
      </div>
    </Card>
  );
};

export const ContextOverviewTab: React.FC<Props> = (props) => {
  const { t } = useI18n();
  return (
    <div className="mx-auto w-full max-w-[56rem] space-y-4">
      <CurrentContextCard
        records={props.records}
        view={props.view}
        serverBreakdown={props.serverBreakdown}
        reserveTokens={props.reserveTokens}
        contextWindow={props.contextWindow}
        loadedSkillCount={props.loadedSkillCount}
        onInspectTarget={props.onInspectTarget}
        onOpenFile={props.onOpenFile}
        onOpenSettings={props.onOpenSettings}
      />
      <UsageTrendCard
        records={props.records}
        serverBreakdown={props.serverBreakdown}
        stats={props.stats}
        statsError={props.statsError}
        reserveTokens={props.reserveTokens}
        contextWindow={props.contextWindow}
        partialTailCount={props.partialTailCount}
        onInspectTarget={props.onInspectTarget}
      />
      <ActivityCard
        records={props.records}
        serverBreakdown={props.serverBreakdown}
        partialTailCount={props.partialTailCount}
        familySlot={props.familySlot}
        onInspectTarget={props.onInspectTarget}
        onOpenFile={props.onOpenFile}
      />
      <div className="sr-only">{t('contextInspector.overview.current')}</div>
    </div>
  );
};
