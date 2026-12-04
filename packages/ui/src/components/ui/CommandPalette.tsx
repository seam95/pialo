import React from 'react';
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useUIStore } from '@/stores/useUIStore';
import { useGlobalSessionsStore, resolveGlobalSessionDirectory } from '@/stores/useGlobalSessionsStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useDirectoryStore } from '@/stores/useDirectoryStore';
import { useI18n } from '@/lib/i18n';
import { Icon } from '@/components/icon/Icon';
import { openSessionLink } from '@/lib/router/openSessionFromRoute';
import {
  addProject,
  copyCurrentSessionId,
  openArchive,
  openNewWorktreeDialog,
  openUsageStats,
  pinCurrentSession,
  reloadUi,
  showContextUsage,
} from '@/lib/paletteCommands';
import { SETTINGS_PAGE_METADATA } from '@/lib/settings/metadata';
import { getSettingsNavIcon } from '@/lib/settings/metadata';
import { settingsPageTitleKey } from '@/lib/settings/pageTitle';
import { useConversationSearch, type ConversationSearchFilter, type ConversationSearchRow } from '@/hooks/useConversationSearch';
import { usePaletteFileSearch } from '@/hooks/usePaletteFileSearch';
import { ConversationSearchResults } from '@/components/ui/ConversationSearchResults';
import { searchNotice, searchSettledEmpty } from '@/components/ui/searchNotice';
import { paletteVisibility, type PaletteScope } from './paletteScopes';
import { openSearchTarget } from '@/lib/router/searchNavigation';
import { cn } from '@/lib/utils';

type CommandEntry = {
  id: string;
  title: string;
  icon: React.ReactNode;
  detail?: string;
  onSelect: () => void;
};

const SESSION_LIMIT = 8;
const PALETTE_SCOPE = { kind: 'all' } as const;
const PALETTE_LIFECYCLES: readonly ['active', 'archived'] = ['active', 'archived'];

