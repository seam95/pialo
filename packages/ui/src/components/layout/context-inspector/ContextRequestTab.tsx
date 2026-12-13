import React from 'react';

import type { ContextRequestItem, SessionContextRequestSnapshot } from '@pialo/contracts';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { formatContextTokens } from '@/components/chat/work-status/contextUsage';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { copyTextToClipboard } from '@/lib/clipboard';
import { delay } from '@/lib/timing/delay';
import { cn } from '@/lib/utils';
import { useSessionContextRequest } from '@/hooks/useSessionContextRequest';
import { useRequestInspectorState } from '@/hooks/useRequestInspectorState';
import { useSplitPaneResize } from '@/hooks/useSplitPaneResize';
import {
  filterAndSortRequestItems,
  isRequestPrefixItem,
  summarizeRequestItemPreview,
  type RequestInspectTarget,
  type RequestItemFilter,
} from './contextInspectorModel';
import { SegmentedButton, SegmentedGroup } from './ContextOverviewPrimitives';
import { CategoryBadge, RequestDetail } from './ContextRequestDetail';

type Props = {
  sessionId: string | null;
  directory: string | null;
  isWideLayout: boolean;
  stepId: string | null;
  pendingFocus: RequestInspectTarget | null;
  onStepChange: (stepId: string) => void;
  onFocusConsumed: () => void;
};

const COPY_FEEDBACK_MS = 1_500;
const DEFAULT_LEFT_PERCENT = 46;
const MIN_LEFT_PERCENT = 28;
const MAX_LEFT_PERCENT = 68;

const FILTER_KEYS = {
  all: 'contextInspector.request.filter.all',
  system: 'contextInspector.request.filter.system',
  tool_def: 'contextInspector.request.filter.toolDef',
  tool_result: 'contextInspector.request.filter.toolResult',
  assistant: 'contextInspector.request.filter.assistant',
  user: 'contextInspector.request.filter.user',
} satisfies Record<RequestItemFilter, I18nKey>;

const FILTERS: RequestItemFilter[] = ['all', 'system', 'tool_def', 'tool_result', 'assistant', 'user'];

