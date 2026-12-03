import React from 'react';
import { toast } from 'sonner';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { Spinner } from '@/components/ui/spinner';
import { SortableTabsStrip, type SortableTabsStripItem } from '@/components/ui/sortable-tabs-strip';
import { buildContextBreakdownView, type ContextBreakdownRow, type ContextBreakdownView } from '@/components/chat/work-status/contextBreakdownView';
import { DEFAULT_CONTEXT_LIMIT } from '@/components/chat/work-status/contextUsage';
import { usePiSettingsLoad } from '@/hooks/usePiSettingsLoad';
import { useSessionContextBreakdown } from '@/hooks/useSessionContextBreakdown';
import { useSessionStats } from '@/hooks/useSessionStats';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { formatDateTime } from '@/lib/timeFormat';
import { usePiSettingsStore } from '@/stores/usePiSettingsStore';
import { useUIStore } from '@/stores/useUIStore';
import { useConfigStore } from '@/stores/useConfigStore';
import { useDirectorySync } from '@/sync/directory-sync-hooks';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { compactSession } from '@/sync/session-actions';
import { useSessions, useSessionMessageRecords } from '@/sync/sync-context';
import type { State } from '@/sync/types';
import type { Part } from '@/lib/pi/model';
import { getDirectoryForFilePath } from '@/lib/path-utils';
import { ContextPanelHeaderToolbar } from './contextPanelHeaderSlot';
import { useInContextPanelHeader } from './contextPanelHeaderSlotContext';
import { composeContextBreakdown, type ContextBuckets } from './contextBreakdown';
import { ContextOverviewTab } from './context-inspector/ContextOverviewTab';
import { ContextBrowserTab } from './context-inspector/ContextBrowserTab';
import { ContextActivityTab } from './context-inspector/ContextActivityTab';
import { ContextFamilyTab } from './context-inspector/ContextFamilyTab';
import {
  aggregateCommandActivity,
  aggregateFileActivity,
  buildBrowserEntries,
  buildEvolutionSteps,
  mergeContextEvents,
} from './context-inspector/contextInspectorModel';
import { useSubagentRows } from '@/components/chat/work-status/useSubagentRows';
import { useLoadedSkills } from '@/components/chat/work-status/sessionContextGroups';
import { usePiCatalogStore } from '@/stores/piCatalog';
import { normalizePath } from '@/lib/pathNormalization';
import { useOpenChildSession } from '@/components/chat/work-status/useOpenChildSession';
import { usePiSubagents } from '@/hooks/usePiSubagents';
import { useSubsessionQueuedNotes } from '@/hooks/useSubsessionQueuedNotes';
import { openPiSubagentTab } from '@/components/chat/subagents/panel';

type ContextPanelTab = 'overview' | 'browser' | 'activity' | 'family';

const TAB_KEYS = {
  overview: 'contextInspector.tab.overview',
  browser: 'contextInspector.tab.browser',
  activity: 'contextInspector.tab.activity',
  family: 'contextInspector.tab.family',
} satisfies Record<ContextPanelTab, I18nKey>;

type SessionMessage = { info: { role: string; time?: { created?: number } }; parts: Part[] };

type ResolvedProviderModel = {
  providerName: string;
  modelName: string;
  contextLimit: number | null;
};

type ProviderModelLike = {
  id?: string;
  name?: string;
  limit?: { context?: number };
};

type ProviderLike = {
  id?: string;
  name?: string;
  models?: ProviderModelLike[];
};

const EMPTY_BUCKETS: ContextBuckets = {
  user: 0,
  assistant: 0,
  tool: 0,
  other: 0,
};

