import React from 'react';
import type { Message, Part } from '@/lib/pi/model';
import { HighlightedCode } from '@/components/code/HighlightedCode';

import { Icon } from "@/components/icon/Icon";
import { useConfigStore } from '@/stores/useConfigStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { computeCacheHitRate, findLatestContextFill } from '@/stores/utils/tokenUtils';
import { useSessions, useSessionMessageRecords } from '@/sync/sync-context';
import { copyTextToClipboard } from '@/lib/clipboard';
import { getCurrentIntlLocale, useI18n } from '@/lib/i18n';
import { formatMoney } from '@/lib/money';
import {
  derivePartsLabel,
  deriveUserSnippet,
  formatAssistantTokens,
  formatMessagePreviewTime,
} from './rawMessagePreview';
import { formatDateTime } from '@/lib/timeFormat';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { ContextPanelHeaderToolbar } from './contextPanelHeaderSlot';
import { useInContextPanelHeader } from './contextPanelHeaderSlotContext';
import { toolContentShellChars } from '@/lib/chat/toolContentShells';
import { composeContextBreakdown, type ContextBuckets } from './contextBreakdown';
import {
  CONTEXT_BREAKDOWN_LABEL_KEYS,
  buildContextBreakdownView,
  type ContextBreakdownRow,
} from '@/components/chat/work-status/contextBreakdownView';
import {
  computeSessionTokenTotals,
  formatContextTokens,
} from '@/components/chat/work-status/contextUsage';
import { useSessionContextBreakdown } from '@/hooks/useSessionContextBreakdown';
import { WorkStatusSegmentedMeter } from '@/components/chat/work-status/WorkStatusSegmentedMeter';
import { getDirectoryForFilePath } from '@/lib/path-utils';
import { useUIStore } from '@/stores/useUIStore';

type SessionMessage = { info: Message; parts: Part[] };

type ProviderModelLike = {
  id?: string;
  name?: string;
  limit?: { context?: number };
};

type ProviderLike = {
  id?: string;
  name?: string;
  models?: ProviderModelLike[];
};

type TokenBreakdown = {
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
};

const EMPTY_BREAKDOWN: TokenBreakdown = {
  input: 0,
  output: 0,
  reasoning: 0,
  cacheRead: 0,
  cacheWrite: 0,
  total: 0,
};

const EMPTY_BUCKETS: ContextBuckets = {
  user: 0,
  assistant: 0,
  tool: 0,
  other: 0,
};

const toNonNegativeNumber = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return value;
};

const extractTokenBreakdown = (message: SessionMessage): TokenBreakdown => {
  const tokenCandidate = (message.info as { tokens?: unknown }).tokens;
  const source =
    tokenCandidate !== undefined
      ? tokenCandidate
      : (message.parts.find((part) => (part as { tokens?: unknown }).tokens !== undefined) as { tokens?: unknown } | undefined)?.tokens;

  if (typeof source === 'number') {
    return {
      ...EMPTY_BREAKDOWN,
      total: toNonNegativeNumber(source),
    };
  }

  if (!source || typeof source !== 'object') {
    return EMPTY_BREAKDOWN;
  }

  const breakdown = source as {
    total?: unknown;
    input?: unknown;
    output?: unknown;
    reasoning?: unknown;
    cache?: { read?: unknown; write?: unknown };
  };

  const input = toNonNegativeNumber(breakdown.input);
  const output = toNonNegativeNumber(breakdown.output);
  const reasoning = toNonNegativeNumber(breakdown.reasoning);
  const cacheRead = toNonNegativeNumber(breakdown.cache?.read);
  const cacheWrite = toNonNegativeNumber(breakdown.cache?.write);
  const reportedTotal = toNonNegativeNumber(breakdown.total);

  return {
    input,
    output,
    reasoning,
    cacheRead,
    cacheWrite,
    total: reportedTotal > 0 ? reportedTotal : input + output + reasoning + cacheRead + cacheWrite,
  };
};

const pickString = (...values: unknown[]): string => {
  for (const value of values) {
    if (typeof value === 'string' && value.trim().length > 0) {
      return value;
    }
  }
  return '';
};

