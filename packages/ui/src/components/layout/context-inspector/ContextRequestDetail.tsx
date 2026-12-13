import React from 'react';

import type { ContextRequestItem, SessionContextRequestSnapshot } from '@pialo/contracts';
import { HighlightedCode } from '@/components/code/HighlightedCode';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { JsonTreeView } from '@/components/ui/JsonTreeView';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { formatContextTokens } from '@/components/chat/work-status/contextUsage';
import { formatTelemetryDuration } from '@/components/chat/work-status/telemetry';
import { copyTextToClipboard } from '@/lib/clipboard';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { delay } from '@/lib/timing/delay';
import { cn } from '@/lib/utils';
import { isRequestPrefixItem } from './contextInspectorModel';
import { SegmentedButton, SegmentedGroup } from './ContextOverviewPrimitives';

type DetailTab = 'overview' | 'args' | 'result' | 'schema' | 'text' | 'thinking' | 'json';

const COPY_FEEDBACK_MS = 1_500;
const OVERVIEW_PREVIEW_MAX_CHARS = 1_600;

const CATEGORY_BADGE_KEYS = {
  system: 'contextInspector.request.filter.system',
  tool_def: 'contextInspector.request.filter.toolDef',
  tool_result: 'contextInspector.request.filter.toolResult',
  assistant: 'contextInspector.request.filter.assistant',
  user: 'contextInspector.request.filter.user',
} satisfies Record<ContextRequestItem['category'], I18nKey>;

const CATEGORY_BADGE_STYLES = {
  system: {
    backgroundColor: 'color-mix(in srgb, var(--foreground) 7%, transparent)',
    color: 'var(--muted-foreground)',
  },
  tool_def: {
    backgroundColor: 'color-mix(in srgb, var(--chart-5) 14%, transparent)',
    color: 'var(--chart-5)',
  },
  tool_result: {
    backgroundColor: 'color-mix(in srgb, var(--chart-3) 14%, transparent)',
    color: 'var(--chart-3)',
  },
  assistant: {
    backgroundColor: 'color-mix(in srgb, var(--chart-1) 14%, transparent)',
    color: 'var(--chart-1)',
  },
  user: {
    backgroundColor: 'color-mix(in srgb, var(--chart-2) 14%, transparent)',
    color: 'var(--chart-2)',
  },
} satisfies Record<ContextRequestItem['category'], React.CSSProperties>;

const DETAIL_TABS = {
  overview: 'contextInspector.request.tab.overview',
  args: 'contextInspector.request.tab.args',
  result: 'contextInspector.request.tab.result',
  schema: 'contextInspector.request.tab.schema',
  text: 'contextInspector.request.tab.text',
  thinking: 'contextInspector.request.tab.thinking',
  json: 'contextInspector.request.tab.json',
} satisfies Record<DetailTab, I18nKey>;

const isJsonTab = (tab: DetailTab): boolean => tab === 'json' || tab === 'args' || tab === 'schema';

const detailTabsFor = (item: ContextRequestItem, snapshot: SessionContextRequestSnapshot): DetailTab[] => {
  if (item.category === 'tool_result') return ['overview', 'args', 'result', 'schema', 'json'];
  if (item.category === 'tool_def') {
    const hasSchema = item.toolName !== undefined && snapshot.toolSchemas[item.toolName] !== undefined;
    return hasSchema ? ['overview', 'schema', 'json'] : ['overview', 'text', 'json'];
  }
  if (item.category === 'assistant') {
    return item.thinking !== undefined && item.thinking.length > 0
      ? ['overview', 'text', 'thinking', 'json']
      : ['overview', 'text', 'json'];
  }
  return ['overview', 'text', 'json'];
};

const schemaFor = (item: ContextRequestItem, snapshot: SessionContextRequestSnapshot) => (
  item.toolName !== undefined ? snapshot.toolSchemas[item.toolName] : undefined
);

