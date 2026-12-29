import React, { useState } from 'react';
import type { GitLogEntry } from '@/lib/api/types';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { dropdownTriggerVariants } from '@/components/ui/dropdown-trigger';
import { MobileOverlayPanel } from '@/components/ui/MobileOverlayPanel';
import { HoverTooltip } from '@/components/ui/row-tooltip';
import { useI18n } from '@/lib/i18n';
import { useTabletLayout } from '@/lib/device';
import { rankByQuery } from '@/lib/search/fuzzySearch';
import { formatDateTime } from '@/lib/timeFormat';
import { cn } from '@/lib/utils';

const CONVENTIONAL_PREFIX_TONES = new Map<string, string>([
  ['feat', 'bg-[var(--status-success-background)] text-[var(--status-success-text)]'],
  ['fix', 'bg-[var(--status-error-background)] text-[var(--status-error-text)]'],
  ['refactor', 'bg-[var(--status-info-background)] text-[var(--status-info-text)]'],
  ['perf', 'bg-[var(--status-warning-background)] text-[var(--status-warning-text)]'],
  ['docs', 'tr-tile-inset text-muted-foreground'],
  ['test', 'tr-tile-inset text-muted-foreground'],
  ['chore', 'tr-tile-inset text-muted-foreground'],
  ['style', 'tr-tile-inset text-muted-foreground'],
  ['build', 'tr-tile-inset text-muted-foreground'],
  ['ci', 'tr-tile-inset text-muted-foreground'],
  ['revert', 'bg-[var(--status-warning-background)] text-[var(--status-warning-text)]'],
]);

const CONVENTIONAL_RE = /^(feat|fix|refactor|perf|docs|test|chore|style|build|ci|revert)(\([^)]+\))?(!?:)\s*/;

