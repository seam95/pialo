import React from 'react';
import type {
  ContextRequestToolSchema,
  SessionContextRequestSnapshot,
} from '@pialo/contracts';
import { SimpleMarkdownRenderer } from '@/components/chat/MarkdownRenderer';
import { HighlightedCode } from '@/components/code/HighlightedCode';
import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { Button } from '@/components/ui/button';
import { JsonTreeView } from '@/components/ui/JsonTreeView';
import { Spinner } from '@/components/ui/spinner';
import { StatusImage } from '@/components/ui/status-image';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { copyTextToClipboard } from '@/lib/clipboard';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { delay } from '@/lib/timing/delay';
import { cn } from '@/lib/utils';
import {
  formatDurationMillis,
  formatElapsedSeconds,
  formatLocalTimestamp,
} from './trajectoryTimelineModel';
import type {
  TrajectoryAssistantMetrics,
  TrajectoryAttachment,
  TrajectoryCell,
  TrajectoryCodeProgram,
  TrajectoryRecordKind,
  TrajectorySourceBlock,
  TrajectoryUsage,
} from './trajectoryTypes';

const COPY_FEEDBACK_MS = 1_500;

const KIND_ICON = {
  system: 'settings-3',
  user: 'user',
  context: 'information',
  compacted: 'contract-up-down',
  message: 'sparkling',
  tool: 'tools',
  subtool: 'tools',
} satisfies Record<TrajectoryRecordKind, IconName>;

const KIND_KEY = {
  system: 'contextInspector.trajectory.kind.system',
  user: 'contextInspector.trajectory.kind.user',
  context: 'contextInspector.trajectory.kind.context',
  compacted: 'contextInspector.trajectory.kind.compacted',
  message: 'contextInspector.trajectory.kind.assistant',
  tool: 'contextInspector.trajectory.kind.tool',
  subtool: 'contextInspector.trajectory.kind.subtool',
} satisfies Record<TrajectoryRecordKind, I18nKey>;

const ASSISTANT_ACCENT = 'color-mix(in srgb, var(--status-info) 55%, var(--status-error))';

const KIND_STYLE = {
  system: {
    backgroundColor: 'color-mix(in srgb, var(--foreground) 7%, transparent)',
    color: 'var(--muted-foreground)',
  },
  user: {
    backgroundColor: 'color-mix(in srgb, var(--status-info) 14%, transparent)',
    color: 'var(--status-info-text)',
  },
  context: {
    backgroundColor: 'color-mix(in srgb, var(--status-success) 14%, transparent)',
    color: 'var(--status-success-text)',
  },
  compacted: {
    backgroundColor: 'color-mix(in srgb, var(--foreground) 7%, transparent)',
    color: 'var(--muted-foreground)',
  },
  message: {
    backgroundColor: `color-mix(in srgb, ${ASSISTANT_ACCENT} 15%, transparent)`,
    color: ASSISTANT_ACCENT,
  },
  tool: {
    backgroundColor: 'color-mix(in srgb, var(--status-warning) 16%, transparent)',
    color: 'var(--status-warning-text)',
  },
  subtool: {
    backgroundColor: 'color-mix(in srgb, var(--status-warning) 10%, transparent)',
    color: 'color-mix(in srgb, var(--status-warning-text) 72%, var(--muted-foreground))',
  },
} satisfies Record<TrajectoryRecordKind, React.CSSProperties>;