const detailContent = (
  item: ContextRequestItem,
  tab: DetailTab,
  snapshot: SessionContextRequestSnapshot,
): string => {
  if (tab === 'args') return item.toolArgs === undefined ? '' : JSON.stringify(item.toolArgs, null, 2);
  if (tab === 'result') return item.toolResult ?? '';
  if (tab === 'schema') {
    const schema = schemaFor(item, snapshot);
    return schema === undefined ? '' : JSON.stringify(schema, null, 2);
  }
  if (tab === 'text') return item.content ?? '';
  if (tab === 'thinking') return item.thinking ?? '';
  if (tab === 'overview') {
    return item.toolResult ?? item.content ?? item.thinking ?? JSON.stringify(item.raw ?? item, null, 2);
  }
  return JSON.stringify(item.raw ?? item, null, 2);
};

const clipPreview = (text: string): string => (
  text.length > OVERVIEW_PREVIEW_MAX_CHARS ? `${text.slice(0, OVERVIEW_PREVIEW_MAX_CHARS)}\n…` : text
);

export const CategoryBadge: React.FC<{ category: ContextRequestItem['category'] }> = ({ category }) => {
  const { t } = useI18n();
  return (
    <span
      className="inline-flex h-[18px] min-w-[2.25rem] shrink-0 items-center justify-center rounded px-1.5 text-[0.6875rem] font-semibold leading-none"
      style={CATEGORY_BADGE_STYLES[category]}
    >
      {t(CATEGORY_BADGE_KEYS[category])}
    </span>
  );
};

const OverviewPreviewSection: React.FC<{
  title: string;
  actionLabel?: string;
  onAction?: () => void;
  children: React.ReactNode;
}> = ({ title, actionLabel, onAction, children }) => (
  <section className="overflow-hidden rounded-lg border border-edge-muted">
    <div className="flex items-center justify-between gap-2 border-b border-edge-muted bg-[var(--surface-muted)] px-3 py-1.5">
      <span className="typography-micro font-medium text-muted-foreground">{title}</span>
      {actionLabel && onAction ? (
        <button
          type="button"
          onClick={onAction}
          className="inline-flex items-center gap-0.5 typography-micro text-muted-foreground transition-colors hover:text-foreground"
        >
          <span>{actionLabel}</span>
          <Icon name="arrow-right-s" className="size-3.5" />
        </button>
      ) : null}
    </div>
    {children}
  </section>
);

