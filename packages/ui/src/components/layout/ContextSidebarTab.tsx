import React from 'react';
import { toast } from 'sonner';

import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { SortableTabsStrip, type SortableTabsStripItem } from '@/components/ui/sortable-tabs-strip';
import { buildContextBreakdownView, type ContextBreakdownRow, type ContextBreakdownView } from '@/components/chat/work-status/contextBreakdownView';
import { DEFAULT_CONTEXT_LIMIT } from '@/components/chat/work-status/contextUsage';
import { usePiSettingsLoad } from '@/hooks/usePiSettingsLoad';
import { useSessionContextBreakdown } from '@/hooks/useSessionContextBreakdown';
import { useSessionStats } from '@/hooks/useSessionStats';
import { useI18n } from '@/lib/i18n';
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
import { ContextCompactPopover } from './context-inspector/ContextCompactPopover';
import { ContextRequestTab } from './context-inspector/ContextRequestTab';
import type { RequestInspectTarget } from './context-inspector/contextInspectorModel';
import { useSubagentRows } from '@/components/chat/work-status/useSubagentRows';
import { useLoadedSkills } from '@/components/chat/work-status/sessionContextGroups';
import { usePiCatalogStore } from '@/stores/piCatalog';
import { normalizePath } from '@/lib/pathNormalization';
import { useOpenChildSession } from '@/components/chat/work-status/useOpenChildSession';
import { usePiSubagents } from '@/hooks/usePiSubagents';
import { useSubsessionQueuedNotes } from '@/hooks/useSubsessionQueuedNotes';
import { openPiSubagentTab } from '@/components/chat/subagents/panel';

type ContextPanelView = 'overview' | 'request';

const VIEW_KEYS = {
  overview: 'contextInspector.view.overview',
  request: 'contextInspector.view.request',
} as const;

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

