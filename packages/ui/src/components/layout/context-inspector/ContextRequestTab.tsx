import React from 'react';

import type { ContextRequestItem, SessionContextRequestSnapshot } from '@pialo/contracts';
import { HighlightedCode } from '@/components/code/HighlightedCode';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { formatContextTokens } from '@/components/chat/work-status/contextUsage';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { copyTextToClipboard } from '@/lib/clipboard';
import { cn } from '@/lib/utils';
import { useSessionContextRequest } from '@/hooks/useSessionContextRequest';
import { useRequestInspectorState } from '@/hooks/useRequestInspectorState';
import {
  filterAndSortRequestItems,
  type RequestInspectTarget,
  type RequestItemFilter,
} from './contextInspectorModel';

type DetailTab = 'overview' | 'args' | 'result' | 'schema' | 'text' | 'thinking' | 'json';

type Props = {
  sessionId: string | null;
  directory: string | null;
  isWideLayout: boolean;
  stepId: string | null;
  pendingFocus: RequestInspectTarget | null;
  onStepChange: (stepId: string) => void;
  onFocusConsumed: () => void;
};

const CATEGORY_COLORS = {
  system: 'var(--muted-foreground)',
  tool_def: 'var(--chart-3)',
  assistant: 'var(--chart-1)',
  tool_result: 'var(--foreground)',
  user: 'var(--chart-2)',
} satisfies Record<ContextRequestItem['category'], string>;

const FILTER_KEYS = {
  all: 'contextInspector.request.filter.all',
  system: 'contextInspector.request.filter.system',
  tool_def: 'contextInspector.request.filter.toolDef',
  tool_result: 'contextInspector.request.filter.toolResult',
  assistant: 'contextInspector.request.filter.assistant',
  user: 'contextInspector.request.filter.user',
} satisfies Record<RequestItemFilter, I18nKey>;

const FILTERS: RequestItemFilter[] = ['all', 'system', 'tool_def', 'tool_result', 'assistant', 'user'];

const DETAIL_TABS = {
  overview: 'contextInspector.request.tab.overview',
  args: 'contextInspector.request.tab.args',
  result: 'contextInspector.request.tab.result',
  schema: 'contextInspector.request.tab.schema',
  text: 'contextInspector.request.tab.text',
  thinking: 'contextInspector.request.tab.thinking',
  json: 'contextInspector.request.tab.json',
} satisfies Record<DetailTab, I18nKey>;

const detailTabsFor = (item: ContextRequestItem): DetailTab[] => {
  if (item.category === 'tool_result') return ['overview', 'args', 'result', 'schema', 'json'];
  if (item.category === 'assistant') {
    return item.thinking !== undefined && item.thinking.length > 0
      ? ['overview', 'text', 'thinking', 'json']
      : ['overview', 'text', 'json'];
  }
  return ['overview', 'text', 'json'];
};

const detailContent = (
  item: ContextRequestItem,
  tab: DetailTab,
  snapshot: SessionContextRequestSnapshot,
): string => {
  if (tab === 'overview') {
    return [
      `${item.kind} · ${formatContextTokens(item.tokens)}`,
      item.toolName !== undefined ? `tool: ${item.toolName}` : '',
      item.toolCallId !== undefined ? `call: ${item.toolCallId}` : '',
      item.isNew ? 'new' : '',
    ].filter((line) => line.length > 0).join('\n');
  }
  if (tab === 'args') return item.toolArgs === undefined ? '' : JSON.stringify(item.toolArgs, null, 2);
  if (tab === 'result') return item.toolResult ?? '';
  if (tab === 'schema') {
    const schema = item.toolName !== undefined ? snapshot.toolSchemas[item.toolName] : undefined;
    return schema === undefined ? '' : JSON.stringify(schema, null, 2);
  }
  if (tab === 'text') return item.content ?? '';
  if (tab === 'thinking') return item.thinking ?? '';
  return JSON.stringify(item.raw ?? item, null, 2);
};