export const RequestDetail: React.FC<{
  item: ContextRequestItem;
  snapshot: SessionContextRequestSnapshot;
  inline?: boolean;
  onClose?: () => void;
}> = ({ item, snapshot, inline = false, onClose }) => {
  const { t, direction } = useI18n();
  const [tab, setTab] = React.useState<DetailTab>('overview');
  const [jsonView, setJsonView] = React.useState<'tree' | 'source'>('tree');
  const [wrapLines, setWrapLines] = React.useState(true);
  const [copied, setCopied] = React.useState(false);
  const copySeqRef = React.useRef(0);

  const tabs = detailTabsFor(item, snapshot);
  const activeTab = tabs.includes(tab) ? tab : 'overview';
  const content = detailContent(item, activeTab, snapshot);
  const schema = schemaFor(item, snapshot);
  const showJsonToggle = isJsonTab(activeTab) && content.length > 0;
  const showWrapToggle = !isJsonTab(activeTab) && activeTab !== 'overview' && content.length > 0;

  const copy = async (): Promise<void> => {
    const result = await copyTextToClipboard(content);
    if (!result.ok) return;
    const sequence = ++copySeqRef.current;
    setCopied(true);
    await delay(COPY_FEEDBACK_MS);
    if (copySeqRef.current === sequence) setCopied(false);
  };

  const stepLabel = t('contextInspector.evolution.step', { index: item.step + 1 });
  const locationText = isRequestPrefixItem(item)
    ? t('contextInspector.request.section.prefix')
    : item.turn > 0
      ? item.category === 'user'
        ? t('contextInspector.request.turnLabel', { turn: item.turn })
        : `${t('contextInspector.request.turnLabel', { turn: item.turn })} · ${stepLabel}`
      : stepLabel;

  const metaRows: Array<{ label: string; value: string; mono?: boolean; highlight?: boolean }> = [
    { label: t('contextInspector.request.detail.kind'), value: item.kind, mono: true },
    { label: t('contextInspector.request.detail.tokens'), value: formatContextTokens(item.tokens) },
    { label: t('contextInspector.request.detail.location'), value: locationText },
  ];
  if (item.toolName !== undefined) {
    metaRows.push({ label: t('contextInspector.request.detail.tool'), value: item.toolName, mono: true });
  }
  if (item.toolCallId !== undefined) {
    metaRows.push({ label: t('contextInspector.request.detail.callId'), value: item.toolCallId, mono: true });
  }
  if (item.durationMs !== undefined) {
    metaRows.push({
      label: t('contextInspector.request.detail.duration'),
      value: formatTelemetryDuration(item.durationMs),
    });
  }
  if (item.isNew) {
    metaRows.push({
      label: t('contextInspector.request.detail.change'),
      value: t('contextInspector.request.detail.newInStep'),
      highlight: true,
    });
  }

  const argsJson = item.toolArgs !== undefined ? JSON.stringify(item.toolArgs, null, 2) : '';
  const schemaJson = schema !== undefined ? JSON.stringify(schema.parameters ?? schema, null, 2) : '';

  const overviewBody = (
    <div className="space-y-3.5">
      <dl className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 typography-micro">
        {metaRows.map((row) => (
          <React.Fragment key={row.label}>
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd
              className={cn(
                'min-w-0 break-words tabular-nums',
                row.highlight ? 'font-medium text-primary' : 'text-foreground',
                row.mono && 'font-mono text-[0.75rem]',
              )}
              dir={row.mono ? 'ltr' : undefined}
            >
              {row.value}
            </dd>
          </React.Fragment>
        ))}
      </dl>

      {item.category === 'tool_result' ? (
        <>
          {argsJson.length > 0 ? (
            <OverviewPreviewSection
              title={t('contextInspector.request.tab.args')}
              actionLabel={t('contextInspector.request.detail.openFull')}
              onAction={() => setTab('args')}
            >
              <div className="tr-surface-code bg-[var(--syntax-background)]">
                <HighlightedCode
                  language="json"
                  code={clipPreview(argsJson)}
                  style={{
                    margin: 0,
                    padding: '0.625rem 0.75rem',
                    background: 'transparent',
                    fontSize: 'var(--text-micro)',
                    lineHeight: '1.45',
                  }}
                  wrap
                />
              </div>
            </OverviewPreviewSection>
          ) : null}
          {item.toolResult !== undefined && item.toolResult.length > 0 ? (
            <OverviewPreviewSection
              title={t('contextInspector.request.tab.result')}
              actionLabel={t('contextInspector.request.detail.openFull')}
              onAction={() => setTab('result')}
            >
              <pre
                dir="auto"
                className="max-h-56 overflow-auto whitespace-pre-wrap break-words bg-[var(--surface-subtle)] p-2.5 font-mono text-[0.75rem] leading-relaxed text-foreground"
              >
                {clipPreview(item.toolResult)}
              </pre>
            </OverviewPreviewSection>
          ) : null}
        </>
      ) : item.category === 'tool_def' ? (
        <>
          {(schema?.description || item.content) ? (
            <OverviewPreviewSection title={t('contextInspector.request.detail.toolDescription')}>
              <div
                dir="auto"
                className="whitespace-pre-wrap break-words bg-[var(--surface-subtle)] p-2.5 typography-micro leading-relaxed text-foreground"
              >
                {schema?.description || item.content}
              </div>
            </OverviewPreviewSection>
          ) : null}
          {schemaJson.length > 0 ? (
            <OverviewPreviewSection
              title={t('contextInspector.request.tab.schema')}
              actionLabel={t('contextInspector.request.detail.openFull')}
              onAction={() => setTab('schema')}
            >
              <div className="tr-surface-code bg-[var(--syntax-background)]">
                <HighlightedCode
                  language="json"
                  code={clipPreview(schemaJson)}
                  style={{
                    margin: 0,
                    padding: '0.625rem 0.75rem',
                    background: 'transparent',
                    fontSize: 'var(--text-micro)',
                    lineHeight: '1.45',
                  }}
                  wrap
                />
              </div>
            </OverviewPreviewSection>
          ) : null}
        </>
      ) : (
        <>
          {item.thinking !== undefined && item.thinking.length > 0 ? (
            <OverviewPreviewSection
              title={t('contextInspector.request.tab.thinking')}
              actionLabel={t('contextInspector.request.detail.openFull')}
              onAction={() => setTab('thinking')}
            >
              <div
                dir="auto"
                className="max-h-44 overflow-auto whitespace-pre-wrap break-words bg-[var(--surface-subtle)] p-2.5 typography-micro leading-relaxed text-muted-foreground"
              >
                {clipPreview(item.thinking)}
              </div>
            </OverviewPreviewSection>
          ) : null}
          {item.content !== undefined && item.content.length > 0 ? (
            <OverviewPreviewSection
              title={t('contextInspector.request.tab.text')}
              actionLabel={t('contextInspector.request.detail.openFull')}
              onAction={() => setTab('text')}
            >
              <div
                dir="auto"
                className="max-h-60 overflow-auto whitespace-pre-wrap break-words bg-[var(--surface-subtle)] p-2.5 typography-micro leading-relaxed text-foreground"
              >
                {clipPreview(item.content)}
              </div>
            </OverviewPreviewSection>
          ) : null}
        </>
      )}
    </div>
  );

  return (
    <div
      className={cn(
        'flex min-h-0 flex-col bg-[var(--surface-elevated)]',
        inline ? 'max-h-[28rem] overflow-hidden rounded-lg border border-edge-muted' : 'h-full',
      )}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-edge-muted px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <CategoryBadge category={item.category} />
          <span
            dir="ltr"
            className="min-w-0 truncate font-mono text-[0.78rem] font-medium text-foreground tr-ui-start-align"
            title={item.title || item.kind}
          >
            {item.title || item.kind}
          </span>
          <span className="shrink-0 typography-micro tabular-nums text-muted-foreground">
            {formatContextTokens(item.tokens)}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {showJsonToggle ? (
            <SegmentedGroup>
              <SegmentedButton active={jsonView === 'tree'} onClick={() => setJsonView('tree')}>
                {t('contextInspector.request.detail.viewTree')}
              </SegmentedButton>
              <SegmentedButton active={jsonView === 'source'} onClick={() => setJsonView('source')}>
                {t('contextInspector.request.detail.viewSource')}
              </SegmentedButton>
            </SegmentedGroup>
          ) : null}
          {showWrapToggle ? (
            <Tooltip delayDuration={200}>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-pressed={wrapLines}
                  aria-label={t('contextInspector.request.detail.wrapLines')}
                  onClick={() => setWrapLines((value) => !value)}
                  className={cn(
                    'size-6 p-0',
                    wrapLines ? 'bg-interactive-selection text-interactive-selection-foreground' : 'text-muted-foreground',
                  )}
                >
                  <Icon name="text-wrap" className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>
                {t('contextInspector.request.detail.wrapLines')}
              </TooltipContent>
            </Tooltip>
          ) : null}
          <Tooltip delayDuration={200}>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="xs"
                aria-label={copied ? t('contextInspector.action.copied') : t('contextInspector.request.detail.copyContent')}
                onClick={() => void copy()}
                className="size-6 p-0 text-muted-foreground hover:text-foreground"
              >
                <Icon name={copied ? 'check' : 'file-copy'} className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={4}>
              {copied ? t('contextInspector.action.copied') : t('contextInspector.request.detail.copyContent')}
            </TooltipContent>
          </Tooltip>
          {onClose ? (
            <Tooltip delayDuration={200}>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label={t('contextInspector.request.detail.close')}
                  onClick={onClose}
                  className="size-6 p-0 text-muted-foreground hover:text-foreground"
                >
                  <Icon name="close" className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>
                {t('contextInspector.request.detail.close')}
              </TooltipContent>
            </Tooltip>
          ) : null}
        </div>
      </div>

      <div
        role="tablist"
        className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-edge-muted px-2.5"
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          const currentIndex = tabs.indexOf(activeTab);
          if (currentIndex < 0) return;
          event.preventDefault();
          const step = (event.key === 'ArrowRight' ? 1 : -1) * (direction === 'rtl' ? -1 : 1);
          const nextTab = tabs[(currentIndex + step + tabs.length) % tabs.length];
          if (nextTab !== undefined) setTab(nextTab);
        }}
      >
        {tabs.map((entry) => {
          const active = activeTab === entry;
          return (
            <button
              key={entry}
              type="button"
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              onClick={() => setTab(entry)}
              className={cn(
                'relative shrink-0 px-2.5 py-2 typography-micro transition-colors',
                active ? 'font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {t(DETAIL_TABS[entry])}
              {active ? (
                <span className="absolute inset-x-2 bottom-0 h-[2px] rounded-t-full bg-primary" aria-hidden />
              ) : null}
            </button>
          );
        })}
      </div>

      {snapshot.truncated || item.truncated === true ? (
        <div className="shrink-0 bg-[var(--status-warning-background)] px-3 py-1.5 typography-micro text-[var(--status-warning-text)]">
          {t('contextInspector.request.truncated')}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col">
        {activeTab === 'overview' ? (
          <ScrollableOverlay outerClassName="min-h-0 flex-1" disableHorizontal>
            <div className="p-3">{overviewBody}</div>
          </ScrollableOverlay>
        ) : isJsonTab(activeTab) ? (
          content.length === 0 ? (
            <div className="p-3 typography-micro text-muted-foreground">{t('contextInspector.request.empty')}</div>
          ) : jsonView === 'tree' ? (
            <JsonTreeView
              jsonString={content}
              className="min-h-0 flex-1"
              initiallyExpandedDepth={2}
            />
          ) : (
            <ScrollableOverlay outerClassName="tr-surface-code min-h-0 flex-1 bg-[var(--syntax-background)]" disableHorizontal>
              <HighlightedCode
                language="json"
                code={content}
                style={{
                  margin: 0,
                  padding: '0.75rem',
                  background: 'transparent',
                  fontSize: 'var(--text-micro)',
                  lineHeight: '1.45',
                }}
                wrap
              />
            </ScrollableOverlay>
          )
        ) : content.length === 0 ? (
          <div className="p-3 typography-micro text-muted-foreground">{t('contextInspector.request.empty')}</div>
        ) : (
          <ScrollableOverlay outerClassName="min-h-0 flex-1 bg-[var(--surface-subtle)]" disableHorizontal={wrapLines}>
            <pre
              dir="auto"
              className={cn(
                'p-3 text-[0.78rem] leading-relaxed text-foreground',
                activeTab === 'result' ? 'font-mono text-[0.75rem]' : 'font-sans',
                wrapLines ? 'whitespace-pre-wrap break-words' : 'whitespace-pre',
              )}
            >
              {content}
            </pre>
          </ScrollableOverlay>
        )}
      </div>
    </div>
  );
};
