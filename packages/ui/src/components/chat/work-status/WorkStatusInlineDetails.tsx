import React from 'react';
import type { SessionTodoItem, SessionTodoScope } from '@pialo/contracts';
import { toast } from 'sonner';
import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { Button } from '@/components/ui/button';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { HoverTooltip } from '@/components/ui/row-tooltip';
import { loadMessageImageBlob } from '@/components/chat/markdown/markdownImageAssets';
import type { PopupImageSource, ToolPopupContent } from '@/components/chat/message/types';
import { useDurationTickerNow } from '@/hooks/useDurationTicker';
import { useOnDemandComponent } from '@/hooks/useOnDemandComponent';
import { useProtectedImageBytes } from '@/hooks/useProtectedImageBytes';
import { stripKeyProps, useStripVisibility } from '@/hooks/useStripVisibility';
import { useThumbnailBitmap } from '@/hooks/useThumbnailBitmap';
import { useI18n } from '@/lib/i18n';
import { fetchPiImageBlob } from '@/lib/pi/image-url';
import { requestMessageFocus } from '@/lib/router/messageFocus';
import { cn } from '@/lib/utils';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useSessionTodosStore, type SessionTodosEntry } from '@/stores/useSessionTodosStore';
import { useUIStore } from '@/stores/useUIStore';
import { setContextObligatoryMessage } from '@/sync/session-actions';
import { SubagentStatusGlyph, type SubagentVisualState } from '@/components/chat/subagents/SubagentStatusGlyph';
import { formatCost } from './subagentCost';
import { extractTodoFilePath } from './todoFilePath';
import type { SessionImageItem } from './sessionImages';
import type { CompletedTurnStats } from './telemetry';
import { formatCompactElapsed, formatTelemetryDuration, formatTelemetryTokens, formatThroughputRate } from './telemetry';
import type { SubagentCostRollup } from './useSubagentCostRollup';

const TASKS_LIMIT = 5;
const THUMBNAIL_SIDE = 128;
const loadViewer = () => import('../message/ToolOutputDialog').then((module) => module.default);

