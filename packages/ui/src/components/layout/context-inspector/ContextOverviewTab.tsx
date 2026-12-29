import React from 'react';

import type {
  SessionContextBreakdown,
  SessionStats,
} from '@pialo/contracts';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { NumberTicker } from '@/components/ui/number-ticker';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { WorkStatusSegmentedMeter } from '@/components/chat/work-status/WorkStatusSegmentedMeter';
import { formatContextTokens } from '@/components/chat/work-status/contextUsage';
import {
  CONTEXT_BREAKDOWN_LABEL_KEYS,
  type ContextBreakdownSegment,
  type ContextBreakdownView,
} from '@/components/chat/work-status/contextBreakdownView';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import {
  buildOverviewBreakdownGroups,
  latestCompactionTimestamp,
  type OverviewBreakdownGroup,
  type OverviewBreakdownGroupId,
  type OverviewBreakdownItem,
  type OverviewResourceGroup,
  type OverviewResourceGroupId,
  type RequestInspectTarget,
  type SessionMessageRecord,
} from './contextInspectorModel';
import { ContextActivityCard } from './ContextActivityCard';
import { formatShortDate, percentText } from './contextInspectorFormat';
import { OverviewCard } from './ContextOverviewPrimitives';
import { ContextUsageCard } from './ContextUsageCard';

type Props = {
  records: readonly SessionMessageRecord[];
  view: ContextBreakdownView | null;
  serverBreakdown: SessionContextBreakdown | null;
  stats: SessionStats | null;
  statsError: string | null;
  modelName?: string | null;
  autoCompactEnabled: boolean | null;
  reserveTokens: number | null;
  contextWindow: number;
  loadedSkillCount: number;
  partialTailCount: number | null;
  familySlot?: React.ReactNode;
  familyCount?: number | null;
  onInspectTarget: (target: RequestInspectTarget) => void;
  onOpenFile: (path: string) => void;
  onOpenSettings: (page: string, itemId?: string | null) => void;
};

const GROUP_LABEL_KEYS = {
  tool_results: 'contextInspector.overview.group.toolResults',
  assistant: 'contextInspector.overview.group.assistant',
  system: 'contextInspector.overview.group.system',
  tool_defs: 'contextInspector.overview.group.toolDefs',
  user: 'contextInspector.overview.group.user',
} satisfies Record<OverviewBreakdownGroupId, I18nKey>;

const RESOURCE_LABEL_KEYS = {
  loaded_mcp_tools: 'chat.workStatus.context.category.mcpTools',
  memory_files: 'chat.workStatus.context.category.memoryFiles',
  skills: 'chat.workStatus.context.category.skills',
  deferred_mcp_tools: 'chat.workStatus.context.category.mcpToolsDeferred',
  deferred_system_tools: 'chat.workStatus.context.category.systemToolsDeferred',
} satisfies Record<OverviewResourceGroupId, I18nKey>;

const groupLabel = (id: OverviewBreakdownGroupId): I18nKey => GROUP_LABEL_KEYS[id];

