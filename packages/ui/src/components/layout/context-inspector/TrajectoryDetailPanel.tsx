import React from 'react';
import type { SessionContextRequestSnapshot } from '@pialo/contracts';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { JsonTreeView } from '@/components/ui/JsonTreeView';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { Spinner } from '@/components/ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { TrajectoryDetailTab } from '@/hooks/useTrajectoryController';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { formatElapsedSeconds } from './trajectoryTimelineModel';
import type { TrajectoryCell, TrajectoryRequestInfo } from './trajectoryTypes';
import {
  TrajectoryAttachmentsList,
  TrajectoryCopyButton,
  TrajectoryJsonOrTextView,
  TrajectoryKindTag,
  TrajectoryMarkdownContent,
  TrajectoryOverviewSection,
  TrajectoryProgramInput,
  TrajectoryRequestUsagePanel,
  TrajectorySourceBlocks,
  TrajectorySystemDetails,
  TrajectoryTimingPanel,
  TrajectoryUsageRows,
} from './TrajectoryDetailSections';

const requestStatusKey = (status: TrajectoryRequestInfo['status']): I18nKey => {
  if (status === 'error') return 'contextInspector.trajectory.status.failed';
  if (status === 'running') return 'contextInspector.trajectory.status.pending';
  return 'contextInspector.trajectory.status.completed';
};

const TAB_LABEL_KEY = {
  overview: 'contextInspector.trajectory.tab.summary',
  usage: 'contextInspector.trajectory.tab.usage',
  timing: 'contextInspector.trajectory.tab.timing',
  'system-prompt': 'contextInspector.trajectory.tab.systemPrompt',
  tools: 'contextInspector.trajectory.tab.tools',
  preview: 'contextInspector.trajectory.tab.preview',
  raw: 'contextInspector.trajectory.tab.raw',
  args: 'contextInspector.trajectory.tab.payload',
  result: 'contextInspector.trajectory.tab.result',
  schema: 'contextInspector.trajectory.tab.schema',
} satisfies Record<TrajectoryDetailTab, I18nKey>;

const tabsForRequest = (): TrajectoryDetailTab[] => ['overview', 'usage', 'timing'];

const tabsForRecord = (cell: TrajectoryCell): TrajectoryDetailTab[] => {
  if (cell.kind === 'system' && cell.isInitialSystem) return ['overview', 'system-prompt', 'tools'];
  if (cell.kind === 'message') return ['overview', 'preview', 'raw', 'timing'];
  if (cell.kind === 'tool' || cell.kind === 'subtool') {
    return ['overview', 'args', 'result', 'schema', 'timing'];
  }
  return ['overview', 'preview', 'raw'];
};

const copyTextForTab = (
  cell: TrajectoryCell | null,
  request: TrajectoryRequestInfo | null,
  tab: TrajectoryDetailTab,
  serverSnapshot: SessionContextRequestSnapshot | null,
  fallbackSystemPrompt: string,
): string => {
  if (request) return JSON.stringify(request, null, 2);
  if (!cell) return '';
  if (tab === 'system-prompt') {
    const items = serverSnapshot?.items.filter((item) => item.category === 'system') ?? [];
    if (items.length > 0) return items.map((item) => item.content ?? '').filter(Boolean).join('\n\n');
    return cell.inputDetail ?? fallbackSystemPrompt;
  }
  if (tab === 'tools') {
    return serverSnapshot ? JSON.stringify(Object.values(serverSnapshot.toolSchemas), null, 2) : '';
  }
  if (tab === 'schema') {
    const schema = cell.toolName !== undefined ? serverSnapshot?.toolSchemas[cell.toolName] : undefined;
    return schema ? JSON.stringify(schema, null, 2) : '';
  }
  if (tab === 'args') return cell.inputDetail ?? '';
  if (tab === 'result') return cell.outputDetail ?? '';
  if (tab === 'raw') return cell.rawJson ?? cell.outputDetail ?? cell.inputDetail ?? '';
  return cell.outputDetail ?? cell.inputDetail ?? '';
};

