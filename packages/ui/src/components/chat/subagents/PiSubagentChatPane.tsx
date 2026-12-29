import React from 'react';
import type { TranscriptMessage, WireSubagentSummary } from '@pialo/contracts';

import { getToolIcon } from '@/components/chat/message/parts/toolPresentation';
import { getToolDescription, toolDisplayName } from '@/components/chat/message/parts/toolRow/toolDescriptions';
import { formatCompactElapsed, formatTelemetryTokens } from '@/components/chat/work-status/telemetry';
import { formatCost } from '@/components/chat/work-status/subagentCost';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui';
import { useDurationTickerNow } from '@/hooks/useDurationTicker';
import { usePiSubagents } from '@/hooks/usePiSubagents';
import { usePiSubagentTranscriptResult } from '@/hooks/usePiSubagentTranscript';
import { useSubagentFocusWindow } from '@/hooks/useSubagentFocusWindow';
import { useI18n } from '@/lib/i18n';
import type { ProjectedRecord } from '@/lib/pi/projection';
import { ChatView } from '@/components/views/ChatView';

import { projectSubagentTranscript } from './piSubagentTranscriptModel';
import { PiSubagentStatusText } from './PiSubagentStatusText';
import { SubagentStatusGlyph } from './SubagentStatusGlyph';
import { PromotionFailure, SubagentPromotionButton } from './SubagentPromotionButton';
import { type SubagentPromotionController, useSubagentPromotion } from './subagentPromotion';

type ActiveStepInfo = {
  key: string;
  label: string;
  detail: string;
  toolName: string | null;
  startedAt: number | undefined;
};

const LiveStepDuration: React.FC<{ startedAt: number }> = ({ startedAt }) => {
  const now = useDurationTickerNow(true);
  return <span dir="ltr" className="shrink-0 typography-micro text-muted-foreground tabular-nums">{formatCompactElapsed(Math.max(0, now - startedAt))}</span>;
};

const readActiveSubagentStep = (
  records: readonly ProjectedRecord[],
  directory: string | null,
  t: ReturnType<typeof useI18n>['t'],
): ActiveStepInfo | null => {
  let latestTool: ActiveStepInfo | null = null;
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const record = records[i];
    if (record.info.role !== 'assistant') continue;
    for (let j = record.parts.length - 1; j >= 0; j -= 1) {
      const part = record.parts[j];
      if (part.type === 'tool') {
        const status = part.state.status;
        const label = toolDisplayName(part.tool, t);
        const detail = getToolDescription(part, part.state, directory ?? '', t);
        const startedAt = ('time' in part.state && part.state.time && 'start' in part.state.time ? part.state.time.start : undefined) ?? record.info.time.created;
        const info: ActiveStepInfo = {
          key: `${part.id}:${status}:${detail}`,
          label,
          detail,
          toolName: part.tool,
          startedAt,
        };
        if (status === 'running' || status === 'pending') return info;
        if (!latestTool) latestTool = info;
      } else if (part.type === 'text' && part.text.trim()) {
        return {
          key: `${part.id}:writing`,
          label: t('chat.workStatus.subagent.activity.writing'),
          detail: '',
          toolName: null,
          startedAt: record.info.time.created,
        };
      } else if (part.type === 'reasoning') {
        return {
          key: `${part.id}:thinking`,
          label: t('chat.workStatus.subagent.activity.thinking'),
          detail: '',
          toolName: null,
          startedAt: record.info.time.created,
        };
      }
    }
    if (latestTool) return latestTool;
  }
  return latestTool;
};

export interface PiSubagentChatPaneBodyProps {
  summary: WireSubagentSummary | null;
  fallbackSummary: WireSubagentSummary | null;
  messages: TranscriptMessage[] | null | undefined;
  state: 'loading' | 'ready' | 'error';
  onRetry: () => void;
  focusEntryId?: string | null;
  focusQuery?: string | null;
  focusError?: boolean;
  onRetryFocus?: () => void;
  parentSessionId: string;
  childSessionId: string;
  directory: string | null;
  onStop: () => void;
  promotion: SubagentPromotionController;
}