const partChars = (part: Part, role: string): ContextBuckets => {
  if (part.type === 'reasoning') return { ...EMPTY_BUCKETS, assistant: part.text.length };
  if (part.type === 'tool') return { ...EMPTY_BUCKETS, tool: JSON.stringify(part).length };
  if (part.type === 'text') {
    if (role === 'user') return { ...EMPTY_BUCKETS, user: part.text.length };
    if (role === 'assistant') return { ...EMPTY_BUCKETS, assistant: part.text.length };
    return { ...EMPTY_BUCKETS, other: part.text.length };
  }
  return { ...EMPTY_BUCKETS };
};

const addBuckets = (left: ContextBuckets, right: ContextBuckets): ContextBuckets => ({
  user: left.user + right.user,
  assistant: left.assistant + right.assistant,
  tool: left.tool + right.tool,
  other: left.other + right.other,
});

const estimateBuckets = (records: readonly SessionMessage[], systemPrompt: string): ContextBuckets => {
  let buckets: ContextBuckets = { ...EMPTY_BUCKETS };
  for (const record of records) {
    for (const part of record.parts) {
      buckets = addBuckets(buckets, partChars(part, record.info.role));
    }
  }
  buckets.user += systemPrompt.length;
  return {
    user: Math.ceil(buckets.user / 4),
    assistant: Math.ceil(buckets.assistant / 4),
    tool: Math.ceil(buckets.tool / 4),
    other: Math.ceil(buckets.other / 4),
  };
};

const resolveProviderAndModel = (
  providers: ProviderLike[],
  providerID: string,
  modelID: string,
): ResolvedProviderModel => {
  const provider = providers.find((entry) => entry.id === providerID);
  const model = provider?.models?.find((entry) => entry.id === modelID);
  return {
    providerName: provider?.name || providerID || '-',
    modelName: model?.name || modelID || '-',
    contextLimit: typeof model?.limit?.context === 'number' ? model.limit.context : null,
  };
};

const latestAssistantUsageTokens = (records: readonly SessionMessage[]): number | null => {
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const info = records[index]?.info as {
      role?: string;
      tokens?: { input?: number; cacheRead?: number; cacheWrite?: number; cache?: { read?: number; write?: number } };
    };
    if (info?.role !== 'assistant') continue;
    const tokens = info.tokens;
    if (!tokens) continue;
    const input = tokens.input ?? 0;
    const cacheRead = tokens.cacheRead ?? tokens.cache?.read ?? 0;
    const cacheWrite = tokens.cacheWrite ?? tokens.cache?.write ?? 0;
    const total = input + cacheRead + cacheWrite;
    if (total > 0) return total;
  }
  return null;
};

const isBusySelector = (sessionId: string | null) => (state: State): boolean => {
  if (!sessionId) return false;
  const type = state.session_status[sessionId]?.type;
  return type === 'busy' || type === 'retry';
};

const hasRunningCompaction = (records: readonly SessionMessage[]): boolean => (
  records.some((record) => record.info.role === 'compaction' && (record.info as { status?: string }).status === 'running')
);

const hasCompletedCompaction = (records: readonly SessionMessage[]): boolean => {
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const info = records[index]?.info as { role?: string; status?: string };
    if (info?.role === 'compaction' && info.status === 'completed') return true;
    if (info?.role === 'assistant') return false;
  }
  return false;
};

const fallbackView = (
  buckets: ContextBuckets,
  contextWindow: number,
  compacted: boolean,
  liveTokens: number | null,
): ContextBreakdownView => {
  const composed = composeContextBreakdown(buckets, { windowTokens: liveTokens ?? 0, compacted });
  const used = composed.user + composed.assistant + composed.tool + composed.other;
  const percent = (tokens: number): number | null => (
    contextWindow > 0 ? (tokens / contextWindow) * 100 : null
  );
  const candidates: ContextBreakdownRow[] = [
    {
      id: 'messages',
      kind: 'used',
      tokens: composed.user + composed.assistant + composed.tool,
      percent: percent(composed.user + composed.assistant + composed.tool),
      color: 'var(--chart-1)',
    },
    {
      id: 'system_prompt',
      kind: 'used',
      tokens: composed.other,
      percent: percent(composed.other),
      color: 'var(--chart-2)',
    },
  ];
  const rows = candidates.filter((row) => row.tokens > 0);
  const freeTokens = compacted ? 0 : Math.max(0, contextWindow - used);
  return {
    totalTokens: used,
    contextWindow,
    percentUsed: compacted || contextWindow <= 0 ? null : (used / contextWindow) * 100,
    compacted,
    measured: false,
    segments: rows.map((row) => ({
      id: row.id,
      tokens: row.tokens,
      percent: row.percent ?? 0,
      color: row.color,
    })),
    usedRows: rows,
    freeRow: freeTokens > 0
      ? {
          id: 'free_space',
          kind: 'free',
          tokens: freeTokens,
          percent: percent(freeTokens),
          color: 'color-mix(in srgb, var(--foreground) 12%, transparent)',
        }
      : null,
    deferredRows: [],
  };
};