export const TrajectoryKindTag: React.FC<{
  kind: TrajectoryRecordKind;
  compact?: boolean;
  responsive?: boolean;
}> = ({ kind, compact = false, responsive = false }) => {
  const { t } = useI18n();
  const label = t(KIND_KEY[kind]);
  if (responsive) {
    return (
      <span
        data-role-kind={kind}
        title={label}
        aria-label={label}
        style={KIND_STYLE[kind]}
        className="inline-flex h-[19px] w-[19px] shrink-0 items-center justify-center rounded-[3px] border border-transparent text-[10px] font-semibold leading-[16px] tracking-[0.03em] select-none @[620px]/trajectory-table:w-auto @[620px]/trajectory-table:px-[5px]"
      >
        <Icon name={KIND_ICON[kind]} className="size-[13px] shrink-0 @[620px]/trajectory-table:hidden" />
        <span className="hidden truncate @[620px]/trajectory-table:inline">{label}</span>
      </span>
    );
  }
  return (
    <span
      data-role-kind={kind}
      title={label}
      style={KIND_STYLE[kind]}
      className={cn(
        'inline-flex h-[19px] shrink-0 items-center justify-center gap-1 rounded-[3px] border border-transparent text-[10px] font-semibold leading-[16px] tracking-[0.03em] select-none',
        compact ? 'w-[19px] px-0' : 'px-[5px]',
      )}
    >
      {compact ? (
        <Icon name={KIND_ICON[kind]} className="size-[13px] shrink-0" />
      ) : (
        <span className="truncate">{label}</span>
      )}
    </span>
  );
};

export const TrajectoryCopyButton: React.FC<{
  text: string;
  label: string;
}> = ({ text, label }) => {
  const { t } = useI18n();
  const [copied, setCopied] = React.useState(false);
  const seqRef = React.useRef(0);

  const handleCopy = async () => {
    const result = await copyTextToClipboard(text);
    if (!result.ok) return;
    const seq = ++seqRef.current;
    setCopied(true);
    await delay(COPY_FEEDBACK_MS);
    if (seqRef.current === seq) setCopied(false);
  };

  const tooltip = copied ? t('contextInspector.action.copied') : label;
  return (
    <Tooltip delayDuration={200}>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="xs"
          aria-label={tooltip}
          onClick={() => void handleCopy()}
          className="size-6 p-0 text-muted-foreground hover:text-foreground"
        >
          <Icon name={copied ? 'check' : 'file-copy'} className="size-3.5" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>{tooltip}</TooltipContent>
    </Tooltip>
  );
};

export const TrajectoryOverviewSection: React.FC<{
  title: string;
  onOpen?: () => void;
  actions?: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, onOpen, actions, children }) => (
  <section className="overflow-hidden rounded-lg border border-edge-muted">
    <div className="flex items-center justify-between gap-2 border-b border-edge-muted bg-[var(--surface-muted)] px-2.5 py-1.5">
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          className="inline-flex items-center gap-0.5 typography-micro font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <span>{title}</span>
          <Icon name="arrow-right-s" className="size-3.5" />
        </button>
      ) : (
        <span className="typography-micro font-medium text-muted-foreground">{title}</span>
      )}
      {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
    </div>
    <div className="max-h-56 overflow-auto">{children}</div>
  </section>
);

const isJsonContainer = (raw: string): boolean => {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return false;
  try {
    JSON.parse(trimmed);
    return true;
  } catch {
    return false;
  }
};

const tokenText = (value: number | undefined, t: ReturnType<typeof useI18n>['t']): string =>
  value === undefined ? '—' : t('contextInspector.trajectory.unit.tokens', { value: value.toLocaleString() });