const RequestRow: React.FC<{
  item: ContextRequestItem;
  selected: boolean;
  expanded: boolean;
  isWideLayout: boolean;
  snapshot: SessionContextRequestSnapshot;
  onSelect: () => void;
}> = ({ item, selected, expanded, isWideLayout, snapshot, onSelect }) => {
  const preview = React.useMemo(() => summarizeRequestItemPreview(item), [item]);
  const isMonoTitle = item.category === 'tool_def' || item.category === 'tool_result' || item.category === 'system';

  return (
    <div data-request-item={item.id} className="border-b border-edge-muted last:border-b-0">
      <button
        type="button"
        aria-expanded={isWideLayout ? undefined : expanded}
        onClick={onSelect}
        className={cn(
          'relative flex w-full items-center gap-2 px-3 py-1.5 text-start typography-micro transition-colors',
          selected ? 'tr-selected' : 'hover:bg-interactive-hover',
        )}
      >
        {selected ? (
          <span className="absolute inset-y-0 inset-s-0 w-[2.5px] bg-primary" aria-hidden />
        ) : null}
        <CategoryBadge category={item.category} />
        <span className="flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden">
          <span
            dir={isMonoTitle ? 'ltr' : 'auto'}
            className={cn(
              'truncate font-medium text-foreground tr-ui-start-align',
              isMonoTitle ? 'max-w-[46%] shrink-0 font-mono text-[0.75rem]' : 'min-w-0 shrink',
            )}
          >
            {preview.primary}
          </span>
          {preview.secondary ? (
            <span
              dir="ltr"
              className={cn(
                'min-w-0 truncate text-muted-foreground tr-ui-start-align',
                item.category === 'tool_result' ? 'font-mono text-[0.72rem]' : 'flex-1',
              )}
            >
              {preview.secondary}
            </span>
          ) : null}
          {preview.result ? (
            <span dir="ltr" className="min-w-0 flex-1 truncate font-mono text-[0.72rem] text-muted-foreground tr-ui-start-align">
              <span aria-hidden className="me-1 opacity-60">→</span>
              {preview.result}
            </span>
          ) : null}
        </span>
        {item.isNew ? (
          <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
        ) : null}
        <span className="shrink-0 tabular-nums text-muted-foreground">{formatContextTokens(item.tokens)}</span>
      </button>
      {!isWideLayout && expanded ? (
        <div className="px-3 py-2">
          <RequestDetail key={item.id} item={item} snapshot={snapshot} inline />
        </div>
      ) : null}
    </div>
  );
};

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
  const [query, setQuery] = React.useState('');
  const [prefixOpen, setPrefixOpen] = React.useState(true);
  const [detailDismissed, setDetailDismissed] = React.useState(false);
  const copySeqRef = React.useRef(0);
  const { containerRef: splitRef, percent: leftPercent, handleProps } = useSplitPaneResize({
    defaultPercent: DEFAULT_LEFT_PERCENT,
    minPercent: MIN_LEFT_PERCENT,
    maxPercent: MAX_LEFT_PERCENT,
  });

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
    snapshot === null ? [] : filterAndSortRequestItems(snapshot.items, { filter, diffOnly, sort, query })
  ), [diffOnly, filter, query, snapshot, sort]);

  const activeCandidate = React.useMemo(() => {
    const id = selectedId ?? visible[0]?.id ?? null;
    return visible.find((item) => item.id === id) ?? visible[0] ?? null;
  }, [selectedId, visible]);

  const selectedItem = detailDismissed && pendingFocus === null ? null : activeCandidate;

  const stepLabel = React.useCallback((id: string, label?: string): string => (
    id === 'current' ? t('contextInspector.request.current') : (label ?? id)
  ), [t]);
  const activeStep = snapshot?.steps.find((step) => step.id === stepId);

  const copySnapshot = async (): Promise<void> => {
    if (snapshot === null) return;
    const result = await copyTextToClipboard(JSON.stringify(snapshot, null, 2));
    if (!result.ok) return;
    const sequence = ++copySeqRef.current;
    setCopiedStep(true);
    await delay(COPY_FEEDBACK_MS);
    if (copySeqRef.current === sequence) setCopiedStep(false);
  };

  const handleRowSelect = (id: string) => {
    setDetailDismissed(false);
    selectItem(id);
    toggleExpanded(id);
  };

  const toolbar = (
    <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto border-b border-edge bg-[var(--surface-elevated)] px-3 py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <Select
        value={stepId ?? 'current'}
        onValueChange={(value) => {
          setDetailDismissed(false);
          onStepChange(value);
        }}
      >
        <SelectTrigger className="w-auto min-w-32 max-w-48 shrink-0" aria-label={t('contextInspector.request.snapshot')}>
          <SelectValue placeholder={t('contextInspector.request.snapshot')}>
            {() => stepLabel(stepId ?? 'current', activeStep?.label)}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="current">{t('contextInspector.request.current')}</SelectItem>
          {snapshot?.steps.map((step) => (
            <SelectItem key={step.id} value={step.id}>
              {step.label}
              {step.windowTokens !== null ? ` · ${formatContextTokens(step.windowTokens)}` : ''}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <SegmentedGroup className="shrink-0">
        {FILTERS.map((entry) => (
          <SegmentedButton key={entry} active={filter === entry} onClick={() => setFilter(entry)}>
            {t(FILTER_KEYS[entry])}
          </SegmentedButton>
        ))}
      </SegmentedGroup>

      <Button
        variant="chip"
        size="sm"
        aria-pressed={diffOnly}
        onClick={toggleDiffOnly}
        className="shrink-0 px-2 typography-micro"
      >
        {t('contextInspector.request.diffOnly')}
      </Button>

      <Button
        variant="ghost"
        size="sm"
        aria-pressed={sort === 'size'}
        onClick={toggleSort}
        className={cn(
          'shrink-0 px-2 typography-micro',
          sort === 'size' ? 'bg-interactive-selection text-interactive-selection-foreground' : 'text-muted-foreground',
        )}
      >
        {sort === 'order' ? t('contextInspector.request.sort.order') : t('contextInspector.request.sort.size')}
      </Button>

      <div className="relative ms-auto min-w-28 max-w-44 shrink-0">
        <Icon name="search" className="pointer-events-none absolute inset-s-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          inputSize="compact"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('contextInspector.request.searchPlaceholder')}
          aria-label={t('contextInspector.request.searchPlaceholder')}
          className="ps-7 pe-6 typography-micro"
        />
        {query.length > 0 ? (
          <button
            type="button"
            aria-label={t('contextInspector.request.searchClear')}
            onClick={() => setQuery('')}
            className="absolute inset-e-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
          >
            <Icon name="close" className="size-3" />
          </button>
        ) : null}
      </div>

      <Tooltip delayDuration={200}>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className="shrink-0 px-2 text-muted-foreground hover:text-foreground"
            aria-label={copiedStep ? t('contextInspector.action.copied') : t('contextInspector.action.copyJson')}
            onClick={() => void copySnapshot()}
          >
            <Icon name={copiedStep ? 'check' : 'file-copy'} className="size-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          {copiedStep ? t('contextInspector.action.copied') : t('contextInspector.action.copyJson')}
        </TooltipContent>
      </Tooltip>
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
        <div className="p-4 typography-micro text-[var(--status-warning-text)]">
          {t('contextInspector.request.error', { reason: error })}
        </div>
      </div>
    );
  }

  if (snapshot === null) {
    return <div className="p-4 typography-micro text-muted-foreground">{t('contextInspector.request.empty')}</div>;
  }

  const groupStructured = sort === 'order' && query.trim().length === 0 && !diffOnly;
  const prefixItems = groupStructured ? visible.filter(isRequestPrefixItem) : [];
  const conversationItems = groupStructured ? visible.filter((item) => !isRequestPrefixItem(item)) : [];
  const showStructuredGroups = groupStructured && prefixItems.length > 0 && conversationItems.length > 0;

  const prefixTokens = prefixItems.reduce((sum, item) => sum + item.tokens, 0);
  const conversationTokens = conversationItems.reduce((sum, item) => sum + item.tokens, 0);

  const renderConversationRows = (items: readonly ContextRequestItem[]) => {
    const rows: React.ReactNode[] = [];
    let currentTurn = -1;
    for (const item of items) {
      if (item.turn > 0 && item.turn !== currentTurn) {
        currentTurn = item.turn;
        rows.push(
          <div
            key={`turn-sep:${currentTurn}`}
            className="border-b border-edge-muted bg-[var(--surface-background)] px-3 py-1 typography-micro font-medium text-muted-foreground"
          >
            {t('contextInspector.request.turnLabel', { turn: currentTurn })}
          </div>,
        );
      }
      rows.push(
        <RequestRow
          key={item.id}
          item={item}
          selected={selectedItem?.id === item.id}
          expanded={expandedId === item.id}
          isWideLayout={isWideLayout}
          snapshot={snapshot}
          onSelect={() => handleRowSelect(item.id)}
        />,
      );
    }
    return rows;
  };

  const list = (
    <div className="min-h-0 flex-1 bg-[var(--surface-elevated)]">
      {visible.length === 0 ? (
        <div className="p-4 typography-micro text-muted-foreground">{t('contextInspector.request.empty')}</div>
      ) : (
        <ScrollableOverlay outerClassName="h-full" disableHorizontal>
          {showStructuredGroups ? (
            <>
              <button
                type="button"
                aria-expanded={prefixOpen}
                onClick={() => setPrefixOpen((open) => !open)}
                className="sticky top-0 z-10 flex w-full items-center gap-1.5 border-b border-edge-muted bg-[var(--surface-muted)] px-3 py-1.5 text-start typography-micro font-medium text-muted-foreground hover:text-foreground"
              >
                <Icon name={prefixOpen ? 'arrow-down-s' : 'arrow-right-s'} className="size-3.5 shrink-0" />
                <span>{t('contextInspector.request.section.prefix')}</span>
                <span className="ms-auto tabular-nums">
                  {t('contextInspector.request.itemsCount', { count: prefixItems.length })} · {formatContextTokens(prefixTokens)}
                </span>
              </button>
              {prefixOpen ? prefixItems.map((item) => (
                <RequestRow
                  key={item.id}
                  item={item}
                  selected={selectedItem?.id === item.id}
                  expanded={expandedId === item.id}
                  isWideLayout={isWideLayout}
                  snapshot={snapshot}
                  onSelect={() => handleRowSelect(item.id)}
                />
              )) : null}
              <div className="flex items-center gap-1.5 border-b border-edge-muted bg-[var(--surface-muted)] px-3 py-1.5 typography-micro font-medium text-muted-foreground">
                <span>{t('contextInspector.request.section.conversation')}</span>
                <span className="ms-auto tabular-nums">
                  {t('contextInspector.request.itemsCount', { count: conversationItems.length })} · {formatContextTokens(conversationTokens)}
                </span>
              </div>
              {renderConversationRows(conversationItems)}
            </>
          ) : (
            visible.map((item) => (
              <RequestRow
                key={item.id}
                item={item}
                selected={selectedItem?.id === item.id}
                expanded={expandedId === item.id}
                isWideLayout={isWideLayout}
                snapshot={snapshot}
                onSelect={() => handleRowSelect(item.id)}
              />
            ))
          )}
        </ScrollableOverlay>
      )}
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {toolbar}
      {isWideLayout ? (
        <div ref={splitRef} className="flex min-h-0 flex-1">
          <div
            className="flex min-h-0 min-w-0 flex-col"
            style={selectedItem !== null ? { width: `${leftPercent}%`, flex: 'none' } : { flex: 1 }}
          >
            {list}
          </div>
          {selectedItem !== null ? (
            <>
              <div
                role="separator"
                tabIndex={0}
                aria-orientation="vertical"
                aria-label={t('contextInspector.request.detail.resizeSplit')}
                aria-valuemin={MIN_LEFT_PERCENT}
                aria-valuemax={MAX_LEFT_PERCENT}
                aria-valuenow={Math.round(leftPercent)}
                {...handleProps}
                className="relative w-1.5 shrink-0 cursor-col-resize touch-none select-none after:absolute after:inset-y-0 after:inset-s-1/2 after:w-px after:-translate-x-1/2 rtl:after:translate-x-1/2 after:bg-[var(--border)] hover:after:bg-primary"
              />
              <div className="min-h-0 min-w-0 flex-1">
                <RequestDetail
                  key={selectedItem.id}
                  item={selectedItem}
                  snapshot={snapshot}
                  onClose={() => setDetailDismissed(true)}
                />
              </div>
            </>
          ) : null}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">{list}</div>
      )}
    </div>
  );
};