export const PiSubagentChatPaneBody: React.FC<PiSubagentChatPaneBodyProps> = ({
  summary,
  fallbackSummary,
  messages,
  state,
  onRetry,
  focusEntryId = null,
  focusQuery = null,
  focusError = false,
  onRetryFocus,
  parentSessionId,
  childSessionId,
  directory,
  onStop,
  promotion,
}) => {
  const { t } = useI18n();
  const bodyRef = React.useRef<HTMLDivElement | null>(null);
  const effectiveSummary = summary ?? fallbackSummary;
  const canStop = effectiveSummary?.status === 'running' || effectiveSummary?.status === 'queued';
  const interruptedLabel = t('chat.toolPart.background.stoppedLabel');
  const projected = React.useMemo(
    () => (messages ? projectSubagentTranscript(messages, childSessionId, effectiveSummary?.status, interruptedLabel) : []),
    [childSessionId, effectiveSummary?.status, interruptedLabel, messages],
  );
  const activeStep = React.useMemo(
    () => (canStop ? readActiveSubagentStep(projected, directory, t) : null),
    [canStop, directory, projected, t],
  );
  const transcript = React.useMemo(() => ({
    sessionKey: `${parentSessionId}:${childSessionId}`,
    sessionId: childSessionId,
    messages: projected,
    state,
    sessionIsWorking: canStop,
    directory,
    onRetry,
    focusEntryId,
    focusQuery,
  }), [canStop, childSessionId, directory, focusEntryId, focusQuery, onRetry, parentSessionId, projected, state]);

  const jumpToLatest = React.useCallback(() => {
    const container = bodyRef.current;
    if (!container) return;
    const scroller = container.querySelector<HTMLElement>(
      '[data-overlayscrollbars-viewport], .chat-scroll, [data-chat-scroll], .overflow-y-auto',
    );
    if (!scroller) return;
    scroller.scrollTo?.({ top: scroller.scrollHeight, behavior: 'smooth' });
  }, []);

  const hasTokens = effectiveSummary?.tokens !== undefined && effectiveSummary.tokens > 0;
  const hasCost = effectiveSummary?.cost !== undefined && effectiveSummary.cost > 0;
  const hasToolUses = effectiveSummary?.toolUses !== undefined && effectiveSummary.toolUses > 0;

  return (
    <div ref={bodyRef} className="@container/subagent-pane flex h-full min-h-0 flex-col bg-background">
      {effectiveSummary ? (
        <div className="shrink-0 border-b border-edge-muted px-3 py-2.5">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <SubagentStatusGlyph
                  status={effectiveSummary.status}
                  active={canStop}
                  animateCompletion={effectiveSummary.status === 'completed'}
                />
                <p className="min-w-0 truncate typography-ui-label font-medium text-foreground" dir="auto">
                  {effectiveSummary.name ? `${effectiveSummary.name} · ${effectiveSummary.role}` : effectiveSummary.role}
                </p>
                {effectiveSummary.worktree ? (
                  <span
                    dir="ltr"
                    title={effectiveSummary.worktree.path}
                    className="tr-tile-inset hidden min-w-0 max-w-[42%] shrink truncate rounded-sm px-1.5 py-0.5 font-mono typography-micro text-muted-foreground @[22rem]/subagent-pane:inline-flex @[22rem]/subagent-pane:items-center @[22rem]/subagent-pane:gap-1"
                  >
                    <Icon name="git-branch" className="size-3 shrink-0" />
                    <span className="truncate">{effectiveSummary.worktree.branch ?? effectiveSummary.worktree.path}</span>
                  </span>
                ) : null}
              </div>
              {effectiveSummary.worktree ? (
                <p
                  dir="ltr"
                  className="mt-0.5 truncate ps-[22px] font-mono typography-micro text-muted-foreground @[22rem]/subagent-pane:hidden"
                >
                  {effectiveSummary.worktree.branch ?? effectiveSummary.worktree.path}
                </p>
              ) : null}
              <p className="mt-1 flex flex-wrap items-center gap-x-1 gap-y-0.5 ps-[22px] typography-micro text-muted-foreground" dir="auto">
                <PiSubagentStatusText summary={effectiveSummary} />
                {hasTokens ? (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span className="tabular-nums">{formatTelemetryTokens(effectiveSummary.tokens!)} tokens</span>
                  </>
                ) : null}
                {hasCost ? (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span className="tabular-nums">{formatCost(effectiveSummary.cost!)}</span>
                  </>
                ) : null}
                {hasToolUses ? (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span className="tabular-nums">
                      {t(effectiveSummary.toolUses === 1 ? 'subagents.pane.toolUsesSingle' : 'subagents.pane.toolUsesPlural', { count: effectiveSummary.toolUses! })}
                    </span>
                  </>
                ) : null}
              </p>
              {effectiveSummary.error ? (
                <p className="mt-1 ps-[22px] typography-micro text-[var(--status-error-text)]" dir="auto">{effectiveSummary.error}</p>
              ) : null}
              <div className="ps-[22px]">
                <PromotionFailure failure={promotion.failure} />
              </div>
            </div>
            {canStop ? (
              <Button size="xs" variant="destructive" className="shrink-0" onClick={onStop}>
                {t('chat.toolPart.background.stopLabel')}
              </Button>
            ) : (
              <SubagentPromotionButton promotion={promotion} />
            )}
          </div>
          {canStop && activeStep ? (
            <button
              type="button"
              data-subagent-active-step="true"
              title={t('subagents.pane.activeStep.latest')}
              onClick={jumpToLatest}
              className="tr-tile-inset mt-2 flex h-8 w-full min-w-0 items-center gap-2 rounded-md px-2.5 text-start transition-colors hover:bg-interactive-hover"
            >
              {activeStep.toolName ? (
                <span className="flex size-3.5 shrink-0 items-center justify-center text-[var(--status-info)]" aria-hidden="true">
                  {getToolIcon(activeStep.toolName, 'size-3.5')}
                </span>
              ) : (
                <SubagentStatusGlyph status="running" />
              )}
              <span
                key={activeStep.key}
                className="tr-text-swap flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden typography-micro"
              >
                <span className="shrink-0 font-medium text-foreground">{activeStep.label}</span>
                {activeStep.detail ? (
                  <span dir="ltr" className="min-w-0 flex-1 truncate font-mono text-muted-foreground">
                    {activeStep.detail}
                  </span>
                ) : null}
              </span>
              {activeStep.startedAt !== undefined ? <LiveStepDuration startedAt={activeStep.startedAt} /> : null}
            </button>
          ) : null}
        </div>
      ) : null}
      {focusError ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-edge-muted px-3 py-1.5">
          <span className="min-w-0 flex-1 typography-micro text-muted-foreground">
            {t('search.omni.status.targetUnavailable')}
          </span>
          {onRetryFocus ? (
            <Button size="xs" variant="ghost" onClick={onRetryFocus}>
              {t('chat.container.sessionLoadError.retry')}
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="min-h-0 flex-1">
        <ChatView externalTranscript={transcript} active />
      </div>
    </div>
  );
};

export interface PiSubagentChatPaneProps {
  parentSessionId: string;
  childSessionId: string;
  directory: string | null;
}

export const PiSubagentChatPane: React.FC<PiSubagentChatPaneProps> = ({ parentSessionId, childSessionId, directory }) => {
  const { t } = useI18n();
  const { subagents, resources, stop, transcript } = usePiSubagents(parentSessionId);
  const promotion = useSubagentPromotion(parentSessionId, childSessionId, directory);
  const liveSubagent = subagents.find((item) => item.childSessionId === childSessionId);
  const focus = useSubagentFocusWindow(parentSessionId, directory, childSessionId);
  const { messages, summary, state, retry } = usePiSubagentTranscriptResult({
    childSessionId,
    open: true,
    status: liveSubagent?.status ?? 'completed',
    endedAt: liveSubagent?.endedAt,
    refreshSignal: resources,
    loadTranscript: transcript,
  });

  const detailHasTarget = Boolean(focus.request && messages?.some((message) => (
    message.entryId === focus.request?.entryId
  )));
  const focusMessages = focus.request && !detailHasTarget ? focus.target?.messages ?? null : null;
  const drawnMessages = focusMessages ?? messages;
  const drawnState = focus.request && !detailHasTarget && !focus.target && !focus.error ? 'loading' : state;

  return (
    <PiSubagentChatPaneBody
      summary={liveSubagent ?? null}
      fallbackSummary={summary}
      messages={drawnMessages}
      state={drawnState}
      onRetry={retry}
      focusEntryId={focus.request?.entryId ?? null}
      focusQuery={focus.request?.query || null}
      focusError={focus.error}
      onRetryFocus={focus.retry}
      parentSessionId={parentSessionId}
      childSessionId={childSessionId}
      directory={directory}
      promotion={promotion}
      onStop={() => {
        void stop(childSessionId, liveSubagent?.executionId).catch(() => toast.error(t('chat.toolPart.subagent.stopFailed')));
      }}
    />
  );
};
