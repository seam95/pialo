import React from 'react';
import type { SessionContextBreakdown } from '@pialo/contracts';
import { toast } from 'sonner';
import type { Message } from '@/lib/pi/model';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useContextWindowLimits } from '@/hooks/useContextWindowLimits';
import { usePiSettingsLoad } from '@/hooks/usePiSettingsLoad';
import { useSessionContextBreakdown } from '@/hooks/useSessionContextBreakdown';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { usePiSettingsStore } from '@/stores/usePiSettingsStore';
import { useUIStore } from '@/stores/useUIStore';
import { compactSession } from '@/sync/session-actions';
import { useDirectorySync, useSessionMessagesSelector } from '@/sync/sync-context';
import type { State } from '@/sync/types';
import {
  buildContextBreakdownView,
  formatPercentNumber,
} from './contextBreakdownView';
import { computeContextUsage, computeLastReplyCacheHit, formatContextTokens } from './contextUsage';
import { useLeaveWorkStatus } from './leaveWorkStatus';
import { useReportWorkStatusPresence } from './presenceContext';
import { formatCost } from './subagentCost';
import { WorkStatusTouchContext } from './touchContext';
import { useSubagentCostRollup } from './useSubagentCostRollup';
import { collectSessionImages, isSameSessionImageList } from './sessionImages';
import { WorkStatusImages } from './WorkStatusImages';
import {
  ContextRing,
  WorkStatusNote,
  WorkStatusRow,
  WorkStatusSection,
  WorkStatusValue,
} from './WorkStatusPrimitives';

type Props = {
  sessionId: string | null;
  directory: string | null;
  embedded?: boolean;
  spacer?: 'before' | 'after';
  breakdown?: SessionContextBreakdown | null;
};

type SessionContextSummary = {
  contextUsage: ReturnType<typeof computeContextUsage>;
  lastReplyCacheHit: number | null;
  hasAssistant: boolean;
  hasRunningCompaction: boolean;
};

const UNKNOWN_VALUE = '\u2014';

const resolveUsageTone = (percent: number): 'safe' | 'warn' | 'critical' => (
  percent >= 90 ? 'critical' : percent >= 80 ? 'warn' : 'safe'
);

const isSameContextSummary = (left: SessionContextSummary, right: SessionContextSummary): boolean => {
  if (left.lastReplyCacheHit !== right.lastReplyCacheHit) return false;
  if (left.hasAssistant !== right.hasAssistant) return false;
  if (left.hasRunningCompaction !== right.hasRunningCompaction) return false;
  if (left.contextUsage === right.contextUsage) return true;
  if (!left.contextUsage || !right.contextUsage) return false;
  if (left.contextUsage.state !== right.contextUsage.state) return false;
  if (left.contextUsage.limit !== right.contextUsage.limit) return false;
  if (left.contextUsage.state === 'measured' && right.contextUsage.state === 'measured') {
    return left.contextUsage.totalTokens === right.contextUsage.totalTokens
      && left.contextUsage.percent === right.contextUsage.percent;
  }
  return true;
};

