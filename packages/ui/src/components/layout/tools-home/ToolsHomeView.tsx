import React from 'react';
import type { WirePackageEntry } from '@pialo/contracts';
import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { FileTypeIcon } from '@/components/icons/FileTypeIcon';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { getDropdownNavigationKey } from '@/components/ui/dropdown-navigation';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { useWaitingBlink } from '@/hooks/useDurationTicker';
import { sumGitDiffStats } from '@/lib/gitDiffStats';
import { useEnsureGitRepoStatus } from '@/hooks/useEnsureGitRepoStatus';
import { usePiSubagents } from '@/hooks/usePiSubagents';
import { useI18n } from '@/lib/i18n';
import { piClient } from '@/lib/pi/client';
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
import { useSessionMessagesSelector } from '@/sync/sync-context';
import { RuntimeAPIContext } from '@/contexts/runtimeAPIContext';
import { buildToolsHomeSections, type ToolsHomeItem, type ToolsHomeTaskEntry, type ToolsHomeToolEntry } from './toolsHomeModel';
import type { ContextPanelTab } from '@/stores/ui/types';

type ToolsHomeViewProps = {
  directoryKey: string;
  effectiveDirectory: string;
  visible: boolean;
  openTabs: readonly ContextPanelTab[];
  tabLabels: ReadonlyMap<string, string>;
};

const EMPTY_RECENT_FILES: readonly string[] = [];

const RunningTaskDot: React.FC<{ active: boolean }> = ({ active }) => {
  const blink = useWaitingBlink(active);
  return <span className={cn('size-1.5 shrink-0 rounded-full bg-[var(--status-info)]', blink)} aria-hidden="true" />;
};