export const ContextPanelContent: React.FC = () => {
  const { t } = useI18n();
  const inPanelHeader = useInContextPanelHeader();
  const sessionId = useSessionUIStore((state) => state.currentSessionId);
  const directory = useSessionUIStore((state) => state.currentSessionDirectory);
  const sessions = useSessions(directory ?? undefined);
  const records = useSessionMessageRecords(sessionId ?? '', directory ?? undefined);
  const providers = useConfigStore((state) => state.providers);
  const openContextFile = useUIStore((state) => state.openContextFile);
  const openSettingsAt = useUIStore((state) => state.openSettingsAt);
  const piSettings = usePiSettingsStore((state) => state.settings);
  usePiSettingsLoad();
  const { breakdown: serverBreakdown } = useSessionContextBreakdown(sessionId, directory);
  const { stats, error: statsError } = useSessionStats(sessionId, directory);

  const scopeKey = `${directory ?? ''}\0${sessionId ?? ''}`;
  const [tabState, setTabState] = React.useState<{ scope: string; tab: ContextPanelTab }>({ scope: '', tab: 'overview' });
  const [focusState, setFocusState] = React.useState<{ scope: string; id: string | null }>({ scope: '', id: null });
  const [compactingScope, setCompactingScope] = React.useState<string | null>(null);

  const tab = tabState.scope === scopeKey ? tabState.tab : 'overview';
  const focusedMessageId = focusState.scope === scopeKey ? focusState.id : null;
  const compacting = compactingScope === scopeKey;
  const setTab = React.useCallback((next: ContextPanelTab) => {
    setTabState({ scope: scopeKey, tab: next });
  }, [scopeKey]);
  const setFocusedMessageId = React.useCallback((id: string | null) => {
    setFocusState({ scope: scopeKey, id });
  }, [scopeKey]);

  const subagentRows = useSubagentRows(sessionId, directory);
  const piSubagents = usePiSubagents(sessionId);
  const queuedNotes = useSubsessionQueuedNotes(sessionId);
  const openChild = useOpenChildSession(directory, sessionId);

  const sessionBusy = useDirectorySync(
    React.useCallback((state: State) => isBusySelector(sessionId)(state), [sessionId]),
    directory ?? undefined,
  );

  const session = sessionId ? sessions.find((candidate) => candidate.id === sessionId) ?? null : null;
  const isCompacting = hasRunningCompaction(records);
  const compacted = serverBreakdown?.compacted ?? hasCompletedCompaction(records);
  const hasAssistant = records.some((record) => record.info.role === 'assistant');
  const compactDisabled = !sessionId || !hasAssistant || compacted || sessionBusy || isCompacting || compacting;

  const handleCompact = React.useCallback(async () => {
    if (!sessionId || compactDisabled) return;
    setCompactingScope(scopeKey);
    try {
      await compactSession(sessionId, null, directory);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      toast.error(t('contextInspector.compact.error.failed', { reason }));
    } finally {
      setCompactingScope((current) => (current === scopeKey ? null : current));
    }
  }, [compactDisabled, directory, scopeKey, sessionId, t]);

  const title = session?.title || t('contextSidebar.session.untitled');
  const providerModel = resolveProviderAndModel(
    providers as ProviderLike[],
    session?.model?.providerID ?? '',
    session?.model?.id ?? '',
  );
  const systemMessage = [...records].reverse().find((record) => record.info.role === 'system');
  const systemPrompt = systemMessage?.info.role === 'system' ? systemMessage.info.text : '';
  const liveTokens = latestAssistantUsageTokens(records);
  const contextWindow = providerModel.contextLimit ?? serverBreakdown?.contextWindow ?? DEFAULT_CONTEXT_LIMIT;
  const reserveTokens = piSettings?.compaction.enabled ? piSettings.compaction.reserveTokens : null;

  const view = React.useMemo<ContextBreakdownView | null>(() => {
    if (!sessionId) return null;
    if (serverBreakdown) {
      return buildContextBreakdownView(serverBreakdown, liveTokens);
    }
    const buckets = estimateBuckets(records, systemPrompt);
    return fallbackView(buckets, contextWindow, compacted, liveTokens);
  }, [compacted, contextWindow, liveTokens, records, serverBreakdown, sessionId, systemPrompt]);

  const familyMemberCount = subagentRows.length + piSubagents.subagents.length + (queuedNotes?.notes.length ?? 0) + (session?.parentID ? 1 : 0);
  const familyVisible = familyMemberCount > 0;
  const effectiveTab = tab === 'family' && !familyVisible ? 'overview' : tab;

  const catalogKey = normalizePath(directory) ?? directory ?? '';
  const catalog = usePiCatalogStore((state) => state.directories.get(catalogKey));
  const loadedSkills = useLoadedSkills(sessionId, directory, catalog?.skills ?? []);

  const browserEntries = React.useMemo(() => buildBrowserEntries(records), [records]);
  const fileActivity = React.useMemo(() => aggregateFileActivity(records), [records]);
  const commandActivity = React.useMemo(() => aggregateCommandActivity(records), [records]);
  const evolutionSteps = React.useMemo(() => buildEvolutionSteps(records), [records]);
  const contextEvents = React.useMemo(
    () => mergeContextEvents(serverBreakdown?.events, evolutionSteps, records),
    [evolutionSteps, records, serverBreakdown?.events],
  );
  const partialTailCount = stats && stats.totalMessages > records.length ? records.length : null;

  const tabItems = React.useMemo<SortableTabsStripItem[]>(() => {
    const items: SortableTabsStripItem[] = [
      { id: 'overview', label: t(TAB_KEYS.overview) },
      {
        id: 'browser',
        label: t(TAB_KEYS.browser),
        accessory: <span className="tabular-nums">{records.length}</span>,
      },
      { id: 'activity', label: t(TAB_KEYS.activity) },
    ];
    if (familyVisible) {
      items.push({
        id: 'family',
        label: t(TAB_KEYS.family),
        accessory: <span className="tabular-nums">{familyMemberCount}</span>,
      });
    }
    return items;
  }, [familyMemberCount, familyVisible, records.length, t]);

  const selectTab = (id: string): void => {
    if (id !== 'overview' && id !== 'browser' && id !== 'activity' && id !== 'family') return;
    setTab(id);
    if (id !== 'browser') setFocusedMessageId(null);
  };

  const openFile = (path: string): void => {
    const owner = directory ?? (getDirectoryForFilePath('', path) || '/');
    openContextFile(owner, path);
  };

  const showDetails = (messageId: string): void => {
    setFocusedMessageId(messageId);
    setTab('browser');
  };

  const compactButton = (
    <Button
      variant="outline"
      size="sm"
      className="h-7 shrink-0 gap-1.5 px-2"
      disabled={compactDisabled}
      aria-label={compacting || isCompacting ? t('contextInspector.action.compacting') : t('contextInspector.action.compact')}
      onClick={() => void handleCompact()}
    >
      {compacting || isCompacting
        ? <Spinner className="size-3.5" />
        : <Icon name="fullscreen-exit" className="size-3.5" />}
      <span>{compacting || isCompacting ? t('contextInspector.action.compacting') : t('contextInspector.action.compact')}</span>
    </Button>
  );

  if (!sessionId) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center typography-ui-label text-muted-foreground">
        {t('contextSidebar.empty.openSession')}
      </div>
    );
  }

  return (
    <ScrollableOverlay outerClassName="h-full" className="bg-background">
      {inPanelHeader ? (
        <ContextPanelHeaderToolbar>
          <div className="flex min-w-0 flex-1 items-center gap-2 ps-1.5 pe-1">
            <span dir="auto" className="min-w-0 flex-1 truncate typography-ui-label text-foreground" title={title}>
              {title}
            </span>
            {compactButton}
          </div>
        </ContextPanelHeaderToolbar>
      ) : null}
      <div className="mx-auto w-full max-w-[52rem] px-4 py-5">
        <div className="mb-4 flex items-center gap-2">
          {inPanelHeader ? null : (
            <h2 dir="auto" className="min-w-0 flex-1 truncate typography-ui-header font-semibold text-foreground tr-ui-start-align">
              {title}
            </h2>
          )}
          {inPanelHeader ? null : compactButton}
        </div>
        <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 typography-micro text-muted-foreground">
          <span>{providerModel.providerName} / {providerModel.modelName}</span>
          {session?.time.created ? (
            <>
              <span className="h-3 w-px bg-border" aria-hidden />
              <span>{formatDateTime(session.time.created, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
            </>
          ) : null}
        </div>
        <div className="mb-4">
          <SortableTabsStrip
            items={tabItems}
            activeId={effectiveTab}
            onSelect={selectTab}
            layoutMode="fit"
            variant="active-pill"
            intrinsicWidth
            pillSize="form"
            className="h-8 w-fit max-w-full"
          />
        </div>
        {effectiveTab === 'overview' ? (
          <ContextOverviewTab
            key={scopeKey}
            records={records}
            view={view}
            serverBreakdown={serverBreakdown}
            stats={stats}
            statsError={statsError}
            reserveTokens={reserveTokens}
            contextWindow={contextWindow}
            onViewDetails={showDetails}
            onOpenFile={openFile}
            onOpenSettings={(page) => openSettingsAt(page)}
            loadedSkillCount={loadedSkills.length}
          />
        ) : null}
        {effectiveTab === 'browser' ? (
          <ContextBrowserTab
            entries={browserEntries}
            focusedMessageId={focusedMessageId}
            partialTailCount={partialTailCount}
            key={`${directory ?? ''}\0${sessionId ?? ''}`}
          />
        ) : null}
        {effectiveTab === 'activity' ? (
          <ContextActivityTab
            events={contextEvents}
            files={fileActivity}
            commands={commandActivity}
            partialTailCount={partialTailCount}
            onOpenFile={openFile}
          />
        ) : null}
        {effectiveTab === 'family' ? (
          <ContextFamilyTab
            sessionTitle={title}
            parentTitle={session?.parentID
              ? sessions.find((candidate) => candidate.id === session.parentID)?.title
                ?? t('contextInspector.family.parent')
              : null}
            rows={subagentRows}
            piSubagents={piSubagents.subagents}
            queuedNotes={queuedNotes}
            contextUsage={view && view.percentUsed !== null && view.contextWindow > 0
              ? { tokens: view.totalTokens, contextWindow: view.contextWindow, percent: view.percentUsed }
              : null}
            onOpenChild={(childId, label, childDirectory) => openChild(childId, label, childDirectory)}
            onOpenPiSubagent={(childSessionId, label) => {
              if (!directory || !sessionId) return;
              openPiSubagentTab(directory, { sessionId, childSessionId, label });
            }}
          />
        ) : null}
      </div>
    </ScrollableOverlay>
  );
};
