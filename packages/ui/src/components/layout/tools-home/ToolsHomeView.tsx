import React from 'react';
import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { FileTypeIcon } from '@/components/icons/FileTypeIcon';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { getDropdownNavigationKey } from '@/components/ui/dropdown-navigation';
import { Input } from '@/components/ui/input';
import { usePiSubagents } from '@/hooks/usePiSubagents';
import { useI18n } from '@/lib/i18n';
import { formatShortcutForDisplay, getEffectiveShortcutCombo } from '@/lib/shortcuts';
import { visibleToolsHomeSurfaces } from '@/lib/surfaces/registry';
import { cn } from '@/lib/utils';
import { useFileSearchStore } from '@/stores/useFileSearchStore';
import { useGitStore } from '@/stores/useGitStore';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useUIStore } from '@/stores/useUIStore';
import { useBackgroundImagesStore } from '@/sync/background-images';
import { sessionTreeBackgroundTasks, useBackgroundShellsStore } from '@/sync/background-shells';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { getSyncChildStores } from '@/sync/sync-refs';
import { buildToolsHomeSections, type ToolsHomeItem, type ToolsHomeTaskEntry, type ToolsHomeToolEntry } from './toolsHomeModel';
import type { ContextPanelTab } from '@/stores/ui/types';

type ToolsHomeViewProps = {
  directoryKey: string;
  effectiveDirectory: string;
  visible: boolean;
  openTabs: readonly ContextPanelTab[];
  tabLabels: ReadonlyMap<string, string>;
};

const readDiffBadge = (directoryKey: string): string | undefined => {
  const status = useGitStore.getState().directories.get(directoryKey)?.status;
  const stats = status?.diffStats;
  if (!stats) return undefined;
  let added = 0;
  let removed = 0;
  for (const entry of [...Object.values(stats.staged ?? {}), ...Object.values(stats.working ?? {})]) {
    added += entry?.insertions ?? 0;
    removed += entry?.deletions ?? 0;
  }
  return added > 0 || removed > 0 ? `+${added} -${removed}` : undefined;
};

const EMPTY_RECENT_FILES: readonly string[] = [];