const resolveProjectPath = (directory: string, rawPath: string): string => {
  if (/^(?:\/|[A-Za-z]:[\\/])/.test(rawPath)) return rawPath;
  const cleanDir = directory.replace(/[\\/]+$/, '');
  const cleanRel = rawPath.replace(/^\.\//, '');
  return `${cleanDir}/${cleanRel}`;
};

const formatExactTokens = (value: number): string => Math.round(value).toLocaleString('en-US');
const formatSeconds = (ms: number): string => (ms / 1000).toFixed(2);

const TODO_STATUS_ICON = {
  pending: { name: 'circle' },
  in_progress: { name: 'record-circle', color: 'var(--status-info)' },
  completed: { name: 'checkbox-circle', color: 'var(--status-success)' },
} satisfies Record<SessionTodoItem['status'], { name: IconName; color?: string }>;

export const TodoStatusIcon: React.FC<{ status: SessionTodoItem['status']; className?: string }> = ({ status, className }) => {
  const icon = TODO_STATUS_ICON[status];
  return (
    <Icon
      name={icon.name}
      className={cn('size-[13px] shrink-0', !('color' in icon && icon.color) && 'text-muted-foreground', className)}
      style={'color' in icon && icon.color ? { color: icon.color } : undefined}
    />
  );
};

const LiveDetailElapsed: React.FC<{ startedAt: number }> = ({ startedAt }) => {
  const now = useDurationTickerNow(true);
  return <span dir="ltr">{formatTelemetryDuration(Math.max(0, now - startedAt))}</span>;
};

const InlineDetailGroup: React.FC<{
  detailId: string;
  touch?: boolean;
  alignEnd?: boolean;
  className?: string;
  children: React.ReactNode;
}> = ({ detailId, touch = false, alignEnd = true, className, children }) => (
  <div
    data-work-status-detail={detailId}
    className={cn(
      'tr-status-reveal my-0.5 flex flex-col border-s border-edge-muted py-0.5',
      touch
        ? 'ms-6 me-2.5 ps-2.5'
        : cn('ms-3 ps-3.5', alignEnd ? 'me-[26px]' : 'me-1.5'),
      className,
    )}
  >
    {children}
  </div>
);

const DetailMetricRow: React.FC<{
  label: string;
  value: React.ReactNode;
  tooltip?: React.ReactNode;
  labelDir?: 'auto' | 'ltr';
  alignTop?: boolean;
  valueClassName?: string;
  touch?: boolean;
}> = ({ label, value, tooltip, labelDir, alignTop = false, valueClassName, touch = false }) => {
  const row = (
    <div
      className={cn(
        'flex justify-between gap-2 rounded-sm text-muted-foreground',
        alignTop ? 'items-start' : 'items-center',
        touch ? 'min-h-8 py-1 typography-meta' : 'min-h-6 py-0.5 text-xs leading-4',
      )}
      tabIndex={tooltip ? 0 : undefined}
    >
      <span dir={labelDir} className="min-w-0 truncate">{label}</span>
      <span className={cn('shrink-0 font-medium tabular-nums text-foreground', valueClassName)}>{value}</span>
    </div>
  );
  if (!tooltip) return row;
  return (
    <HoverTooltip side="top" sideOffset={4} contentClassName="max-w-[min(320px,calc(100vw-24px))] whitespace-normal break-words text-start" label={tooltip}>
      {row}
    </HoverTooltip>
  );
};

type TimeSplitSegment = {
  id: 'model' | 'wait' | 'tool' | 'gap';
  label: string;
  ms: number;
  color: string;
  tooltip: string;
};

const TurnTimeSplitBar: React.FC<{
  segments: readonly TimeSplitSegment[];
  touch: boolean;
}> = ({ segments, touch }) => {
  const totalMs = segments.reduce((sum, segment) => sum + segment.ms, 0);
  if (segments.length < 2 || totalMs <= 0) return null;
  return (
    <div data-stats-time-split="" className={cn('flex flex-col gap-1.5', touch ? 'pb-2 pt-1' : 'pb-1.5 pt-0.5')}>
      <div className="flex h-1 w-full gap-0.5 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)] dark:bg-[color-mix(in_srgb,var(--foreground)_14%,transparent)]">
        {segments.map((segment) => (
          <HoverTooltip key={segment.id} side="top" sideOffset={4} label={segment.tooltip}>
            <div
              data-time-split-segment={segment.id}
              className="h-full min-w-[3px] shrink-0 first:rounded-s-full last:rounded-e-full"
              style={{
                width: `${Math.max(0, (segment.ms / totalMs) * 100)}%`,
                backgroundColor: segment.color,
              }}
            />
          </HoverTooltip>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-2xs leading-4 text-muted-foreground tabular-nums">
        {segments.map((segment) => {
          const share = Math.round((segment.ms / totalMs) * 100);
          return (
            <span key={segment.id} className="inline-flex items-center gap-1">
              <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: segment.color }} />
              <span>{segment.label}</span>
              <span>{share < 1 ? '<1%' : `${share}%`}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
};

export const WorkStatusCostDetail: React.FC<{
  rollup: SubagentCostRollup;
  touch?: boolean;
}> = ({ rollup, touch = false }) => {
  const { t } = useI18n();
  const childRows = [...rollup.perChildCost.entries()].filter(([, value]) => value > 0);
  const entityById = useGlobalSessionsStore((state) => state.entityById);
  return (
    <InlineDetailGroup detailId="cost" touch={touch}>
      <DetailMetricRow label={t('chat.workStatus.dialog.ownCost')} value={formatCost(rollup.ownCost)} touch={touch} />
      <DetailMetricRow label={t('chat.workStatus.dialog.subagentCost')} value={formatCost(rollup.subagentCost)} touch={touch} />
      {childRows.length > 0 ? (
        <div className="mt-0.5 border-t border-edge-muted pt-0.5">
          {childRows.map(([childId, childCost]) => (
            <DetailMetricRow
              key={childId}
              labelDir="auto"
              label={entityById.get(childId)?.title?.trim() || t('chat.workStatus.subagent.untitled')}
              value={formatCost(childCost)}
              touch={touch}
            />
          ))}
        </div>
      ) : null}
    </InlineDetailGroup>
  );
};

export type WorkStatusStatsSnapshot = Partial<CompletedTurnStats> & Pick<
  CompletedTurnStats,
  | 'stepsCount'
  | 'totalLlmDurationMs'
  | 'totalGenerationDurationMs'
  | 'avgFirstOutputMs'
  | 'firstOutputSampleCount'
  | 'tokensPerSecond'
  | 'generationTokensPerSecond'
  | 'requestInputTokens'
  | 'reasoningTokens'
  | 'totalGeneratedTokens'
  | 'cacheHitPercent'
>;

export const WorkStatusStatsDetail: React.FC<{
  shown: WorkStatusStatsSnapshot | null;
  elapsedMs: number | null;
  lastReplyCacheHit: number | null;
  previousTurn?: boolean;
  runningStartedAt?: number;
  touch?: boolean;
}> = ({ shown, elapsedMs, lastReplyCacheHit, previousTurn = false, runningStartedAt, touch = false }) => {
  const { t } = useI18n();
  const toolMin = shown?.totalToolDurationMinMs ?? shown?.totalToolDurationMs ?? null;
  const toolMax = shown?.totalToolDurationMaxMs ?? shown?.totalToolDurationMs ?? null;
  const hasToolRange = toolMin !== null && toolMax !== null && toolMax > toolMin;
  const turnCacheHit = shown?.cacheHitPercent !== null
    && shown?.cacheHitPercent !== undefined
    && shown.requestInputTokens !== null
    && shown.requestInputTokens > 0
    ? {
        percent: shown.cacheHitPercent,
        read: Math.round((shown.requestInputTokens * shown.cacheHitPercent) / 100),
        input: shown.requestInputTokens,
      }
    : null;
  const recentCacheHit = lastReplyCacheHit !== null ? `${lastReplyCacheHit.toFixed(1)}%` : null;
  const showPreviousTurn = previousTurn || Boolean(shown?.previousTurn);
  const splitSegments: TimeSplitSegment[] = [];
  if (shown) {
    const canSplitWait = shown.avgFirstOutputMs !== null
      && shown.firstOutputSampleCount > 0
      && shown.totalGenerationDurationMs !== null
      && shown.totalGenerationDurationMs > 0
      && shown.totalLlmDurationMs !== null
      && shown.totalLlmDurationMs > shown.totalGenerationDurationMs;
    if (canSplitWait && shown.totalGenerationDurationMs !== null && shown.totalLlmDurationMs !== null) {
      const waitMs = shown.totalLlmDurationMs - shown.totalGenerationDurationMs;
      splitSegments.push({
        id: 'model',
        label: t('chat.workStatus.telemetry.split.model'),
        ms: shown.totalGenerationDurationMs,
        color: 'var(--chart-1)',
        tooltip: `${t('chat.workStatus.telemetry.split.model')} · ${formatTelemetryDuration(shown.totalGenerationDurationMs)}`,
      });
      if (waitMs > 0) {
        splitSegments.push({
          id: 'wait',
          label: t('chat.workStatus.telemetry.split.wait'),
          ms: waitMs,
          color: 'var(--chart-3)',
          tooltip: `${t('chat.workStatus.telemetry.split.wait')} · ${formatTelemetryDuration(waitMs)}`,
        });
      }
    } else if (shown.totalLlmDurationMs !== null && shown.totalLlmDurationMs > 0) {
      splitSegments.push({
        id: 'model',
        label: t('chat.workStatus.telemetry.split.model'),
        ms: shown.totalLlmDurationMs,
        color: 'var(--chart-1)',
        tooltip: `${t('chat.workStatus.telemetry.split.model')} · ${formatTelemetryDuration(shown.totalLlmDurationMs)}`,
      });
    }
    if (toolMin !== null && toolMin > 0) {
      const toolLabel = hasToolRange && toolMax !== null
        ? `${formatTelemetryDuration(toolMin)}–${formatTelemetryDuration(toolMax)}`
        : formatTelemetryDuration(toolMin);
      splitSegments.push({
        id: 'tool',
        label: t('chat.workStatus.telemetry.split.tool'),
        ms: toolMin,
        color: 'var(--chart-2)',
        tooltip: `${t('chat.workStatus.telemetry.split.tool')} · ${toolLabel}`,
      });
    }
    const knownSum = splitSegments.reduce((sum, segment) => sum + segment.ms, 0);
    if (elapsedMs !== null && elapsedMs > knownSum + 50 && knownSum > 0) {
      const gapMs = elapsedMs - knownSum;
      splitSegments.push({
        id: 'gap',
        label: t('chat.workStatus.telemetry.split.gap'),
        ms: gapMs,
        color: 'color-mix(in srgb, var(--foreground) 18%, transparent)',
        tooltip: `${t('chat.workStatus.telemetry.split.gap')} · ${formatTelemetryDuration(gapMs)}`,
      });
    }
  }
  const bothCacheHits = recentCacheHit !== null && turnCacheHit !== null;

  return (
    <InlineDetailGroup detailId="stats" touch={touch}>
      {showPreviousTurn ? (
        <div className={cn('pb-0.5 text-muted-foreground', touch ? 'typography-meta' : 'text-2xs leading-4')}>
          {t('chat.workStatus.telemetry.previousTurn')}
        </div>
      ) : null}
      <TurnTimeSplitBar segments={splitSegments} touch={touch} />
      {shown?.generationTokensPerSecond !== null && shown?.generationTokensPerSecond !== undefined && shown.totalGeneratedTokens !== null && shown.totalGenerationDurationMs !== null ? (
        <DetailMetricRow
          label={t('chat.workStatus.telemetry.responseSpeed')}
          value={<span dir="ltr">{formatThroughputRate(shown.generationTokensPerSecond)}</span>}
          tooltip={t('chat.workStatus.telemetry.responseSpeedDescription', {
            output: formatExactTokens(shown.totalGeneratedTokens),
            seconds: formatSeconds(shown.totalGenerationDurationMs),
          })}
          touch={touch}
        />
      ) : null}
      {shown?.tokensPerSecond !== null && shown?.tokensPerSecond !== undefined && shown.totalGeneratedTokens !== null && shown.totalLlmDurationMs !== null ? (
        <DetailMetricRow
          label={t('chat.workStatus.telemetry.speed')}
          value={<span dir="ltr">{formatThroughputRate(shown.tokensPerSecond)}</span>}
          tooltip={t('chat.workStatus.telemetry.speedDescription', {
            output: formatExactTokens(shown.totalGeneratedTokens),
            seconds: formatSeconds(shown.totalLlmDurationMs),
          })}
          touch={touch}
        />
      ) : null}
      {runningStartedAt !== undefined ? (
        <DetailMetricRow
          label={t('chat.workStatus.telemetry.elapsed')}
          value={<LiveDetailElapsed startedAt={runningStartedAt} />}
          touch={touch}
        />
      ) : elapsedMs !== null ? (
        <DetailMetricRow
          label={t('chat.workStatus.telemetry.elapsed')}
          value={<span dir="ltr">{formatTelemetryDuration(elapsedMs)}</span>}
          tooltip={t('chat.workStatus.telemetry.elapsedDescription', { seconds: formatSeconds(elapsedMs) })}
          touch={touch}
        />
      ) : null}
      {shown?.totalLlmDurationMs !== null && shown?.totalLlmDurationMs !== undefined ? (
        <DetailMetricRow
          label={t('chat.workStatus.telemetry.llmDuration')}
          value={<span dir="ltr">{formatTelemetryDuration(shown.totalLlmDurationMs)}</span>}
          tooltip={t('chat.workStatus.telemetry.llmDurationDescription', {
            steps: String(shown.stepsCount),
            seconds: formatSeconds(shown.totalLlmDurationMs),
          })}
          touch={touch}
        />
      ) : null}
      {toolMin !== null && toolMax !== null ? (
        <DetailMetricRow
          label={t('chat.workStatus.telemetry.toolDuration')}
          value={
            <span dir="ltr">
              {hasToolRange
                ? `${formatTelemetryDuration(toolMin)}–${formatTelemetryDuration(toolMax)}`
                : formatTelemetryDuration(toolMin)}
            </span>
          }
          tooltip={hasToolRange
            ? t('chat.workStatus.telemetry.toolDurationEstimateDescription', {
                calls: String(shown?.toolCallsCount ?? 0),
                min: formatSeconds(toolMin),
                max: formatSeconds(toolMax),
              })
            : t('chat.workStatus.telemetry.toolDurationDescription', {
                calls: String(shown?.toolCallsCount ?? 0),
                seconds: formatSeconds(toolMin),
              })}
          touch={touch}
        />
      ) : null}
      {shown?.avgFirstOutputMs !== null && shown?.avgFirstOutputMs !== undefined ? (
        <DetailMetricRow
          label={t('chat.workStatus.telemetry.firstOutput')}
          value={<span dir="ltr">{formatTelemetryDuration(shown.avgFirstOutputMs)}</span>}
          tooltip={t('chat.workStatus.telemetry.firstOutputDescription', {
            samples: String(shown.firstOutputSampleCount),
            seconds: formatSeconds(shown.avgFirstOutputMs),
          })}
          touch={touch}
        />
      ) : null}
      {shown ? (
        <DetailMetricRow
          label={t('chat.workStatus.telemetry.steps')}
          value={String(shown.stepsCount)}
          tooltip={t('chat.workStatus.telemetry.stepsDescription', { count: String(shown.stepsCount) })}
          touch={touch}
        />
      ) : null}
      {shown?.requestInputTokens !== null && shown?.requestInputTokens !== undefined && shown.totalGeneratedTokens !== null ? (
        <DetailMetricRow
          label={t('chat.workStatus.telemetry.tokens')}
          value={(
            <span dir="ltr">
              {t('chat.workStatus.telemetry.tokens.inOut', {
                input: formatTelemetryTokens(shown.requestInputTokens),
                output: formatTelemetryTokens(shown.totalGeneratedTokens),
              })}
            </span>
          )}
          tooltip={shown.reasoningTokens !== null && shown.reasoningTokens >= 0 && shown.reasoningTokens <= shown.totalGeneratedTokens
            ? t('chat.workStatus.telemetry.tokensDescription', {
                input: formatExactTokens(shown.requestInputTokens),
                output: formatExactTokens(shown.totalGeneratedTokens),
                reasoning: formatExactTokens(shown.reasoningTokens),
              })
            : t('chat.workStatus.telemetry.tokensDescriptionNoReasoning', {
                input: formatExactTokens(shown.requestInputTokens),
                output: formatExactTokens(shown.totalGeneratedTokens),
              })}
          touch={touch}
        />
      ) : null}
      {recentCacheHit !== null || turnCacheHit !== null ? (
        <DetailMetricRow
          label={t('chat.workStatus.replyCacheHit')}
          alignTop={bothCacheHits}
          valueClassName="font-normal text-muted-foreground"
          value={bothCacheHits ? (
            <span className="flex flex-col items-end gap-0.5">
              <span dir="auto">{t('chat.workStatus.telemetry.cacheHitLast', { value: recentCacheHit })}</span>
              <span dir="auto">{t('chat.workStatus.telemetry.cacheHitTurn', { value: `${turnCacheHit.percent.toFixed(1)}%` })}</span>
            </span>
          ) : (
            <span dir="auto">
              {recentCacheHit !== null
                ? t('chat.workStatus.telemetry.cacheHitLast', { value: recentCacheHit })
                : t('chat.workStatus.telemetry.cacheHitTurn', { value: `${turnCacheHit!.percent.toFixed(1)}%` })}
            </span>
          )}
          tooltip={(
            <>
              {recentCacheHit !== null ? (
                <span className="block">{t('chat.workStatus.replyCacheHitDescription')}</span>
              ) : null}
              {turnCacheHit !== null ? (
                <span className={recentCacheHit !== null ? 'mt-1 block' : 'block'}>
                  {t('chat.workStatus.telemetry.cacheHitDescription', {
                    read: formatExactTokens(turnCacheHit.read),
                    input: formatExactTokens(turnCacheHit.input),
                    percent: turnCacheHit.percent.toFixed(2),
                  })}
                </span>
              ) : null}
            </>
          )}
          touch={touch}
        />
      ) : null}
    </InlineDetailGroup>
  );
};

export const WorkStatusPlanDetail: React.FC<{
  scope: SessionTodoScope | null;
  entry: SessionTodosEntry;
  directory: string | null;
  showAll: boolean;
  onToggleShowAll: () => void;
  touch?: boolean;
  onLeave?: ((target?: 'tools' | 'chat') => void) | null;
}> = ({ scope, entry, directory, showAll, onToggleShowAll, touch = false, onLeave }) => {
  const { t } = useI18n();
  const load = useSessionTodosStore((state) => state.load);
  const openContextPanelTab = useUIStore((state) => state.openContextPanelTab);
  const todos = entry.snapshot?.todos ?? [];
  const hasOverflow = todos.length > TASKS_LIMIT;
  const visibleTodos = hasOverflow && !showAll ? todos.slice(0, TASKS_LIMIT) : todos;
  const hiddenCount = todos.length - visibleTodos.length;

  return (
    <div data-work-status-detail="plan" className="tr-status-reveal my-0.5 flex flex-col py-0.5">
      <ScrollableOverlay outerClassName={touch ? 'max-h-[22rem]' : 'max-h-[16rem]'} disableHorizontal>
        <div className="flex flex-col">
          {entry.status === 'error' ? (
            <div className={cn('my-1 flex items-center justify-between gap-2 rounded-sm bg-[var(--status-error-background)] px-2 py-1.5 text-[var(--status-error-text)]', touch ? 'mx-2.5' : 'mx-1.5')}>
              <span className="min-w-0 truncate text-xs">{t('chat.workStatus.tasks.loadFailed')}</span>
              {scope ? (
                <Button type="button" variant="ghost" size="xs" onClick={() => void load(scope)}>
                  {t('chat.workStatus.tasks.retry')}
                </Button>
              ) : null}
            </div>
          ) : null}
          {visibleTodos.map((todo, index) => {
            const inProgress = todo.status === 'in_progress';
            const completed = todo.status === 'completed';
            const text = inProgress ? todo.activeForm : todo.content;
            const filePath = extractTodoFilePath(todo.content) ?? extractTodoFilePath(todo.activeForm);
            const hasLineAbove = !touch || index > 0;
            const hasLineBelow = index < visibleTodos.length - 1 || hasOverflow;
            const prevCompleted = index > 0 && visibleTodos[index - 1]?.status === 'completed';
            const aboveColor = prevCompleted
              ? 'color-mix(in srgb, var(--status-success) 38%, transparent)'
              : 'var(--tr-edge-muted)';
            const belowColor = completed
              ? 'color-mix(in srgb, var(--status-success) 38%, transparent)'
              : 'var(--tr-edge-muted)';
            return (
              <div
                key={`${index}-${todo.content}`}
                aria-current={inProgress ? 'step' : undefined}
                className={cn(
                  'flex items-stretch gap-2',
                  touch ? 'px-2.5 typography-meta' : 'px-1.5 text-xs leading-4',
                  inProgress ? 'font-medium text-foreground' : 'text-muted-foreground',
                )}
              >
                <span aria-hidden className={cn('flex shrink-0 flex-col items-center', touch ? 'w-5' : 'w-[13px]')}>
                  <span
                    className={cn('w-px', touch ? 'h-2' : 'h-1')}
                    style={hasLineAbove ? { backgroundColor: aboveColor } : undefined}
                  />
                  <TodoStatusIcon status={todo.status} />
                  <span
                    className={cn('w-px flex-1', hasLineBelow ? (touch ? 'min-h-2' : 'min-h-1.5') : '')}
                    style={hasLineBelow ? { backgroundColor: belowColor } : undefined}
                  />
                </span>
                {filePath && directory ? (
                  <button
                    type="button"
                    dir="auto"
                    className={cn(
                      'min-w-0 flex-1 self-start text-start underline-offset-2 hover:underline',
                      touch ? 'py-1.5' : 'py-1',
                      completed && 'line-through',
                    )}
                    onClick={() => {
                      const targetPath = resolveProjectPath(directory, filePath);
                      openContextPanelTab(directory, { mode: 'file', targetPath, dedupeKey: targetPath });
                      onLeave?.('tools');
                    }}
                  >
                    {text}
                  </button>
                ) : (
                  <span dir="auto" className={cn('min-w-0 flex-1 self-start', touch ? 'py-1.5' : 'py-1', completed && 'line-through')}>
                    {text}
                  </span>
                )}
              </div>
            );
          })}
          {hasOverflow ? (
            <button
              type="button"
              aria-expanded={showAll}
              onClick={onToggleShowAll}
              className={cn(
                'flex w-full items-center gap-2 rounded-sm text-start text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--interactive-focus-ring)]',
                touch ? 'min-h-10 px-2.5 py-1.5 typography-meta' : 'min-h-6 px-1.5 py-0.5 text-xs leading-4',
              )}
            >
              <span className={cn('flex shrink-0 items-center justify-center', touch ? 'w-5' : 'w-[13px]')}>
                <Icon
                  name={showAll ? 'arrow-up-s' : 'arrow-down-s'}
                  className="size-[13px] shrink-0 text-muted-foreground"
                />
              </span>
              <span className="truncate">
                {showAll
                  ? t('chat.workStatus.list.showLess')
                  : t('chat.workStatus.list.showMore', { count: hiddenCount })}
              </span>
            </button>
          ) : null}
        </div>
      </ScrollableOverlay>
    </div>
  );
};

export type WorkStatusAgentItem = {
  key: string;
  title: string;
  visualState: SubagentVisualState;
  detailText: string | null;
  startedAt?: number;
  endedAt?: number;
  durationMs?: number;
  cost?: number;
  onOpen: () => void;
};

const AgentRowDuration: React.FC<{
  startedAt?: number;
  endedAt?: number;
  durationMs?: number;
  running: boolean;
}> = ({ startedAt, endedAt, durationMs, running }) => {
  const now = useDurationTickerNow(running && startedAt !== undefined);
  const elapsedMs = running
    ? (startedAt !== undefined ? Math.max(0, now - startedAt) : undefined)
    : (durationMs ?? (startedAt !== undefined && endedAt !== undefined ? Math.max(0, endedAt - startedAt) : undefined));
  if (elapsedMs === undefined) return null;
  return <span dir="ltr" className="shrink-0 tabular-nums text-muted-foreground">{formatCompactElapsed(elapsedMs)}</span>;
};

export const WorkStatusAgentsDetail: React.FC<{
  items: readonly WorkStatusAgentItem[];
  onViewAll?: (() => void) | null;
  touch?: boolean;
}> = ({ items, onViewAll, touch = false }) => {
  const { t } = useI18n();
  return (
    <InlineDetailGroup detailId="agents" touch={touch} alignEnd={false}>
      <ScrollableOverlay outerClassName={touch ? 'max-h-[20rem]' : 'max-h-[14rem]'} disableHorizontal>
        <div className="flex flex-col gap-0.5">
          {items.map((item) => {
            const isRunning = item.visualState === 'running';
            const isBlocked = item.visualState === 'blocked' || item.visualState === 'asked';
            const isQuiet = item.visualState === 'completed' || item.visualState === 'idle' || item.visualState === 'queued' || item.visualState === 'stopped' || item.visualState === 'interrupted';
            return (
              <button
                key={item.key}
                type="button"
                onClick={item.onOpen}
                className={cn(
                  'flex w-full min-w-0 items-center gap-2 rounded-sm px-1 text-start transition-colors hover:bg-interactive-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--interactive-focus-ring)]',
                  touch ? 'min-h-10 py-1.5 typography-meta' : 'min-h-6 py-0.5 text-xs leading-4',
                )}
              >
                <SubagentStatusGlyph status={item.visualState} active={isRunning || isBlocked} />
                <span className="flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden">
                  <span
                    dir="auto"
                    className={cn(
                      'truncate',
                      isQuiet ? 'text-muted-foreground' : 'text-foreground',
                    )}
                  >
                    {item.title}
                  </span>
                  {item.detailText ? (
                    <span
                      dir="auto"
                      className={cn(
                        'min-w-0 flex-1 truncate typography-micro',
                        isBlocked
                          ? 'text-[var(--status-warning-text)]'
                          : item.visualState === 'failed'
                            ? 'text-[var(--status-error-text)]'
                            : 'text-muted-foreground',
                      )}
                    >
                      {item.detailText}
                    </span>
                  ) : null}
                </span>
                <span className="flex shrink-0 items-center gap-1.5 typography-micro tabular-nums text-muted-foreground">
                  <AgentRowDuration
                    startedAt={item.startedAt}
                    endedAt={item.endedAt}
                    durationMs={item.durationMs}
                    running={isRunning}
                  />
                  {!isRunning && item.cost !== undefined && item.cost > 0 ? (
                    <span>{formatCost(item.cost)}</span>
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
      </ScrollableOverlay>
      {onViewAll ? (
        <button
          type="button"
          data-work-status-agents-view-all="true"
          onClick={onViewAll}
          className={cn(
            'mt-0.5 flex w-full items-center gap-1 rounded-sm px-1 text-start text-muted-foreground transition-colors hover:text-foreground',
            touch ? 'min-h-9 py-1 typography-meta' : 'min-h-6 py-0.5 text-xs leading-4',
          )}
        >
          <span className="truncate">{t('chat.workStatus.agents.viewAll')}</span>
          <Icon name="arrow-right-s" className="size-3 shrink-0" />
        </button>
      ) : null}
    </InlineDetailGroup>
  );
};

export const WorkStatusPinnedDetail: React.FC<{
  sessionId: string | null;
  directory: string | null;
  pinned: ReadonlyArray<{ id: string; text: string | null }>;
  touch?: boolean;
  onLeave?: ((target?: 'tools' | 'chat') => void) | null;
}> = ({ sessionId, directory, pinned, touch = false, onLeave }) => {
  const { t } = useI18n();
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const handleUnpin = async (messageId: string) => {
    if (!sessionId || busyId) return;
    setBusyId(messageId);
    try {
      await setContextObligatoryMessage(sessionId, directory, { id: messageId, createdAt: 0, role: 'user' }, false);
    } catch {
      toast.error(t('chat.workStatus.pinned.unpinFailed'));
    } finally {
      setBusyId((current) => (current === messageId ? null : current));
    }
  };

  return (
    <InlineDetailGroup detailId="pins" touch={touch} alignEnd={false}>
      <div className="space-y-0.5">
        {pinned.map((entry) => (
          <div key={entry.id} className={cn('group/pin flex items-center gap-1 rounded-sm', touch ? 'min-h-10' : 'min-h-6')}>
            <button
              type="button"
              dir="auto"
              className={cn(
                'min-w-0 flex-1 truncate text-start text-foreground hover:underline',
                touch ? 'typography-meta' : 'text-xs leading-4',
              )}
              aria-label={t('chat.workStatus.dialog.jumpToMessage')}
              onClick={() => {
                if (!sessionId) return;
                requestMessageFocus(sessionId, entry.id);
                onLeave?.('chat');
              }}
            >
              {entry.text ?? t('chat.workStatus.pinned.unavailable')}
            </button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-label={t('chat.workStatus.dialog.unpin')}
              title={t('chat.workStatus.dialog.unpin')}
              disabled={busyId === entry.id}
              onClick={() => void handleUnpin(entry.id)}
              className={cn(
                'shrink-0 px-1 text-muted-foreground transition-opacity duration-150 hover:text-foreground motion-reduce:transition-none',
                !touch && 'opacity-0 group-hover/pin:opacity-100 group-focus-within/pin:opacity-100 focus-visible:opacity-100',
              )}
            >
              <Icon name="close" className="size-3.5" />
            </Button>
          </div>
        ))}
      </div>
    </InlineDetailGroup>
  );
};

const toGalleryItem = (item: SessionImageItem, directory: string | null, sessionId: string): PopupImageSource => {
  if (item.sourceKind === 'pi') {
    return { url: item.url, filename: item.filename, mimeType: item.mimeType, protected: true, load: () => fetchPiImageBlob(item.url) };
  }
  if (item.sourceKind === 'local-markdown') {
    return {
      url: item.url,
      filename: item.filename,
      mimeType: item.mimeType,
      protected: true,
      load: (signal?: AbortSignal) => loadMessageImageBlob({
        source: item.localSource ?? item.url,
        directory: directory ?? '',
        sessionId,
        messageId: item.messageId,
        signal: signal ?? new AbortController().signal,
      }),
    };
  }
  return { url: item.url, filename: item.filename, mimeType: item.mimeType };
};

const SessionImageThumbnail: React.FC<{ item: PopupImageSource }> = ({ item }) => {
  const protectedLoad = item.protected && item.load ? item.load : undefined;
  const { blob, failed } = useProtectedImageBytes(protectedLoad);
  const source = React.useMemo(
    () => (protectedLoad ? { url: item.url, blob, waitsForBytes: true, unavailable: failed } : { url: item.url }),
    [blob, failed, item.url, protectedLoad],
  );
  const { canvasRef, status } = useThumbnailBitmap(source, true, THUMBNAIL_SIDE);
  if (status === 'failed') return <Icon name="image" className="size-5 text-muted-foreground" />;
  return <canvas ref={canvasRef} width={0} height={0} aria-hidden className="block size-full! object-cover" />;
};

export const WorkStatusImagesDetail: React.FC<{
  items: readonly SessionImageItem[];
  sessionId: string;
  directory: string | null;
  touch?: boolean;
  onLeave?: ((target?: 'tools' | 'chat') => void) | null;
}> = ({ items, sessionId, directory, touch = false, onLeave }) => {
  const { t } = useI18n();
  const { rootRef, watch, visible } = useStripVisibility('0px');
  const [popup, setPopup] = React.useState<ToolPopupContent | null>(null);
  const discardPopup = React.useCallback(() => setPopup(null), []);
  const Viewer = useOnDemandComponent(Boolean(popup), loadViewer, discardPopup);
  const galleryItems = React.useMemo(
    () => items.map((item) => toGalleryItem(item, directory, sessionId)),
    [directory, items, sessionId],
  );

  return (
    <>
      <InlineDetailGroup detailId="images" touch={touch} alignEnd={false}>
        <ScrollableOverlay outerClassName={touch ? 'max-h-[22rem]' : 'max-h-[16rem]'} disableHorizontal>
          <div
            ref={rootRef}
            className={cn('grid gap-1.5 py-1 pe-1', touch ? 'grid-cols-3 sm:grid-cols-4' : 'grid-cols-3')}
          >
            {items.map((item, index) => {
              const galleryItem = galleryItems[index];
              if (!galleryItem) return null;
              const label = galleryItem.filename || t('chat.imageViewer.untitled', { number: index + 1 });
              return (
                <ContextMenu key={item.id}>
                  <ContextMenuTrigger
                    render={<button type="button" aria-label={label} />}
                    ref={watch}
                    {...stripKeyProps(item.id)}
                    aria-label={label}
                    title={label}
                    className="tr-tile flex aspect-square min-w-0 items-center justify-center overflow-clip rounded-sm hover:opacity-80 focus-visible:opacity-80"
                    onClick={() => setPopup({
                      open: true,
                      title: label,
                      content: '',
                      image: { ...galleryItem, gallery: galleryItems, index },
                    })}
                  >
                    {visible.has(item.id) ? <SessionImageThumbnail item={galleryItem} /> : null}
                  </ContextMenuTrigger>
                  <ContextMenuContent data-work-status-popup>
                    <ContextMenuItem onClick={() => {
                      requestMessageFocus(sessionId, item.messageId);
                      onLeave?.('chat');
                    }}>
                      {t('chat.workStatus.pinned.reveal')}
                    </ContextMenuItem>
                  </ContextMenuContent>
                </ContextMenu>
              );
            })}
          </div>
        </ScrollableOverlay>
      </InlineDetailGroup>
      {Viewer && popup ? (
        <Viewer
          popup={popup}
          isMobile={touch}
          onOpenChange={(nextOpen) => setPopup((current) => (current ? { ...current, open: nextOpen } : null))}
          onOpenChangeComplete={(nextOpen) => { if (!nextOpen) setPopup(null); }}
        />
      ) : null}
    </>
  );
};
