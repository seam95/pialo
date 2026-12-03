import React from 'react';

import { HighlightedCode } from '@/components/code/HighlightedCode';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { CapabilityFilterPills, type CapabilityFilterOption } from '@/components/sections/shared/CapabilityWorkbench';
import { formatContextTokens } from '@/components/chat/work-status/contextUsage';
import { useI18n } from '@/lib/i18n';
import { copyTextToClipboard } from '@/lib/clipboard';
import { cn } from '@/lib/utils';
import { formatMessagePreviewTime } from '../rawMessagePreview';
import type { BrowserEntry } from './contextInspectorModel';

type Filter = 'all' | 'large' | 'tools' | 'reasoning' | 'user';

type Props = {
  entries: readonly BrowserEntry[];
  focusedMessageId: string | null;
  partialTailCount: number | null;
};

const LARGE_MESSAGE_TOKENS = 8_000;

const entryHasTool = (entry: BrowserEntry): boolean => entry.parts.some((part) => part.type === 'tool');
const entryHasReasoning = (entry: BrowserEntry): boolean => entry.parts.some((part) => part.type === 'reasoning');

const matchesFilter = (entry: BrowserEntry, filter: Filter): boolean => {
  if (filter === 'large') return entry.sizeTokens >= LARGE_MESSAGE_TOKENS;
  if (filter === 'tools') return entryHasTool(entry);
  if (filter === 'reasoning') return entryHasReasoning(entry);
  if (filter === 'user') return entry.role === 'user';
  return true;
};

