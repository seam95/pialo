import React from 'react';
import { toast } from 'sonner';
import type { WirePackageEntry } from '@pialo/contracts';
import { openPiSubagentTab, openSubagentSessionTab, subagentStatusLabelKey } from '@/components/chat/subagents/panel';
import { SubagentStatusGlyph, type SubagentVisualState } from '@/components/chat/subagents/SubagentStatusGlyph';
import { formatCompactElapsed, formatTelemetryTokens } from '@/components/chat/work-status/telemetry';
import { useSubagentRows } from '@/components/chat/work-status/useSubagentRows';
import { Icon } from '@/components/icon/Icon';
import { FileTypeIcon } from '@/components/icons/FileTypeIcon';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { getDropdownNavigationKey } from '@/components/ui/dropdown-navigation';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { useDurationTickerNow, useWaitingBlink } from '@/hooks/useDurationTicker';
import { useSlidingHighlight } from '@/hooks/useSlidingHighlight';
import { useSubagentList } from '@/hooks/useSubagentList';
import { useI18n } from '@/lib/i18n';
import { piClient } from '@/lib/pi/client';
import { CONTEXT_SURFACES, visibleToolsHomeSurfaces } from '@/lib/surfaces/registry';
import { cn } from '@/lib/utils';
import { useFileSearchStore } from '@/stores/useFileSearchStore';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useUIStore } from '@/stores/useUIStore';
import { useBackgroundImagesStore } from '@/sync/background-images';
import { sessionTreeBackgroundTasks, useBackgroundShellsStore } from '@/sync/background-shells';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useDirectorySync, useSessionMessagesSelector } from '@/sync/sync-context';
import type { State } from '@/sync/types';
import { getRelativePathLabel } from '../contextPanelPaths';
import { ToolsHomeApprovalQueue } from './ToolsHomeApprovalQueue';
import {
  buildToolsHomeSections,
  TOOLS_HOME_PREVIEW_LIMIT,
  type ToolsHomeGroupId,
  type ToolsHomeItem,
  type ToolsHomeSubagentEntry,
  type ToolsHomeTaskEntry,
  type ToolsHomeToolEntry,
} from './toolsHomeModel';
import type { ContextPanelTab } from '@/stores/ui/types';

type ToolsHomeViewProps = {
  directoryKey: string;
  effectiveDirectory: string;
  visible: boolean;
  openTabs: readonly ContextPanelTab[];
  tabLabels: ReadonlyMap<string, string>;
};

const EMPTY_RECENT_FILES: readonly string[] = [];

const splitFileDisplay = (filePath: string, rootDirectory: string) => {
  const rawRelative = getRelativePathLabel(filePath, rootDirectory).replace(/\\/g, '/');
  const normalized = rawRelative.replace(/\/+$/, '');
  if (!normalized) return { name: rawRelative || '/', folder: '', relativePath: rawRelative || '/' };
  const lastSlash = normalized.lastIndexOf('/');
  if (lastSlash === -1) return { name: normalized, folder: '', relativePath: normalized };
  if (lastSlash === 0) return { name: normalized.slice(1), folder: '/', relativePath: normalized };
  return {
    name: normalized.slice(lastSlash + 1),
    folder: normalized.slice(0, lastSlash),
    relativePath: normalized,
  };
};

const RunningTaskDot: React.FC<{ active: boolean }> = ({ active }) => {
  const blink = useWaitingBlink(active);
  return <span className={cn('size-1.5 shrink-0 rounded-full bg-[var(--status-info)]', blink)} aria-hidden="true" />;
};

const ToolsHomeSubagentDuration: React.FC<{
  startedAt: number | undefined;
  endedAt: number | undefined;
  durationMs: number | undefined;
  running: boolean;
}> = ({ startedAt, endedAt, durationMs, running }) => {
  const now = useDurationTickerNow(running && startedAt !== undefined);
  const elapsedMs = running
    ? (startedAt !== undefined ? Math.max(0, now - startedAt) : undefined)
    : (durationMs ?? (startedAt !== undefined && endedAt !== undefined ? Math.max(0, endedAt - startedAt) : undefined));
  if (elapsedMs === undefined) return null;
  return <span dir="ltr" className="tabular-nums">{formatCompactElapsed(elapsedMs)}</span>;
};

