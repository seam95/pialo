import React from 'react';
import type { SessionTodoItem, SessionTodoScope } from '@pialo/contracts';
import { toast } from 'sonner';
import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { Button } from '@/components/ui/button';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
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

const LiveDialogElapsed: React.FC<{ startedAt: number }> = ({ startedAt }) => {
  const now = useDurationTickerNow(true);
  return <span dir="ltr">{formatTelemetryDuration(Math.max(0, now - startedAt))}</span>;
};

const DetailMetricRow: React.FC<{
  label: string;
  value: React.ReactNode;
  tooltip?: React.ReactNode;
  labelDir?: 'auto' | 'ltr';
}> = ({ label, value, tooltip, labelDir }) => {
  const row = (
    <div className="flex items-center justify-between gap-3 rounded-md px-2 py-1.5 typography-meta hover:bg-interactive-hover/50" tabIndex={tooltip ? 0 : undefined}>
      <span dir={labelDir} className="min-w-0 truncate text-muted-foreground">{label}</span>
      <span className="shrink-0 font-medium tabular-nums text-foreground">{value}</span>
    </div>
  );
  if (!tooltip) return row;
  return (
    <HoverTooltip side="top" sideOffset={4} contentClassName="max-w-[320px] whitespace-normal break-words text-start" label={tooltip}>
      {row}
    </HoverTooltip>
  );
};