const FamilyList: React.FC<{
  sessionTitle: string;
  parentTitle: string | null;
  subagentRows: ReturnType<typeof useSubagentRows>;
  piSubagents: ReturnType<typeof usePiSubagents>['subagents'];
  queuedNotes: ReturnType<typeof useSubsessionQueuedNotes>;
  onOpenChild: (childId: string, label: string, directory?: string) => void;
  onOpenPiSubagent: (childSessionId: string, label: string) => void;
}> = ({ sessionTitle, parentTitle, subagentRows, piSubagents, queuedNotes, onOpenChild, onOpenPiSubagent }) => {
  const { t } = useI18n();
  const hasRows = parentTitle !== null || subagentRows.length > 0 || piSubagents.length > 0 || (queuedNotes?.notes.length ?? 0) > 0;
  if (!hasRows) {
    return <div className="typography-micro text-muted-foreground">{t('contextInspector.family.empty')}</div>;
  }
  return (
    <div className="space-y-0.5">
      <div className="flex items-center gap-2 py-0.5 typography-micro text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">{t('contextInspector.family.current')}: {sessionTitle}</span>
      </div>
      {parentTitle !== null ? (
        <div className="flex items-center gap-2 py-0.5 typography-micro text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">{t('contextInspector.family.parent')}: {parentTitle}</span>
        </div>
      ) : null}
      {subagentRows.map((row) => {
        const status = row.done
          ? 'contextInspector.family.status.completed'
          : row.failed
            ? 'contextInspector.family.status.failed'
            : row.busy
              ? 'contextInspector.family.status.running'
              : 'contextInspector.family.status.waiting';
        return (
          <button
            key={row.child.id}
            type="button"
            aria-label={row.child.title}
            onClick={() => onOpenChild(row.child.id, row.child.title, row.child.directory)}
            className="flex w-full items-center gap-2 py-0.5 text-start typography-micro text-muted-foreground hover:text-foreground"
          >
            <span className="min-w-0 flex-1 truncate">{row.child.title}</span>
            <span className="shrink-0">{t(status)}</span>
          </button>
        );
      })}
      {piSubagents.map((subagent) => (
        <button
          key={subagent.childSessionId}
          type="button"
          aria-label={subagent.description}
          onClick={() => onOpenPiSubagent(subagent.childSessionId, subagent.description)}
          className="flex w-full items-center gap-2 py-0.5 text-start typography-micro text-muted-foreground hover:text-foreground"
        >
          <span className="min-w-0 flex-1 truncate">{subagent.description}</span>
          <span className="shrink-0">{subagent.role}</span>
        </button>
      ))}
      {(queuedNotes?.notes ?? []).map((note) => (
        <div key={note.noteId} className="flex items-center gap-2 py-0.5 typography-micro text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">{t('contextInspector.family.queuedNote', { title: note.title, excerpt: note.excerpt })}</span>
        </div>
      ))}
    </div>
  );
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
  const [viewState, setViewState] = React.useState<{ scope: string; view: ContextPanelView }>({ scope: '', view: 'overview' });
  const [stepState, setStepState] = React.useState<{ scope: string; stepId: string }>({ scope: '', stepId: 'current' });
  const [focusState, setFocusState] = React.useState<{ scope: string; target: RequestInspectTarget | null }>({ scope: '', target: null });
  const [compactingScope, setCompactingScope] = React.useState<string | null>(null);
  const [contentWidth, setContentWidth] = React.useState(0);

  const view = viewState.scope === scopeKey ? viewState.view : 'overview';
  const stepId = stepState.scope === scopeKey ? stepState.stepId : 'current';
  const pendingFocus = focusState.scope === scopeKey ? focusState.target : null;
  const compacting = compactingScope === scopeKey;
  const isWideLayout = contentWidth >= 720;
  const iconOnlyCompact = contentWidth > 0 && contentWidth < 320;

  const setView = React.useCallback((next: ContextPanelView) => {
    setViewState({ scope: scopeKey, view: next });
  }, [scopeKey]);
  const setStepId = React.useCallback((next: string) => {
    setStepState({ scope: scopeKey, stepId: next });
  }, [scopeKey]);
  const setPendingFocus = React.useCallback((target: RequestInspectTarget | null) => {
    setFocusState({ scope: scopeKey, target });
  }, [scopeKey]);

  const sectionRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const element = sectionRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      setContentWidth(width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [sessionId]);

  React.useEffect(() => {
    setStepId('current');
    setPendingFocus(null);
  }, [setPendingFocus, setStepId, scopeKey]);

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

  const handleCompact = React.useCallback((instructions?: string) => {
    if (!sessionId || compactDisabled) return;
    setCompactingScope(scopeKey);
    void compactSession(sessionId, null, directory, instructions).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error);
      toast.error(t('contextInspector.compact.error.failed', { reason }));
    }).finally(() => {
      setCompactingScope((current) => (current === scopeKey ? null : current));
    });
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

  const breakdownView = React.useMemo<ContextBreakdownView | null>(() => {
    if (!sessionId) return null;
    if (serverBreakdown) return buildContextBreakdownView(serverBreakdown, liveTokens);
    const buckets = estimateBuckets(records, systemPrompt);
    return fallbackView(buckets, contextWindow, compacted, liveTokens);
  }, [compacted, contextWindow, liveTokens, records, serverBreakdown, sessionId, systemPrompt]);

  const catalogKey = normalizePath(directory) ?? directory ?? '';
  const catalog = usePiCatalogStore((state) => state.directories.get(catalogKey));
  const loadedSkills = useLoadedSkills(sessionId, directory, catalog?.skills ?? []);
  const partialTailCount = stats && stats.totalMessages > records.length ? records.length : null;

  const openFile = React.useCallback((path: string) => {
    const owner = directory ?? (getDirectoryForFilePath('', path) || '/');
    openContextFile(owner, path);
  }, [directory, openContextFile]);

  const inspectTarget = React.useCallback((target: RequestInspectTarget) => {
    setPendingFocus(target);
    setView('request');
  }, [setPendingFocus, setView]);

  const familyMemberCount = subagentRows.length + piSubagents.subagents.length + (queuedNotes?.notes.length ?? 0) + (session?.parentID ? 1 : 0);
  const familySlot = familyMemberCount > 0 ? (
    <FamilyList
      sessionTitle={title}
      parentTitle={session?.parentID
        ? sessions.find((candidate) => candidate.id === session.parentID)?.title
          ?? t('contextInspector.family.parent')
        : null}
      subagentRows={subagentRows}
      piSubagents={piSubagents.subagents}
      queuedNotes={queuedNotes}
      onOpenChild={(childId, label, childDirectory) => openChild(childId, label, childDirectory)}
      onOpenPiSubagent={(childSessionId, label) => {
        if (!directory || !sessionId) return;
        openPiSubagentTab(directory, { sessionId, childSessionId, label });
      }}
    />
  ) : undefined;

  const viewItems = React.useMemo<SortableTabsStripItem[]>(() => [
    { id: 'overview', label: t(VIEW_KEYS.overview) },
    { id: 'request', label: t(VIEW_KEYS.request) },
  ], [t]);

  const selectView = (id: string): void => {
    if (id !== 'overview' && id !== 'request') return;
    setView(id);
  };

  const compactPopover = (
    <ContextCompactPopover
      key={scopeKey}
      disabled={compactDisabled}
      compacting={compacting || isCompacting}
      keepRecentTokens={piSettings?.compaction.keepRecentTokens ?? null}
      iconOnly={iconOnlyCompact}
      onConfirm={handleCompact}
    />
  );

  if (!sessionId) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center typography-ui-label text-muted-foreground">
        {t('contextSidebar.empty.openSession')}
      </div>
    );
  }

  return (
    <div ref={sectionRef} className="flex h-full min-h-0 flex-col bg-background">
      {inPanelHeader ? (
        <ContextPanelHeaderToolbar>
          <div className="@container/context-header flex min-w-0 flex-1 items-center gap-2 ps-1.5 pe-1">
            <SortableTabsStrip
              items={viewItems}
              activeId={view}
              onSelect={selectView}
              layoutMode="fit"
              variant="active-pill"
              intrinsicWidth
              pillSize="toolbar"
              className="h-7 w-fit max-w-full"
            />
            <div className="min-w-0 flex-1" />
            <span dir="auto" className="hidden min-w-0 max-w-56 truncate typography-ui-label text-foreground @[40rem]/context-header:block" title={title}>
              {title}
            </span>
            <span className="hidden shrink-0 typography-micro text-muted-foreground @[40rem]/context-header:block">
              {providerModel.providerName} / {providerModel.modelName}
            </span>
            {compactPopover}
          </div>
        </ContextPanelHeaderToolbar>
      ) : (
        <div className="flex min-w-0 items-center gap-2 px-4 pt-4">
          <SortableTabsStrip
            items={viewItems}
            activeId={view}
            onSelect={selectView}
            layoutMode="fit"
            variant="active-pill"
            intrinsicWidth
            pillSize="toolbar"
            className="h-7 w-fit max-w-full"
          />
          <h2 dir="auto" className="min-w-0 flex-1 truncate typography-ui-header font-semibold text-foreground tr-ui-start-align">
            {title}
          </h2>
          {compactPopover}
        </div>
      )}
      {view === 'overview' ? (
        <ScrollableOverlay outerClassName="min-h-0 flex-1" disableHorizontal>
          <div className="px-4 py-4">
            <ContextOverviewTab
              key={scopeKey}
              records={records}
              view={breakdownView}
              serverBreakdown={serverBreakdown}
              stats={stats}
              statsError={statsError}
              reserveTokens={reserveTokens}
              contextWindow={contextWindow}
              loadedSkillCount={loadedSkills.length}
              partialTailCount={partialTailCount}
              events={serverBreakdown?.events ?? []}
              familySlot={familySlot}
              onInspectTarget={inspectTarget}
              onOpenFile={openFile}
              onOpenSettings={(page) => openSettingsAt(page)}
            />
          </div>
        </ScrollableOverlay>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <ContextRequestTab
            sessionId={sessionId}
            directory={directory}
            isWideLayout={isWideLayout}
            stepId={stepId}
            pendingFocus={pendingFocus}
            onStepChange={setStepId}
            onFocusConsumed={() => setPendingFocus(null)}
          />
        </div>
      )}
    </div>
  );
};