export const TrajectoryUsageRows: React.FC<{ usage: TrajectoryUsage | undefined }> = ({ usage }) => {
  const { t } = useI18n();
  if (!usage) {
    return <p className="px-2.5 py-2 typography-micro text-muted-foreground">{t('contextInspector.trajectory.usage.notReported')}</p>;
  }
  const hasInput = usage.input !== undefined || usage.cacheRead !== undefined || usage.cacheWrite !== undefined;
  const totalInput = hasInput ? (usage.input ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0) : undefined;
  const contentOutput = usage.output !== undefined && usage.reasoning !== undefined
    ? Math.max(0, usage.output - usage.reasoning)
    : undefined;

  return (
    <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 px-2.5 py-2 typography-micro tabular-nums">
      {totalInput !== undefined ? (
        <>
          <dt className="font-medium text-foreground">{t('contextInspector.trajectory.usage.input')}</dt>
          <dd className="text-end font-medium text-foreground">{tokenText(totalInput, t)}</dd>
        </>
      ) : null}
      {usage.cacheRead !== undefined ? (
        <>
          <dt className="ps-3 text-muted-foreground">{t('contextInspector.trajectory.usage.cached')}</dt>
          <dd className="text-end text-muted-foreground">{tokenText(usage.cacheRead, t)}</dd>
        </>
      ) : null}
      {usage.cacheWrite !== undefined ? (
        <>
          <dt className="ps-3 text-muted-foreground">{t('contextInspector.trajectory.usage.cacheCreated')}</dt>
          <dd className="text-end text-muted-foreground">{tokenText(usage.cacheWrite, t)}</dd>
        </>
      ) : null}
      {usage.input !== undefined ? (
        <>
          <dt className="ps-3 text-muted-foreground">{t('contextInspector.trajectory.usage.other')}</dt>
          <dd className="text-end text-muted-foreground">{tokenText(usage.input, t)}</dd>
        </>
      ) : null}
      {usage.output !== undefined ? (
        <>
          <dt className="mt-1 font-medium text-foreground">{t('contextInspector.trajectory.usage.output')}</dt>
          <dd className="mt-1 text-end font-medium text-foreground">{tokenText(usage.output, t)}</dd>
        </>
      ) : null}
      {usage.reasoning !== undefined ? (
        <>
          <dt className="ps-3 text-muted-foreground">{t('contextInspector.trajectory.usage.reasoning')}</dt>
          <dd className="text-end text-muted-foreground">{tokenText(usage.reasoning, t)}</dd>
        </>
      ) : null}
      {contentOutput !== undefined ? (
        <>
          <dt className="ps-3 text-muted-foreground">{t('contextInspector.trajectory.usage.content')}</dt>
          <dd className="text-end text-muted-foreground">{tokenText(contentOutput, t)}</dd>
        </>
      ) : null}
    </dl>
  );
};

export const TrajectoryRequestUsagePanel: React.FC<{
  usage: TrajectoryUsage | undefined;
  cumulative: TrajectoryUsage | undefined;
}> = ({ usage, cumulative }) => {
  const { t } = useI18n();
  return (
    <div className="space-y-3 p-3">
      <TrajectoryOverviewSection title={t('contextInspector.trajectory.usage.thisRequest')}>
        <TrajectoryUsageRows usage={usage} />
      </TrajectoryOverviewSection>
      <TrajectoryOverviewSection title={t('contextInspector.trajectory.usage.sessionCumulative')}>
        <TrajectoryUsageRows usage={cumulative} />
      </TrajectoryOverviewSection>
    </div>
  );
};