const resolveSubagentVisualState = (subagent: ToolsHomeSubagentEntry): SubagentVisualState => {
  if (subagent.blocked) return 'blocked';
  if (subagent.asked) return 'asked';
  if (subagent.status) return subagent.status;
  return subagent.running ? 'running' : 'idle';
};

export const ToolsHomeView: React.FC<ToolsHomeViewProps> = ({
  directoryKey,
  effectiveDirectory,
  visible,
  openTabs,
  tabLabels,
}) => {
  const { t } = useI18n();
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const highlightSourceRef = React.useRef<'pointer' | 'keyboard' | null>(null);
  const pluginsRequestRef = React.useRef(0);
  const [query, setQuery] = React.useState('');
  const [activeIndex, setActiveIndex] = React.useState(-1);
  const [fileHits, setFileHits] = React.useState<string[]>([]);
  const [expandedSubagentsSessionId, setExpandedSubagentsSessionId] = React.useState<string | null>(null);
  const [pluginsOpen, setPluginsOpen] = React.useState(false);
  const [pluginsState, setPluginsState] = React.useState<{
    loading: boolean;
    error: boolean;
    packages: WirePackageEntry[];
  }>({ loading: false, error: false, packages: [] });

  const currentSessionId = useSessionUIStore((state) => state.currentSessionId);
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
  const subagentList = useSubagentList(currentSessionId);
  const subagentRows = useSubagentRows(currentSessionId, effectiveDirectory || null);
  const permissions = useDirectorySync(React.useCallback((state: State) => state.permission, []));
  const forms = useDirectorySync(React.useCallback((state: State) => state.form, []));
  const pendingSubagentRows = React.useMemo(
    () => subagentRows.filter((row) => (
      (permissions[row.child.id]?.length ?? 0) > 0 || (forms[row.child.id]?.length ?? 0) > 0
    )),
    [forms, permissions, subagentRows],
  );
  const showSubagents = toolsHomeSections.subagents !== false;
  const expandedSubagents = Boolean(currentSessionId && expandedSubagentsSessionId === currentSessionId);

  const hasMessages = useSessionMessagesSelector(
    currentSessionId ?? '',
    effectiveDirectory || undefined,
    (messages) => messages.length > 0,
  );

  const subagentRowById = React.useMemo(
    () => new Map(subagentRows.map((row) => [row.child.id, row])),
    [subagentRows],
  );
  const subagents = React.useMemo<ToolsHomeSubagentEntry[]>(() => subagentList.entries.map((entry) => {
    if (entry.kind === 'pi') {
      const { summary } = entry;
      const title = summary.name
        ? `${summary.name} · ${summary.description || t('chat.workStatus.subagent.untitled')}`
        : summary.description || t('chat.workStatus.subagent.untitled');
      return {
        key: entry.key,
        kind: 'pi',
        childSessionId: summary.childSessionId,
        title,
        name: summary.name,
        role: summary.role,
        status: summary.status,
        running: summary.status === 'running' || summary.status === 'queued',
        executionId: summary.executionId,
        label: summary.description,
        error: summary.error,
        startedAt: summary.startedAt,
        endedAt: summary.endedAt,
        durationMs: summary.durationMs,
        tokens: summary.tokens,
        cost: summary.cost,
        toolUses: summary.toolUses,
        worktreeBranch: summary.worktree?.branch ?? undefined,
      };
    }
    const row = subagentRowById.get(entry.session.id);
    const title = entry.session.title?.trim() || t('chat.workStatus.subagent.untitled');
    const derivedStatus = row?.failed ? 'failed' : row?.busy ? 'running' : row?.done ? 'completed' : undefined;
    return {
      key: entry.key,
      kind: 'session',
      childSessionId: entry.session.id,
      title,
      role: entry.session.agent,
      status: derivedStatus,
      running: Boolean(row?.busy),
      blocked: Boolean(row?.blocked),
      asked: Boolean(row?.asked),
      directory: entry.session.directory,
      label: entry.session.title,
      startedAt: entry.session.time?.created,
      tokens: row?.tokens,
      cost: row?.cost,
      reportLine: row?.reportLine,
    };
  }), [subagentList.entries, subagentRowById, t]);

  const tasks = React.useMemo<ToolsHomeTaskEntry[]>(() => {
    if (!currentSessionId) return [];
    return sessionTreeBackgroundTasks(currentSessionId, {
      shellsById: runningById,
      endedShells: endedById,
      imagesById,
      entityById,
    }).map((entry) => ({
      id: entry.id,
      command: entry.command,
      status: entry.status,
      ownerSessionId: entry.ownerSessionId,
      kind: entry.kind,
    }));
  }, [currentSessionId, endedById, entityById, imagesById, runningById]);

  const hasQuery = query.trim().length > 0;
  const tools = React.useMemo<ToolsHomeToolEntry[]>(() => {
    const surfaces = visibleToolsHomeSurfaces(
      openTabs,
      { chat: hasMessages },
      { includeSearchOnly: hasQuery },
    );
    return surfaces.map((surface) => ({
      id: surface.id,
      label: t(surface.id === 'chat' ? 'toolsHome.tool.chat' : surface.labelKey),
      description: t(surface.descriptionKey),
      keywords: surface.keywords,
      icon: surface.icon,
      target: surface.target,
      mode: surface.mode,
    }));
  }, [hasMessages, hasQuery, openTabs, t]);

  const openPluginsView = () => {
    const requestId = ++pluginsRequestRef.current;
    highlightSourceRef.current = null;
    setActiveIndex(-1);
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
    highlightSourceRef.current = null;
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
        highlightSourceRef.current = null;
        setQuery('');
        setActiveIndex(-1);
        inputRef.current?.focus({ preventScroll: true });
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
    subagents,
    tasks,
    showSubagents,
    showTasks: toolsHomeSections.tasks,
    showRecent: toolsHomeSections.recent,
    collapsedGroups: toolsHomeCollapsedGroups,
    expandedSubagents,
    hasSubagentError: Boolean(subagentList.error),
  }), [expandedSubagents, fileHits, openTabs, query, recentFiles, showSubagents, subagentList.error, subagents, tabLabels, tasks, tools, toolsHomeCollapsedGroups, toolsHomeSections.recent, toolsHomeSections.tasks]);

  const effectiveActiveIndex = activeIndex < 0 || sections.flatItems.length === 0
    ? -1
    : Math.min(activeIndex, sections.flatItems.length - 1);

  const activeItemKey = effectiveActiveIndex >= 0 ? (sections.flatItems[effectiveActiveIndex]?.key ?? '') : '';
  const subagentStateSignature = subagents.map((item) => `${item.key}:${item.status ?? ''}:${Number(Boolean(item.blocked))}${Number(Boolean(item.asked))}:${item.error ? 1 : 0}`).join('|');
  const highlightLayoutKey = `${sections.mode}:${sections.flatItems.length}:${activeItemKey}:${expandedSubagents}:${pendingSubagentRows.length}:${subagentStateSignature}:${Number(Boolean(subagentList.error))}:${Number(Boolean(toolsHomeCollapsedGroups.subagents))}${Number(Boolean(toolsHomeCollapsedGroups.tasks))}${Number(Boolean(toolsHomeCollapsedGroups.recent))}`;
  const {
    containerRef: listContainerRef,
    highlightRef,
    setItemRef: setRowRef,
    scrollItemIntoView,
  } = useSlidingHighlight({
    activeIndex: effectiveActiveIndex,
    disabled: pluginsOpen,
    layoutKey: highlightLayoutKey,
  });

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
    if (item.kind === 'subagent') {
      if (!currentSessionId) return;
      if (item.subagent.kind === 'pi') {
        openPiSubagentTab(directoryKey, {
          sessionId: currentSessionId,
          childSessionId: item.subagent.childSessionId,
          label: item.subagent.label,
        });
      } else {
        openSubagentSessionTab(directoryKey, {
          parentSessionId: currentSessionId,
          childSessionId: item.subagent.childSessionId,
          directory: item.subagent.directory,
          label: item.subagent.label,
        });
      }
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
      highlightSourceRef.current = 'keyboard';
      setActiveIndex(next);
      scrollItemIntoView(next);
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
                <div key={`${pkg.scope}:${pkg.source}`} className="flex items-center justify-between gap-2 rounded-md border border-edge-muted bg-[var(--surface-elevated)] px-3 py-2.5 typography-meta">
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

  const groupLabel = (id: ToolsHomeGroupId) => t(`toolsHome.group.${id}`);
  let flatCursor = 0;

  const clearSearch = () => {
    highlightSourceRef.current = null;
    setQuery('');
    setActiveIndex(-1);
    inputRef.current?.focus({ preventScroll: true });
  };

  const handleRowMouseEnter = (idx: number) => {
    highlightSourceRef.current = 'pointer';
    setActiveIndex(idx);
  };

  const renderFileLabel = (filePath: string) => {
    const { name, folder, relativePath } = splitFileDisplay(filePath, effectiveDirectory);
    return (
      <span title={relativePath} className="flex min-w-0 flex-1 items-baseline gap-2 overflow-hidden">
        <span dir="ltr" className={cn('truncate text-foreground', folder ? 'max-w-[70%] shrink-0' : 'min-w-0 flex-1')}>
          {name}
        </span>
        {folder ? (
          <span dir="ltr" className="min-w-0 flex-1 truncate typography-micro text-muted-foreground">
            {folder}
          </span>
        ) : null}
      </span>
    );
  };

  const renderListItem = (item: ToolsHomeItem, idx: number) => {
    const selected = idx === effectiveActiveIndex;
    const rowIconClassName = cn(
      'size-4 shrink-0 transition-colors duration-150 motion-reduce:transition-none',
      selected ? 'text-foreground' : 'text-muted-foreground',
    );
    if (item.kind === 'subagent') {
      const { subagent } = item;
      const visualState = resolveSubagentVisualState(subagent);
      const isQuietState = visualState === 'completed' || visualState === 'idle' || visualState === 'queued' || visualState === 'stopped' || visualState === 'interrupted';
      const isSession = subagent.kind === 'session';
      const primaryTitle = isSession
        ? subagent.title
        : (subagent.name || subagent.role || subagent.title);
      const secondarySummary = subagent.status === 'failed' && subagent.error
        ? subagent.error
        : subagent.status === 'completed' && subagent.reportLine
          ? subagent.reportLine
          : isSession
            ? ''
            : (subagent.name || subagent.role ? (subagent.label || '') : '');
      const hasSecondLine = Boolean(secondarySummary || subagent.worktreeBranch);
      const showRoleSuffix = isSession ? Boolean(subagent.role) : Boolean(subagent.name && subagent.role);
      const hasCompactMeta = (subagent.tokens !== undefined && subagent.tokens > 0)
        || (subagent.toolUses !== undefined && subagent.toolUses > 0);
      return (
        <div
          key={item.key}
          ref={(node) => setRowRef(idx, node)}
          data-active={selected ? 'true' : undefined}
          onMouseEnter={() => handleRowMouseEnter(idx)}
          className={cn(
            'flex min-h-9 w-full items-center gap-1 rounded-md pe-1.5',
            selected && 'text-interactive-selection-foreground [--foreground:var(--interactive-selection-foreground)]',
          )}
        >
          <button
            type="button"
            onClick={() => activateItem(item)}
            title={subagent.error ?? subagent.title}
            className="flex min-h-9 min-w-0 flex-1 flex-col justify-center gap-1 px-3 py-2 text-start typography-ui-label"
          >
            <span className="flex w-full min-w-0 items-center gap-2">
              <SubagentStatusGlyph
                status={visualState}
                active={visible && (visualState === 'running' || visualState === 'blocked' || visualState === 'asked')}
              />
              <span className="flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden">
                <span
                  dir="auto"
                  className={cn(
                    'truncate',
                    isQuietState && !selected ? 'text-muted-foreground' : 'text-foreground',
                  )}
                >
                  {primaryTitle}
                </span>
                {showRoleSuffix ? (
                  <span dir="auto" className="shrink-0 max-w-[40%] truncate typography-micro text-muted-foreground">
                    {subagent.role}
                  </span>
                ) : null}
              </span>
              <span className="inline-flex shrink-0 items-center gap-1.5 typography-micro text-muted-foreground tabular-nums">
                {subagent.running ? (
                  <ToolsHomeSubagentDuration
                    startedAt={subagent.startedAt}
                    endedAt={subagent.endedAt}
                    durationMs={subagent.durationMs}
                    running={visible && subagent.running}
                  />
                ) : subagent.status === 'failed' ? (
                  <span className="text-[var(--status-error-text)]">{t(subagentStatusLabelKey('failed'))}</span>
                ) : subagent.blocked ? (
                  <span className="text-[var(--status-warning-text)]">{t('chat.workStatus.agents.approvalWaiting')}</span>
                ) : subagent.asked ? (
                  <span className="text-[var(--status-warning-text)]">{t('chat.workStatus.agents.questionWaiting')}</span>
                ) : hasCompactMeta ? (
                  <span>
                    {subagent.toolUses && subagent.toolUses > 0
                      ? t(subagent.toolUses === 1 ? 'subagents.pane.toolUsesSingle' : 'subagents.pane.toolUsesPlural', { count: subagent.toolUses })
                      : formatTelemetryTokens(subagent.tokens!)}
                  </span>
                ) : subagent.status ? (
                  <span>{t(subagentStatusLabelKey(subagent.status))}</span>
                ) : null}
              </span>
            </span>
            {hasSecondLine ? (
              <span className="flex w-full min-w-0 items-baseline gap-2 ps-[22px]">
                {secondarySummary ? (
                  <span
                    dir="auto"
                    data-tools-home-subagent-summary="true"
                    className={cn(
                      'min-w-0 flex-1 truncate typography-micro',
                      subagent.status === 'failed' && subagent.error
                        ? 'text-[var(--status-error-text)]'
                        : 'text-muted-foreground',
                    )}
                  >
                    {secondarySummary}
                  </span>
                ) : <span className="min-w-0 flex-1" />}
                {subagent.worktreeBranch ? (
                  <span dir="ltr" className="shrink-0 max-w-[40%] truncate font-mono typography-micro text-muted-foreground">
                    {subagent.worktreeBranch}
                  </span>
                ) : null}
              </span>
            ) : null}
          </button>
          {subagent.kind === 'pi' && subagent.running && subagent.executionId ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="shrink-0"
              onClick={() => {
                void subagentList.stop(subagent.childSessionId, subagent.executionId)
                  .catch(() => toast.error(t('chat.toolPart.subagent.stopFailed')));
              }}
            >
              {t('chat.toolPart.background.stopLabel')}
            </Button>
          ) : null}
        </div>
      );
    }

    const openTabSurface = item.kind === 'openTab'
      ? CONTEXT_SURFACES.find((entry) => entry.mode === item.mode)
      : undefined;

    return (
      <button
        key={item.key}
        ref={(node) => setRowRef(idx, node)}
        type="button"
        data-active={selected ? 'true' : undefined}
        onMouseEnter={() => handleRowMouseEnter(idx)}
        onClick={() => activateItem(item)}
        className={cn(
          'flex min-h-9 w-full items-center gap-2.5 rounded-md px-3 py-1.5 text-start typography-ui-label',
          selected && 'text-interactive-selection-foreground [--foreground:var(--interactive-selection-foreground)]',
        )}
      >
        {item.kind === 'file' ? (
          <FileTypeIcon filePath={item.path} className="size-4 shrink-0" />
        ) : item.kind === 'tool' ? (
          <Icon name={item.tool.icon} className={rowIconClassName} />
        ) : item.kind === 'task' ? (
          <Icon name="square-activity" className={rowIconClassName} />
        ) : item.mode === 'file' && item.targetPath ? (
          <FileTypeIcon filePath={item.targetPath} className="size-4 shrink-0" />
        ) : openTabSurface ? (
          <Icon name={openTabSurface.icon} className={rowIconClassName} />
        ) : (
          <Icon name="file-text" className={rowIconClassName} />
        )}
        {item.kind === 'file' ? (
          renderFileLabel(item.path)
        ) : item.kind === 'openTab' && item.mode === 'file' && item.targetPath ? (
          renderFileLabel(item.targetPath)
        ) : (
          <span
            dir={item.kind === 'task' ? 'ltr' : 'auto'}
            className="min-w-0 flex-1 truncate text-foreground"
          >
            {item.kind === 'tool' ? item.tool.label : item.kind === 'task' ? item.task.command : item.label}
          </span>
        )}
        {item.kind === 'task' ? (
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
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-background" data-tools-home="true">
      <ScrollableOverlay outerClassName="min-h-0 flex-1" className="px-4 py-5 @[28rem]/tools-content:px-6 @[28rem]/tools-content:pt-9 @[28rem]/tools-content:pb-8" disableHorizontal>
        <div className="mx-auto flex w-full max-w-[456px] flex-col">
          <div
            role="presentation"
            onMouseDown={(event) => {
              if (event.target instanceof Element && event.target.closest('button, input')) return;
              event.preventDefault();
              inputRef.current?.focus({ preventScroll: true });
            }}
            className="tr-surface-elevated tr-field tr-field-quiet flex h-9 w-full min-w-0 items-center gap-2 rounded-md bg-[var(--surface-elevated)] ps-3 pe-1"
          >
            <Icon name="search" className="size-4 shrink-0 text-muted-foreground" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(event) => {
                const nextQuery = event.target.value;
                setQuery(nextQuery);
                if (nextQuery.trim().length > 0) {
                  highlightSourceRef.current = 'keyboard';
                  setActiveIndex(0);
                } else {
                  highlightSourceRef.current = null;
                  setActiveIndex(-1);
                }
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
                className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground"
              >
                <Icon name="close" className="size-3.5" />
              </button>
            ) : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-tools-home-menu="true"
                    className="h-7 w-7 shrink-0 rounded-md p-0 text-muted-foreground hover:text-foreground"
                    aria-label={t('diffView.actions.moreActions')}
                  >
                    <Icon name="more-2" className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" sideOffset={8} className="min-w-48">
                  <DropdownMenuItem onSelect={() => setToolsHomeSectionEnabled('subagents', !showSubagents)}>
                    <Icon name="check" className={cn('me-2 size-3.5 shrink-0', !showSubagents && 'invisible')} />
                    <span>{t('toolsHome.sections.showSubagents')}</span>
                  </DropdownMenuItem>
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
            )}
          </div>

          {sections.mode === 'search' && sections.flatItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2.5 py-12 text-center">
              <span className="typography-meta text-muted-foreground">{t('toolsHome.noMatches')}</span>
              <Button type="button" variant="outline" size="xs" onClick={clearSearch}>
                {t('toolsHome.clearSearch')}
              </Button>
            </div>
          ) : (
            <div
              ref={listContainerRef}
              onMouseLeave={() => {
                if (highlightSourceRef.current === 'pointer') {
                  highlightSourceRef.current = null;
                  setActiveIndex(-1);
                }
              }}
              className={cn('relative flex flex-col', sections.mode === 'empty' ? 'mt-3' : 'mt-3.5')}
            >
              <div
                ref={highlightRef}
                data-tools-home-highlight="true"
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 rounded-md bg-interactive-selection opacity-0 transition-opacity duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] data-[sliding=true]:transition-[transform,opacity] motion-reduce:transition-none"
                style={{
                  height: 36,
                  transform: 'translate3d(0, 0, 0)',
                }}
              />
              {sections.groups.map((group, groupIndex) => {
                const showHeader = !(sections.mode === 'empty' && group.id === 'tools');
                const collapsible = sections.mode === 'empty' && (group.id === 'subagents' || group.id === 'tasks' || group.id === 'recent');
                const groupKey = group.id === 'subagents' ? 'subagents' : group.id === 'tasks' ? 'tasks' : 'recent';
                const collapsed = collapsible && Boolean(toolsHomeCollapsedGroups[groupKey]);
                const showSubagentFooter = sections.mode === 'empty'
                  && group.id === 'subagents'
                  && !collapsed
                  && (group.hasMore || (expandedSubagents && subagents.length > TOOLS_HOME_PREVIEW_LIMIT));
                const showTasksViewAll = sections.mode === 'empty' && group.id === 'tasks' && group.hasMore;
                return (
                  <section
                    key={group.id}
                    data-tools-home-group={group.id}
                    className={cn('relative', groupIndex > 0 && 'mt-6')}
                  >
                    {showHeader ? (
                      <button
                        type="button"
                        disabled={!collapsible}
                        aria-expanded={collapsible ? !collapsed : undefined}
                        onClick={() => { if (collapsible) toggleToolsHomeGroupCollapsed(groupKey); }}
                        className={cn(
                          'group/section mb-1 flex w-fit max-w-full items-center gap-1 rounded-md px-3 py-1 text-start typography-micro font-medium text-muted-foreground transition-colors',
                          collapsible && 'hover:text-foreground',
                        )}
                      >
                        <span>{groupLabel(group.id)}</span>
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
                    {group.id === 'subagents' && !collapsed ? (
                      <>
                        <ToolsHomeApprovalQueue
                          rows={pendingSubagentRows}
                          permissions={permissions}
                          forms={forms}
                          effectiveDirectory={effectiveDirectory}
                          visible={visible}
                        />
                        {subagentList.error ? (
                          <div className="mb-1 flex items-center gap-2 rounded-lg bg-[var(--status-error)]/10 px-3 py-2">
                            <span className="min-w-0 flex-1 typography-micro text-muted-foreground">
                              {t('chat.container.sessionLoadError.title')}
                            </span>
                            <Button size="xs" variant="ghost" onClick={() => { void subagentList.retry(); }}>
                              {t('chat.container.sessionLoadError.retry')}
                            </Button>
                          </div>
                        ) : null}
                      </>
                    ) : null}
                    <div className={cn('space-y-0.5', collapsible && !collapsed && 'tr-fold-reveal')}>
                      {group.items.map((item) => renderListItem(item, flatCursor++))}
                    </div>
                    {showSubagentFooter ? (
                      <button
                        type="button"
                        data-tools-home-view-all="subagents"
                        onClick={() => setExpandedSubagentsSessionId(
                          expandedSubagents ? null : (currentSessionId ?? null),
                        )}
                        className="mt-0.5 rounded-md px-3 py-1.5 typography-meta text-muted-foreground transition-colors hover:text-foreground"
                      >
                        {t(expandedSubagents ? 'toolsHome.showLess' : 'toolsHome.viewAll')}
                      </button>
                    ) : null}
                    {showTasksViewAll ? (
                      <button
                        type="button"
                        data-tools-home-view-all="tasks"
                        onClick={() => { if (directoryKey) openContextSurface(directoryKey, 'tasks'); }}
                        className="mt-0.5 rounded-md px-3 py-1.5 typography-meta text-muted-foreground transition-colors hover:text-foreground"
                      >
                        {t('toolsHome.viewAll')}
                      </button>
                    ) : null}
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
