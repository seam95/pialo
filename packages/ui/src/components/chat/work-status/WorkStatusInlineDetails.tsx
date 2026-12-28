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
import { formatCost } from './subagentCost';
import { extractTodoFilePath } from './todoFilePath';
import type { SessionImageItem } from './sessionImages';
import type { CompletedTurnStats } from './telemetry';
import { formatTelemetryDuration, formatTelemetryTokens, formatThroughputRate } from './telemetry';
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
  pending: { name: 'time' },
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
  className?: string;
  children: React.ReactNode;
}> = ({ detailId, touch = false, className, children }) => (
  <div
    data-work-status-detail={detailId}
    className={cn(
      'tr-status-reveal my-0.5 flex flex-col border-s border-edge-muted py-0.5',
      touch ? 'ms-6 ps-2.5' : 'ms-[18px] ps-2',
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
  touch?: boolean;
}> = ({ label, value, tooltip, labelDir, touch = false }) => {
  const row = (
    <div
      className={cn(
        'flex items-center justify-between gap-2 rounded-sm px-1 text-muted-foreground',
        touch ? 'min-h-8 py-1 typography-meta' : 'min-h-6 py-0.5 text-[0.75rem] leading-4',
      )}
      tabIndex={tooltip ? 0 : undefined}
    >
      <span dir={labelDir} className="min-w-0 truncate">{label}</span>
      <span className="shrink-0 font-medium tabular-nums text-foreground">{value}</span>
    </div>
  );
  if (!tooltip) return row;
  return (
    <HoverTooltip side="top" sideOffset={4} contentClassName="max-w-[min(320px,calc(100vw-24px))] whitespace-normal break-words text-start" label={tooltip}>
      {row}
    </HoverTooltip>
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

  return (
    <InlineDetailGroup detailId="stats" touch={touch}>
      {showPreviousTurn ? (
        <div className={cn('px-1 pb-0.5 text-muted-foreground', touch ? 'typography-meta' : 'text-[0.6875rem] leading-4')}>
          {t('chat.workStatus.telemetry.previousTurn')}
        </div>
      ) : null}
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
          value={(
            <span dir="auto">
              {[
                recentCacheHit !== null ? t('chat.workStatus.telemetry.cacheHitLast', { value: recentCacheHit }) : null,
                turnCacheHit !== null ? t('chat.workStatus.telemetry.cacheHitTurn', { value: `${turnCacheHit.percent.toFixed(1)}%` }) : null,
              ].filter(Boolean).join(' · ')}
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
    <InlineDetailGroup detailId="plan" touch={touch}>
      <ScrollableOverlay outerClassName={touch ? 'max-h-[22rem]' : 'max-h-[16rem]'} disableHorizontal>
        <div className="space-y-0.5">
          {entry.status === 'error' ? (
            <div className="flex items-center justify-between gap-2 rounded-sm bg-[var(--status-error-background)] px-2 py-1.5 text-[var(--status-error-text)]">
              <span className="min-w-0 truncate text-[0.75rem]">{t('chat.workStatus.tasks.loadFailed')}</span>
              {scope ? (
                <Button type="button" variant="ghost" size="xs" onClick={() => void load(scope)}>
                  {t('chat.workStatus.tasks.retry')}
                </Button>
              ) : null}
            </div>
          ) : null}
          {visibleTodos.map((todo, index) => {
            const inProgress = todo.status === 'in_progress';
            const text = inProgress ? todo.activeForm : todo.content;
            const filePath = extractTodoFilePath(todo.content) ?? extractTodoFilePath(todo.activeForm);
            return (
              <div
                key={`${index}-${todo.content}`}
                aria-current={inProgress ? 'step' : undefined}
                className={cn(
                  'flex items-start gap-2 rounded-sm px-1',
                  touch ? 'py-1.5 typography-meta' : 'py-1 text-[0.75rem] leading-4',
                  inProgress ? 'font-medium text-foreground' : 'text-muted-foreground',
                )}
              >
                <TodoStatusIcon status={todo.status} className="mt-0.5" />
                {filePath && directory ? (
                  <button
                    type="button"
                    dir="auto"
                    className={cn(
                      'min-w-0 flex-1 text-start underline-offset-2 hover:underline',
                      todo.status === 'completed' && 'line-through',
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
                  <span dir="auto" className={cn('min-w-0 flex-1', todo.status === 'completed' && 'line-through')}>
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
                'flex w-full items-center gap-2 rounded-sm px-1 text-start text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--interactive-focus-ring)]',
                touch ? 'min-h-10 py-1.5 typography-meta' : 'min-h-6 py-0.5 text-[0.75rem] leading-4',
              )}
            >
              <Icon
                name={showAll ? 'arrow-up-s' : 'arrow-down-s'}
                className="size-[13px] shrink-0 text-muted-foreground"
              />
              <span className="truncate">
                {showAll
                  ? t('chat.workStatus.list.showLess')
                  : t('chat.workStatus.list.showMore', { count: hiddenCount })}
              </span>
            </button>
          ) : null}
        </div>
      </ScrollableOverlay>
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
    <InlineDetailGroup detailId="pins" touch={touch}>
      <div className="space-y-0.5">
        {pinned.map((entry) => (
          <div key={entry.id} className={cn('flex items-center gap-1 rounded-sm px-1', touch ? 'min-h-10' : 'min-h-6')}>
            <button
              type="button"
              dir="auto"
              className={cn(
                'min-w-0 flex-1 truncate text-start text-foreground hover:underline',
                touch ? 'typography-meta' : 'text-[0.75rem] leading-4',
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
              className="shrink-0 px-1 text-muted-foreground hover:text-foreground"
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
      <InlineDetailGroup detailId="images" touch={touch}>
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
                    render={<button type="button" />}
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
