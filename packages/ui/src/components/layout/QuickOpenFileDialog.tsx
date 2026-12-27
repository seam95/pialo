import React from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { FileTypeIcon } from '@/components/icons/FileTypeIcon';
import { getDropdownNavigationKey } from '@/components/ui/dropdown-navigation';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useFileSearchStore } from '@/stores/useFileSearchStore';
import { normalizeContextPanelDirectoryKey, useUIStore } from '@/stores/useUIStore';

const EMPTY_RECENT_FILES: readonly string[] = [];

export const QuickOpenFileDialog: React.FC<{ directory: string }> = ({ directory }) => {
  const { t } = useI18n();
  const itemRefs = React.useRef<Map<number, HTMLButtonElement>>(new Map());
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [results, setResults] = React.useState<Array<{ name: string; path: string; relativePath?: string }>>([]);
  const [activeIndex, setActiveIndex] = React.useState(0);
  const searchFiles = useFileSearchStore((state) => state.searchFiles);
  const openContextFile = useUIStore((state) => state.openContextFile);
  const directoryKey = React.useMemo(() => (directory ? normalizeContextPanelDirectoryKey(directory) : ''), [directory]);
  const recentFiles = useUIStore((state) => (directoryKey ? (state.recentFilesByDirectory[directoryKey] ?? EMPTY_RECENT_FILES) : EMPTY_RECENT_FILES));

  React.useEffect(() => {
    const onOpen = () => {
      if (!directory) return;
      setQuery('');
      setActiveIndex(0);
      setOpen(true);
    };
    window.addEventListener('pialo:quick-open-file', onOpen);
    return () => window.removeEventListener('pialo:quick-open-file', onOpen);
  }, [directory]);

  React.useEffect(() => {
    if (!open || !directory) return undefined;
    const trimmed = query.trim();
    if (!trimmed) {
      setResults(recentFiles.map((path) => ({
        name: path.split(/[\\/]/).filter(Boolean).at(-1) ?? path,
        path,
        relativePath: path.startsWith(`${directory}/`) ? path.slice(directory.length + 1) : path,
      })));
      setActiveIndex(0);
      return undefined;
    }
    let cancelled = false;
    void searchFiles(directory, trimmed, 30, { type: 'file', respectGitignore: true })
      .then((hits) => {
        if (cancelled) return;
        setResults(hits.map((hit) => ({ name: hit.name, path: hit.path, relativePath: hit.relativePath })));
        setActiveIndex(0);
      })
      .catch(() => { if (!cancelled) setResults([]); });
    return () => { cancelled = true; };
  }, [directory, open, query, recentFiles, searchFiles]);

  const selectFile = (path: string) => {
    openContextFile(directory, path);
    setOpen(false);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const nav = getDropdownNavigationKey(event.nativeEvent) ?? (event.key === 'ArrowDown' || event.key === 'ArrowUp' ? event.key : null);
    if (nav && results.length > 0) {
      event.preventDefault();
      setActiveIndex((prev) => {
        const next = nav === 'ArrowDown' ? (prev + 1) % results.length : (prev - 1 + results.length) % results.length;
        itemRefs.current.get(next)?.scrollIntoView?.({ block: 'nearest' });
        return next;
      });
      return;
    }
    if (event.key === 'Enter' && results[activeIndex]) {
      event.preventDefault();
      selectFile(results[activeIndex].path);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-lg" data-quick-open-dialog="true">
        <DialogHeader>
          <DialogTitle>{t('quickOpen.title')}</DialogTitle>
        </DialogHeader>
        <Input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={t('quickOpen.placeholder')}
        />
        <ScrollableOverlay outerClassName="max-h-72 pt-1" className="space-y-0.5" disableHorizontal>
          {results.length === 0 ? (
            <p className="px-2 py-6 text-center typography-meta text-muted-foreground">{t('quickOpen.empty')}</p>
          ) : results.map((item, index) => (
            <button
              key={item.path}
              ref={(node) => {
                if (node) itemRefs.current.set(index, node);
                else itemRefs.current.delete(index);
              }}
              type="button"
              onClick={() => selectFile(item.path)}
              onMouseEnter={() => setActiveIndex(index)}
              className={cn(
                'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start typography-meta',
                index === activeIndex ? 'bg-interactive-selection text-interactive-selection-foreground' : 'hover:bg-interactive-hover/60',
              )}
            >
              <FileTypeIcon filePath={item.path} className="size-4 shrink-0" />
              <span dir="ltr" className="truncate font-medium text-foreground">{item.name}</span>
              <span dir="ltr" className="min-w-0 flex-1 truncate text-end text-muted-foreground">{item.relativePath ?? item.path}</span>
            </button>
          ))}
        </ScrollableOverlay>
      </DialogContent>
    </Dialog>
  );
};