const estimateTextLength = (value: unknown): number => {
  if (typeof value === 'string') {
    return value.length;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value).length;
  }
  if (Array.isArray(value)) {
    return value.reduce((sum, item) => sum + estimateTextLength(item), 0);
  }
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).reduce<number>((sum, item) => sum + estimateTextLength(item), 0);
  }
  return 0;
};

const estimatePartChars = (part: Part, role: 'user' | 'assistant' | 'tool' | 'other'): ContextBuckets => {
  const partRecord = part as Record<string, unknown>;
  const type = typeof partRecord.type === 'string' ? partRecord.type : '';

  if (type === 'reasoning') {
    return {
      ...EMPTY_BUCKETS,
      assistant: estimateTextLength(partRecord.text) + estimateTextLength(partRecord.content),
    };
  }

  const directText = pickString(
    partRecord.text,
    partRecord.content,
    partRecord.value,
    (partRecord.source as { value?: unknown; text?: { value?: unknown } } | undefined)?.value,
    (partRecord.source as { value?: unknown; text?: { value?: unknown } } | undefined)?.text?.value,
  );

  if (type === 'tool' || role === 'tool') {
    const toolInputOutputLength =
      estimateTextLength(partRecord.input)
      + estimateTextLength(partRecord.output)
      + estimateTextLength(partRecord.error)
      + estimateTextLength((partRecord.call as { input?: unknown; output?: unknown; error?: unknown } | undefined)?.input)
      + estimateTextLength((partRecord.call as { input?: unknown; output?: unknown; error?: unknown } | undefined)?.output)
      + estimateTextLength((partRecord.call as { input?: unknown; output?: unknown; error?: unknown } | undefined)?.error);

    const toolPayloadLength =
      toolInputOutputLength
      + estimateTextLength(partRecord.raw)
      + Math.round(estimateTextLength(partRecord.metadata) * 0.25)
      + Math.round(estimateTextLength(partRecord.state) * 0.1)
      + Math.round((toolContentShellChars(part) ?? 0) * 0.1);

    return { user: 0, assistant: 0, tool: toolPayloadLength, other: 0 };
  }

  if (role === 'user') {
    return { user: directText.length, assistant: 0, tool: 0, other: 0 };
  }

  if (role === 'assistant') {
    return { user: 0, assistant: directText.length, tool: 0, other: 0 };
  }

  return { user: 0, assistant: 0, tool: 0, other: directText.length };
};

const addBuckets = (target: ContextBuckets, value: ContextBuckets): ContextBuckets => ({
  user: target.user + value.user,
  assistant: target.assistant + value.assistant,
  tool: target.tool + value.tool,
  other: target.other + value.other,
});

const deriveRoleBucket = (message: SessionMessage): 'user' | 'assistant' | 'tool' | 'other' => {
  if (message.info.role === 'user') return 'user';
  if (message.info.role === 'assistant') return 'assistant';
  return 'other';
};

const messageCharsCache = new WeakMap<SessionMessage, ContextBuckets>();

const messageChars = (message: SessionMessage): ContextBuckets => {
  const cached = messageCharsCache.get(message);
  if (cached) return cached;
  const role = deriveRoleBucket(message);
  let bucket = { ...EMPTY_BUCKETS };
  for (const part of message.parts) {
    bucket = addBuckets(bucket, estimatePartChars(part, role));
  }
  messageCharsCache.set(message, bucket);
  return bucket;
};

const computeContextBreakdown = (
  sessionMessages: SessionMessage[],
  systemPrompt: string,
): ContextBuckets => {
  if (sessionMessages.length === 0) {
    return { ...EMPTY_BUCKETS };
  }

  const totalChars = sessionMessages.reduce<ContextBuckets>(
    (acc, message) => addBuckets(acc, messageChars(message)),
    { ...EMPTY_BUCKETS },
  );

  totalChars.user += systemPrompt.length;

  return {
    user: Math.ceil(totalChars.user / 4),
    assistant: Math.ceil(totalChars.assistant / 4),
    tool: Math.ceil(totalChars.tool / 4),
    other: Math.ceil(totalChars.other / 4),
  };
};