type Props = {
  cell: TrajectoryCell | null;
  request: TrajectoryRequestInfo | null;
  parentMessage: TrajectoryCell | null;
  parentTool: TrajectoryCell | null;
  parentRequest: TrajectoryRequestInfo | null;
  requestTargetCell: TrajectoryCell | null;
  activeTab: TrajectoryDetailTab;
  onTabChange: (tab: TrajectoryDetailTab) => void;
  codeWrapLines: boolean;
  onToggleCodeWrap: () => void;
  showUnixTime: boolean;
  onToggleUnixTime: () => void;
  serverSnapshot: SessionContextRequestSnapshot | null;
  serverLoading: boolean;
  serverError: string | null;
  fallbackSystemPrompt: string;
  inline?: boolean;
  onSelectRecord: (recordId: string) => void;
  onSelectRequest: (requestId: string) => void;
  onOpenCall: (callId: string) => void;
  onClose: () => void;
};

export const TrajectoryDetailPanel: React.FC<Props> = ({
  cell,
  request,
  parentMessage,
  parentTool,
  parentRequest,
  requestTargetCell,
  activeTab,
  onTabChange,
  codeWrapLines,
  onToggleCodeWrap,
  showUnixTime,
  onToggleUnixTime,
  serverSnapshot,
  serverLoading,
  serverError,
  fallbackSystemPrompt,
  inline = false,
  onSelectRecord,
  onSelectRequest,
  onOpenCall,
  onClose,
}) => {
  const { t, direction } = useI18n();
  const [thinkingExpanded, setThinkingExpanded] = React.useState(false);

  if (!cell && !request) return null;

  const tabs = request ? tabsForRequest() : (cell ? tabsForRecord(cell) : []);
  const effectiveTab = tabs.includes(activeTab) ? activeTab : 'overview';

  const sectionLabel = (turn: number | null): string =>
    turn === null
      ? t('contextInspector.trajectory.section.betweenTurns')
      : t('contextInspector.trajectory.turn.label', { turn });

  const copyPayload = copyTextForTab(cell, request, effectiveTab, serverSnapshot, fallbackSystemPrompt);

  const locationText = request
    ? request.purpose === 'compaction'
      ? t('contextInspector.trajectory.request.compaction', { section: sectionLabel(request.turn) })
      : sectionLabel(request.turn)
    : cell
      ? cell.kind === 'compacted' || cell.kind === 'system'
        ? sectionLabel(cell.turn)
        : `${sectionLabel(cell.turn)}${cell.stepNumber !== undefined ? ` · ${t('contextInspector.trajectory.group.step', { step: cell.stepNumber })}` : ''}`
      : '';

  const showWrapButton = effectiveTab === 'args' || effectiveTab === 'result' || effectiveTab === 'raw';

  return (
    <aside
      aria-label={t('contextInspector.trajectory.details.event')}
      className={cn(
        'flex min-h-0 flex-col bg-[var(--surface-elevated)]',
        inline ? 'max-h-[30rem] overflow-hidden rounded-lg border border-edge-muted' : 'h-full',
      )}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-edge-muted px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          {request ? (
            <>
              <span
                className="size-2 shrink-0 rounded-full"
                style={{
                  backgroundColor: request.status === 'error'
                    ? 'var(--status-error)'
                    : request.status === 'running'
                      ? 'var(--status-info)'
                      : 'var(--status-success)',
                }}
              />
              <span className="shrink-0 typography-ui-label font-semibold text-foreground">
                {t(
                  request.purpose === 'compaction'
                    ? 'contextInspector.trajectory.request.labelCompaction'
                    : 'contextInspector.trajectory.request.label',
                  { request: request.number },
                )}
              </span>
            </>
          ) : cell ? (
            <TrajectoryKindTag kind={cell.kind} />
          ) : null}
          <span className="min-w-0 truncate typography-micro text-muted-foreground">{locationText}</span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {showWrapButton && !(cell?.codeProgram && effectiveTab === 'args') ? (
            <Tooltip delayDuration={200}>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label={t('contextInspector.trajectory.record.wrapLines')}
                  aria-pressed={codeWrapLines}
                  onClick={onToggleCodeWrap}
                  className={cn('size-6 p-0', codeWrapLines ? 'bg-interactive-selection text-interactive-selection-foreground' : 'text-muted-foreground')}
                >
                  <Icon name="text-wrap" className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>{t('contextInspector.trajectory.record.wrapLines')}</TooltipContent>
            </Tooltip>
          ) : null}
          {copyPayload ? (
            <TrajectoryCopyButton
              text={copyPayload}
              label={t('contextInspector.action.copyJson')}
            />
          ) : null}
          <Tooltip delayDuration={200}>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="xs"
                aria-label={t('contextInspector.trajectory.details.close')}
                onClick={onClose}
                className="size-6 p-0 text-muted-foreground hover:text-foreground"
              >
                <Icon name="close" className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={4}>{t('contextInspector.trajectory.details.close')}</TooltipContent>
          </Tooltip>
        </div>
      </div>

      <div
        role="tablist"
        aria-label={t('contextInspector.trajectory.details.event')}
        className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-edge-muted px-2.5"
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          const idx = tabs.indexOf(effectiveTab);
          if (idx < 0) return;
          event.preventDefault();
          const step = (event.key === 'ArrowRight' ? 1 : -1) * (direction === 'rtl' ? -1 : 1);
          const next = tabs[(idx + step + tabs.length) % tabs.length];
          if (next) onTabChange(next);
        }}
      >
        {tabs.map((tab) => {
          const active = tab === effectiveTab;
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              onClick={() => onTabChange(tab)}
              className={cn(
                'relative shrink-0 px-2.5 py-2 typography-micro transition-colors',
                active ? 'font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {t(TAB_LABEL_KEY[tab])}
              {active ? <span className="absolute inset-x-2 bottom-0 h-[2px] rounded-t-full bg-primary" aria-hidden /> : null}
            </button>
          );
        })}
      </div>

      <div className="flex min-h-0 flex-1 flex-col">
        {request ? (
          effectiveTab === 'overview' ? (
            <ScrollableOverlay outerClassName="min-h-0 flex-1" disableHorizontal>
              <div className="space-y-3 p-3">
                <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 typography-micro">
                  <dt className="text-muted-foreground">{t('contextInspector.trajectory.details.status')}</dt>
                  <dd className={request.status === 'error' ? 'text-[var(--status-error-text)]' : 'text-foreground'}>
                    {t(requestStatusKey(request.status))}
                  </dd>
                  {request.purpose === 'compaction' ? (
                    <>
                      <dt className="text-muted-foreground">{t('contextInspector.trajectory.details.purpose')}</dt>
                      <dd className="text-foreground">{t('contextInspector.trajectory.request.compactionPurpose')}</dd>
                    </>
                  ) : null}
                  {request.provider ? (
                    <>
                      <dt className="text-muted-foreground">{t('contextInspector.trajectory.details.provider')}</dt>
                      <dd className="text-foreground">{request.provider}</dd>
                    </>
                  ) : null}
                  {request.model ? (
                    <>
                      <dt className="text-muted-foreground">{t('contextInspector.trajectory.details.model')}</dt>
                      <dd dir="ltr" className="truncate font-mono text-[0.72rem] text-foreground tr-ui-start-align">{request.model}</dd>
                    </>
                  ) : null}
                  {request.variant ? (
                    <>
                      <dt className="text-muted-foreground">{t('contextInspector.trajectory.details.variant')}</dt>
                      <dd className="text-foreground">{request.variant}</dd>
                    </>
                  ) : null}
                  <dt className="text-muted-foreground">{t('contextInspector.trajectory.details.toolCalls')}</dt>
                  <dd className="tabular-nums text-foreground">{request.toolCallCount}</dd>
                  {request.subtoolCallCount > 0 ? (
                    <>
                      <dt className="text-muted-foreground">{t('contextInspector.trajectory.details.subtoolCalls')}</dt>
                      <dd className="tabular-nums text-foreground">{request.subtoolCallCount}</dd>
                    </>
                  ) : null}
                  {request.retryAttempt !== undefined ? (
                    <>
                      <dt className="text-muted-foreground">{t('contextInspector.trajectory.details.retry')}</dt>
                      <dd className="tabular-nums text-foreground">{request.retryAttempt}</dd>
                    </>
                  ) : null}
                  {request.retryError ? (
                    <>
                      <dt className="text-muted-foreground">{t('contextInspector.trajectory.details.lastAttemptError')}</dt>
                      <dd className="break-words text-muted-foreground">{request.retryError}</dd>
                    </>
                  ) : null}
                  {request.errorMessage ? (
                    <>
                      <dt className="text-muted-foreground">{t('contextInspector.trajectory.details.error')}</dt>
                      <dd className="break-words text-[var(--status-error-text)]">{request.errorMessage}</dd>
                    </>
                  ) : null}
                  {requestTargetCell ? (
                    <>
                      <dt className="text-muted-foreground">{t('contextInspector.trajectory.details.result')}</dt>
                      <dd>
                        <button
                          type="button"
                          onClick={() => onSelectRecord(requestTargetCell.recordId)}
                          className="inline-flex items-center gap-0.5 text-primary hover:underline"
                        >
                          <span>
                            {request.purpose === 'compaction'
                              ? t('contextInspector.trajectory.details.compacted')
                              : t('contextInspector.trajectory.details.assistantMessage')}
                          </span>
                          <Icon name="arrow-right-s" className="size-3.5" />
                        </button>
                      </dd>
                    </>
                  ) : null}
                </dl>

                <TrajectoryOverviewSection
                  title={t('contextInspector.trajectory.tab.usage')}
                  onOpen={() => onTabChange('usage')}
                >
                  <TrajectoryUsageRows usage={request.usage} />
                </TrajectoryOverviewSection>

                <TrajectoryOverviewSection
                  title={t('contextInspector.trajectory.tab.timing')}
                  onOpen={() => onTabChange('timing')}
                >
                  <TrajectoryTimingPanel
                    startedAt={requestTargetCell?.startedAt ?? request.startedAt}
                    timeSeconds={requestTargetCell?.timeSeconds ?? (request.startedAt !== null && request.completedAt !== null ? Math.max(0, (request.completedAt - request.startedAt) / 1_000) : null)}
                    isRunning={request.status === 'running'}
                    metrics={requestTargetCell?.assistantMetrics}
                    showUnixTime={showUnixTime}
                    onToggleUnixTime={onToggleUnixTime}
                    preview
                  />
                </TrajectoryOverviewSection>
              </div>
            </ScrollableOverlay>
          ) : effectiveTab === 'usage' ? (
            <ScrollableOverlay outerClassName="min-h-0 flex-1" disableHorizontal>
              <TrajectoryRequestUsagePanel usage={request.usage} cumulative={request.cumulativeUsage} />
            </ScrollableOverlay>
          ) : (
            <ScrollableOverlay outerClassName="min-h-0 flex-1" disableHorizontal>
              <TrajectoryTimingPanel
                startedAt={requestTargetCell?.startedAt ?? request.startedAt}
                timeSeconds={requestTargetCell?.timeSeconds ?? (request.startedAt !== null && request.completedAt !== null ? Math.max(0, (request.completedAt - request.startedAt) / 1_000) : null)}
                isRunning={request.status === 'running'}
                metrics={requestTargetCell?.assistantMetrics}
                showUnixTime={showUnixTime}
                onToggleUnixTime={onToggleUnixTime}
              />
            </ScrollableOverlay>
          )
        ) : cell ? (
          (effectiveTab === 'system-prompt' || effectiveTab === 'tools') && cell.isInitialSystem ? (
            <ScrollableOverlay outerClassName="min-h-0 flex-1" disableHorizontal>
              <TrajectorySystemDetails
                mode={effectiveTab}
                fallbackPrompt={cell.inputDetail ?? fallbackSystemPrompt}
                serverSnapshot={serverSnapshot}
                loading={serverLoading}
                error={serverError}
              />
            </ScrollableOverlay>
          ) : effectiveTab === 'overview' ? (
            <ScrollableOverlay outerClassName="min-h-0 flex-1" disableHorizontal>
              <div className="space-y-3 p-3">
                {cell.codeProgram?.description ? (
                  <p className="typography-micro font-medium text-foreground">{cell.codeProgram.description}</p>
                ) : null}

                <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 typography-micro">
                  {parentRequest ? (
                    <>
                      <dt className="text-muted-foreground">{t('contextInspector.trajectory.details.source')}</dt>
                      <dd>
                        <button
                          type="button"
                          onClick={() => onSelectRequest(parentRequest.id)}
                          className="inline-flex items-center gap-0.5 text-primary hover:underline"
                        >
                          <span>{t('contextInspector.trajectory.request.label', { request: parentRequest.number })}</span>
                          <Icon name="arrow-right-s" className="size-3.5" />
                        </button>
                      </dd>
                    </>
                  ) : null}
                  {parentMessage || parentTool ? (
                    <>
                      <dt className="text-muted-foreground">{t('contextInspector.trajectory.details.hierarchy')}</dt>
                      <dd className="flex flex-wrap items-center gap-2">
                        {parentMessage ? (
                          <button
                            type="button"
                            onClick={() => onSelectRecord(parentMessage.recordId)}
                            className="inline-flex items-center gap-0.5 text-primary hover:underline"
                          >
                            <span>{t('contextInspector.trajectory.details.assistantMessage')}</span>
                            <Icon name="arrow-right-s" className="size-3.5" />
                          </button>
                        ) : null}
                        {parentTool ? (
                          <button
                            type="button"
                            onClick={() => onSelectRecord(parentTool.recordId)}
                            className="inline-flex items-center gap-0.5 text-primary hover:underline"
                          >
                            <span>{t('contextInspector.trajectory.details.toolCall')}</span>
                            <Icon name="arrow-right-s" className="size-3.5" />
                          </button>
                        ) : null}
                      </dd>
                    </>
                  ) : null}
                  <dt className="text-muted-foreground">{t('contextInspector.trajectory.details.status')}</dt>
                  <dd className={cell.state === 'error' ? 'text-[var(--status-error-text)]' : 'text-foreground'}>
                    {t(requestStatusKey(cell.state))}
                  </dd>
                  {cell.kind === 'message' ? (
                    <>
                      <dt className="text-muted-foreground">{t('contextInspector.trajectory.usage.tokens')}</dt>
                      <dd dir="ltr" className="w-fit tabular-nums text-foreground">
                        {cell.output === undefined ? '—' : t('contextInspector.trajectory.unit.tokens', { value: cell.output.toLocaleString() })}
                      </dd>
                    </>
                  ) : (
                    <>
                      <dt className="text-muted-foreground">{t('contextInspector.trajectory.timing.duration')}</dt>
                      <dd dir="ltr" className="w-fit tabular-nums text-foreground">{formatElapsedSeconds(cell.timeSeconds)}</dd>
                    </>
                  )}
                </dl>

                {cell.codeProgram ? (
                  <>
                    <TrajectoryProgramInput
                      program={cell.codeProgram}
                      wrapped={codeWrapLines}
                      onToggleWrap={onToggleCodeWrap}
                      onOpen={() => onTabChange('args')}
                    />
                    <TrajectoryOverviewSection
                      title={t('contextInspector.trajectory.code.output')}
                      onOpen={() => onTabChange('result')}
                    >
                      <TrajectoryJsonOrTextView
                        content={cell.outputDetail ?? ''}
                        emptyText={cell.state === 'running'
                          ? t('contextInspector.trajectory.code.running')
                          : t('contextInspector.trajectory.record.noOutput')}
                        wrapped={codeWrapLines}
                        isError={cell.isError === true}
                      />
                    </TrajectoryOverviewSection>
                  </>
                ) : cell.kind === 'system' && cell.isInitialSystem ? (
                  <>
                    <TrajectoryOverviewSection
                      title={t('contextInspector.trajectory.tab.systemPrompt')}
                      onOpen={() => onTabChange('system-prompt')}
                    >
                      <TrajectorySystemDetails
                        mode="system-prompt"
                        fallbackPrompt={cell.inputDetail ?? fallbackSystemPrompt}
                        serverSnapshot={serverSnapshot}
                        loading={serverLoading}
                        error={serverError}
                      />
                    </TrajectoryOverviewSection>
                    <TrajectoryOverviewSection
                      title={t('contextInspector.trajectory.tab.tools')}
                      onOpen={() => onTabChange('tools')}
                    >
                      <TrajectorySystemDetails
                        mode="tools"
                        fallbackPrompt=""
                        serverSnapshot={serverSnapshot}
                        loading={serverLoading}
                        error={serverError}
                      />
                    </TrajectoryOverviewSection>
                  </>
                ) : cell.kind === 'tool' || cell.kind === 'subtool' ? (
                  <>
                    {cell.inputDetail ? (
                      <TrajectoryOverviewSection
                        title={t('contextInspector.trajectory.tab.payload')}
                        onOpen={() => onTabChange('args')}
                      >
                        <TrajectoryJsonOrTextView
                          content={cell.inputDetail}
                          emptyText={t('contextInspector.trajectory.record.noPayload')}
                          wrapped={codeWrapLines}
                        />
                      </TrajectoryOverviewSection>
                    ) : null}
                    <TrajectoryOverviewSection
                      title={t('contextInspector.trajectory.tab.result')}
                      onOpen={() => onTabChange('result')}
                    >
                      <TrajectoryJsonOrTextView
                        content={cell.outputDetail ?? ''}
                        emptyText={cell.state === 'running'
                          ? t('contextInspector.trajectory.code.running')
                          : t('contextInspector.trajectory.record.noResult')}
                        wrapped={codeWrapLines}
                        isError={cell.isError === true}
                      />
                      <TrajectoryAttachmentsList attachments={cell.attachments} />
                    </TrajectoryOverviewSection>
                  </>
                ) : (
                  <TrajectoryOverviewSection
                    title={t('contextInspector.trajectory.tab.preview')}
                    onOpen={() => onTabChange('preview')}
                  >
                    <TrajectoryMarkdownContent
                      cell={cell}
                      rendered
                      preview
                      thinkingExpanded={thinkingExpanded}
                      onToggleThinking={() => setThinkingExpanded((value) => !value)}
                      onOpenCall={onOpenCall}
                    />
                  </TrajectoryOverviewSection>
                )}

                {cell.kind === 'message' || cell.kind === 'tool' || cell.kind === 'subtool' ? (
                  <TrajectoryOverviewSection
                    title={t('contextInspector.trajectory.tab.timing')}
                    onOpen={() => onTabChange('timing')}
                  >
                    <TrajectoryTimingPanel
                      startedAt={cell.startedAt}
                      timeSeconds={cell.timeSeconds}
                      isRunning={cell.state === 'running'}
                      metrics={cell.assistantMetrics}
                      showUnixTime={showUnixTime}
                      onToggleUnixTime={onToggleUnixTime}
                      preview
                    />
                  </TrajectoryOverviewSection>
                ) : null}
              </div>
            </ScrollableOverlay>
          ) : effectiveTab === 'preview' ? (
            <ScrollableOverlay outerClassName="min-h-0 flex-1" disableHorizontal>
              <TrajectoryMarkdownContent
                cell={cell}
                rendered
                thinkingExpanded={thinkingExpanded}
                onToggleThinking={() => setThinkingExpanded((value) => !value)}
                onOpenCall={onOpenCall}
              />
            </ScrollableOverlay>
          ) : effectiveTab === 'raw' ? (
            <ScrollableOverlay outerClassName="min-h-0 flex-1">
              {cell.sourceBlocks && cell.sourceBlocks.length > 0 ? (
                <TrajectorySourceBlocks blocks={cell.sourceBlocks} onOpenCall={onOpenCall} />
              ) : (
                <pre dir="ltr" className={cn('p-3 font-mono text-[0.72rem] leading-relaxed text-foreground', codeWrapLines ? 'whitespace-pre-wrap break-words' : 'whitespace-pre')}>
                  {cell.rawJson ?? cell.outputDetail ?? cell.inputDetail ?? ''}
                </pre>
              )}
            </ScrollableOverlay>
          ) : effectiveTab === 'args' ? (
            cell.codeProgram ? (
              <TrajectoryProgramInput
                program={cell.codeProgram}
                wrapped={codeWrapLines}
                onToggleWrap={onToggleCodeWrap}
              />
            ) : (
              <TrajectoryJsonOrTextView
                content={cell.inputDetail ?? ''}
                emptyText={t('contextInspector.trajectory.record.noPayload')}
                wrapped={codeWrapLines}
              />
            )
          ) : effectiveTab === 'result' ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-auto">
              <TrajectoryJsonOrTextView
                content={cell.outputDetail ?? ''}
                emptyText={cell.state === 'running'
                  ? t('contextInspector.trajectory.code.running')
                  : t('contextInspector.trajectory.record.noResult')}
                wrapped={codeWrapLines}
                isError={cell.isError === true}
              />
              <div className="px-3 pb-3">
                <TrajectoryAttachmentsList attachments={cell.attachments} />
              </div>
            </div>
          ) : effectiveTab === 'schema' ? (
            <ScrollableOverlay outerClassName="min-h-0 flex-1" disableHorizontal>
              {serverLoading && !serverSnapshot ? (
                <div className="flex items-center gap-2 p-3 typography-micro text-muted-foreground">
                  <Spinner className="size-3.5" />
                  <span>{t('contextInspector.trajectory.history.loadingTrajectory')}</span>
                </div>
              ) : (() => {
                const schema = cell.toolName !== undefined ? serverSnapshot?.toolSchemas[cell.toolName] : undefined;
                if (!schema) {
                  return (
                    <p className="p-3 typography-micro text-muted-foreground">
                      {serverError ?? t('contextInspector.trajectory.record.schemaUnavailable')}
                    </p>
                  );
                }
                return (
                  <div className="space-y-2 p-3">
                    {schema.description ? (
                      <p className="whitespace-pre-wrap typography-micro text-muted-foreground">{schema.description}</p>
                    ) : null}
                    <JsonTreeView jsonString={JSON.stringify(schema.parameters ?? {}, null, 2)} initiallyExpandedDepth={2} />
                  </div>
                );
              })()}
            </ScrollableOverlay>
          ) : (
            <ScrollableOverlay outerClassName="min-h-0 flex-1" disableHorizontal>
              <TrajectoryTimingPanel
                startedAt={cell.startedAt}
                timeSeconds={cell.timeSeconds}
                isRunning={cell.state === 'running'}
                metrics={cell.assistantMetrics}
                showUnixTime={showUnixTime}
                onToggleUnixTime={onToggleUnixTime}
              />
            </ScrollableOverlay>
          )
        ) : null}
      </div>
    </aside>
  );
};