export const WorkStatusSessionSection: React.FC<Props> = ({ sessionId, directory, embedded = false, spacer, breakdown: providedBreakdown }) => {
  const { t } = useI18n();
  const touch = React.useContext(WorkStatusTouchContext);
  const openContextOverview = useUIStore((state) => state.openContextOverview);
  const leaveWorkStatus = useLeaveWorkStatus();
  const piSettings = usePiSettingsStore((state) => state.settings);
  usePiSettingsLoad();

  const { context: contextLimit } = useContextWindowLimits(sessionId, directory ?? undefined);
  const contextSummary = useSessionMessagesSelector(
    sessionId ?? '',
    directory ?? undefined,
    React.useCallback(
      (messages: Message[]): SessionContextSummary => ({
        contextUsage: computeContextUsage(messages, contextLimit),
        lastReplyCacheHit: computeLastReplyCacheHit(messages),
        hasAssistant: messages.some((message) => message.role === 'assistant'),
        hasRunningCompaction: messages.some(
          (message) => message.role === 'compaction' && message.status === 'running',
        ),
      }),
      [contextLimit],
    ),
    isSameContextSummary,
    false,
  );

  const sessionBusy = useDirectorySync(
    React.useCallback((state: State): boolean => {
      if (!sessionId) return false;
      const type = state.session_status[sessionId]?.type;
      return type === 'busy' || type === 'retry';
    }, [sessionId]),
    directory ?? undefined,
  );

  const { contextUsage, lastReplyCacheHit, hasAssistant, hasRunningCompaction } = contextSummary;
  const liveTotalTokens = contextUsage?.state === 'measured' ? contextUsage.totalTokens : null;

  const { totalCost, ownCost, subagentCost, subagentCount } = useSubagentCostRollup(sessionId);
  const cost = totalCost !== null && totalCost > 0 ? totalCost : null;
  const showCostBreakdown = cost !== null && subagentCount > 0 && subagentCost > 0;

  const ownBreakdown = useSessionContextBreakdown(sessionId, directory, { enabled: providedBreakdown === undefined });
  const breakdown = providedBreakdown !== undefined ? providedBreakdown : ownBreakdown.breakdown;
  const effectiveBreakdown = React.useMemo(() => {
    if (!breakdown) return null;
    if (contextUsage?.state === 'compacted' && !breakdown.compacted) {
      const staticCategories = breakdown.categories.filter(
        (category) => category.id !== 'messages' && category.id !== 'free_space',
      );
      const staticUsedTokens = staticCategories
        .filter((category) => category.kind === 'used')
        .reduce((sum, category) => sum + category.tokens, 0);
      return {
        ...breakdown,
        usedTokens: staticUsedTokens,
        compacted: true,
        measured: false,
        categories: staticCategories,
      };
    }
    return breakdown;
  }, [breakdown, contextUsage?.state]);
  const breakdownView = React.useMemo(
    () => (effectiveBreakdown ? buildContextBreakdownView(effectiveBreakdown, liveTotalTokens) : null),
    [effectiveBreakdown, liveTotalTokens],
  );

  const sessionImages = useSessionMessagesSelector(
    sessionId ?? '',
    directory ?? undefined,
    React.useCallback(
      (messages: Message[], state: State) => collectSessionImages(messages, state.part, directory),
      [directory],
    ),
    isSameSessionImageList,
    true,
  );

  const scopeKey = `${directory ?? ''}\0${sessionId ?? ''}`;
  const [compactingScope, setCompactingScope] = React.useState<string | null>(null);
  const compacting = compactingScope === scopeKey;

  const hasContextReading = contextUsage !== null || breakdownView !== null;
  const hasImages = Boolean(sessionId) && sessionImages.length > 0;
  const hasSession = hasContextReading || hasImages;

  useReportWorkStatusPresence('session', hasSession);

  const openContext = React.useCallback(() => {
    if (!directory) return;
    leaveWorkStatus?.();
    openContextOverview(directory);
  }, [directory, leaveWorkStatus, openContextOverview]);

  const isCompacted = contextUsage?.state === 'compacted' || effectiveBreakdown?.compacted === true;
  const effectivePercent = isCompacted
    ? null
    : (breakdownView?.percentUsed ?? (contextUsage?.state === 'measured' ? contextUsage.percent : null));
  const effectiveUsed = isCompacted
    ? null
    : (breakdownView ? breakdownView.totalTokens : (contextUsage?.state === 'measured' ? contextUsage.totalTokens : null));
  const effectiveLimit = (breakdownView && breakdownView.contextWindow > 0 ? breakdownView.contextWindow : null)
    ?? contextUsage?.limit
    ?? null;

  const compactDisabled = !sessionId
    || !hasAssistant
    || isCompacted
    || sessionBusy
    || hasRunningCompaction
    || compacting;

  const handleCompact = React.useCallback(async () => {
    if (!sessionId || compactDisabled) return;
    setCompactingScope(scopeKey);
    try {
      await compactSession(sessionId, null, directory);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      toast.error(t('contextInspector.compact.error.failed', { reason }));
    } finally {
      setCompactingScope((current) => (current === scopeKey ? null : current));
    }
  }, [compactDisabled, directory, scopeKey, sessionId, t]);

  if (!hasSession) return null;

  const usageTone = effectivePercent === null ? null : resolveUsageTone(Math.round(effectivePercent));
  const ringColor = usageTone === 'critical'
    ? 'var(--status-error)'
    : usageTone === 'warn'
      ? 'var(--status-warning)'
      : 'var(--foreground)';

  const reserveTokens = piSettings?.compaction.enabled ? piSettings.compaction.reserveTokens : null;
  const autoCompactRemaining = reserveTokens !== null && effectiveUsed !== null && effectiveLimit !== null
    ? Math.max(0, effectiveLimit - effectiveUsed - reserveTokens)
    : null;
  const freeRemaining = effectiveUsed !== null && effectiveLimit !== null
    ? Math.max(0, effectiveLimit - effectiveUsed)
    : null;
  const showHighWaterCompact = Boolean(sessionId)
    && !isCompacted
    && (usageTone === 'warn' || usageTone === 'critical');

  const tokensSummary = effectiveUsed !== null && effectiveLimit !== null
    ? `${formatContextTokens(effectiveUsed)} / ${formatContextTokens(effectiveLimit)}`
    : null;

  const headlineValue = effectivePercent !== null ? (
    <>
      <span
        dir="auto"
        className={cn(
          usageTone === 'critical'
            ? 'text-[var(--status-error-text)]'
            : usageTone === 'warn'
              ? 'text-[var(--status-warning-text)]'
              : undefined,
        )}
      >
        {`${formatPercentNumber(effectivePercent)}%`}
      </span>
      {tokensSummary !== null ? (
        <span dir="ltr" className="text-[0.6875rem] font-normal leading-4 text-muted-foreground">
          {tokensSummary}
        </span>
      ) : null}
    </>
  ) : (
    <WorkStatusValue tone="muted">{UNKNOWN_VALUE}</WorkStatusValue>
  );

  const openContextAction = !touch && directory ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex shrink-0">
          <Button
            size="icon"
            variant="ghost"
            className="size-6 shrink-0 text-muted-foreground"
            onClick={openContext}
            aria-label={t('chat.workStatus.action.openContext')}
          >
            <Icon name="external-link" className="size-[13px]" />
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6}>{t('chat.workStatus.action.openContext')}</TooltipContent>
    </Tooltip>
  ) : undefined;

  const cacheHitText = lastReplyCacheHit !== null ? `${lastReplyCacheHit.toFixed(1)}%` : null;
  const costBreakdown = showCostBreakdown
    ? t('chat.workStatus.cost.breakdown', {
      session: formatCost(ownCost),
      subagents: formatCost(subagentCost),
    })
    : null;
  const contextMetaTooltip = !isCompacted && autoCompactRemaining !== null
    ? t('contextInspector.window.toAutoCompact', { tokens: formatContextTokens(autoCompactRemaining) })
    : undefined;
  const remainingText = !isCompacted && freeRemaining !== null
    ? t('contextInspector.window.free', { tokens: formatContextTokens(freeRemaining) })
    : null;
  const trailingMeta = [remainingText, cost !== null ? formatCost(cost) : null]
    .filter((item): item is string => item !== null)
    .join(' · ');

  const content = (
    <>
      {hasContextReading ? (
        <>
          <WorkStatusRow
            leading={(
              <span className="flex size-[13px] shrink-0 items-center justify-center">
                <ContextRing
                  percent={isCompacted ? 0 : (effectivePercent ?? 0)}
                  arcColor={ringColor}
                  className="size-3.5 text-muted-foreground"
                />
              </span>
            )}
            onClick={!touch && directory ? openContext : undefined}
            ariaLabel={!touch && directory ? t('chat.workStatus.action.openContext') : undefined}
            label={t('chat.workStatus.context.label')}
            value={headlineValue}
            tooltip={contextMetaTooltip}
          />
          {showHighWaterCompact ? (
            <div
              data-high-water-compact=""
              className={cn(
                'flex items-center justify-between gap-2',
                touch ? 'mx-2.5 my-1.5 rounded-lg px-2.5 py-1.5' : 'mx-1.5 my-1 rounded-md px-2 py-1',
              )}
              style={usageTone === 'critical'
                ? { backgroundColor: 'var(--status-error-background)', color: 'var(--status-error-text)' }
                : { backgroundColor: 'var(--status-warning-background)', color: 'var(--status-warning-text)' }}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <Icon name="alert" className="size-[13px] shrink-0" />
                <span className={cn('min-w-0 truncate tabular-nums', touch ? 'typography-meta' : 'text-[0.75rem]')}>
                  {autoCompactRemaining !== null
                    ? t('contextInspector.window.toAutoCompact', { tokens: formatContextTokens(autoCompactRemaining) })
                    : t('contextInspector.window.free', { tokens: formatContextTokens(freeRemaining ?? 0) })}
                </span>
              </span>
              <Button
                variant="outline"
                size={touch ? 'lg' : 'xs'}
                className="shrink-0"
                disabled={compactDisabled}
                aria-label={compacting || hasRunningCompaction
                  ? t('contextInspector.action.compacting')
                  : t('contextInspector.action.compact')}
                onClick={() => void handleCompact()}
              >
                {compacting || hasRunningCompaction
                  ? <Spinner className="size-3" />
                  : <Icon name="fullscreen-exit" className="size-3" />}
                <span>
                  {compacting || hasRunningCompaction
                    ? t('contextInspector.action.compacting')
                    : t('contextInspector.action.compact')}
                </span>
              </Button>
            </div>
          ) : null}
          {isCompacted ? (
            <WorkStatusNote tooltip={t('contextUsage.compacted.description')}>{t('contextUsage.compacted.short')}</WorkStatusNote>
          ) : null}
          {!touch && (cacheHitText !== null || trailingMeta.length > 0) ? (
            <div className="mx-1.5 mb-1 flex min-w-0 items-baseline justify-between gap-3 text-[0.6875rem] leading-4 tabular-nums text-muted-foreground">
              {cacheHitText !== null ? (
                <Tooltip delayDuration={300}>
                  <TooltipTrigger asChild>
                    <span tabIndex={0} className="shrink-0">{t('chat.workStatus.replyCacheShort', { value: cacheHitText })}</span>
                  </TooltipTrigger>
                  <TooltipContent side="top" sideOffset={4}>
                    <span className="flex flex-col gap-0.5">
                      <span>{t('chat.workStatus.replyCacheHit')}</span>
                      <span className="text-muted-foreground">{t('chat.workStatus.replyCacheHitDescription')}</span>
                    </span>
                  </TooltipContent>
                </Tooltip>
              ) : <span />}
              {trailingMeta.length > 0 ? <span dir="auto" className="min-w-0 truncate text-end">{trailingMeta}</span> : null}
            </div>
          ) : null}
          {costBreakdown ? (
            <WorkStatusNote truncate>{costBreakdown}</WorkStatusNote>
          ) : null}
          {touch && cacheHitText !== null ? (
            <WorkStatusRow
              icon="database-2"
              label={t('chat.workStatus.replyCacheHit')}
              value={<WorkStatusValue>{cacheHitText}</WorkStatusValue>}
            />
          ) : null}
        </>
      ) : null}
      {hasImages && sessionId ? (
        <WorkStatusImages items={sessionImages} sessionId={sessionId} directory={directory} />
      ) : null}
    </>
  );

  if (embedded) {
    return (
      <>
        {spacer === 'before' ? <div aria-hidden className="h-1.5 shrink-0" /> : null}
        {content}
        {spacer === 'after' ? <div aria-hidden className="h-1.5 shrink-0" /> : null}
      </>
    );
  }

  return (
    <WorkStatusSection sectionId="session" title={t('chat.workStatus.section.session')} icon="chat-4" action={openContextAction}>
      {content}
    </WorkStatusSection>
  );
};