const signedTokens = (value: number | null): string => {
  if (value === null) return '--';
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}${formatContextTokens(Math.abs(value))}`;
};

const entryJson = (entry: BrowserEntry): string => JSON.stringify({ info: entry.info, parts: entry.parts }, null, 2);

const previewText = (entry: BrowserEntry): string => {
  for (const part of entry.parts) {
    if (part.type === 'text' && part.text.trim()) return part.text.slice(0, 600);
    if (part.type === 'tool' && part.state.status === 'completed' && part.state.output) {
      return part.state.output.slice(0, 600);
    }
  }
  return '';
};

export const ContextBrowserTab: React.FC<Props> = ({ entries, focusedMessageId, partialTailCount }) => {
  const { t } = useI18n();
  const [filter, setFilter] = React.useState<Filter>('all');
  const [search, setSearch] = React.useState('');
  const [jsonMode, setJsonMode] = React.useState(false);
  const [expandedId, setExpandedId] = React.useState<string | null>(null);
  const [closedFocusedId, setClosedFocusedId] = React.useState<string | null>(null);
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const scrolledRef = React.useRef<string | null>(null);

  const activeExpandedId = expandedId
    ?? (focusedMessageId !== null && focusedMessageId !== closedFocusedId ? focusedMessageId : null);

  const options = React.useMemo<CapabilityFilterOption<Filter>[]>(() => [
    { value: 'all', label: t('contextInspector.browser.filter.all'), count: entries.length },
    {
      value: 'large',
      label: t('contextInspector.browser.filter.large'),
      count: entries.filter((entry) => matchesFilter(entry, 'large')).length,
    },
    {
      value: 'tools',
      label: t('contextInspector.browser.filter.tools'),
      count: entries.filter((entry) => matchesFilter(entry, 'tools')).length,
    },
    {
      value: 'reasoning',
      label: t('contextInspector.browser.filter.reasoning'),
      count: entries.filter((entry) => matchesFilter(entry, 'reasoning')).length,
    },
    {
      value: 'user',
      label: t('contextInspector.browser.filter.user'),
      count: entries.filter((entry) => matchesFilter(entry, 'user')).length,
    },
  ], [entries, t]);

  const visible = React.useMemo(() => {
    const query = search.trim().toLowerCase();
    return entries.filter((entry) => {
      if (!matchesFilter(entry, filter)) return false;
      if (!query) return true;
      return `${entry.label} ${entry.summary}`.toLowerCase().includes(query);
    });
  }, [entries, filter, search]);

  const copy = async (entry: BrowserEntry): Promise<void> => {
    const result = await copyTextToClipboard(entryJson(entry));
    if (!result.ok) return;
    setCopiedId(entry.id);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <CapabilityFilterPills
          value={filter}
          options={options}
          onChange={setFilter}
          aria-label={t('contextInspector.browser.filter.all')}
        />
        <div className="ms-auto flex items-center gap-1.5">
          <Input
            inputSize="compact"
            value={search}
            placeholder={t('contextInspector.browser.search')}
            aria-label={t('contextInspector.browser.search')}
            onChange={(event) => setSearch(event.target.value)}
            className="w-40"
          />
          <Button
            type="button"
            variant={jsonMode ? 'secondary' : 'ghost'}
            size="sm"
            aria-pressed={jsonMode}
            className="h-7 px-2 typography-micro"
            onClick={() => setJsonMode((value) => !value)}
          >
            {t('contextInspector.browser.json')}
          </Button>
        </div>
      </div>
      {partialTailCount !== null ? (
        <div className="typography-micro text-muted-foreground">
          {t('contextInspector.browser.partialTail', { count: partialTailCount })}
        </div>
      ) : null}
      <div className="tr-tile divide-y divide-[var(--surface-subtle)] rounded-[10px]">
        {visible.length === 0 ? (
          <div className="p-4 typography-micro text-muted-foreground">{t('contextInspector.browser.empty')}</div>
        ) : visible.map((entry) => {
          const expanded = activeExpandedId === entry.id;
          return (
            <div
              key={entry.id}
              data-browser-entry={entry.id}
              ref={(element) => {
                if (!element || focusedMessageId !== entry.id || scrolledRef.current === entry.id) return;
                scrolledRef.current = entry.id;
                element.scrollIntoView({ block: 'nearest' });
              }}
            >
              <button
                type="button"
                aria-expanded={expanded}
                aria-label={`#${entry.index} ${entry.label}`}
                onClick={() => {
                  setCopiedId(null);
                  if (expanded) {
                    setExpandedId(null);
                    if (focusedMessageId === entry.id) setClosedFocusedId(entry.id);
                    return;
                  }
                  setExpandedId(entry.id);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-start typography-micro hover:bg-interactive-hover"
              >
                <span className="w-7 shrink-0 tabular-nums text-muted-foreground">#{entry.index}</span>
                <span className={cn(
                  'shrink-0',
                  entry.role === 'user' ? 'text-foreground' : 'text-muted-foreground',
                )}
                >
                  {entry.label}
                </span>
                <span dir="ltr" className="min-w-0 flex-1 truncate text-foreground">{entry.summary || '--'}</span>
                {entry.hasUsage ? (
                  <span className="shrink-0 tabular-nums text-muted-foreground">{signedTokens(entry.delta)}</span>
                ) : (
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {t('contextInspector.browser.estimated', { tokens: formatContextTokens(entry.estimatedTokens ?? 0) })}
                  </span>
                )}
                <span className="w-20 shrink-0 text-end text-muted-foreground">{formatMessagePreviewTime(entry.timestamp)}</span>
              </button>
              {expanded ? (
                <div className="border-t border-[var(--surface-subtle)] bg-[var(--surface-background)] p-3">
                  {entry.hasUsage && entry.usage ? (
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1 typography-micro text-muted-foreground sm:grid-cols-4">
                      <span>{t('contextInspector.browser.requestInput')} <span className="tabular-nums text-foreground">{formatContextTokens(entry.usage.requestInput)}</span></span>
                      <span>{t('contextInspector.browser.delta')} <span className="tabular-nums text-foreground">{signedTokens(entry.delta)}</span></span>
                      <span>{t('contextInspector.usage.output')} <span className="tabular-nums text-foreground">{formatContextTokens(entry.usage.output)}</span></span>
                      <span>{t('contextInspector.usage.cacheHit')} <span className="tabular-nums text-foreground">{entry.usage.cacheHitPercent === null ? '--' : `${entry.usage.cacheHitPercent.toFixed(0)}%`}</span></span>
                    </div>
                  ) : (
                    <div className="typography-micro text-muted-foreground">{t('contextInspector.browser.noUsage')}</div>
                  )}
                  {previewText(entry) ? (
                    <div dir="auto" className="mt-2 max-h-40 overflow-hidden whitespace-pre-wrap break-words rounded-md bg-[var(--surface-subtle)] p-2 typography-micro text-muted-foreground">
                      {previewText(entry)}
                    </div>
                  ) : null}
                  <div className="mt-2 flex items-center justify-end gap-1">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          aria-label={copiedId === entry.id ? t('contextInspector.action.copied') : t('contextInspector.action.copyJson')}
                          className="rounded p-1 text-muted-foreground hover:text-foreground"
                          onClick={() => void copy(entry)}
                        >
                          <Icon name={copiedId === entry.id ? 'check' : 'file-copy'} className="size-3.5" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent sideOffset={6}>
                        {copiedId === entry.id ? t('contextInspector.action.copied') : t('contextInspector.action.copyJson')}
                      </TooltipContent>
                    </Tooltip>
                  </div>
                  {jsonMode ? <ScrollableOverlay outerClassName="mt-1 max-h-80 bg-[var(--surface-background)]" className="relative" disableHorizontal>
                    <HighlightedCode
                      language="json"
                      code={entryJson(entry)}
                      style={{
                        margin: 0,
                        padding: '0.5rem',
                        background: 'transparent',
                        fontSize: 'var(--text-micro)',
                        lineHeight: '1.35',
                      }}
                      wrap
                    />
                  </ScrollableOverlay> : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
};