export const ToolsHomeView: React.FC<ToolsHomeViewProps> = ({
  directoryKey,
  effectiveDirectory,
  visible,
  openTabs,
  tabLabels,
}) => {
  const { t } = useI18n();
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = React.useState('');
  const [activeIndex, setActiveIndex] = React.useState(0);
  const [fileHits, setFileHits] = React.useState<string[]>([]);
  const [viewportTall, setViewportTall] = React.useState(() => (globalThis.innerHeight ? globalThis.innerHeight > 650 : true));

  const currentSessionId = useSessionUIStore((state) => state.currentSessionId);
  const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
  const toolsHomeSections = useUIStore((state) => state.toolsHomeSections);
  const toolsHomeCollapsedGroups = useUIStore((state) => state.toolsHomeCollapsedGroups);
  const recentFiles = useUIStore((state) => (directoryKey ? (state.recentFilesByDirectory[directoryKey] ?? EMPTY_RECENT_FILES) : EMPTY_RECENT_FILES));
  const setToolsHomeSectionEnabled = useUIStore((state) => state.setToolsHomeSectionEnabled);
  const toggleToolsHomeGroupCollapsed = useUIStore((state) => state.toggleToolsHomeGroupCollapsed);
  const openContextSurface = useUIStore((state) => state.openContextSurface);
  const openContextFile = useUIStore((state) => state.openContextFile);
  const openContextPanelTab = useUIStore((state) => state.openContextPanelTab);
  const setActiveContextPanelTab = useUIStore((state) => state.setActiveContextPanelTab);
  const toggleBottomTerminal = useUIStore((state) => state.toggleBottomTerminal);
  const openSettingsAt = useUIStore((state) => state.openSettingsAt);
  const searchFiles = useFileSearchStore((state) => state.searchFiles);

  const runningById = useBackgroundShellsStore((state) => state.byId);
  const endedById = useBackgroundShellsStore((state) => state.ended);
  const imagesById = useBackgroundImagesStore((state) => state.byId);
  const entityById = useGlobalSessionsStore((state) => state.entityById);
  const piSubagents = usePiSubagents(currentSessionId);
  const hasChildSessions = React.useMemo(
    () => Boolean(currentSessionId && [...entityById.values()].some((session) => session.parentID === currentSessionId)),
    [currentSessionId, entityById],
  );

  const hasMessages = React.useSyncExternalStore(
    React.useCallback((onStoreChange: () => void) => {
      if (!effectiveDirectory) return () => undefined;
      try {
        const store = getSyncChildStores().getChild(effectiveDirectory);
        return store ? store.subscribe(onStoreChange) : () => undefined;
      } catch {
        return () => undefined;
      }
    }, [effectiveDirectory]),
    React.useCallback(() => {
      if (!currentSessionId || !effectiveDirectory) return false;
      try {
        return (getSyncChildStores().getChild(effectiveDirectory)?.getState().message[currentSessionId]?.length ?? 0) > 0;
      } catch {
        return false;
      }
    }, [currentSessionId, effectiveDirectory]),
    () => false,
  );

  const tasks = React.useMemo<ToolsHomeTaskEntry[]>(() => {
    if (!currentSessionId) return [];
    return sessionTreeBackgroundTasks(currentSessionId, {
      shellsById: runningById,
      endedShells: endedById,
      imagesById,
      entityById,
    })
      .slice(0, 12)
      .map((entry) => ({
        id: entry.id,
        command: entry.command,
        status: entry.status,
        ownerSessionId: entry.ownerSessionId,
        kind: entry.kind,
      }));
  }, [currentSessionId, endedById, entityById, imagesById, runningById]);

  const tools = React.useMemo<ToolsHomeToolEntry[]>(() => {
    const surfaces = visibleToolsHomeSurfaces(openTabs, {
      chat: hasMessages,
      subagents: piSubagents.subagents.length > 0 || hasChildSessions,
    });
    const diffBadge = directoryKey ? readDiffBadge(directoryKey) : undefined;
    return surfaces.map((surface) => {
      const badge = surface.id === 'diff'
        ? diffBadge
        : surface.id === 'chat'
          ? '/btw'
          : surface.shortcutActionId
            ? formatShortcutForDisplay(getEffectiveShortcutCombo(surface.shortcutActionId, shortcutOverrides), '') || undefined
            : undefined;
      return {
        id: surface.id,
        label: t(surface.labelKey),
        description: t(surface.descriptionKey),
        keywords: surface.keywords,
        icon: surface.icon,
        badge,
        target: surface.target,
        mode: surface.mode,
      };
    });
  }, [directoryKey, hasChildSessions, hasMessages, openTabs, piSubagents.subagents.length, shortcutOverrides, t]);

  React.useEffect(() => {
    if (!visible) return;
    setQuery('');
    setActiveIndex(0);
    window.requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  }, [visible]);

  React.useEffect(() => {
    const onResize = () => setViewportTall(window.innerHeight > 650);
    const onFocus = () => { inputRef.current?.focus({ preventScroll: true }); };
    const onEscape = (event: Event) => {
      if (query.length > 0) {
        event.preventDefault();
        setQuery('');
        setActiveIndex(0);
      }
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('pialo:tools-home-focus', onFocus);
    window.addEventListener('pialo:tools-home-escape', onEscape);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pialo:tools-home-focus', onFocus);
      window.removeEventListener('pialo:tools-home-escape', onEscape);
    };
  }, [query]);

  React.useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed || !effectiveDirectory) {
      setFileHits([]);
      return undefined;
    }
    let cancelled = false;
    void searchFiles(effectiveDirectory, trimmed, 20, { type: 'file', respectGitignore: true })
      .then((hits) => { if (!cancelled) setFileHits(hits.map((hit) => hit.path)); })
      .catch(() => { if (!cancelled) setFileHits([]); });
    return () => { cancelled = true; };
  }, [effectiveDirectory, query, searchFiles]);

  const sections = React.useMemo(() => buildToolsHomeSections({
    query,
    openTabs: openTabs.map((tab) => ({ id: tab.id, mode: tab.mode, label: tabLabels.get(tab.id) ?? tab.label ?? tab.mode, targetPath: tab.targetPath })),
    tools,
    files: fileHits,
    recentFiles,
    tasks,
    showTasks: toolsHomeSections.tasks,
    showRecent: toolsHomeSections.recent,
    collapsedGroups: toolsHomeCollapsedGroups,
  }), [fileHits, openTabs, query, recentFiles, tabLabels, tasks, tools, toolsHomeCollapsedGroups, toolsHomeSections.recent, toolsHomeSections.tasks]);

  React.useEffect(() => {
    setActiveIndex(0);
  }, [query, sections.flatItems.length]);

  const activateItem = (item: ToolsHomeItem) => {
    if (!directoryKey) return;
    if (item.kind === 'openTab') {
      setActiveContextPanelTab(directoryKey, item.id);
      return;
    }
    if (item.kind === 'file') {
      openContextFile(directoryKey, item.path);
      return;
    }
    if (item.kind === 'task') {
      openContextPanelTab(directoryKey, {
        mode: 'tasks',
        dedupeKey: `task:${item.task.id}`,
        label: item.task.command,
        ownerSessionId: currentSessionId,
      });
      return;
    }
    if (item.tool.target === 'bottom-terminal') {
      toggleBottomTerminal(directoryKey, { open: true });
      return;
    }
    if (item.tool.target === 'settings-plugins') {
      openSettingsAt('plugins');
      return;
    }
    // SAFETY: tool entries come from visibleToolsHomeSurfaces where non-bottom/non-settings targets are valid ContextPanelModes.
    openContextSurface(directoryKey, item.tool.mode as never);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const nav = getDropdownNavigationKey(event.nativeEvent) ?? (event.key === 'ArrowDown' || event.key === 'ArrowUp' ? event.key : null);
    if (nav && sections.flatItems.length > 0) {
      event.preventDefault();
      setActiveIndex((prev) => (nav === 'ArrowDown' ? (prev + 1) % sections.flatItems.length : (prev - 1 + sections.flatItems.length) % sections.flatItems.length));
      return;
    }
    if (event.key === 'Enter' && sections.flatItems[activeIndex]) {
      event.preventDefault();
      activateItem(sections.flatItems[activeIndex]);
    }
  };

  const groupLabel = (id: 'openTabs' | 'tools' | 'files' | 'tasks' | 'recent') => t(`toolsHome.group.${id}`);
  let flatCursor = 0;

  return (
    <div className="flex h-full min-h-0 flex-col bg-background" data-tools-home="true">
      <div className="flex h-10 shrink-0 items-center gap-1.5 border-b border-edge-muted px-2.5">
        <Icon name="search" className="size-3.5 shrink-0 text-muted-foreground" />
        <Input
          ref={inputRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={t('toolsHome.searchPlaceholder')}
          className="h-7 flex-1 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
        />
        {query ? (
          <Button type="button" variant="ghost" size="xs" onClick={() => setQuery('')}>
            {t('toolsHome.clearSearch')}
          </Button>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="icon" className="size-7 shrink-0" aria-label={t('diffView.actions.moreActions')}>
              <Icon name="more" className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-48">
            <DropdownMenuItem onSelect={() => setToolsHomeSectionEnabled('tasks', !toolsHomeSections.tasks)}>
              <Icon name="check" className={cn('me-2 size-3.5 shrink-0', !toolsHomeSections.tasks && 'invisible')} />
              <span>{t('toolsHome.sections.showTasks')}</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setToolsHomeSectionEnabled('recent', !toolsHomeSections.recent)}>
              <Icon name="check" className={cn('me-2 size-3.5 shrink-0', !toolsHomeSections.recent && 'invisible')} />
              <span>{t('toolsHome.sections.showRecent')}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {sections.mode === 'search' && sections.flatItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
            <span className="typography-meta text-muted-foreground">{t('toolsHome.noMatches')}</span>
            <Button type="button" variant="outline" size="xs" onClick={() => setQuery('')}>
              {t('toolsHome.clearSearch')}
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            {sections.groups.map((group) => {
              const collapsible = sections.mode === 'empty' && (group.id === 'tasks' || group.id === 'recent');
              const groupKey = group.id === 'tasks' ? 'tasks' : 'recent';
              const collapsed = collapsible && Boolean(toolsHomeCollapsedGroups[groupKey]);
              return (
                <section key={group.id} data-tools-home-group={group.id}>
                  <button
                    type="button"
                    disabled={!collapsible}
                    onClick={() => { if (collapsible) toggleToolsHomeGroupCollapsed(groupKey); }}
                    className={cn(
                      'mb-1 flex w-full items-center gap-1 px-2 py-0.5 text-start typography-micro font-medium text-muted-foreground',
                      collapsible && 'hover:text-foreground',
                    )}
                  >
                    {collapsible ? (
                      <Icon name={collapsed ? 'arrow-right-s' : 'arrow-down-s'} className="size-3 shrink-0" />
                    ) : null}
                    <span>{groupLabel(group.id)}</span>
                  </button>
                  <div className="space-y-0.5">
                    {group.items.map((item) => {
                      const idx = flatCursor++;
                      const selected = idx === activeIndex;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => activateItem(item)}
                          className={cn(
                            'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start typography-meta transition-colors',
                            selected ? 'bg-interactive-selection text-interactive-selection-foreground' : 'hover:bg-interactive-hover/60',
                          )}
                        >
                          {item.kind === 'file' ? (
                            <FileTypeIcon filePath={item.path} className="size-4 shrink-0" />
                          ) : item.kind === 'tool' ? (
                            <Icon name={item.tool.icon as IconName} className="size-4 shrink-0 text-muted-foreground" />
                          ) : item.kind === 'task' ? (
                            <Icon name="terminal-box" className="size-4 shrink-0 text-muted-foreground" />
                          ) : (
                            <Icon name="file-text" className="size-4 shrink-0 text-muted-foreground" />
                          )}
                          <span className="min-w-0 flex-1 truncate text-foreground">
                            {item.kind === 'tool' ? item.tool.label : item.kind === 'task' ? item.task.command : item.label}
                          </span>
                          {item.kind === 'tool' && item.tool.badge ? (
                            <span className="shrink-0 typography-micro text-muted-foreground">{item.tool.badge}</span>
                          ) : item.kind === 'task' ? (
                            <span className="shrink-0 typography-micro text-muted-foreground">{t(`tasksView.${item.task.status}`)}</span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>

      {viewportTall ? (
        <div className="shrink-0 border-t border-edge-muted px-3 py-1.5 typography-micro text-muted-foreground" data-tools-home-hints="true">
          {t('toolsHome.hints')}
        </div>
      ) : null}
    </div>
  );
};
