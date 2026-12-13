import React from 'react';

import type {
  SessionContextBreakdown,
  SessionStats,
} from '@pialo/contracts';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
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
  autoCompactEnabled: boolean | null;
  reserveTokens: number | null;
  contextWindow: number;
  loadedSkillCount: number;
  partialTailCount: number | null;
  familySlot?: React.ReactNode;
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
          isMono && 'font-mono text-[0.75rem]',
        )}
        title={item.detail ?? item.name}
      >
        {displayName}
      </span>
      {detail ? <span className="shrink-0 typography-micro text-muted-foreground">{detail}</span> : null}
      <span className="shrink-0 tabular-nums text-muted-foreground">{formatContextTokens(item.tokens)}</span>
    </>
  );
  const interactiveClass = 'flex w-full items-center gap-2 rounded-sm px-1.5 py-1 text-start typography-micro transition-colors hover:bg-interactive-hover';
  const staticClass = 'flex w-full items-center gap-2 px-1.5 py-1 text-start typography-micro';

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
  maxTokens: number;
  expanded: boolean;
  highlighted: boolean;
  onHover: (id: OverviewBreakdownGroupId | null) => void;
  onToggle: () => void;
  onInspectTarget: (target: RequestInspectTarget) => void;
  onOpenFile: (path: string) => void;
  onOpenSettings: (page: string, itemId?: string | null) => void;
}> = ({
  group,
  maxTokens,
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
  const barPercent = maxTokens > 0 ? Math.max(4, Math.round((group.tokens / maxTokens) * 100)) : 0;

  const isInteractive = isUserGroup || hasItems;
  const rowInner = (
    <>
      {hasItems && !isUserGroup ? (
        <Icon name={expanded ? 'arrow-down-s' : 'arrow-right-s'} className="size-3.5 shrink-0 text-muted-foreground" />
      ) : (
        <span className="size-3.5 shrink-0" />
      )}
      <span className="size-2.5 shrink-0 rounded-[2.5px]" style={{ backgroundColor: group.color }} />
      <span className="min-w-0 flex-1 truncate font-medium text-foreground">{label}</span>
      <span className="hidden h-1 w-16 shrink-0 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--foreground)_7%,transparent)] @[24rem]/ctx-card:block">
        <span
          className="block h-full rounded-full"
          style={{ width: `${barPercent}%`, backgroundColor: group.color }}
        />
      </span>
      <span className="w-13 shrink-0 text-end font-medium tabular-nums text-foreground">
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
          className={cn(
            '-mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-2 rounded-sm px-1.5 py-1 text-start typography-micro transition-colors',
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
            '-mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-2 rounded-sm px-1.5 py-1 text-start typography-micro',
            highlighted && 'bg-interactive-hover',
          )}
        >
          {rowInner}
        </div>
      )}
      {expanded && hasItems ? (
        <div className="mt-0.5 mb-1.5 ms-4 space-y-0.5 border-s border-edge-muted ps-2.5">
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
        className="-mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-2 rounded-sm px-1.5 py-1 text-start typography-micro transition-colors hover:bg-interactive-hover"
      >
        <Icon name={expanded ? 'arrow-down-s' : 'arrow-right-s'} className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-foreground">{label}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground">{group.count}</span>
      </button>
      {expanded ? (
        <div className="mt-0.5 mb-1.5 ms-4 max-h-44 border-s border-edge-muted ps-2.5">
          <ScrollableOverlay outerClassName="max-h-44" disableHorizontal>
            <div className="space-y-0.5">
              {group.items.map((entry) => {
                const rowContent = (
                  <>
                    <span dir="ltr" className="min-w-0 truncate font-mono text-[0.75rem] text-foreground tr-ui-start-align" title={entry.path ?? entry.name}>
                      {entry.name}
                    </span>
                    {entry.detail && entry.detail !== entry.name ? (
                      <span dir="ltr" className="min-w-0 flex-1 truncate font-mono text-[0.7rem] text-muted-foreground tr-ui-start-align" title={entry.detail}>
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
                      className="flex w-full items-center gap-2 rounded-sm px-1.5 py-0.5 text-start typography-micro transition-colors hover:bg-interactive-hover"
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
                      className="flex w-full items-center gap-2 rounded-sm px-1.5 py-0.5 text-start typography-micro transition-colors hover:bg-interactive-hover"
                    >
                      {rowContent}
                    </button>
                  );
                }
                return (
                  <div key={entry.id} className="flex w-full items-center gap-2 px-1.5 py-0.5 typography-micro">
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
  const maxGroupTokens = Math.max(1, ...model.groups.map((group) => group.tokens));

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

  const autoCompactStatusRow = autoCompactEnabled === null ? null : (
    <div className="tr-tile-inset mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md px-2.5 py-1.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 typography-micro text-muted-foreground">
        <span className="font-medium text-foreground">
          {autoCompactEnabled && effectiveReserve !== null
            ? t('contextInspector.window.autoCompactAt', { tokens: formatContextTokens(effectiveReserve) })
            : t('contextInspector.window.autoCompactOff')}
        </span>
        {!compacted && toAutoCompact !== null ? (
          <span className="tabular-nums">
            {t('contextInspector.window.toAutoCompact', { tokens: formatContextTokens(toAutoCompact) })}
          </span>
        ) : null}
      </div>
      <Button
        variant="ghost"
        size="xs"
        className="shrink-0 gap-1 text-muted-foreground hover:text-foreground"
        onClick={() => onOpenSettings('behavior', 'sessions.compaction-auto')}
      >
        <Icon name="settings-3" className="size-3" />
        <span>{t('contextInspector.window.autoCompactSettings')}</span>
      </Button>
    </div>
  );

  const hasSecondaryRows = (!compacted && model.freeRow !== null) || model.deferredRows.length > 0;

  return (
    <OverviewCard className="@container/ctx-card">
      <h2 className="sr-only">{t('contextInspector.overview.current')}</h2>
      {compacted ? (
        <div className="typography-ui-label text-foreground">{t('contextInspector.window.compacted')}</div>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span
                className={cn(
                  'typography-ui-header font-semibold tabular-nums',
                  percentUsed !== null && percentUsed >= 92
                    ? 'text-[var(--status-error-text)]'
                    : percentUsed !== null && percentUsed >= 85
                      ? 'text-[var(--status-warning-text)]'
                      : 'text-foreground',
                )}
              >
                {percentUsed !== null
                  ? t('contextInspector.window.percent', { percent: percentText(percentUsed).replace('%', '') })
                  : '--'}
              </span>
              <span className="typography-micro tabular-nums text-muted-foreground">
                {formatContextTokens(usedTokens)} / {formatContextTokens(windowTokens)}
              </span>
            </div>
            <div className="flex items-center gap-2 typography-micro tabular-nums text-muted-foreground">
              {model.fallback ? <span>{t('contextInspector.overview.fallback')}</span> : null}
              <span>{t('contextInspector.window.free', { tokens: formatContextTokens(remaining) })}</span>
            </div>
          </div>

          <div className="mt-2.5">
            <WorkStatusSegmentedMeter
              segments={segments}
              className="mx-0 my-0"
              barHeightClass="h-2"
              reservePercent={reservePercent}
              reserveTooltip={t('contextInspector.window.reserve')}
              focusedSegmentId={focusedSegment}
              onSegmentHover={setFocusedSegment}
              formatTooltip={(segment) => {
                if (segment.id === 'since_last_update') {
                  return `${t('contextInspector.overview.sinceLastUpdate')} · ${formatContextTokens(segment.tokens)} (${percentText(segment.percent)})`;
                }
                // SAFETY: all non-delta segments were built directly from model.groups.
                const groupId = segment.id as OverviewBreakdownGroupId;
                return `${t(groupLabel(groupId))} · ${formatContextTokens(segment.tokens)} (${percentText(segment.percent)})`;
              }}
            />
          </div>

          {autoCompactStatusRow}

          <div className="mt-3 space-y-0.5">
            {model.groups.map((group) => (
              <GroupRow
                key={group.id}
                group={group}
                maxTokens={maxGroupTokens}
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
              <div className="flex items-center gap-2 py-1 typography-micro text-muted-foreground">
                <span className="size-3.5 shrink-0" />
                <span className="size-2.5 shrink-0 rounded-[2.5px] bg-[color-mix(in_srgb,var(--foreground)_32%,transparent)]" />
                <span className="min-w-0 flex-1 truncate">{t('contextInspector.overview.sinceLastUpdate')}</span>
                <span className="w-13 shrink-0 text-end tabular-nums text-foreground">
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

      {compacted ? autoCompactStatusRow : null}

      {hasSecondaryRows ? (
        <div className="mt-2.5 space-y-0.5 border-t border-edge-muted pt-2.5">
          {!compacted && model.freeRow !== null ? (
            <div className="flex items-center gap-2 py-0.5 typography-micro text-muted-foreground">
              <span className="size-3.5 shrink-0" />
              <span className="size-2.5 shrink-0 rounded-[2.5px]" style={{ backgroundColor: model.freeRow.color }} />
              <span className="min-w-0 flex-1 truncate">{t('chat.workStatus.context.category.freeSpace')}</span>
              <span className="w-13 shrink-0 text-end tabular-nums text-foreground">
                {formatContextTokens(model.freeRow.tokens)}
              </span>
              <span className="w-11 shrink-0 text-end tabular-nums">{percentText(model.freeRow.percent)}</span>
            </div>
          ) : null}
          {model.deferredRows.map((row) => (
            <div key={row.id} className="flex items-center gap-2 py-0.5 typography-micro text-muted-foreground">
              <span className="size-3.5 shrink-0" />
              <span className="size-2.5 shrink-0 rounded-[2.5px]" style={{ backgroundColor: row.color }} />
              <span className="min-w-0 flex-1 truncate">{t(CONTEXT_BREAKDOWN_LABEL_KEYS[row.id])}</span>
              <span className="w-13 shrink-0 text-end tabular-nums text-foreground">
                {formatContextTokens(row.tokens)}
              </span>
              <span className="w-11 shrink-0 text-end tabular-nums">--</span>
            </div>
          ))}
        </div>
      ) : null}

      {model.resources.length > 0 ? (
        <div className="mt-2.5 space-y-0.5 border-t border-edge-muted pt-2.5">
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

      {lastCompactedAt !== null ? (
        <div className="mt-2.5 border-t border-edge-muted pt-2 typography-micro text-muted-foreground">
          {t('contextInspector.window.lastCompacted', { date: formatShortDate(lastCompactedAt) })}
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
      onInspectTarget={props.onInspectTarget}
      onOpenFile={props.onOpenFile}
    />
  </div>
);