export const ToolsHomeView: React.FC<ToolsHomeViewProps> = ({
  directoryKey,
  effectiveDirectory,
  visible,
  openTabs,
  tabLabels,
}) => {
  const { t } = useI18n();
  const runtimeAPIs = React.useContext(RuntimeAPIContext);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const itemRefs = React.useRef<Map<number, HTMLButtonElement>>(new Map());
  const pluginsRequestRef = React.useRef(0);
  const [query, setQuery] = React.useState('');
  const [activeIndex, setActiveIndex] = React.useState(-1);
  const [fileHits, setFileHits] = React.useState<string[]>([]);
  const [pluginsOpen, setPluginsOpen] = React.useState(false);
  const [pluginsState, setPluginsState] = React.useState<{
    loading: boolean;
    error: boolean;
    packages: WirePackageEntry[];
  }>({ loading: false, error: false, packages: [] });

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

  const isGitRepoRaw = useGitStore(React.useCallback(
    (state) => (directoryKey ? state.directories.get(directoryKey)?.isGitRepo ?? null : null),
    [directoryKey],
  ));
  const diffStats = useGitStore(React.useCallback(
    (state) => (directoryKey ? state.directories.get(directoryKey)?.status?.diffStats ?? null : null),
    [directoryKey],
  ));
  useEnsureGitRepoStatus(visible, directoryKey || null, isGitRepoRaw, runtimeAPIs?.git);

  const diffBadge = React.useMemo(() => {
    if (!diffStats) return undefined;
    const { additions, deletions } = sumGitDiffStats(diffStats);
    return additions > 0 || deletions > 0 ? `+${additions} -${deletions}` : undefined;
  }, [diffStats]);

  const runningById = useBackgroundShellsStore((state) => state.byId);
  const endedById = useBackgroundShellsStore((state) => state.ended);
  const imagesById = useBackgroundImagesStore((state) => state.byId);
  const entityById = useGlobalSessionsStore((state) => state.entityById);
  const piSubagents = usePiSubagents(currentSessionId);
  const hasChildSessions = React.useMemo(
    () => Boolean(currentSessionId && [...entityById.values()].some((session) => session.parentID === currentSessionId)),
    [currentSessionId, entityById],
  );

  const hasMessages = useSessionMessagesSelector(
    currentSessionId ?? '',
    effectiveDirectory || undefined,
    (messages) => messages.length > 0,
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
  }, [diffBadge, hasChildSessions, hasMessages, openTabs, piSubagents.subagents.length, shortcutOverrides, t]);

  const openPluginsView = () => {
    const requestId = ++pluginsRequestRef.current;
    setPluginsOpen(true);
    setPluginsState({ loading: true, error: false, packages: [] });
    void piClient.listPackages(effectiveDirectory || null)
      .then((catalog) => {
        if (pluginsRequestRef.current === requestId) {
          setPluginsState({ loading: false, error: false, packages: catalog.packages });
        }
      })
      .catch(() => {
        if (pluginsRequestRef.current === requestId) {
          setPluginsState({ loading: false, error: true, packages: [] });
        }
      });
  };

  React.useEffect(() => {
    if (!visible) return;
    pluginsRequestRef.current += 1;
    setQuery('');
    setActiveIndex(-1);
    setPluginsOpen(false);
    window.requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  }, [visible]);

  React.useEffect(() => {
    const onFocus = () => { inputRef.current?.focus({ preventScroll: true }); };
    const onEscape = (event: Event) => {
      if (pluginsOpen) {
        event.preventDefault();
        setPluginsOpen(false);
        return;
      }
      if (query.length > 0) {
        event.preventDefault();
        setQuery('');
        setActiveIndex(-1);
      }
    };
    window.addEventListener('pialo:tools-home-focus', onFocus);
    window.addEventListener('pialo:tools-home-escape', onEscape);
    return () => {
      window.removeEventListener('pialo:tools-home-focus', onFocus);
      window.removeEventListener('pialo:tools-home-escape', onEscape);
    };
  }, [pluginsOpen, query]);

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

  const effectiveActiveIndex = activeIndex < 0 || sections.flatItems.length === 0
    ? -1
    : Math.min(activeIndex, sections.flatItems.length - 1);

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
      openPluginsView();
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
      const next = nav === 'ArrowDown'
        ? (effectiveActiveIndex + 1) % sections.flatItems.length
        : effectiveActiveIndex <= 0
          ? sections.flatItems.length - 1
          : effectiveActiveIndex - 1;
      setActiveIndex(next);
      itemRefs.current.get(next)?.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    if (event.key === 'Enter' && effectiveActiveIndex >= 0 && sections.flatItems[effectiveActiveIndex]) {
      event.preventDefault();
      activateItem(sections.flatItems[effectiveActiveIndex]);
    }
  };

  if (pluginsOpen) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-background" data-tools-home-plugins="true">
        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-edge-muted px-2">
          <Button type="button" variant="ghost" size="sm" className="h-7 w-7 shrink-0 p-0" aria-label={t('toolsHome.title')} onClick={() => setPluginsOpen(false)}>
            <Icon name="arrow-left" className="size-3.5" />
          </Button>
          <span className="min-w-0 flex-1 truncate typography-ui-label font-medium text-foreground">{t('toolsHome.tool.plugins')}</span>
          <Button type="button" variant="outline" size="xs" onClick={() => openSettingsAt('plugins')}>
            {t('toolsHome.plugins.manage')}
          </Button>
        </div>
        <ScrollableOverlay outerClassName="min-h-0 flex-1" className="px-4 py-5 @[28rem]/tools-content:px-6" disableHorizontal>
          {pluginsState.loading ? (
            <div className="mx-auto w-full max-w-[456px] px-2 py-6 text-center typography-meta text-muted-foreground">{t('common.loading')}</div>
          ) : pluginsState.error ? (
            <div className="mx-auto w-full max-w-[456px] px-2 py-6 text-center typography-meta text-[var(--status-error-text)]">{t('toolsHome.plugins.loadFailed')}</div>
          ) : pluginsState.packages.length === 0 ? (
            <div className="mx-auto w-full max-w-[456px] px-2 py-6 text-center typography-meta text-muted-foreground">{t('toolsHome.plugins.empty')}</div>
          ) : (
            <div className="mx-auto w-full max-w-[456px] space-y-1.5">
              {pluginsState.packages.map((pkg) => (
                <div key={`${pkg.scope}:${pkg.source}`} className="flex items-center justify-between gap-2 rounded-lg border border-border/50 bg-[var(--surface-elevated)] px-3 py-2.5 typography-meta">
                  <span dir="ltr" className="min-w-0 flex-1 truncate font-mono text-foreground">{pkg.source}</span>
                  <span className="shrink-0 typography-micro text-muted-foreground">{t(pkg.enabled ? 'toolsHome.plugins.enabled' : 'toolsHome.plugins.disabled')}</span>
                </div>
              ))}
            </div>
          )}
        </ScrollableOverlay>
      </div>
    );
  }

  const groupLabel = (id: 'openTabs' | 'tools' | 'files' | 'tasks' | 'recent') => t(`toolsHome.group.${id}`);
  let flatCursor = 0;

  const clearSearch = () => {
    setQuery('');
    setActiveIndex(-1);
    inputRef.current?.focus({ preventScroll: true });
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-background" data-tools-home="true">
      <ScrollableOverlay outerClassName="min-h-0 flex-1" className="px-4 py-5 @[28rem]/tools-content:px-6 @[28rem]/tools-content:pt-9 @[28rem]/tools-content:pb-8" disableHorizontal>
        <div className="mx-auto flex w-full max-w-[456px] flex-col">
          <div className="flex items-center gap-1.5">
            <div
              onMouseDown={(event) => {
                if (event.target instanceof Element && event.target.closest('button, input')) return;
                event.preventDefault();
                inputRef.current?.focus({ preventScroll: true });
              }}
              className="tr-surface-elevated tr-raised tr-field flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-full bg-[var(--surface-elevated)] px-3.5"
            >
              <Icon name="search" className="size-4 shrink-0 text-muted-foreground" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(event) => {
                  const nextQuery = event.target.value;
                  setQuery(nextQuery);
                  setActiveIndex(nextQuery.trim().length > 0 ? 0 : -1);
                }}
                onKeyDown={handleKeyDown}
                placeholder={t('toolsHome.searchPlaceholder')}
                aria-label={t('toolsHome.searchPlaceholder')}
                spellCheck={false}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                className="w-full min-w-0 border-0 bg-transparent p-0 typography-ui-label text-foreground outline-none placeholder:text-muted-foreground"
              />
              {query ? (
                <button
                  type="button"
                  onClick={clearSearch}
                  aria-label={t('toolsHome.clearSearch')}
                  className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground"
                >
                  <Icon name="close" className="size-3.5" />
                </button>
              ) : null}
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="shrink-0 rounded-full text-muted-foreground hover:text-foreground"
                  aria-label={t('diffView.actions.moreActions')}
                >
                  <Icon name="more-2" className="size-4" />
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

          {sections.mode === 'search' && sections.flatItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2.5 py-12 @[28rem]/tools-content:pe-[38px] text-center">
              <span className="typography-meta text-muted-foreground">{t('toolsHome.noMatches')}</span>
              <Button type="button" variant="outline" size="xs" onClick={clearSearch}>
                {t('toolsHome.clearSearch')}
              </Button>
            </div>
          ) : (
            <div className={cn('flex flex-col @[28rem]/tools-content:pe-[38px]', sections.mode === 'empty' ? 'mt-3' : 'mt-3.5')}>
              {sections.groups.map((group, groupIndex) => {
                const showHeader = !(sections.mode === 'empty' && group.id === 'tools');
                const collapsible = sections.mode === 'empty' && (group.id === 'tasks' || group.id === 'recent');
                const groupKey = group.id === 'tasks' ? 'tasks' : 'recent';
                const collapsed = collapsible && Boolean(toolsHomeCollapsedGroups[groupKey]);
                return (
                  <section
                    key={group.id}
                    data-tools-home-group={group.id}
                    className={cn(groupIndex > 0 && 'mt-6')}
                  >
                    {showHeader ? (
                      <button
                        type="button"
                        disabled={!collapsible}
                        aria-expanded={collapsible ? !collapsed : undefined}
                        onClick={() => { if (collapsible) toggleToolsHomeGroupCollapsed(groupKey); }}
                        className={cn(
                          'group/section mb-1 flex w-fit max-w-full items-center gap-1.5 rounded-md px-3.5 py-1 text-start typography-meta font-medium text-muted-foreground transition-colors',
                          collapsible && 'hover:text-foreground',
                        )}
                      >
                        <span>{groupLabel(group.id)}</span>
                        <span
                          data-tools-home-count={group.id}
                          className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-interactive-hover px-1.5 typography-micro tabular-nums text-muted-foreground"
                        >
                          {group.count}
                        </span>
                        {collapsible ? (
                          <Icon
                            name="arrow-down-s"
                            className={cn(
                              'size-3 shrink-0 transition-opacity',
                              collapsed
                                ? 'opacity-100 -rotate-90 rtl:rotate-90'
                                : 'opacity-0 group-hover/section:opacity-100 group-focus-visible/section:opacity-100 [@media(hover:none)]:opacity-100',
                            )}
                          />
                        ) : null}
                      </button>
                    ) : null}
                    <div className="space-y-0.5">
                      {group.items.map((item) => {
                        const idx = flatCursor++;
                        const selected = idx === effectiveActiveIndex;
                        return (
                          <button
                            key={item.key}
                            ref={(node) => {
                              if (node) itemRefs.current.set(idx, node);
                              else itemRefs.current.delete(idx);
                            }}
                            type="button"
                            onMouseEnter={() => setActiveIndex(idx)}
                            onClick={() => activateItem(item)}
                            className={cn(
                              'flex min-h-9 w-full items-center gap-2.5 rounded-lg px-3.5 py-1.5 text-start typography-ui-label transition-colors',
                              selected ? 'bg-interactive-selection text-interactive-selection-foreground' : 'hover:bg-interactive-hover',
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
                            <span
                              dir={item.kind === 'task' || item.kind === 'file' ? 'ltr' : 'auto'}
                              className="min-w-0 flex-1 truncate text-foreground"
                            >
                              {item.kind === 'tool' ? item.tool.label : item.kind === 'task' ? item.task.command : item.label}
                            </span>
                            {item.kind === 'tool' && item.tool.target === 'settings-plugins' ? (
                              <Icon name="arrow-right-s" className="size-3.5 shrink-0 text-muted-foreground" />
                            ) : item.kind === 'tool' && item.tool.badge ? (
                              <span dir="ltr" className="shrink-0 typography-micro text-muted-foreground">{item.tool.badge}</span>
                            ) : item.kind === 'task' ? (
                              <span className="inline-flex shrink-0 items-center gap-1.5 typography-micro text-muted-foreground">
                                {item.task.status === 'running' ? (
                                  <RunningTaskDot active={visible} />
                                ) : item.task.status === 'failed' ? (
                                  <span className="size-1.5 shrink-0 rounded-full bg-[var(--status-error)]" aria-hidden="true" />
                                ) : null}
                                <span>{t(`tasksView.${item.task.status}`)}</span>
                              </span>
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
      </ScrollableOverlay>
    </div>
  );
};