export const WorkStatusCostDialog: React.FC<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rollup: SubagentCostRollup;
}> = ({ open, onOpenChange, rollup }) => {
  const { t } = useI18n();
  const childRows = [...rollup.perChildCost.entries()].filter(([, value]) => value > 0);
  const entityById = useGlobalSessionsStore((state) => state.entityById);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" data-work-status-popup>
        <DialogHeader>
          <DialogTitle>{t('chat.workStatus.dialog.costTitle')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-1">
          <DetailMetricRow label={t('chat.workStatus.dialog.ownCost')} value={formatCost(rollup.ownCost)} />
          <DetailMetricRow label={t('chat.workStatus.dialog.subagentCost')} value={formatCost(rollup.subagentCost)} />
          <div className="my-1 border-t border-border/60" />
          <DetailMetricRow label={t('chat.workStatus.dialog.totalCost')} value={formatCost(rollup.totalCost ?? 0)} />
          {childRows.length > 0 ? (
            <div className="mt-3 space-y-0.5 border-t border-border/60 pt-2">
              {childRows.map(([childId, childCost]) => (
                <DetailMetricRow
                  key={childId}
                  labelDir="auto"
                  label={entityById.get(childId)?.title?.trim() || t('chat.workStatus.subagent.untitled')}
                  value={formatCost(childCost)}
                />
              ))}
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
};

export const WorkStatusStatsDialog: React.FC<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  shown: Partial<CompletedTurnStats> & Pick<CompletedTurnStats, 'stepsCount' | 'totalLlmDurationMs' | 'totalGenerationDurationMs' | 'avgFirstOutputMs' | 'firstOutputSampleCount' | 'tokensPerSecond' | 'generationTokensPerSecond' | 'requestInputTokens' | 'reasoningTokens' | 'totalGeneratedTokens' | 'cacheHitPercent'> | null;
  elapsedMs: number | null;
  lastReplyCacheHit: number | null;
  previousTurn?: boolean;
  runningStartedAt?: number;
}> = ({ open, onOpenChange, shown, elapsedMs, lastReplyCacheHit, previousTurn = false, runningStartedAt }) => {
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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" data-work-status-popup>
        <DialogHeader>
          <DialogTitle>
            {previousTurn || shown?.previousTurn
              ? `${t('chat.workStatus.dialog.statsTitle')} · ${t('chat.workStatus.telemetry.previousTurn')}`
              : t('chat.workStatus.dialog.statsTitle')}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-0.5">
          {shown?.generationTokensPerSecond !== null && shown?.generationTokensPerSecond !== undefined && shown.totalGeneratedTokens !== null && shown.totalGenerationDurationMs !== null ? (
            <DetailMetricRow
              label={t('chat.workStatus.telemetry.responseSpeed')}
              value={<span dir="ltr">{formatThroughputRate(shown.generationTokensPerSecond)}</span>}
              tooltip={t('chat.workStatus.telemetry.responseSpeedDescription', {
                output: formatExactTokens(shown.totalGeneratedTokens),
                seconds: formatSeconds(shown.totalGenerationDurationMs),
              })}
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
            />
          ) : null}
          {runningStartedAt !== undefined ? (
            <DetailMetricRow
              label={t('chat.workStatus.telemetry.elapsed')}
              value={<LiveDialogElapsed startedAt={runningStartedAt} />}
            />
          ) : elapsedMs !== null ? (
            <DetailMetricRow
              label={t('chat.workStatus.telemetry.elapsed')}
              value={<span dir="ltr">{formatTelemetryDuration(elapsedMs)}</span>}
              tooltip={t('chat.workStatus.telemetry.elapsedDescription', { seconds: formatSeconds(elapsedMs) })}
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
            />
          ) : null}
          {shown ? (
            <DetailMetricRow
              label={t('chat.workStatus.telemetry.steps')}
              value={String(shown.stepsCount)}
              tooltip={t('chat.workStatus.telemetry.stepsDescription', { count: String(shown.stepsCount) })}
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
            />
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
};

export const WorkStatusPlanDialog: React.FC<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  scope: SessionTodoScope | null;
  entry: SessionTodosEntry;
  directory: string | null;
  onLeave?: ((target?: 'tools' | 'chat') => void) | null;
}> = ({ open, onOpenChange, scope, entry, directory, onLeave }) => {
  const { t } = useI18n();
  const load = useSessionTodosStore((state) => state.load);
  const openContextPanelTab = useUIStore((state) => state.openContextPanelTab);
  const todos = entry.snapshot?.todos ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg" data-work-status-popup>
        <DialogHeader>
          <DialogTitle>{t('chat.workStatus.dialog.planTitle')}</DialogTitle>
        </DialogHeader>
        <ScrollableOverlay outerClassName="max-h-[60vh]" disableHorizontal>
          <div className="space-y-1">
            {entry.status === 'error' ? (
              <div className="flex items-center justify-between gap-2 rounded-md bg-[var(--status-error-background)] px-2.5 py-2 text-[var(--status-error-text)]">
                <span className="typography-meta">{t('chat.workStatus.tasks.loadFailed')}</span>
                {scope ? (
                  <Button type="button" variant="ghost" size="xs" onClick={() => void load(scope)}>
                    {t('chat.workStatus.tasks.retry')}
                  </Button>
                ) : null}
              </div>
            ) : null}
            {todos.map((todo, index) => {
              const inProgress = todo.status === 'in_progress';
              const text = inProgress ? todo.activeForm : todo.content;
              const filePath = extractTodoFilePath(todo.content) ?? extractTodoFilePath(todo.activeForm);
              const icon = TODO_STATUS_ICON[todo.status];
              return (
                <div
                  key={`${index}-${todo.content}`}
                  aria-current={inProgress ? 'step' : undefined}
                  className={cn(
                    'flex items-start gap-2 rounded-md px-2 py-1.5 typography-meta',
                    inProgress ? 'text-foreground' : 'text-muted-foreground',
                  )}
                >
                  <Icon
                    name={icon.name}
                    className="mt-0.5 size-3.5 shrink-0"
                    style={'color' in icon && icon.color ? { color: icon.color } : undefined}
                  />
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
                        onOpenChange(false);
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
          </div>
        </ScrollableOverlay>
      </DialogContent>
    </Dialog>
  );
};

export const WorkStatusPinnedDialog: React.FC<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId: string | null;
  directory: string | null;
  pinned: ReadonlyArray<{ id: string; text: string | null }>;
  onLeave?: ((target?: 'tools' | 'chat') => void) | null;
}> = ({ open, onOpenChange, sessionId, directory, pinned, onLeave }) => {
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg" data-work-status-popup>
        <DialogHeader>
          <DialogTitle>{t('chat.workStatus.dialog.pinsTitle')}</DialogTitle>
        </DialogHeader>
        <ScrollableOverlay outerClassName="max-h-[60vh]" disableHorizontal>
          <div className="space-y-1.5">
            {pinned.map((entry) => (
              <div key={entry.id} className="flex items-center gap-2 rounded-md border border-border/50 px-2.5 py-2">
                <button
                  type="button"
                  dir="auto"
                  className="min-w-0 flex-1 truncate text-start typography-meta text-foreground hover:underline"
                  aria-label={t('chat.workStatus.dialog.jumpToMessage')}
                  onClick={() => {
                    if (!sessionId) return;
                    requestMessageFocus(sessionId, entry.id);
                    onOpenChange(false);
                    onLeave?.('chat');
                  }}
                >
                  {entry.text ?? t('chat.workStatus.pinned.unavailable')}
                </button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={busyId === entry.id}
                  onClick={() => void handleUnpin(entry.id)}
                >
                  {t('chat.workStatus.dialog.unpin')}
                </Button>
              </div>
            ))}
          </div>
        </ScrollableOverlay>
      </DialogContent>
    </Dialog>
  );
};

const THUMBNAIL_SIDE = 128;
const loadViewer = () => import('../message/ToolOutputDialog').then((module) => module.default);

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

export const WorkStatusImagesDialog: React.FC<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: readonly SessionImageItem[];
  sessionId: string;
  directory: string | null;
  touch?: boolean;
  onLeave?: ((target?: 'tools' | 'chat') => void) | null;
}> = ({ open, onOpenChange, items, sessionId, directory, touch = false, onLeave }) => {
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
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-xl" data-work-status-popup>
          <DialogHeader>
            <DialogTitle>{`${t('chat.workStatus.item.images')} · ${items.length}`}</DialogTitle>
          </DialogHeader>
          <ScrollableOverlay outerClassName="max-h-[60vh]" disableHorizontal>
            <div ref={rootRef} className="grid grid-cols-3 gap-2 sm:grid-cols-4">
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
                      className="tr-tile flex aspect-square min-w-0 items-center justify-center overflow-clip rounded-md hover:opacity-80 focus-visible:opacity-80"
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
                        onOpenChange(false);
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
        </DialogContent>
      </Dialog>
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