const GroupItemRow: React.FC<{
  item: OverviewBreakdownItem;
  onInspectTarget: (target: RequestInspectTarget) => void;
  onOpenFile: (path: string) => void;
  onOpenSettings: (page: string, itemId?: string | null) => void;
}> = ({ item, onInspectTarget, onOpenFile, onOpenSettings }) => {
  const { t } = useI18n();
  const displayName = item.kind === 'message_split'
    ? item.name === 'reasoning'
      ? t('contextInspector.overview.reasoning')
      : t('contextInspector.overview.assistantTextAndCalls')
    : item.name;
  const activeLabel = item.loaded === undefined
    ? null
    : item.loaded
      ? t('contextInspector.overview.active')
      : t('contextInspector.overview.onDemand');
  const detail = item.kind === 'top_tool' && item.calls !== undefined
    ? t('contextInspector.overview.calls', { count: item.calls })
    : activeLabel;

  const isMono = item.kind === 'instruction_file'
    || item.kind === 'skill'
    || item.kind === 'system_tool'
    || item.kind === 'top_tool'
    || item.kind === 'prompt_section';

  const content = (
    <>
      <span
        dir={item.kind === 'instruction_file' || item.kind === 'skill' ? 'ltr' : undefined}
        className={cn(
          'min-w-0 flex-1 truncate text-foreground tr-ui-start-align',
          isMono && 'font-mono',
        )}
        title={item.detail ?? item.name}
      >
        {displayName}
      </span>
      {detail ? <span className="shrink-0 typography-micro text-muted-foreground">{detail}</span> : null}
      <span className="shrink-0 tabular-nums text-muted-foreground">{formatContextTokens(item.tokens)}</span>
    </>
  );
  const interactiveClass = 'flex min-h-7 w-full items-center gap-2 rounded-sm px-1.5 py-1 text-start typography-micro transition-colors hover:bg-interactive-hover';
  const staticClass = 'flex min-h-7 w-full items-center gap-2 px-1.5 py-1 text-start typography-micro';

  if (item.kind === 'instruction_file' || item.kind === 'skill') {
    return (
      <button type="button" className={interactiveClass} onClick={() => onOpenFile(item.detail ?? item.name)}>
        {content}
      </button>
    );
  }
  if (item.kind === 'mcp_instruction' || item.kind === 'mcp_server') {
    return (
      <button type="button" className={interactiveClass} onClick={() => onOpenSettings('mcp')}>
        {content}
      </button>
    );
  }
  if (item.kind === 'system_tool' || item.kind === 'top_tool') {
    return (
      <button type="button" className={interactiveClass} onClick={() => onInspectTarget({ toolName: item.name })}>
        {content}
      </button>
    );
  }
  return <div className={staticClass}>{content}</div>;
};