export const CommandPalette: React.FC = () => {
  const { t } = useI18n();
  const isOpen = useUIStore((state) => state.isCommandPaletteOpen);
  const setOpen = useUIStore((state) => state.setCommandPaletteOpen);
  const setSettingsDialogOpen = useUIStore((state) => state.setSettingsDialogOpen);
  const setSettingsPage = useUIStore((state) => state.setSettingsPage);
  const currentDirectory = useDirectoryStore((state) => state.currentDirectory);
  const sessions = useGlobalSessionsStore((state) => state.activeSessions);
  const archivedSessions = useGlobalSessionsStore((state) => state.archivedSessions);
  const currentSessionId = useSessionUIStore((state) => state.currentSessionId);
  const [query, setQuery] = React.useState('');
  const [scope, setScope] = React.useState<PaletteScope>('all');
  const [filter, setFilter] = React.useState<ConversationSearchFilter>('everything');

  React.useEffect(() => {
    if (!isOpen) {
      setQuery('');
      setScope('all');
      setFilter('everything');
    }
  }, [isOpen]);

  const close = React.useCallback(() => setOpen(false), [setOpen]);

  const run = React.useCallback((action: () => void) => {
    close();
    action();
  }, [close]);

  const commands = React.useMemo<CommandEntry[]>(() => {
    const entries: CommandEntry[] = [
      {
        id: 'new-session',
        title: t('commandPalette.item.newSession'),
        icon: <Icon name="add" className="me-2 h-4 w-4" />,
        onSelect: () => run(() => useSessionUIStore.getState().openNewSessionDraft()),
      },
      {
        id: 'open-settings',
        title: t('commandPalette.item.openSettings'),
        icon: <Icon name="settings-3" className="me-2 h-4 w-4" />,
        onSelect: () => run(() => setSettingsDialogOpen(true)),
      },
      {
        id: 'open-archive',
        title: t('commandPalette.item.openArchive'),
        icon: <Icon name="archive" className="me-2 h-4 w-4" />,
        onSelect: () => run(openArchive),
      },
      {
        id: 'open-usage-stats',
        title: t('usageStats.commandPalette.open'),
        icon: <Icon name="bar-chart-2" className="me-2 h-4 w-4" />,
        onSelect: () => run(openUsageStats),
      },
      {
        id: 'context-usage',
        title: t('commandPalette.item.showContextUsage'),
        icon: <Icon name="pie-chart" className="me-2 h-4 w-4" />,
        onSelect: () => run(showContextUsage),
      },
      {
        id: 'new-worktree',
        title: t('commandPalette.item.newWorktreeDialog'),
        icon: <Icon name="git-branch" className="me-2 h-4 w-4" />,
        onSelect: () => run(openNewWorktreeDialog),
      },
      {
        id: 'add-project',
        title: t('commandPalette.item.addProject'),
        icon: <Icon name="folder-add" className="me-2 h-4 w-4" />,
        onSelect: () => run(addProject),
      },
      {
        id: 'pin-session',
        title: t('commandPalette.item.pinSession'),
        icon: <Icon name="pushpin" className="me-2 h-4 w-4" />,
        onSelect: () => run(pinCurrentSession(t)),
      },
      {
        id: 'copy-session-id',
        title: t('commandPalette.item.copySessionId'),
        icon: <Icon name="file-copy" className="me-2 h-4 w-4" />,
        onSelect: () => run(copyCurrentSessionId(t)),
      },
      {
        id: 'reload-ui',
        title: t('commandPalette.item.reloadUi'),
        icon: <Icon name="refresh" className="me-2 h-4 w-4" />,
        onSelect: () => run(reloadUi),
      },
    ];
    for (const page of SETTINGS_PAGE_METADATA) {
      entries.push({
        id: `settings-${page.slug}`,
        title: t(settingsPageTitleKey(page.slug)),
        icon: <Icon name={getSettingsNavIcon(page.slug) ?? 'settings-3'} className="me-2 h-4 w-4" />,
        detail: t('commandPalette.group.settings'),
        onSelect: () => run(() => {
          setSettingsPage(page.slug);
          setSettingsDialogOpen(true);
        }),
      });
    }
    return entries;
  }, [run, setSettingsDialogOpen, setSettingsPage, t]);

  const metadataItems = React.useMemo(() => [...sessions, ...archivedSessions].map((session) => ({
    sessionId: session.id,
    title: session.title ?? '',
    projectLabel: null,
    worktreeLabel: null,
    directory: resolveGlobalSessionDirectory(session) ?? null,
    archived: session.time.archived != null,
    updatedAt: session.time.updated,
  })), [archivedSessions, sessions]);

  const visibility = paletteVisibility(scope);
  const showCommands = visibility.commands;
  const showFiles = visibility.files;
  const showConversations = visibility.conversations;
  const bodyEnabled = scope === 'all' || scope === 'conversations';
  const conversationSearch = useConversationSearch({
    enabled: isOpen && bodyEnabled,
    query,
    filter,
    scope: PALETTE_SCOPE,
    lifecycles: PALETTE_LIFECYCLES,
    metadataItems,
  });

  const filteredCommands = React.useMemo(() => (
    showCommands
      ? (query ? commands.filter((command) => `${command.title} ${command.detail ?? ''}`.toLowerCase().includes(query.toLowerCase())) : commands)
      : []
  ), [commands, query, showCommands]);
  const { scored: scoredFiles } = usePaletteFileSearch({
    enabled: isOpen && showFiles,
    directory: currentDirectory,
    query,
  });
  const visibleGroups = showConversations && query ? PALETTE_LIFECYCLES.map((lifecycle) => conversationSearch.state[lifecycle]) : [];
  const searchStatusNotice = searchNotice(visibleGroups.map((group) => group.status));
  const recentRows = React.useMemo(() => (
    !query && showConversations
      ? sessions.slice(0, SESSION_LIMIT).map((session) => ({ session, directory: resolveGlobalSessionDirectory(session) }))
      : []
  ), [query, sessions, showConversations]);
  const showNoResults = filteredCommands.length + scoredFiles.length + recentRows.length === 0 && searchSettledEmpty(visibleGroups);

  const selectRow = (row: ConversationSearchRow) => {
    run(() => { void openSessionLink(row.sessionId, row.directory ?? currentDirectory); });
  };

  const selectTarget = (target: Parameters<typeof openSearchTarget>[0]) => {
    run(() => { void openSearchTarget(target, query); });
  };

  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      <DialogContent className="max-w-xl overflow-hidden p-0" layerClassName="items-start pt-[12vh]">
        <DialogHeader className="sr-only">
          <DialogTitle>{t('commandPalette.title')}</DialogTitle>
          <DialogDescription>{t('commandPalette.description')}</DialogDescription>
        </DialogHeader>
        <Command shouldFilter={false} loop>
          <CommandInput value={query} onValueChange={setQuery} placeholder={t('commandPalette.input.placeholder')} />
          <div className="flex items-center gap-1 border-b border-edge-muted px-2 py-1.5">
            {([
              ['all', t('search.omni.scope.all')],
              ['conversations', t('search.omni.scope.conversations')],
              ['files', t('search.omni.scope.files')],
              ['commands', t('search.omni.scope.commands')],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={scope === value}
                className={cn(
                  'rounded px-2 py-0.5 typography-micro transition-colors',
                  scope === value ? 'bg-[var(--interactive-selection)] text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
                onClick={() => setScope(value)}
              >
                {label}
              </button>
            ))}
          </div>
          {bodyEnabled ? (
            <div className="flex items-center gap-1 border-b border-edge-muted px-2 py-1.5">
              {([
                ['everything', t('search.omni.searchIn.everything')],
                ['titles', t('search.omni.searchIn.titles')],
                ['user', t('search.omni.searchIn.user')],
                ['assistant', t('search.omni.searchIn.assistant')],
              ] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={filter === value}
                  className={cn(
                    'rounded px-2 py-0.5 typography-micro transition-colors',
                    filter === value ? 'bg-[var(--interactive-selection)] text-foreground' : 'text-muted-foreground hover:text-foreground',
                  )}
                  onClick={() => setFilter(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}
          <CommandList className="max-h-[min(28rem,60vh)]">
            {showNoResults ? (
              <div className="py-6 text-center typography-ui-label" role="status">{t('commandPalette.empty.noResults')}</div>
            ) : null}
            {filteredCommands.length > 0 ? (
              <CommandGroup heading={t('commandPalette.group.commands')}>
                {filteredCommands.map((command) => (
                  <CommandItem key={command.id} value={command.id} onSelect={command.onSelect}>
                    {command.icon}
                    <span className="min-w-0 flex-1 truncate">{command.title}</span>
                    {command.detail ? <span className="typography-micro text-muted-foreground">{command.detail}</span> : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
            {showFiles && scoredFiles.length > 0 ? (
              <CommandGroup heading={t('search.omni.scope.files')}>
                {scoredFiles.map((entry) => (
                  <CommandItem
                    key={entry.item.path}
                    value={`file-${entry.item.path}`}
                    onSelect={() => run(() => {
                      if (currentDirectory) useUIStore.getState().openContextFile(currentDirectory, entry.item.path, { expanded: true });
                    })}
                  >
                    <Icon name="file" className="me-2 h-4 w-4" />
                    <span dir="auto" className="min-w-0 flex-1 truncate">{entry.item.relativePath || entry.item.name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
            {showConversations && query ? (
              <CommandGroup heading={t('commandPalette.group.sessions')}>
                {searchStatusNotice ? (
                  <div className="px-2 py-1.5 typography-micro text-muted-foreground" role="status">
                    {t(searchStatusNotice === 'building' ? 'search.omni.status.building' : 'search.omni.status.searching')}
                  </div>
                ) : null}
                <ConversationSearchResults
                  key={`${scope}:${query}`}
                  group={conversationSearch.state.active}
                  lifecycle="active"
                  query={query}
                  onSelectRow={selectRow}
                  onLoadMore={(lifecycle) => { void conversationSearch.loadMore(lifecycle); }}
                  onLoadGroup={conversationSearch.loadGroupMessages}
                  onOpenTarget={selectTarget}
                />
                <ConversationSearchResults
                  key={`${scope}:${query}:archived`}
                  group={conversationSearch.state.archived}
                  lifecycle="archived"
                  query={query}
                  onSelectRow={selectRow}
                  onLoadMore={(lifecycle) => { void conversationSearch.loadMore(lifecycle); }}
                  onLoadGroup={conversationSearch.loadGroupMessages}
                  onOpenTarget={selectTarget}
                />
              </CommandGroup>
            ) : null}
            {recentRows.length > 0 ? (
              <CommandGroup heading={t('commandPalette.group.sessions')}>
                {recentRows.map(({ session, directory }) => (
                  <CommandItem
                    key={session.id}
                    value={`session-${session.id}`}
                    className={cn(session.id === currentSessionId && 'bg-[var(--interactive-selection)]')}
                    onSelect={() => run(() => { void openSessionLink(session.id, directory ?? currentDirectory); })}
                  >
                    <Icon name="chat-3" className="me-2 h-4 w-4" />
                    <span className="min-w-0 flex-1 truncate">{session.title || t('commandPalette.session.untitled')}</span>
                    {directory ? <span className="typography-micro text-muted-foreground">{directory}</span> : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
};