const renderInlineCodeChips = (text: string): React.ReactNode => {
  if (!text.includes('`')) return text;
  const parts = text.split(/(`[^`]+`)/g);
  return parts.map((part, index) => {
    if (part.length >= 2 && part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={index} className="tr-tile-inset rounded-sm px-1 font-mono text-foreground">
          {part}
        </code>
      );
    }
    return <React.Fragment key={index}>{part}</React.Fragment>;
  });
};

const CommitMessageSummary: React.FC<{ message: string }> = ({ message }) => {
  const match = CONVENTIONAL_RE.exec(message);
  if (!match) {
    return <>{renderInlineCodeChips(message)}</>;
  }
  const prefix = match[0];
  const type = match[1];
  const rest = message.slice(prefix.length);
  const tone = CONVENTIONAL_PREFIX_TONES.get(type) ?? 'tr-tile-inset text-muted-foreground';
  return (
    <>
      <span className={cn('me-1 inline-block rounded-sm px-1 py-0.5 align-baseline typography-micro font-medium', tone)}>
        {prefix.trimEnd()}
      </span>
      {' '}
      {renderInlineCodeChips(rest)}
    </>
  );
};

interface CommitComparisonSelectorProps {
  commits: readonly GitLogEntry[];
  selectedHash: string | null;
  loading: boolean;
  error: string | null;
  onSelect: (commit: GitLogEntry) => void;
  onRefresh: () => void;
  mobile?: boolean;
}

export function CommitComparisonSelector({ commits, selectedHash, loading, error, onSelect, onRefresh, mobile = false }: CommitComparisonSelectorProps) {
  const { t } = useI18n();
  const tabletLayout = useTabletLayout();
  const useSheet = mobile && !tabletLayout.enabled;
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const changeOpen = (value: boolean) => {
    setOpen(value);
    if (!value) setSearch('');
    else if (!loading) onRefresh();
  };
  const rankedCommits = open
    ? rankByQuery(commits, search, (commit) => [commit.message, commit.author_name, commit.hash])
    : [];
  const trigger = (
    <Button variant="ghost" className={cn(dropdownTriggerVariants({ size: mobile ? 'mobile' : 'default' }), 'min-w-0 max-w-48')}
      data-mobile-comparison-trigger={mobile || undefined}
      onClick={useSheet ? () => changeOpen(true) : undefined}
      aria-haspopup={useSheet ? 'dialog' : undefined}
      aria-expanded={useSheet ? open : undefined}
      aria-label={t('commitComparison.select')}>
      <Icon name="git-commit" className="size-3.5" />
      <span className="truncate">{selectedHash?.slice(0, 8) ?? t('commitComparison.select')}</span>
      <Icon name="arrow-down-s" className="size-3.5" />
    </Button>
  );
  const picker = (
    <Command shouldFilter={false} onKeyDown={(event) => { if (event.key !== 'Escape') event.stopPropagation(); }}>
      <CommandInput value={search} onValueChange={setSearch} placeholder={t('commitComparison.search')} aria-label={t('commitComparison.search')} />
      {loading ? (
        <div className="flex items-center justify-center gap-2 p-4 typography-meta text-muted-foreground">
          <Icon name="loader-4" className="size-4 animate-spin" />{t('diffView.state.loadingChanges')}
        </div>
      ) : error ? (
        <div className="flex flex-col items-center gap-2 p-4 typography-meta text-muted-foreground">
          <span>{t('commitComparison.loadError')}</span>
          <span className="max-w-full break-words">{error}</span>
          <Button variant="outline" size={mobile ? 'lg' : 'sm'} onClick={onRefresh}>{t('diffView.actions.retry')}</Button>
        </div>
      ) : (
        <CommandList className={mobile ? 'max-h-[min(45dvh,24rem)]' : undefined}>
          <CommandEmpty>{t('commitComparison.noCommits')}</CommandEmpty>
          <CommandGroup>
            {rankedCommits.map((commit, index) => {
              const isSelected = commit.hash === selectedHash;
              const isFirst = index === 0;
              const isLast = index === rankedCommits.length - 1;
              return (
                <CommandItem
                  key={commit.hash}
                  value={commit.hash}
                  className={cn('relative items-stretch gap-2.5 ps-2', mobile && 'min-h-11')}
                  onSelect={() => { onSelect(commit); changeOpen(false); }}
                >
                  <span aria-hidden className="relative flex w-3 shrink-0 justify-center">
                    {!isFirst ? <span className="absolute inset-s-1/2 -top-2 bottom-1/2 w-px -translate-x-1/2 rtl:translate-x-1/2 bg-edge-strong" /> : null}
                    {!isLast ? <span className="absolute inset-s-1/2 top-3 -bottom-2 w-px -translate-x-1/2 rtl:translate-x-1/2 bg-edge-strong" /> : null}
                    <span className={cn(
                      'relative z-10 mt-2 size-2 shrink-0 rounded-full',
                      isSelected ? 'bg-[var(--primary-base)]' : 'border border-edge-strong bg-background',
                    )} />
                  </span>
                  <div className="min-w-0 flex-1 py-0.5">
                    <div dir="auto" className="tr-ui-start-align truncate typography-ui-label font-semibold" title={commit.message}>
                      <CommitMessageSummary message={commit.message} />
                    </div>
                    <div className="flex min-w-0 gap-1 typography-meta text-muted-foreground">
                      <span className="min-w-0 truncate">
                        {commit.author_name} · {Number.isNaN(new Date(commit.date).getTime()) ? commit.date : formatDateTime(new Date(commit.date), {
                          year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
                        })}
                      </span>
                      <span className="shrink-0 font-mono">· {commit.hash.slice(0, 8)}</span>
                    </div>
                  </div>
                  {isSelected && <Icon name="check" className="size-3.5 shrink-0 self-center" />}
                </CommandItem>
              );
            })}
          </CommandGroup>
        </CommandList>
      )}
    </Command>
  );
  if (useSheet) {
    return <>
      {trigger}
      <MobileOverlayPanel open={open} title={t('commitComparison.select')} onClose={() => changeOpen(false)}>
        {picker}
      </MobileOverlayPanel>
    </>;
  }
  return (
    <DropdownMenu open={open} onOpenChange={changeOpen}>
      <HoverTooltip label={selectedHash ? t('contextTooltips.diff.commitShown', { hash: selectedHash }) : t('commitComparison.select')} side="bottom">
        <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      </HoverTooltip>
      <DropdownMenuContent align="start" className="w-[32rem] max-w-[calc(100vw-2rem)] p-0">
        {picker}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