const GroupRow: React.FC<{
  group: OverviewBreakdownGroup;
  expanded: boolean;
  highlighted: boolean;
  onHover: (id: OverviewBreakdownGroupId | null) => void;
  onToggle: () => void;
  onInspectTarget: (target: RequestInspectTarget) => void;
  onOpenFile: (path: string) => void;
  onOpenSettings: (page: string, itemId?: string | null) => void;
}> = ({
  group,
  expanded,
  highlighted,
  onHover,
  onToggle,
  onInspectTarget,
  onOpenFile,
  onOpenSettings,
}) => {
  const { t } = useI18n();
  const label = t(groupLabel(group.id));
  const hasItems = group.items.length > 0;
  const isUserGroup = group.id === 'user';

  const isInteractive = isUserGroup || hasItems;
  const rowInner = (
    <>
      {hasItems && !isUserGroup ? (
        <Icon name={expanded ? 'arrow-down-s' : 'arrow-right-s'} className="size-3.5 shrink-0 text-muted-foreground" />
      ) : (
        <span className="size-3.5 shrink-0" />
      )}
      <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: group.color }} />
      <span className="min-w-0 flex-1 truncate font-medium text-foreground">{label}</span>
      <span className="w-14 shrink-0 text-end font-medium tabular-nums text-foreground">
        {formatContextTokens(group.tokens)}
      </span>
      <span className="w-11 shrink-0 text-end tabular-nums text-muted-foreground">
        {percentText(group.percent)}
      </span>
    </>
  );

  return (
    <div>
      {isInteractive ? (
        <button
          type="button"
          aria-label={label}
          aria-expanded={hasItems && !isUserGroup ? expanded : undefined}
          onMouseEnter={() => onHover(group.id)}
          onMouseLeave={() => onHover(null)}
          onFocus={() => onHover(group.id)}
          onBlur={() => onHover(null)}
          className={cn(
            '-mx-1.5 flex min-h-8 w-[calc(100%+0.75rem)] items-center gap-2 rounded-sm px-1.5 py-1 text-start typography-micro transition-colors',
            highlighted ? 'bg-interactive-hover' : 'hover:bg-interactive-hover',
          )}
          onClick={() => {
            if (isUserGroup) {
              onInspectTarget({ category: 'user' });
              return;
            }
            if (hasItems) onToggle();
          }}
        >
          {rowInner}
        </button>
      ) : (
        <div
          onMouseEnter={() => onHover(group.id)}
          onMouseLeave={() => onHover(null)}
          className={cn(
            '-mx-1.5 flex min-h-8 w-[calc(100%+0.75rem)] items-center gap-2 rounded-sm px-1.5 py-1 text-start typography-micro',
            highlighted && 'bg-interactive-hover',
          )}
        >
          {rowInner}
        </div>
      )}
      {expanded && hasItems ? (
        <div className="mb-1.5 ms-4 mt-0.5 space-y-0.5 border-s border-edge-muted ps-2.5">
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

const ResourceGroupRow: React.FC<{
  group: OverviewResourceGroup;
  expanded: boolean;
  onToggle: () => void;
  onOpenFile: (path: string) => void;
  onOpenSettings: (page: string, itemId?: string | null) => void;
}> = ({ group, expanded, onToggle, onOpenFile, onOpenSettings }) => {
  const { t } = useI18n();
  const label = t(RESOURCE_LABEL_KEYS[group.id]);

  return (
    <div>
      <button
        type="button"
        aria-label={label}
        aria-expanded={expanded}
        onClick={onToggle}
        className="-mx-1.5 flex min-h-8 w-[calc(100%+0.75rem)] items-center gap-2 rounded-sm px-1.5 py-1 text-start typography-micro transition-colors hover:bg-interactive-hover"
      >
        <Icon name={expanded ? 'arrow-down-s' : 'arrow-right-s'} className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-foreground">{label}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground">{group.count}</span>
      </button>
      {expanded ? (
        <div className="mb-1.5 ms-4 mt-0.5 max-h-44 border-s border-edge-muted ps-2.5">
          <ScrollableOverlay outerClassName="max-h-44" disableHorizontal>
            <div className="space-y-0.5">
              {group.items.map((entry) => {
                const rowContent = (
                  <>
                    <span dir="ltr" className="min-w-0 truncate font-mono typography-micro text-foreground tr-ui-start-align" title={entry.path ?? entry.name}>
                      {entry.name}
                    </span>
                    {entry.detail && entry.detail !== entry.name ? (
                      <span dir="ltr" className="min-w-0 flex-1 truncate font-mono typography-micro text-muted-foreground tr-ui-start-align" title={entry.detail}>
                        {entry.detail}
                      </span>
                    ) : (
                      <span className="flex-1" />
                    )}
                    <span className="shrink-0 tabular-nums text-muted-foreground">{formatContextTokens(entry.tokens)}</span>
                  </>
                );
                if (entry.action === 'file' && entry.path) {
                  const filePath = entry.path;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => onOpenFile(filePath)}
                      className="flex min-h-7 w-full items-center gap-2 rounded-sm px-1.5 py-1 text-start typography-micro transition-colors hover:bg-interactive-hover"
                    >
                      {rowContent}
                    </button>
                  );
                }
                if (entry.action === 'mcp') {
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => onOpenSettings('mcp')}
                      className="flex min-h-7 w-full items-center gap-2 rounded-sm px-1.5 py-1 text-start typography-micro transition-colors hover:bg-interactive-hover"
                    >
                      {rowContent}
                    </button>
                  );
                }
                return (
                  <div key={entry.id} className="flex min-h-7 w-full items-center gap-2 px-1.5 py-1 typography-micro">
                    {rowContent}
                  </div>
                );
              })}
            </div>
          </ScrollableOverlay>
        </div>
      ) : null}
    </div>
  );
};

const CurrentContextCard: React.FC<
  Pick<
    Props,
    | 'records'
    | 'view'
    | 'serverBreakdown'
    | 'modelName'
    | 'autoCompactEnabled'
    | 'reserveTokens'
    | 'contextWindow'
    | 'loadedSkillCount'
    | 'onInspectTarget'
    | 'onOpenFile'
    | 'onOpenSettings'
  >