export const TrajectoryTimingPanel: React.FC<{
  startedAt: number | null;
  timeSeconds: number | null;
  isRunning: boolean;
  metrics?: TrajectoryAssistantMetrics;
  showUnixTime: boolean;
  onToggleUnixTime: () => void;
  preview?: boolean;
}> = ({
  startedAt,
  timeSeconds,
  isRunning,
  metrics,
  showUnixTime,
  onToggleUnixTime,
  preview = false,
}) => {
  const { t } = useI18n();

  const startedLabel = startedAt === null
    ? '—'
    : showUnixTime
      ? String(Math.round(startedAt))
      : formatLocalTimestamp(startedAt);
  const toggleHint = showUnixTime
    ? t('contextInspector.trajectory.timing.showLocalTime')
    : t('contextInspector.trajectory.timing.showUnixTimestamp');

  const ttftMs = metrics?.stepStartTime !== null
    && metrics?.stepStartTime !== undefined
    && metrics.firstTokenTime !== null
    && metrics.firstTokenTime >= metrics.stepStartTime
    ? metrics.firstTokenTime - metrics.stepStartTime
    : null;
  const generationMs = metrics?.firstTokenTime !== null
    && metrics?.firstTokenTime !== undefined
    && metrics.completedTime !== null
    && metrics.completedTime >= metrics.firstTokenTime
    ? metrics.completedTime - metrics.firstTokenTime
    : null;
  const throughput = (() => {
    if (!metrics) return { text: '—', reason: null };
    if (metrics.firstTokenTime === null) {
      return { text: t('contextInspector.trajectory.timing.notAvailable'), reason: t('contextInspector.trajectory.timing.firstTokenUnavailable') };
    }
    if (!metrics.usageProvided || metrics.outputTokens === null) {
      return { text: t('contextInspector.trajectory.timing.notAvailable'), reason: t('contextInspector.trajectory.timing.usageUnavailable') };
    }
    if (isRunning && generationMs === null) {
      return { text: t('contextInspector.trajectory.timing.notAvailable'), reason: t('contextInspector.trajectory.timing.sessionTimestampsRunning') };
    }
    if (generationMs === null || generationMs < 10) {
      return { text: t('contextInspector.trajectory.timing.notAvailable'), reason: t('contextInspector.trajectory.timing.durationTooShort') };
    }
    const rate = metrics.outputTokens / (generationMs / 1_000);
    return { text: t('contextInspector.trajectory.unit.tokensPerSecond', { value: Math.round(rate) }), reason: null };
  })();

  return (
    <dl className={cn('grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 typography-micro tabular-nums', preview ? 'px-2.5 py-2' : 'p-3')}>
      <dt className="text-muted-foreground">{t('contextInspector.trajectory.timing.started')}</dt>
      <dd>
        {startedAt !== null ? (
          <Tooltip delayDuration={250}>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={onToggleUnixTime}
                dir="ltr"
                className="font-mono text-[0.72rem] text-foreground underline decoration-edge-strong decoration-dotted underline-offset-2 hover:text-primary"
              >
                {startedLabel}
              </button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={4}>{toggleHint}</TooltipContent>
          </Tooltip>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </dd>

      <dt className="text-muted-foreground">{t('contextInspector.trajectory.timing.totalDuration')}</dt>
      <dd dir="ltr" className="w-fit text-foreground">{formatElapsedSeconds(timeSeconds)}</dd>

      {metrics ? (
        <>
          <dt className="text-muted-foreground">{t('contextInspector.trajectory.timing.ttft')}</dt>
          <dd className="text-foreground">
            {ttftMs !== null
              ? <span dir="ltr">{formatDurationMillis(ttftMs)}</span>
              : t('contextInspector.trajectory.timing.firstTokenUnavailable')}
          </dd>

          <dt className="text-muted-foreground">{t('contextInspector.trajectory.timing.generation')}</dt>
          <dd dir="ltr" className="w-fit text-foreground">{generationMs !== null ? formatDurationMillis(generationMs) : '—'}</dd>

          <dt className="text-muted-foreground">{t('contextInspector.trajectory.timing.throughput')}</dt>
          <dd className="text-foreground">
            {throughput.reason ? (
              <>
                {throughput.text}
                <span className="ms-1.5 text-muted-foreground">{throughput.reason}</span>
              </>
            ) : (
              <span dir="ltr">{throughput.text}</span>
            )}
          </dd>
        </>
      ) : null}

      {!preview ? (
        <>
          <dt className="text-muted-foreground">{t('contextInspector.trajectory.timing.source')}</dt>
          <dd className="text-muted-foreground">
            {isRunning
              ? t('contextInspector.trajectory.timing.sessionTimestampsRunning')
              : timeSeconds === null && startedAt === null
                ? t('contextInspector.trajectory.timing.notRecorded')
                : t('contextInspector.trajectory.timing.sessionTimestamps')}
          </dd>
        </>
      ) : null}
    </dl>
  );
};

export const TrajectoryAttachmentsList: React.FC<{
  attachments: readonly TrajectoryAttachment[] | undefined;
}> = ({ attachments }) => {
  const { t } = useI18n();
  if (!attachments || attachments.length === 0) return null;
  let imageCounter = 0;

  return (
    <ul aria-label={t('contextInspector.trajectory.attachment.list')} className="mt-2 space-y-1.5">
      {attachments.map((attachment, index) => {
        if (attachment.isImage) imageCounter += 1;
        const displayName = attachment.name || t('contextInspector.trajectory.attachment.imageName', { index: imageCounter });
        return (
          <li
            key={`${displayName}:${index}`}
            className="flex items-center gap-2 rounded-md border border-edge-muted bg-[var(--surface-subtle)] px-2 py-1.5 typography-micro"
          >
            {attachment.isImage && attachment.url ? (
              <StatusImage
                src={attachment.url}
                alt={displayName}
                variant="thumbnail"
                className="size-8 shrink-0 overflow-hidden rounded"
                imgClassName="size-8 object-cover"
              />
            ) : (
              <Icon name={attachment.isImage ? 'file-image' : 'file-text'} className="size-4 shrink-0 text-muted-foreground" />
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium text-foreground" title={displayName}>{displayName}</div>
              <div className="truncate font-mono text-[0.68rem] text-muted-foreground" dir="ltr">{attachment.mime}</div>
            </div>
          </li>
        );
      })}
    </ul>
  );
};

export const TrajectorySourceBlocks: React.FC<{
  blocks: readonly TrajectorySourceBlock[] | undefined;
  onOpenCall: (callId: string) => void;
}> = ({ blocks, onOpenCall }) => {
  const { t } = useI18n();
  if (!blocks || blocks.length === 0) {
    return <p className="p-3 typography-micro text-muted-foreground">{t('contextInspector.trajectory.record.noContent')}</p>;
  }

  return (
    <div className="space-y-2 p-3">
      {blocks.map((block, index) => {
        const label = t('contextInspector.trajectory.block.label', { index: index + 1, type: block.type });
        if (block.attachment) {
          return (
            <details key={index} className="overflow-hidden rounded-md border border-edge-muted bg-[var(--surface-subtle)]">
              <summary className="flex cursor-pointer items-center gap-2 px-2.5 py-1.5 typography-micro text-muted-foreground hover:text-foreground">
                <span className="font-mono text-[0.68rem]">{label}</span>
                <span className="min-w-0 flex-1 truncate text-foreground">{block.attachment.name}</span>
              </summary>
              <pre dir="ltr" className="overflow-auto border-t border-edge-muted p-2.5 font-mono text-[0.72rem] leading-relaxed text-foreground">
                {block.content}
              </pre>
            </details>
          );
        }
        return (
          <section key={index} className="overflow-hidden rounded-md border border-edge-muted">
            {block.callId !== undefined ? (
              <button
                type="button"
                onClick={() => {
                  if (block.callId !== undefined) onOpenCall(block.callId);
                }}
                className="flex w-full items-center justify-between gap-2 border-b border-edge-muted bg-[var(--surface-muted)] px-2.5 py-1.5 text-start typography-micro text-muted-foreground hover:text-foreground"
              >
                <span className="font-mono text-[0.68rem]">
                  {label}
                  {block.toolName ? ` · ${block.toolName}` : ''}
                </span>
                <Icon name="arrow-right-s" className="size-3.5 shrink-0" />
              </button>
            ) : (
              <div className="border-b border-edge-muted bg-[var(--surface-muted)] px-2.5 py-1 font-mono text-[0.68rem] text-muted-foreground">
                {label}
              </div>
            )}
            <pre dir="auto" className="overflow-auto whitespace-pre-wrap break-words bg-[var(--surface-subtle)] p-2.5 font-mono text-[0.72rem] leading-relaxed text-foreground">
              {block.content}
            </pre>
          </section>
        );
      })}
    </div>
  );
};

export const TrajectoryAssistantToolCalls: React.FC<{
  blocks: readonly TrajectorySourceBlock[] | undefined;
  onOpenCall: (callId: string) => void;
}> = ({ blocks, onOpenCall }) => {
  const { t } = useI18n();
  const calls = blocks?.filter((block) => block.type === 'tool-call') ?? [];
  if (calls.length === 0) return null;

  return (
    <ul className="mt-2 space-y-1">
      {calls.map((call, index) => (
        <li key={call.callId ?? index}>
          <button
            type="button"
            title={t('contextInspector.trajectory.block.openSummaryTitle')}
            onClick={() => {
              if (call.callId !== undefined) onOpenCall(call.callId);
            }}
            className="flex w-full items-center gap-1.5 rounded-sm border border-edge-muted bg-[var(--surface-subtle)] px-2 py-1 text-start typography-micro transition-colors hover:bg-interactive-hover"
          >
            <Icon name="tools" className="size-3 shrink-0 text-muted-foreground" />
            <span dir="ltr" className="shrink-0 font-mono text-[0.72rem] font-medium text-foreground">
              {call.toolName ?? t('contextInspector.trajectory.details.toolCall')}
            </span>
            {call.content ? (
              <span dir="ltr" className="min-w-0 flex-1 truncate font-mono text-[0.7rem] text-muted-foreground">
                {call.content}
              </span>
            ) : null}
            <Icon name="arrow-right-s" className="size-3 shrink-0 text-muted-foreground" />
          </button>
        </li>
      ))}
    </ul>
  );
};

export const TrajectoryMarkdownContent: React.FC<{
  cell: TrajectoryCell;
  rendered: boolean;
  preview?: boolean;
  thinkingExpanded: boolean;
  onToggleThinking: () => void;
  onOpenCall: (callId: string) => void;
}> = ({
  cell,
  rendered,
  preview = false,
  thinkingExpanded,
  onToggleThinking,
  onOpenCall,
}) => {
  const { t } = useI18n();
  if (!rendered && cell.sourceBlocks && cell.sourceBlocks.length > 0) {
    return <TrajectorySourceBlocks blocks={cell.sourceBlocks} onOpenCall={onOpenCall} />;
  }
  const body = cell.outputDetail ?? cell.inputDetail ?? '';
  const hasAttachments = (cell.attachments?.length ?? 0) > 0;
  const hasToolCalls = cell.kind === 'message' && Boolean(cell.sourceBlocks?.some((block) => block.type === 'tool-call'));

  if (!cell.thinkingDetail && !body && !hasAttachments && !hasToolCalls) {
    return (
      <p className="px-2.5 py-2 typography-micro text-muted-foreground">
        {t('contextInspector.trajectory.record.noContent')}
      </p>
    );
  }

  return (
    <div className={cn(preview ? 'p-2.5' : 'p-3', 'space-y-2')}>
      {cell.thinkingDetail ? (
        <div className="rounded-md border border-edge-muted bg-[var(--surface-subtle)]">
          <button
            type="button"
            aria-expanded={thinkingExpanded}
            onClick={onToggleThinking}
            className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-start typography-micro font-medium text-muted-foreground hover:text-foreground"
          >
            <span>{t('contextInspector.trajectory.record.thinking')}</span>
            <Icon name={thinkingExpanded ? 'arrow-down-s' : 'arrow-right-s'} className="size-3.5" />
          </button>
          {thinkingExpanded ? (
            <div className="border-t border-edge-muted px-2.5 py-2 text-[0.78rem] leading-5 text-muted-foreground">
              {rendered ? (
                <SimpleMarkdownRenderer
                  content={cell.thinkingDetail}
                  messageId={`${cell.recordId}:think`}
                  variant="reasoning"
                  fallbackContent={<pre dir="auto" className="whitespace-pre-wrap break-words font-mono text-[0.72rem]">{cell.thinkingDetail}</pre>}
                />
              ) : (
                <pre dir="auto" className="whitespace-pre-wrap break-words font-mono text-[0.72rem]">{cell.thinkingDetail}</pre>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {body ? (
        rendered ? (
          <div className="text-[0.8125rem] leading-relaxed text-foreground">
            <SimpleMarkdownRenderer
              content={body}
              messageId={cell.recordId}
              variant="assistant"
              fallbackContent={<pre dir="auto" className="whitespace-pre-wrap break-words font-mono text-[0.72rem] leading-relaxed">{body}</pre>}
            />
          </div>
        ) : (
          <pre dir="auto" className="whitespace-pre-wrap break-words font-mono text-[0.72rem] leading-relaxed text-foreground">
            {body}
          </pre>
        )
      ) : null}

      {cell.kind === 'message' ? <TrajectoryAssistantToolCalls blocks={cell.sourceBlocks} onOpenCall={onOpenCall} /> : null}
      <TrajectoryAttachmentsList attachments={cell.attachments} />
    </div>
  );
};

export const TrajectoryProgramInput: React.FC<{
  program: TrajectoryCodeProgram;
  wrapped: boolean;
  onToggleWrap: () => void;
  onOpen?: () => void;
}> = ({ program, wrapped, onToggleWrap, onOpen }) => {
  const { t } = useI18n();
  const [showJson, setShowJson] = React.useState(false);

  const actions = (
    <>
      {!showJson ? (
        <span className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[0.65rem] text-muted-foreground">
          {program.language}
        </span>
      ) : null}
      {!showJson ? (
        <Tooltip delayDuration={200}>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="xs"
              aria-label={t('contextInspector.trajectory.record.wrapLines')}
              aria-pressed={wrapped}
              onClick={onToggleWrap}
              className={cn('size-6 p-0', wrapped ? 'bg-interactive-selection text-interactive-selection-foreground' : 'text-muted-foreground')}
            >
              <Icon name="text-wrap" className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>{t('contextInspector.trajectory.record.wrapLines')}</TooltipContent>
        </Tooltip>
      ) : null}
      <Tooltip delayDuration={200}>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="xs"
            aria-label={t('contextInspector.trajectory.code.originalJson')}
            aria-pressed={showJson}
            onClick={() => setShowJson((value) => !value)}
            className={cn('size-6 p-0', showJson ? 'bg-interactive-selection text-interactive-selection-foreground' : 'text-muted-foreground')}
          >
            <Icon name="braces" className="size-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>{t('contextInspector.trajectory.code.originalJson')}</TooltipContent>
      </Tooltip>
      <TrajectoryCopyButton
        text={showJson ? program.rawInput : program.source}
        label={t('contextInspector.trajectory.code.copySource')}
      />
    </>
  );

  const body = showJson ? (
    <JsonTreeView jsonString={program.rawInput} initiallyExpandedDepth={2} />
  ) : (
    <div dir="ltr" className="tr-surface-code overflow-auto bg-[var(--syntax-background)]">
      <HighlightedCode
        language={program.language === 'text' ? 'text' : program.language}
        code={program.source}
        wrap={wrapped}
        style={{
          margin: 0,
          padding: '0.625rem 0.75rem',
          background: 'transparent',
          fontSize: 'var(--text-micro)',
          lineHeight: '1.5',
        }}
      />
    </div>
  );

  if (onOpen) {
    return (
      <TrajectoryOverviewSection title={t('contextInspector.trajectory.code.source')} onOpen={onOpen} actions={actions}>
        {body}
      </TrajectoryOverviewSection>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-edge-muted bg-[var(--surface-muted)] px-3 py-1.5">
        <span className="typography-micro font-medium text-muted-foreground">{t('contextInspector.trajectory.code.source')}</span>
        <div className="flex items-center gap-1">{actions}</div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">{body}</div>
    </div>
  );
};

export const TrajectoryJsonOrTextView: React.FC<{
  content: string;
  emptyText: string;
  wrapped: boolean;
  isError?: boolean;
}> = ({ content, emptyText, wrapped, isError = false }) => {
  const { t } = useI18n();
  const [view, setView] = React.useState<'tree' | 'raw'>('tree');
  if (!content) {
    return <p className="p-3 typography-micro text-muted-foreground">{emptyText}</p>;
  }
  const canTree = !isError && isJsonContainer(content);
  if (canTree && view === 'tree') {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 justify-end border-b border-edge-muted px-2 py-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="xs" onClick={() => setView('raw')} aria-label="JSON" className="h-6 w-6 p-0 text-muted-foreground">
                <Icon name="code" className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={4}>JSON</TooltipContent>
          </Tooltip>
        </div>
        <JsonTreeView jsonString={content} className="min-h-0 flex-1" initiallyExpandedDepth={2} />
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {canTree ? (
        <div className="flex shrink-0 justify-end border-b border-edge-muted px-2 py-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="xs" onClick={() => setView('tree')} aria-label={t('contextInspector.trajectory.viewTree')} className="h-6 w-6 p-0 text-muted-foreground">
                <Icon name="braces" className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={4}>{t('contextInspector.trajectory.viewTree')}</TooltipContent>
          </Tooltip>
        </div>
      ) : null}
      <pre
        dir="ltr"
        className={cn(
          'flex-1 overflow-auto p-3 font-mono text-[0.72rem] leading-relaxed',
          isError ? 'text-[var(--status-error-text)]' : 'text-foreground',
          wrapped ? 'whitespace-pre-wrap break-words' : 'whitespace-pre',
        )}
      >
        {content}
      </pre>
    </div>
  );
};

export const TrajectorySystemDetails: React.FC<{
  mode: 'system-prompt' | 'tools';
  fallbackPrompt: string;
  serverSnapshot: SessionContextRequestSnapshot | null;
  loading: boolean;
  error: string | null;
}> = ({ mode, fallbackPrompt, serverSnapshot, loading, error }) => {
  const { t } = useI18n();

  if (loading && !serverSnapshot) {
    return (
      <div className="flex items-center gap-2 p-3 typography-micro text-muted-foreground">
        <Spinner className="size-3.5" />
        <span>{t('contextInspector.trajectory.history.loadingTrajectory')}</span>
      </div>
    );
  }

  if (mode === 'system-prompt') {
    const promptItems = serverSnapshot?.items.filter((item) => item.category === 'system') ?? [];
    if (promptItems.length > 0) {
      return (
        <div className="space-y-3 p-3">
          {promptItems.map((item) => (
            <TrajectoryOverviewSection key={item.id} title={item.title || item.kind}>
              <div className="p-2.5 text-[0.8125rem] leading-relaxed text-foreground">
                <SimpleMarkdownRenderer
                  content={item.content ?? ''}
                  messageId={`sys:${item.id}`}
                  variant="assistant"
                  fallbackContent={<pre dir="auto" className="whitespace-pre-wrap break-words font-mono text-[0.72rem] leading-relaxed">{item.content ?? ''}</pre>}
                />
              </div>
            </TrajectoryOverviewSection>
          ))}
        </div>
      );
    }
    if (fallbackPrompt) {
      return (
        <div className="p-3 text-[0.8125rem] leading-relaxed text-foreground">
          <SimpleMarkdownRenderer
            content={fallbackPrompt}
            messageId="sys:fallback"
            variant="assistant"
            fallbackContent={<pre dir="auto" className="whitespace-pre-wrap break-words font-mono text-[0.72rem] leading-relaxed">{fallbackPrompt}</pre>}
          />
        </div>
      );
    }
    return (
      <p className="p-3 typography-micro text-muted-foreground">
        {error ?? t('contextInspector.trajectory.record.systemPromptMissing')}
      </p>
    );
  }

  const schemas: ContextRequestToolSchema[] = serverSnapshot ? Object.values(serverSnapshot.toolSchemas) : [];
  if (schemas.length === 0) {
    return (
      <p className="p-3 typography-micro text-muted-foreground">
        {error ?? t('contextInspector.trajectory.record.toolsMissing')}
      </p>
    );
  }

  return (
    <div className="space-y-2 p-3">
      {schemas.map((schema) => (
        <details key={schema.name} className="overflow-hidden rounded-md border border-edge-muted">
          <summary className="flex cursor-pointer items-center gap-2 bg-[var(--surface-muted)] px-2.5 py-1.5 typography-micro hover:bg-interactive-hover">
            <Icon name="tools" className="size-3 shrink-0 text-muted-foreground" />
            <span dir="ltr" className="font-mono font-medium text-foreground">{schema.name}</span>
          </summary>
          <div className="space-y-2 border-t border-edge-muted p-2.5">
            {schema.description ? (
              <p className="whitespace-pre-wrap typography-micro text-muted-foreground">{schema.description}</p>
            ) : null}
            <JsonTreeView jsonString={JSON.stringify(schema.parameters ?? {}, null, 2)} initiallyExpandedDepth={1} />
          </div>
        </details>
      ))}
    </div>
  );
};