const formatNumber = (value: number): string => value.toLocaleString(getCurrentIntlLocale());

const formatRowDateTime = (timestamp: number | null): string => {
  if (!timestamp || !Number.isFinite(timestamp)) return '-';
  return formatDateTime(timestamp, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
};

const resolveProviderAndModel = (
  providers: ProviderLike[],
  providerID: string,
  modelID: string,
): { providerName: string; modelName: string; contextLimit: number | null } => {
  const provider = providers.find((entry) => entry.id === providerID);
  const model = provider?.models?.find((entry) => entry.id === modelID);

  return {
    providerName: provider?.name || providerID || '-',
    modelName: model?.name || modelID || '-',
    contextLimit: typeof model?.limit?.context === 'number' ? model.limit.context : null,
  };
};

type TokenFigures = {
  prompt: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
  cacheHitPercent: number | null;
};

const TokenFiguresCard: React.FC<{ title: string; figures: TokenFigures | null }> = ({ title, figures }) => {
  const { t } = useI18n();
  const items = [
    { label: t('contextSidebar.tokens.input'), value: figures?.prompt ?? null, format: 'count' },
    { label: t('contextSidebar.tokens.output'), value: figures?.output ?? null, format: 'count' },
    { label: t('contextSidebar.tokens.reasoning'), value: figures?.reasoning ?? null, format: 'count' },
    { label: t('contextSidebar.tokens.cacheRead'), value: figures?.cacheRead ?? null, format: 'count' },
    { label: t('contextSidebar.tokens.cacheWrite'), value: figures?.cacheWrite ?? null, format: 'count' },
    { label: t('contextSidebar.tokens.cacheHit'), value: figures?.cacheHitPercent ?? null, format: 'percent' },
  ] as const;

  return (
    <div className="mb-5 rounded-lg bg-[var(--surface-elevated)]/70 px-4 py-3.5">
      <div className="typography-micro text-muted-foreground mb-2.5">{title}</div>
      <div className="grid grid-cols-3 gap-x-4 gap-y-2.5">
        {items.map((item) => (
          <div key={item.label}>
            <div className="typography-micro text-muted-foreground">{item.label}</div>
            <div className="mt-0.5 typography-ui-label tabular-nums text-foreground">
              {item.value === null
                ? '—'
                : item.format === 'percent'
                  ? `${item.value.toFixed(1)}%`
                  : formatNumber(item.value)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

type RawMessageRowProps = {
  message: SessionMessage;
  isExpanded: boolean;
  isCopied: boolean;
  onToggle: (messageId: string) => void;
  onCopy: (messageId: string, value: string) => void;
};

const RawMessageRow = React.memo(function RawMessageRow({
  message,
  isExpanded,
  isCopied,
  onToggle,
  onCopy,
}: RawMessageRowProps) {
  const { t } = useI18n();
  const role = message.info.role;
  const isAssistant = role === 'assistant';
  const isUser = role === 'user';
  const messageCreatedAt = (message.info.time?.created ?? null) as number | null;
  const partsLabel = derivePartsLabel(message.parts);
  const tokens = isAssistant ? extractTokenBreakdown(message) : null;
  const userSnippet = isUser ? deriveUserSnippet(message.parts) : '';
  const previewTime = formatMessagePreviewTime(messageCreatedAt);
  const assistantLeft = partsLabel || '—';
  const assistantMiddle = tokens
    ? formatAssistantTokens(tokens.input, tokens.output, formatNumber)
    : '';
  const otherLeft = role || 'unknown';
  const otherLabel = partsLabel ? `${otherLeft}: ${partsLabel}` : otherLeft;

  const jsonValue = isExpanded
    ? JSON.stringify({ info: message.info, parts: message.parts }, null, 2)
    : '';

  return (
    <div className="overflow-hidden rounded-lg bg-[var(--surface-elevated)]/70">
      <button
        type="button"
        className="w-full cursor-pointer px-3 py-1.5 text-start hover:bg-[var(--interactive-hover)]"
        aria-expanded={isExpanded}
        onClick={() => onToggle(message.info.id)}
      >
        <div
          className="grid items-center gap-x-2 whitespace-nowrap typography-micro"
          style={{ gridTemplateColumns: isAssistant ? 'minmax(0, 1fr) 7.5rem max-content' : 'minmax(0, 1fr) max-content' }}
        >
          {isUser ? (
            <span className="min-w-0 truncate text-muted-foreground">
              <span className="typography-ui-label text-foreground">user:</span>{' '}
              {userSnippet}
            </span>
          ) : (
            <>
              <span className="min-w-0 truncate text-muted-foreground">
                {isAssistant ? assistantLeft : otherLabel}
              </span>
              {isAssistant && (
                <span className="text-end text-muted-foreground tabular-nums">
                  {assistantMiddle}
                </span>
              )}
            </>
          )}
          <span className="text-end text-muted-foreground">{previewTime}</span>
        </div>
      </button>

      {isExpanded && (
        <div className="border-t border-[var(--surface-subtle)] p-0">
          <ScrollableOverlay outerClassName="max-h-[26rem] bg-[var(--surface-background)]" className="group relative" disableHorizontal>
            <div className="absolute top-1 inset-e-2 z-10 opacity-0 transition-opacity group-hover:opacity-100">
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className="rounded p-1 text-muted-foreground transition-colors hover:bg-interactive-hover/60 hover:text-foreground"
                    onClick={(event) => {
                      event.stopPropagation();
                      onCopy(message.info.id, jsonValue);
                    }}
                    aria-label={isCopied ? t('contextSidebar.actions.copied') : t('contextSidebar.actions.copyJson')}
                  >
                    {isCopied ? <Icon name="check" className="size-3.5" /> : <Icon name="file-copy" className="size-3.5" />}
                  </button>
                </TooltipTrigger>
                <TooltipContent sideOffset={6}>{isCopied ? t('contextSidebar.actions.copied') : t('contextSidebar.actions.copyJson')}</TooltipContent>
              </Tooltip>
            </div>
            <HighlightedCode
              language="json"
              code={jsonValue}
              style={{
                margin: 0,
                padding: '0.75rem',
                background: 'transparent',
                fontSize: 'var(--text-micro)',
                lineHeight: '1.35',
              }}
              wrap
            />
          </ScrollableOverlay>
        </div>
      )}
    </div>
  );
});

export const ContextPanelContent: React.FC = () => {
  const { t } = useI18n();
  const inPanelHeader = useInContextPanelHeader();
  const [expandedRawMessages, setExpandedRawMessages] = React.useState<Record<string, boolean>>({});
  const [memoryFilesExpanded, setMemoryFilesExpanded] = React.useState(false);
  const [mcpToolsExpanded, setMcpToolsExpanded] = React.useState(false);
  const [copiedRawMessageId, setCopiedRawMessageId] = React.useState<string | null>(null);
  const copyResetTimeoutRef = React.useRef<number | null>(null);
  const currentSessionId = useSessionUIStore((state) => state.currentSessionId);
  const currentSessionDirectory = useSessionUIStore((state) => state.currentSessionDirectory);
  const openContextFile = useUIStore((state) => state.openContextFile);
  const sessions = useSessions(currentSessionDirectory ?? undefined);
  const sessionMessages = useSessionMessageRecords(
    currentSessionId ?? '',
    currentSessionDirectory ?? undefined,
  );
  const providers = useConfigStore((state) => state.providers);
  const { breakdown: serverBreakdown } = useSessionContextBreakdown(
    currentSessionId,
    currentSessionDirectory,
  );

  React.useEffect(() => {
    if (copyResetTimeoutRef.current !== null) {
      window.clearTimeout(copyResetTimeoutRef.current);
      copyResetTimeoutRef.current = null;
    }
    setExpandedRawMessages((prev) => (Object.keys(prev).length > 0 ? {} : prev));
    setMemoryFilesExpanded(false);
    setMcpToolsExpanded(false);
    setCopiedRawMessageId(null);
  }, [currentSessionDirectory, currentSessionId]);

  React.useEffect(() => {
    return () => {
      if (copyResetTimeoutRef.current !== null) {
        window.clearTimeout(copyResetTimeoutRef.current);
        copyResetTimeoutRef.current = null;
      }
    };
  }, []);

  const handleToggleRawMessage = React.useCallback((messageId: string) => {
    setExpandedRawMessages((prev) => ({
      ...prev,
      [messageId]: !(prev[messageId] === true),
    }));
  }, []);

  const handleCopyRawMessage = React.useCallback(async (messageId: string, value: string) => {
    const result = await copyTextToClipboard(value);
    if (result.ok) {
      setCopiedRawMessageId(messageId);
      if (copyResetTimeoutRef.current !== null) {
        window.clearTimeout(copyResetTimeoutRef.current);
      }
      copyResetTimeoutRef.current = window.setTimeout(() => {
        setCopiedRawMessageId((prev) => (prev === messageId ? null : prev));
        copyResetTimeoutRef.current = null;
      }, 2000);
    } else {
      setCopiedRawMessageId(null);
    }
  }, []);

  const viewModel = React.useMemo(() => {
    const currentSession = currentSessionId ? sessions.find((session) => session.id === currentSessionId) ?? null : null;

    const assistantMessages = sessionMessages.filter((entry) => entry.info.role === 'assistant');
    const userMessages = sessionMessages.filter((entry) => entry.info.role === 'user');

    const contextFill = findLatestContextFill(sessionMessages.map((entry) => entry.info));
    const contextMessage = contextFill ? sessionMessages[contextFill.index] ?? null : null;
    const isCompacted = contextFill?.state === 'compacted';

    const tokenBreakdown = contextMessage ? extractTokenBreakdown(contextMessage) : EMPTY_BREAKDOWN;

    const cacheHitRate = computeCacheHitRate({
      input: tokenBreakdown.input,
      cache: { read: tokenBreakdown.cacheRead, write: tokenBreakdown.cacheWrite },
    });

    const totalAssistantCost = Number.isFinite(currentSession?.cost)
      ? toNonNegativeNumber(currentSession?.cost)
      : assistantMessages.reduce((sum, message) => {
        const cost = toNonNegativeNumber((message.info as { cost?: unknown }).cost);
        return sum + cost;
      }, 0);

    const latestAssistantInfo = (contextMessage?.info ?? null) as (Message & { providerID?: string; modelID?: string }) | null;
    const providerModel = resolveProviderAndModel(
      providers as ProviderLike[],
      latestAssistantInfo?.providerID || '',
      latestAssistantInfo?.modelID || '',
    );

    const contextLimit = providerModel.contextLimit;
    const usagePercent = isCompacted
      ? null
      : contextLimit && contextLimit > 0
        ? Math.min(999, (tokenBreakdown.total / contextLimit) * 100)
        : 0;

    const systemMessage = [...sessionMessages].reverse().find((entry) => entry.info.role === 'system');
    const systemPrompt = systemMessage?.info.role === 'system' ? systemMessage.info.text : '';

    const computedBreakdown = computeContextBreakdown(sessionMessages, systemPrompt);

    const breakdown = composeContextBreakdown(computedBreakdown, { windowTokens: tokenBreakdown.total, compacted: isCompacted });

    const firstMessageTs = sessionMessages[0]?.info?.time?.created;
    const lastMessageTs = sessionMessages.length > 0
      ? sessionMessages[sessionMessages.length - 1]?.info?.time?.created
      : null;

    return {
      sessionTitle: currentSession?.title || t('contextSidebar.session.untitled'),
      sessionTotals: computeSessionTokenTotals(currentSession),
      messagesCount: sessionMessages.length,
      userMessagesCount: userMessages.length,
      assistantMessagesCount: assistantMessages.length,
      createdAt: (currentSession?.time?.created ?? firstMessageTs ?? null) as number | null,
      lastActivityAt: (lastMessageTs ?? currentSession?.time?.created ?? null) as number | null,
      providerModel,
      tokenBreakdown,
      usagePercent,
      cacheHitRate,
      totalAssistantCost,
      contextLimit,
      breakdown,
      breakdownTotal: breakdown.total,
    };
  }, [currentSessionId, providers, sessionMessages, sessions, t]);

  const structuredBreakdownView = React.useMemo(() => {
    if (!serverBreakdown || serverBreakdown.compacted || viewModel.usagePercent === null) return null;
    const liveTotal = viewModel.tokenBreakdown.total;
    return buildContextBreakdownView(serverBreakdown, liveTotal);
  }, [serverBreakdown, viewModel.tokenBreakdown.total, viewModel.usagePercent]);

  const sortedMcpTools = React.useMemo(() => {
    if (!serverBreakdown?.mcpTools.length) return [];
    return [...serverBreakdown.mcpTools].sort((left, right) => {
      if (left.loaded !== right.loaded) return left.loaded ? -1 : 1;
      if (left.tokens !== right.tokens) return right.tokens - left.tokens;
      return left.name.localeCompare(right.name);
    });
  }, [serverBreakdown?.mcpTools]);

  if (!currentSessionId) {
    return (
        <div className="flex h-full items-center justify-center p-6 text-center typography-ui-label text-muted-foreground">
        {t('contextSidebar.empty.openSession')}
      </div>
    );
  }

  const renderStructuredRow = (row: ContextBreakdownRow) => (
    <div key={row.id} className="flex items-center gap-2 py-0.5 typography-micro">
      <span
        className={cn(
          'size-2.5 shrink-0 rounded-[2.5px]',
          row.kind === 'free' && 'border border-foreground/15',
        )}
        style={{ backgroundColor: row.color }}
      />
      <span className={cn('min-w-0 flex-1 truncate', row.kind === 'deferred' ? 'text-muted-foreground/80' : 'text-muted-foreground')}>
        {t(CONTEXT_BREAKDOWN_LABEL_KEYS[row.id])}
      </span>
      <span className="shrink-0 tabular-nums text-muted-foreground">
        {formatContextTokens(row.tokens)}
      </span>
      <span className="w-[3rem] shrink-0 text-end tabular-nums text-muted-foreground">
        {row.percent !== null ? `${row.percent.toFixed(1)}%` : '\u2014'}
      </span>
    </div>
  );

  const segments: Array<{ key: string; label: string; value: number; color: string }> = [
    { key: 'user', label: t('contextSidebar.breakdown.user'), value: viewModel.breakdown.user, color: 'var(--status-success)' },
    { key: 'assistant', label: t('contextSidebar.breakdown.assistant'), value: viewModel.breakdown.assistant, color: 'var(--primary-base)' },
    { key: 'tool', label: t('contextSidebar.breakdown.toolCalls'), value: viewModel.breakdown.tool, color: 'var(--status-warning)' },
    { key: 'other', label: t('contextSidebar.breakdown.other'), value: viewModel.breakdown.other, color: 'var(--surface-muted-foreground)' },
  ];

  return (
    <ScrollableOverlay outerClassName="h-full" className="bg-background">
      {inPanelHeader ? (
        <ContextPanelHeaderToolbar>
          <div className="flex min-w-0 flex-1 items-center ps-1.5 pe-1">
            <span dir="auto" className="truncate typography-ui-label text-foreground" title={viewModel.sessionTitle}>{viewModel.sessionTitle}</span>
          </div>
        </ContextPanelHeaderToolbar>
      ) : null}
      <div className="mx-auto w-full max-w-[52rem] px-5 py-6">

        <div className="mb-6">
          {inPanelHeader ? null : (
            <h2 dir="auto" className="typography-ui-header font-semibold text-foreground truncate tr-ui-start-align">{viewModel.sessionTitle}</h2>
          )}
          <div className={cn(!inPanelHeader && 'mt-1', 'flex flex-wrap items-center gap-x-2 gap-y-0.5 typography-micro text-muted-foreground')}>
            <span>{viewModel.providerModel.providerName} / {viewModel.providerModel.modelName}</span>
            {viewModel.createdAt && (
              <>
                <span>&middot;</span>
                <span>{formatRowDateTime(viewModel.createdAt)}</span>
              </>
            )}
          </div>
        </div>

        <div className="mb-5 rounded-lg bg-[var(--surface-elevated)]/70 px-4 py-3.5">
          <div className="flex items-baseline justify-between">
            <span className="typography-micro text-muted-foreground">{t('contextSidebar.section.context')}</span>
            <span className="typography-micro tabular-nums text-muted-foreground">
              {viewModel.usagePercent === null ? '—' : formatNumber(viewModel.tokenBreakdown.total)}
              {viewModel.contextLimit ? ` / ${formatNumber(viewModel.contextLimit)}` : ''}
            </span>
          </div>
          <div className="mt-2.5 flex h-1 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
            {viewModel.usagePercent !== null && viewModel.usagePercent > 0 && (
              <div
                className="rounded-full transition-all duration-300"
                style={{
                  width: `${Math.max(0.5, viewModel.usagePercent)}%`,
                  backgroundColor: viewModel.usagePercent > 80 ? 'var(--status-warning)' : 'var(--primary-base)',
                }}
              />
            )}
          </div>
          <div className="mt-1.5 typography-micro font-medium tabular-nums text-foreground/80">
            {viewModel.usagePercent === null
              ? t('contextUsage.compacted.description')
              : t('contextSidebar.context.percentUsed', { percent: viewModel.usagePercent.toFixed(1) })}
          </div>
        </div>

        <div className="mb-5 grid grid-cols-2 gap-2">
          {([
            { label: t('contextSidebar.stats.messages'), value: formatNumber(viewModel.messagesCount) },
            { label: t('contextSidebar.stats.user'), value: formatNumber(viewModel.userMessagesCount) },
            { label: t('contextSidebar.stats.assistant'), value: formatNumber(viewModel.assistantMessagesCount) },
            { label: t('contextSidebar.stats.cost'), value: formatMoney(viewModel.totalAssistantCost) },
          ] as const).map((item) => (
            <div key={item.label} className="rounded-lg bg-[var(--surface-elevated)]/70 px-3 py-2.5">
              <div className="typography-micro text-muted-foreground">{item.label}</div>
              <div className="mt-0.5 typography-ui-label tabular-nums text-foreground">{item.value}</div>
            </div>
          ))}
        </div>

        <TokenFiguresCard
          title={t('contextSidebar.section.sessionTotals')}
          figures={viewModel.sessionTotals}
        />
        <TokenFiguresCard
          title={t('contextSidebar.section.lastAssistantMessage')}
          figures={{
            ...viewModel.tokenBreakdown,
            prompt: viewModel.tokenBreakdown.input + viewModel.tokenBreakdown.cacheRead + viewModel.tokenBreakdown.cacheWrite,
            cacheHitPercent: viewModel.cacheHitRate.hasInput ? viewModel.cacheHitRate.percent : null,
          }}
        />

        {structuredBreakdownView && structuredBreakdownView.segments.length > 0 ? (
          <div className="mb-6 rounded-lg bg-[var(--surface-elevated)]/70 px-4 py-3.5">
            <WorkStatusSegmentedMeter
              segments={structuredBreakdownView.segments}
              className="mx-0 my-0"
              formatTooltip={(segment) => (
                `${t(CONTEXT_BREAKDOWN_LABEL_KEYS[segment.id])} · ${formatContextTokens(segment.tokens)} (${segment.percent.toFixed(1)}%)`
              )}
            />
            <div className="mt-3 space-y-0.5">
              {structuredBreakdownView.usedRows.map((row) => renderStructuredRow(row))}
            </div>
            {(structuredBreakdownView.freeRow || structuredBreakdownView.deferredRows.length > 0) ? (
              <div className="mt-2 space-y-0.5 border-t border-[var(--surface-subtle)] pt-2">
                {structuredBreakdownView.freeRow ? renderStructuredRow(structuredBreakdownView.freeRow) : null}
                {structuredBreakdownView.deferredRows.map((row) => renderStructuredRow(row))}
              </div>
            ) : null}
            {serverBreakdown && (serverBreakdown.memoryFiles.length > 0 || sortedMcpTools.length > 0) ? (
              <div className="mt-3 space-y-1.5 border-t border-[var(--surface-subtle)] pt-2.5">
                {serverBreakdown.memoryFiles.length > 0 ? (
                  <div>
                    <button
                      type="button"
                      aria-expanded={memoryFilesExpanded}
                      onClick={() => setMemoryFilesExpanded((value) => !value)}
                      className="flex w-full cursor-pointer items-center gap-1.5 py-0.5 text-start typography-micro text-muted-foreground hover:text-foreground"
                    >
                      <Icon name={memoryFilesExpanded ? 'arrow-down-s' : 'arrow-right-s'} className="size-3 shrink-0 rtl:-scale-x-100" />
                      <span className="flex-1 truncate">{t('chat.workStatus.context.category.memoryFiles')}</span>
                      <span className="tabular-nums">{serverBreakdown.memoryFiles.length}</span>
                    </button>
                    {memoryFilesExpanded ? (
                      <div className="mt-1 space-y-0.5 ps-4">
                        {serverBreakdown.memoryFiles.map((file) => (
                          <button
                            key={`${file.scope}:${file.path}`}
                            type="button"
                            onClick={() => {
                              const owner = currentSessionDirectory ?? (getDirectoryForFilePath('', file.path) || '/');
                              openContextFile(owner, file.path);
                            }}
                            className="flex w-full cursor-pointer items-center gap-2 py-0.5 text-start typography-micro text-muted-foreground hover:text-foreground"
                          >
                            <span dir="ltr" className="min-w-0 flex-1 truncate tr-ui-start-align">{file.path}</span>
                            <span className="shrink-0 tabular-nums">{formatContextTokens(file.tokens)}</span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {sortedMcpTools.length > 0 ? (
                  <div>
                    <button
                      type="button"
                      aria-expanded={mcpToolsExpanded}
                      onClick={() => setMcpToolsExpanded((value) => !value)}
                      className="flex w-full cursor-pointer items-center gap-1.5 py-0.5 text-start typography-micro text-muted-foreground hover:text-foreground"
                    >
                      <Icon name={mcpToolsExpanded ? 'arrow-down-s' : 'arrow-right-s'} className="size-3 shrink-0 rtl:-scale-x-100" />
                      <span className="flex-1 truncate">{t('chat.workStatus.context.category.mcpTools')}</span>
                      <span className="tabular-nums">{sortedMcpTools.length}</span>
                    </button>
                    {mcpToolsExpanded ? (
                      <ScrollableOverlay outerClassName="mt-1 max-h-[12rem]" disableHorizontal>
                        <div className="space-y-0.5 ps-4">
                          {sortedMcpTools.map((tool) => (
                            <div key={tool.name} className="flex items-center gap-2 py-0.5 typography-micro text-muted-foreground">
                              <span dir="ltr" className="min-w-0 flex-1 truncate tr-ui-start-align">
                                {`${tool.serverName} · ${tool.toolName}`}
                              </span>
                              <span className="shrink-0 tabular-nums">{formatContextTokens(tool.tokens)}</span>
                            </div>
                          ))}
                        </div>
                      </ScrollableOverlay>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="mb-6">
            <div className="flex h-1 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
              {segments.map((segment) => {
                if (segment.value <= 0 || viewModel.breakdownTotal <= 0) return null;
                return (
                  <div
                    key={segment.key}
                    style={{
                      width: `${(segment.value / viewModel.breakdownTotal) * 100}%`,
                      backgroundColor: segment.color,
                    }}
                  />
                );
              })}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
              {segments.map((segment) => {
                const pct = viewModel.breakdownTotal > 0 ? (segment.value / viewModel.breakdownTotal) * 100 : 0;
                return (
                  <div key={segment.key} className="inline-flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: segment.color }} />
                    <span className="typography-micro text-muted-foreground">
                      {segment.label} <span className="tabular-nums">{pct.toFixed(0)}%</span>
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div>
          <div className="typography-micro text-muted-foreground">{t('contextSidebar.section.rawMessages')}</div>
          <div className="mt-2.5 space-y-1">
            {[...sessionMessages].reverse().map((message) => (
              <RawMessageRow
                key={message.info.id}
                message={message}
                isExpanded={expandedRawMessages[message.info.id] === true}
                isCopied={copiedRawMessageId === message.info.id}
                onToggle={handleToggleRawMessage}
                onCopy={handleCopyRawMessage}
              />
            ))}
          </div>
        </div>
      </div>
    </ScrollableOverlay>
  );
};