> = ({
  records,
  view,
  serverBreakdown,
  modelName,
  autoCompactEnabled,
  reserveTokens,
  contextWindow,
  loadedSkillCount,
  onInspectTarget,
  onOpenFile,
  onOpenSettings,
}) => {
  const { t } = useI18n();
  const [expanded, setExpanded] = React.useState<Partial<Record<OverviewBreakdownGroupId, boolean>>>({});
  const [expandedResources, setExpandedResources] = React.useState<Partial<Record<OverviewResourceGroupId, boolean>>>({});
  const [focusedSegment, setFocusedSegment] = React.useState<string | null>(null);

  const model = React.useMemo(
    () => buildOverviewBreakdownGroups(view, serverBreakdown, loadedSkillCount),
    [loadedSkillCount, serverBreakdown, view],
  );
  const lastCompactedAt = React.useMemo(
    () => latestCompactionTimestamp(serverBreakdown, records),
    [records, serverBreakdown],
  );

  const compacted = view?.compacted ?? false;
  const usedTokens = view?.totalTokens ?? 0;
  const windowTokens = view?.contextWindow ?? contextWindow;
  const percentUsed = view?.percentUsed ?? null;
  const effectiveReserve = autoCompactEnabled === true ? reserveTokens : null;
  const reservePercent = effectiveReserve !== null && windowTokens > 0
    ? (effectiveReserve / windowTokens) * 100
    : 0;
  const remaining = Math.max(0, windowTokens - usedTokens);
  const toAutoCompact = effectiveReserve !== null && windowTokens > 0
    ? Math.max(0, windowTokens - usedTokens - effectiveReserve)
    : null;

  const segments = React.useMemo<ContextBreakdownSegment[]>(() => {
    const groups = model.groups.map((group) => ({
      // SAFETY: WorkStatusSegmentedMeter treats segment.id as an opaque key and hover identifier.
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

  const focusedDisplay = React.useMemo(() => {
    if (!focusedSegment) return null;
    if (focusedSegment === 'since_last_update' && model.sinceLastUpdateTokens > 0) {
      return {
        id: 'since_last_update',
        label: t('contextInspector.overview.sinceLastUpdate'),
        tokens: model.sinceLastUpdateTokens,
        percent: windowTokens > 0 ? (model.sinceLastUpdateTokens / windowTokens) * 100 : null,
        color: 'color-mix(in srgb, var(--foreground) 32%, transparent)',
      };
    }
    const group = model.groups.find((entry) => entry.id === focusedSegment);
    if (!group) return null;
    return {
      id: group.id,
      label: t(groupLabel(group.id)),
      tokens: group.tokens,
      percent: group.percent,
      color: group.color,
    };
  }, [focusedSegment, model.groups, model.sinceLastUpdateTokens, t, windowTokens]);

  const hasSecondaryRows = (!compacted && model.freeRow !== null) || model.deferredRows.length > 0;
  const hasResources = model.resources.length > 0;
  const hasFooter = autoCompactEnabled !== null || lastCompactedAt !== null;

  return (
    <OverviewCard className="@container/ctx-card">
      <div className="flex items-center justify-between gap-2">
        <h2 className="typography-micro font-medium text-muted-foreground">
          {t('contextInspector.overview.current')}
        </h2>
        {modelName ? (
          <span
            dir="ltr"
            className="tr-tile max-w-44 truncate rounded-sm px-1.5 py-0.5 typography-micro text-muted-foreground"
            title={modelName}
          >
            {modelName}
          </span>
        ) : null}
      </div>

      {compacted ? (
        <div className="mt-2 typography-ui-label text-foreground">{t('contextInspector.window.compacted')}</div>
      ) : (
        <>
          <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1.5">
            <div className="flex min-w-0 items-baseline gap-2">
              <span data-context-hero-value="" className="typography-metric-hero shrink-0 tabular-nums text-foreground">
                <NumberTicker value={formatContextTokens(focusedDisplay ? focusedDisplay.tokens : usedTokens)} />
              </span>
              {focusedDisplay ? (
                <span
                  data-context-hero-focus={focusedDisplay.id}
                  className="inline-flex min-w-0 items-center gap-1.5 typography-micro text-muted-foreground"
                >
                  <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: focusedDisplay.color }} />
                  <span className="truncate font-medium text-foreground">{focusedDisplay.label}</span>
                  <span className="shrink-0 tabular-nums">{percentText(focusedDisplay.percent)}</span>
                </span>
              ) : (
                <span className="typography-meta shrink-0 tabular-nums text-muted-foreground">
                  / {formatContextTokens(windowTokens)}
                </span>
              )}
            </div>
            <span
              className={cn(
                'shrink-0 rounded-sm px-2 py-0.5 typography-micro font-medium tabular-nums',
                percentUsed !== null && percentUsed >= 92
                  ? 'bg-[var(--status-error-background)] text-[var(--status-error-text)]'
                  : percentUsed !== null && percentUsed >= 85
                    ? 'bg-[var(--status-warning-background)] text-[var(--status-warning-text)]'
                    : 'tr-tile text-muted-foreground',
              )}
            >
              {percentUsed !== null
                ? t('contextInspector.window.percent', { percent: percentText(percentUsed).replace('%', '') })
                : '--'}
            </span>
          </div>

          <div className="mt-3 py-1">
            <WorkStatusSegmentedMeter
              segments={segments}
              className="mx-0 my-0"
              barHeightClass="h-2"
              reservePercent={reservePercent}
              reserveTooltip={t('contextInspector.window.reserve')}
              protrudeReserveMark
              focusedSegmentId={focusedSegment}
              onSegmentHover={setFocusedSegment}
            />
          </div>

          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 typography-micro tabular-nums text-muted-foreground">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>{t('contextInspector.window.free', { tokens: formatContextTokens(remaining) })}</span>
              {model.fallback ? <span>· {t('contextInspector.overview.fallback')}</span> : null}
            </div>
            {toAutoCompact !== null ? (
              <span>{t('contextInspector.window.toAutoCompact', { tokens: formatContextTokens(toAutoCompact) })}</span>
            ) : null}
          </div>

          <div className="mt-3 space-y-0.5">
            {model.groups.map((group) => (
              <GroupRow
                key={group.id}
                group={group}
                expanded={expanded[group.id] === true}
                highlighted={focusedSegment === group.id}
                onHover={setFocusedSegment}
                onToggle={() => setExpanded((current) => ({ ...current, [group.id]: !(current[group.id] === true) }))}
                onInspectTarget={onInspectTarget}
                onOpenFile={onOpenFile}
                onOpenSettings={onOpenSettings}
              />
            ))}
            {model.sinceLastUpdateTokens > 0 ? (
              <div
                onMouseEnter={() => setFocusedSegment('since_last_update')}
                onMouseLeave={() => setFocusedSegment(null)}
                className={cn(
                  '-mx-1.5 flex min-h-8 w-[calc(100%+0.75rem)] items-center gap-2 rounded-sm px-1.5 py-1 typography-micro text-muted-foreground',
                  focusedSegment === 'since_last_update' && 'bg-interactive-hover',
                )}
              >
                <span className="size-3.5 shrink-0" />
                <span className="size-2 shrink-0 rounded-full bg-[color-mix(in_srgb,var(--foreground)_32%,transparent)]" />
                <span className="min-w-0 flex-1 truncate">{t('contextInspector.overview.sinceLastUpdate')}</span>
                <span className="w-14 shrink-0 text-end tabular-nums text-foreground">
                  {formatContextTokens(model.sinceLastUpdateTokens)}
                </span>
                <span className="w-11 shrink-0 text-end tabular-nums">
                  {percentText(windowTokens > 0 ? (model.sinceLastUpdateTokens / windowTokens) * 100 : null)}
                </span>
              </div>
            ) : null}
          </div>
        </>
      )}

      {hasSecondaryRows || hasResources ? (
        <div className="mt-3 space-y-2 border-t border-edge-muted pt-2.5">
          {hasSecondaryRows ? (
            <div className="space-y-0.5">
              {!compacted && model.freeRow !== null ? (
                <div className="flex min-h-7 items-center gap-2 py-0.5 typography-micro text-muted-foreground">
                  <span className="size-3.5 shrink-0" />
                  <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: model.freeRow.color }} />
                  <span className="min-w-0 flex-1 truncate">{t('chat.workStatus.context.category.freeSpace')}</span>
                  <span className="w-14 shrink-0 text-end tabular-nums text-foreground">
                    {formatContextTokens(model.freeRow.tokens)}
                  </span>
                  <span className="w-11 shrink-0 text-end tabular-nums">{percentText(model.freeRow.percent)}</span>
                </div>
              ) : null}
              {model.deferredRows.map((row) => (
                <div key={row.id} className="flex min-h-7 items-center gap-2 py-0.5 typography-micro text-muted-foreground">
                  <span className="size-3.5 shrink-0" />
                  <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: row.color }} />
                  <span className="min-w-0 flex-1 truncate">{t(CONTEXT_BREAKDOWN_LABEL_KEYS[row.id])}</span>
                  <span className="w-14 shrink-0 text-end tabular-nums text-foreground">
                    {formatContextTokens(row.tokens)}
                  </span>
                  <span className="w-11 shrink-0 text-end tabular-nums">--</span>
                </div>
              ))}
            </div>
          ) : null}

          {hasResources ? (
            <div className="space-y-0.5">
              {model.resources.map((group) => (
                <ResourceGroupRow
                  key={group.id}
                  group={group}
                  expanded={expandedResources[group.id] === true}
                  onToggle={() => setExpandedResources((current) => ({
                    ...current,
                    [group.id]: !(current[group.id] === true),
                  }))}
                  onOpenFile={onOpenFile}
                  onOpenSettings={onOpenSettings}
                />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {hasFooter ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-edge-muted pt-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 typography-micro text-muted-foreground">
            {autoCompactEnabled !== null ? (
              <span>
                {autoCompactEnabled && effectiveReserve !== null
                  ? t('contextInspector.window.autoCompactAt', { tokens: formatContextTokens(effectiveReserve) })
                  : t('contextInspector.window.autoCompactOff')}
              </span>
            ) : null}
            {lastCompactedAt !== null ? (
              <span>
                {autoCompactEnabled !== null ? '· ' : ''}
                {t('contextInspector.window.lastCompacted', { date: formatShortDate(lastCompactedAt) })}
              </span>
            ) : null}
          </div>
          {autoCompactEnabled !== null ? (
            <Button
              variant="ghost"
              size="xs"
              className="shrink-0 gap-1 text-muted-foreground hover:text-foreground"
              onClick={() => onOpenSettings('behavior', 'sessions.compaction-auto')}
            >
              <Icon name="settings-3" className="size-3" />
              <span>{t('contextInspector.window.autoCompactSettings')}</span>
            </Button>
          ) : null}
        </div>
      ) : null}
    </OverviewCard>
  );
};

export const ContextOverviewTab: React.FC<Props> = (props) => (
  <div className="mx-auto w-full max-w-[56rem] space-y-3.5">
    <CurrentContextCard
      records={props.records}
      view={props.view}
      serverBreakdown={props.serverBreakdown}
      modelName={props.modelName}
      autoCompactEnabled={props.autoCompactEnabled}
      reserveTokens={props.reserveTokens}
      contextWindow={props.contextWindow}
      loadedSkillCount={props.loadedSkillCount}
      onInspectTarget={props.onInspectTarget}
      onOpenFile={props.onOpenFile}
      onOpenSettings={props.onOpenSettings}
    />
    <ContextUsageCard
      records={props.records}
      serverBreakdown={props.serverBreakdown}
      stats={props.stats}
      statsError={props.statsError}
      reserveTokens={props.reserveTokens}
      contextWindow={props.contextWindow}
      partialTailCount={props.partialTailCount}
      onInspectTarget={props.onInspectTarget}
    />
    <ContextActivityCard
      records={props.records}
      serverBreakdown={props.serverBreakdown}
      partialTailCount={props.partialTailCount}
      familySlot={props.familySlot}
      familyCount={props.familyCount}
      onInspectTarget={props.onInspectTarget}
      onOpenFile={props.onOpenFile}
    />
  </div>
);