const RequestDetail: React.FC<{
  item: ContextRequestItem;
  snapshot: SessionContextRequestSnapshot;
}> = ({ item, snapshot }) => {
  const { t } = useI18n();
  const [tab, setTab] = React.useState<DetailTab>('overview');
  const [copied, setCopied] = React.useState(false);
  const tabs = detailTabsFor(item);
  const activeTab = tabs.includes(tab) ? tab : 'overview';
  const content = detailContent(item, activeTab, snapshot);

  const copy = async (): Promise<void> => {
    const result = await copyTextToClipboard(content);
    if (!result.ok) return;
    setCopied(true);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1">
        {tabs.map((entry) => (
          <button
            key={entry}
            type="button"
            aria-pressed={activeTab === entry}
            onClick={() => setTab(entry)}
            className={cn(
              'rounded-sm px-2 py-0.5 typography-micro transition-colors',
              activeTab === entry
                ? 'bg-[var(--surface-elevated)] text-foreground'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {t(DETAIL_TABS[entry])}
          </button>
        ))}
        <Tooltip delayDuration={200}>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={copied ? t('contextInspector.action.copied') : t('contextInspector.action.copyJson')}
              onClick={() => void copy()}
              className="ms-auto rounded p-1 text-muted-foreground hover:text-foreground"
            >
              <Icon name={copied ? 'check' : 'file-copy'} className="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {copied ? t('contextInspector.action.copied') : t('contextInspector.action.copyJson')}
          </TooltipContent>
        </Tooltip>
      </div>
      {snapshot.truncated || item.truncated === true ? (
        <div className="typography-micro text-muted-foreground">{t('contextInspector.request.truncated')}</div>
      ) : null}
      {activeTab === 'json' || activeTab === 'args' || activeTab === 'schema' ? (
        <ScrollableOverlay outerClassName="max-h-80 rounded-md bg-[var(--surface-subtle)]" disableHorizontal>
          <HighlightedCode
            language="json"
            code={content}
            style={{
              margin: 0,
              padding: '0.5rem',
              background: 'transparent',
              fontSize: 'var(--text-micro)',
              lineHeight: '1.35',
            }}
            wrap
          />
        </ScrollableOverlay>
      ) : (
        <div dir="auto" className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md bg-[var(--surface-subtle)] p-2 typography-micro text-muted-foreground">
          {content.length > 0 ? content : t('contextInspector.request.empty')}
        </div>
      )}
    </div>
  );
};

const RequestRow: React.FC<{
  item: ContextRequestItem;
  selected: boolean;
  expanded: boolean;
  isWideLayout: boolean;
  snapshot: SessionContextRequestSnapshot;
  onSelect: () => void;
}> = ({ item, selected, expanded, isWideLayout, snapshot, onSelect }) => (
  <div data-request-item={item.id} className="border-b border-[var(--surface-subtle)] last:border-b-0">
    <button
      type="button"
      aria-expanded={isWideLayout ? undefined : expanded}
      onClick={onSelect}
      className={cn(
        'flex w-full items-center gap-2 px-3 py-1.5 text-start typography-micro',
        selected ? 'bg-interactive-selection' : 'hover:bg-interactive-hover',
      )}
    >
      <span
        className="size-2 shrink-0 rounded-full"
        style={{ backgroundColor: CATEGORY_COLORS[item.category] }}
      />
      <span dir="ltr" className="min-w-0 flex-1 truncate text-foreground tr-ui-start-align">
        {item.title || item.kind}
      </span>
      {item.isNew ? (
        <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
      ) : null}
      <span className="shrink-0 tabular-nums text-muted-foreground">{formatContextTokens(item.tokens)}</span>
    </button>
    {!isWideLayout && expanded ? (
      <div className="px-3 pb-3">
        <RequestDetail key={item.id} item={item} snapshot={snapshot} />
      </div>
    ) : null}
  </div>
);

export const ContextRequestTab: React.FC<Props> = ({
  sessionId,
  directory,
  isWideLayout,
  stepId,
  pendingFocus,
  onStepChange,
  onFocusConsumed,
}) => {
  const { t } = useI18n();
  const [copiedStep, setCopiedStep] = React.useState(false);

  const { snapshot, loading, error } = useSessionContextRequest(sessionId, directory, {
    enabled: true,
    stepId,
    onStepReset: () => onStepChange('current'),
  });

  const {
    filter,
    setFilter,
    diffOnly,
    toggleDiffOnly,
    sort,
    toggleSort,
    selectedId,
    selectItem,
    expandedId,
    toggleExpanded,
  } = useRequestInspectorState({ snapshot, pendingFocus, stepId, onFocusConsumed });

  const visible = React.useMemo(() => (
    snapshot === null ? [] : filterAndSortRequestItems(snapshot.items, { filter, diffOnly, sort })
  ), [diffOnly, filter, snapshot, sort]);

  const selectedItem = React.useMemo(() => {
    if (snapshot === null) return null;
    const id = selectedId ?? visible[0]?.id ?? null;
    return snapshot.items.find((item) => item.id === id) ?? null;
  }, [selectedId, snapshot, visible]);

  const stepLabel = React.useCallback((id: string, label?: string): string => (
    id === 'current' ? t('contextInspector.request.current') : (label ?? id)
  ), [t]);
  const activeStep = snapshot?.steps.find((step) => step.id === stepId);

  const copySnapshot = async (): Promise<void> => {
    if (snapshot === null) return;
    const result = await copyTextToClipboard(JSON.stringify(snapshot, null, 2));
    if (!result.ok) return;
    setCopiedStep(true);
  };

  const toolbar = (
    <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto border-b border-border px-4 py-2">
      <Select value={stepId ?? 'current'} onValueChange={(value) => onStepChange(value)}>
        <SelectTrigger className="h-7 w-56 shrink-0" aria-label={t('contextInspector.request.snapshot')}>
          <SelectValue placeholder={t('contextInspector.request.snapshot')}>
            {() => stepLabel(stepId ?? 'current', activeStep?.label)}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="current">{t('contextInspector.request.current')}</SelectItem>
          {snapshot?.steps.map((step) => (
            <SelectItem key={step.id} value={step.id}>{step.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="flex shrink-0 items-center gap-0.5">
        {FILTERS.map((entry) => (
          <button
            key={entry}
            type="button"
            aria-pressed={filter === entry}
            onClick={() => setFilter(entry)}
            className={cn(
              'rounded-sm px-1.5 py-0.5 typography-micro transition-colors',
              filter === entry
                ? 'bg-[var(--surface-elevated)] text-foreground'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {t(FILTER_KEYS[entry])}
          </button>
        ))}
      </div>
      <button
        type="button"
        aria-pressed={diffOnly}
        onClick={toggleDiffOnly}
        className={cn(
          'shrink-0 rounded-sm px-1.5 py-0.5 typography-micro transition-colors',
          diffOnly ? 'bg-[var(--surface-elevated)] text-foreground' : 'text-muted-foreground hover:text-foreground',
        )}
      >
        {t('contextInspector.request.diffOnly')}
      </button>
      <button
        type="button"
        aria-pressed={sort === 'order'}
        onClick={toggleSort}
        className="shrink-0 rounded-sm px-1.5 py-0.5 typography-micro text-muted-foreground hover:text-foreground"
      >
        {sort === 'order' ? t('contextInspector.request.sort.order') : t('contextInspector.request.sort.size')}
      </button>
      <Button
        variant="ghost"
        size="sm"
        className="ms-auto h-7 shrink-0 px-2"
        aria-label={copiedStep ? t('contextInspector.action.copied') : t('contextInspector.action.copyJson')}
        onClick={() => void copySnapshot()}
      >
        <Icon name={copiedStep ? 'check' : 'file-copy'} className="size-3.5" />
      </Button>
    </div>
  );

  if (loading && snapshot === null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {toolbar}
        <div className="flex flex-1 items-center justify-center gap-2 typography-micro text-muted-foreground">
          <Spinner className="size-3.5" />
          <span>{t('contextInspector.request.loading')}</span>
        </div>
      </div>
    );
  }

  if (error !== null && snapshot === null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {toolbar}
        <div className="p-4 typography-micro text-[var(--status-warning)]">
          {t('contextInspector.request.error', { reason: error })}
        </div>
      </div>
    );
  }

  if (snapshot === null) {
    return <div className="p-4 typography-micro text-muted-foreground">{t('contextInspector.request.empty')}</div>;
  }

  const list = (
    <div className="min-h-0 flex-1">
      {visible.length === 0 ? (
        <div className="p-4 typography-micro text-muted-foreground">{t('contextInspector.request.empty')}</div>
      ) : (
        <ScrollableOverlay outerClassName="h-full" disableHorizontal>
          {visible.map((item) => (
            <RequestRow
              key={item.id}
              item={item}
              selected={selectedItem?.id === item.id}
              expanded={expandedId === item.id}
              isWideLayout={isWideLayout}
              snapshot={snapshot}
              onSelect={() => {
                selectItem(item.id);
                toggleExpanded(item.id);
              }}
            />
          ))}
        </ScrollableOverlay>
      )}
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {toolbar}
      {isWideLayout ? (
        <div className="grid min-h-0 flex-1 grid-cols-[46%_54%]">
          <div className="flex min-h-0 flex-col border-e border-border">{list}</div>
          <div className="min-h-0">
            <ScrollableOverlay outerClassName="h-full" disableHorizontal>
              <div className="p-3">
                {selectedItem !== null ? (
                  <RequestDetail key={selectedItem.id} item={selectedItem} snapshot={snapshot} />
                ) : (
                  <div className="typography-micro text-muted-foreground">{t('contextInspector.request.empty')}</div>
                )}
              </div>
            </ScrollableOverlay>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">{list}</div>
      )}
    </div>
  );
};
