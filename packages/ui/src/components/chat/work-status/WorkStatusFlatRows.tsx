import React from 'react';
import type { SessionTodoScope } from '@pialo/contracts';
import { toast } from 'sonner';
import { useShallow } from 'zustand/react/shallow';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { DiffCount } from '@/components/ui/diff-count';
import { HoverTooltip } from '@/components/ui/row-tooltip';
import { Spinner } from '@/components/ui/spinner';
import { useContextWindowLimits } from '@/hooks/useContextWindowLimits';
import { useDurationTickerNow } from '@/hooks/useDurationTicker';
import { useNestedGitDirectory } from '@/hooks/useNestedGitDirectory';
import { useObserveSessionTodos } from '@/hooks/useObserveSessionTodos';
import { usePiSettingsLoad } from '@/hooks/usePiSettingsLoad';
import { usePiSubagents } from '@/hooks/usePiSubagents';
import { useRuntimeAPIs } from '@/hooks/useRuntimeAPIs';
import { useSessionContextBreakdown } from '@/hooks/useSessionContextBreakdown';
import { useWorktreeBootstrapPending } from '@/hooks/useWorktreeBootstrapPending';
import { runBackgroundNetworkTask } from '@/lib/background-network';
import { isSubagentChildSession } from '@/lib/chat/subagentList';
import { sumGitDiffStats } from '@/lib/gitDiffStats';
import { getContextObligatoryMessages } from '@/lib/contextObligatoryMessages';
import { useI18n } from '@/lib/i18n';
import { normalizePath } from '@/lib/pathNormalization';
import { piClient } from '@/lib/pi/client';
import type { Message, Part } from '@/lib/pi/model';
import { resolveProjectForSessionDirectory } from '@/lib/projectResolution';
import { sessionEvents } from '@/lib/sessionEvents';
import { cn } from '@/lib/utils';
import { useGitStore } from '@/stores/useGitStore';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { usePiSettingsStore } from '@/stores/usePiSettingsStore';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { useSessionTodosEntry } from '@/stores/useSessionTodosStore';
import { useUIStore } from '@/stores/useUIStore';
import { backgroundImagesOfSessions, useBackgroundImagesStore } from '@/sync/background-images';
import { backgroundShellsOfSessions, sessionsInTree, useBackgroundShellsStore } from '@/sync/background-shells';
import { compactSession } from '@/sync/session-actions';
import { useSessionActivityStartedAt } from '@/sync/session-activity-timing';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useDirectorySync, useSession, useSessionMessageRecords, useSessionMessagesSelector } from '@/sync/sync-context';
import type { State } from '@/sync/types';
import { useMobileAppActions } from '@/apps/mobileAppContext';
import { buildContextBreakdownView, formatPercentNumber } from './contextBreakdownView';
import { computeContextUsage, computeLastReplyCacheHit, formatContextTokens } from './contextUsage';
import { useLeaveWorkStatus } from './leaveWorkStatus';
import { useReportWorkStatusPresence } from './presenceContext';
import { isWorkStatusItemVisible, type WorkStatusItemId } from './sections';
import { collectSessionImages, isSameSessionImageList } from './sessionImages';
import { formatCost } from './subagentCost';
import {
  formatTelemetryDuration,
  formatThroughputRate,
  getLatestCompletedTurnStats,
  getRunningTurnTelemetry,
  isSameRunningTurnTelemetry,
  type RunningTurnTelemetry,
} from './telemetry';
import { WorkStatusTouchContext } from './touchContext';
import { useSubagentCostRollup } from './useSubagentCostRollup';
import { useSubagentRows } from './useSubagentRows';
import {
  TodoStatusIcon,
  WorkStatusCostDetail,
  WorkStatusImagesDetail,
  WorkStatusPinnedDetail,
  WorkStatusPlanDetail,
  WorkStatusStatsDetail,
} from './WorkStatusInlineDetails';
import { ContextRing, WorkStatusRow } from './WorkStatusPrimitives';

type Props = {
  sessionId: string | null;
  directory: string | null;
  repositoryEnabled: boolean;
  itemOrder: readonly WorkStatusItemId[];
  hiddenItems: readonly string[];
};

type WorkStatusGroup = 'repo' | 'session' | 'work';

const ITEM_GROUP = {
  project: 'repo',
  branch: 'repo',
  diff: 'repo',
  context: 'session',
  cost: 'session',
  images: 'session',
  stats: 'session',
  plan: 'work',
  agents: 'work',
  jobs: 'work',
  pins: 'work',
} as const satisfies Record<WorkStatusItemId, WorkStatusGroup>;

const UNKNOWN_VALUE = '\u2014';

const resolveUsageTone = (percent: number): 'safe' | 'warn' | 'critical' => (
  percent >= 90 ? 'critical' : percent >= 80 ? 'warn' : 'safe'
);

const firstText = (parts: readonly Part[] | undefined, sessionID?: string, messageID?: string): string | null => {
  const text = (parts ?? []).find(
    (part): part is Extract<Part, { type: 'text' }> => part.type === 'text'
      && (!sessionID || part.sessionID === sessionID)
      && (!messageID || part.messageID === messageID),
  )?.text;
  if (!text) return null;
  const plain = text.replace(/^\s*(`{3,}|~{3,})[^\n]*$/gm, '').replace(/^\s*(>\s*)+/gm, '').replace(/^\s*#{1,6}\s+/gm, '').replace(/(\*\*|__|`)/g, '').replace(/\s+/g, ' ').trim();
  return plain || null;
};

const selectRunningTurnTelemetry = (messages: Message[], state: State): RunningTurnTelemetry | null =>
  getRunningTurnTelemetry(messages, (id) => state.part[id]);

const isSameContextSummary = (
  left: { contextUsage: ReturnType<typeof computeContextUsage>; hasAssistant: boolean; hasRunningCompaction: boolean },
  right: { contextUsage: ReturnType<typeof computeContextUsage>; hasAssistant: boolean; hasRunningCompaction: boolean },
): boolean => {
  if (left.hasAssistant !== right.hasAssistant || left.hasRunningCompaction !== right.hasRunningCompaction) return false;
  if (left.contextUsage === right.contextUsage) return true;
  if (!left.contextUsage || !right.contextUsage) return false;
  if (left.contextUsage.state !== right.contextUsage.state || left.contextUsage.limit !== right.contextUsage.limit) return false;
  if (left.contextUsage.state === 'measured' && right.contextUsage.state === 'measured') {
    return left.contextUsage.totalTokens === right.contextUsage.totalTokens && left.contextUsage.percent === right.contextUsage.percent;
  }
  return true;
};

const LiveElapsedSummary: React.FC<{ startedAt: number }> = ({ startedAt }) => {
  const now = useDurationTickerNow(true);
  return <span dir="ltr">{formatTelemetryDuration(Math.max(0, now - startedAt))}</span>;
};

const RowChevron: React.FC = () => {
  const touch = React.useContext(WorkStatusTouchContext);
  return (
    <Icon
      name="arrow-right-s"
      aria-hidden
      className={cn(
        'size-3.5 shrink-0 text-muted-foreground transition-opacity duration-150 motion-reduce:transition-none',
        !touch && 'opacity-0 group-hover/row:opacity-100 group-has-[:focus-visible]/row:opacity-100',
      )}
    />
  );
};

const ExpandChevron: React.FC<{ expanded: boolean }> = ({ expanded }) => {
  const touch = React.useContext(WorkStatusTouchContext);
  return (
    <Icon
      name="arrow-down-s"
      aria-hidden
      className={cn(
        'size-3.5 shrink-0 text-muted-foreground transition-[opacity,transform] motion-reduce:transition-none',
        expanded && 'rotate-180',
        !touch && (expanded
          ? 'opacity-80'
          : 'opacity-0 group-hover/row:opacity-100 group-has-[:focus-visible]/row:opacity-100'),
      )}
      style={{
        transitionDuration: 'var(--tr-motion-layout-duration)',
        transitionTimingFunction: 'var(--tr-motion-layout-easing)',
      }}
    />
  );
};

const EndSlotPlaceholder: React.FC = () => {
  const touch = React.useContext(WorkStatusTouchContext);
  if (touch) return null;
  return <span aria-hidden className="size-3.5 shrink-0" />;
};

const ContextUsageMeter: React.FC<{
  percent: number;
  tone: 'safe' | 'warn' | 'critical' | null;
  thresholdPercent: number | null;
  tooltip: React.ReactNode;
  touch: boolean;
}> = ({ percent, tone, thresholdPercent, tooltip, touch }) => {
  const clamped = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
  const fillColor = tone === 'critical'
    ? 'var(--status-error)'
    : tone === 'warn'
      ? 'var(--status-warning)'
      : 'color-mix(in srgb, var(--foreground) 36%, transparent)';
  const showTick = thresholdPercent !== null && thresholdPercent > 0 && thresholdPercent < 100;
  const meter = (
    <div
      data-context-meter=""
      className={cn(
        'relative flex items-center py-0.5',
        touch ? 'mx-2.5 mb-1.5' : 'ms-[27px] me-[26px] mb-1.5',
      )}
      tabIndex={tooltip ? 0 : undefined}
    >
      <div className="h-[3px] w-full overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)] dark:bg-[color-mix(in_srgb,var(--foreground)_14%,transparent)]">
        <div
          className={cn('h-full rounded-full transition-opacity duration-150 motion-reduce:transition-none', clamped > 0 && 'min-w-[3px]')}
          style={{ width: `${clamped}%`, backgroundColor: fillColor }}
        />
      </div>
      {showTick ? (
        <span
          aria-hidden
          data-context-compact-threshold=""
          className="pointer-events-none absolute top-0 bottom-0 w-0 border-s border-dashed"
          style={{
            insetInlineStart: `${thresholdPercent}%`,
            borderColor: tone === 'warn' || tone === 'critical'
              ? 'var(--status-warning)'
              : 'color-mix(in srgb, var(--foreground) 32%, transparent)',
          }}
        />
      ) : null}
    </div>
  );
  if (!tooltip) return meter;
  return (
    <HoverTooltip side="top" sideOffset={4} label={tooltip}>
      {meter}
    </HoverTooltip>
  );
};

type ExpandableItemId = 'cost' | 'stats' | 'plan' | 'pins';

const INITIAL_EXPANDED = {
  cost: false,
  stats: false,
  plan: true,
  pins: false,
} satisfies Record<ExpandableItemId, boolean>;

const joinSummaryPieces = (pieces: readonly React.ReactNode[]): React.ReactNode => {
  if (pieces.length === 0) return null;
  return (
    <span dir="auto" className="truncate">
      {pieces.map((piece, index) => (
        <React.Fragment key={index}>
          {index > 0 ? ' · ' : null}
          {piece}
        </React.Fragment>
      ))}
    </span>
  );
};

const useTreeIds = (sessionId: string, workingSessionIds: ReadonlySet<string>): ReadonlySet<string> => {
  const treeKey = useGlobalSessionsStore(React.useCallback((state) => (
    workingSessionIds.size === 0
      ? ''
      : sessionsInTree(workingSessionIds, sessionId, (id) => {
        const session = state.entityById.get(id);
        return isSubagentChildSession(session) ? session?.parentID ?? undefined : undefined;
      }).join('\n')
  ), [sessionId, workingSessionIds]));
  return React.useMemo(() => new Set(treeKey ? treeKey.split('\n') : []), [treeKey]);
};

export const WorkStatusFlatRows: React.FC<Props> = ({
  sessionId,
  directory,
  repositoryEnabled,
  itemOrder,
  hiddenItems,
}) => {
  const { t } = useI18n();
  const touch = React.useContext(WorkStatusTouchContext);
  const leaveWorkStatus = useLeaveWorkStatus();
  const mobileActions = useMobileAppActions();
  const { git } = useRuntimeAPIs();
  const openContextOverview = useUIStore((state) => state.openContextOverview);
  const openContextPanelTab = useUIStore((state) => state.openContextPanelTab);
  const openToolsHome = useUIStore((state) => state.openToolsHome);
  const isMobile = useUIStore((state) => state.isMobile);
  const piSettings = usePiSettingsStore((state) => state.settings);
  usePiSettingsLoad();

  const [expanded, setExpanded] = React.useState(INITIAL_EXPANDED);
  const [imagesExpandedSession, setImagesExpandedSession] = React.useState<string | null>(null);
  const [todosExpandedSession, setTodosExpandedSession] = React.useState<string | null>(null);
  const [compactingScope, setCompactingScope] = React.useState<string | null>(null);

  const imagesExpanded = sessionId !== null && imagesExpandedSession === sessionId;
  const showAllTodos = sessionId !== null && todosExpandedSession === sessionId;

  const toggleExpanded = (id: ExpandableItemId) => {
    setExpanded((current) => ({ ...current, [id]: !current[id] }));
  };

  const isVisible = (id: WorkStatusItemId) => isWorkStatusItemVisible(hiddenItems, id);

  const ensureStatus = useGitStore((state) => state.ensureStatus);
  const fetchStatus = useGitStore((state) => state.fetchStatus);
  const clearDiffCache = useGitStore((state) => state.clearDiffCache);
  const showRepo = repositoryEnabled && (isVisible('branch') || isVisible('diff'));
  const { gitDirectory } = useNestedGitDirectory(directory, { enabled: showRepo });
  const gitStatus = useGitStore(React.useCallback(
    (state) => (gitDirectory ? state.directories.get(gitDirectory)?.status ?? null : null),
    [gitDirectory],
  ));
  const worktreeCreationPending = useWorktreeBootstrapPending(gitDirectory);
  const [postBootstrapDir, setPostBootstrapDir] = React.useState<string | null>(null);
  const awaitingPostBootstrap = postBootstrapDir !== null && postBootstrapDir === gitDirectory;

  React.useEffect(() => {
    if (!showRepo || !gitDirectory || !git) return;
    if (worktreeCreationPending) {
      setPostBootstrapDir(gitDirectory);
      return;
    }
    if (awaitingPostBootstrap) {
      let cancelled = false;
      void runBackgroundNetworkTask(() => fetchStatus(gitDirectory, git, { force: true, silent: true, throwOnError: true }))
        .then(() => { if (!cancelled) setPostBootstrapDir((current) => (current === gitDirectory ? null : current)); })
        .catch(() => undefined);
      return () => { cancelled = true; };
    }
    void runBackgroundNetworkTask(() => ensureStatus(gitDirectory, git));
  }, [awaitingPostBootstrap, ensureStatus, fetchStatus, git, gitDirectory, showRepo, worktreeCreationPending]);

  React.useEffect(() => {
    if (!showRepo || !gitDirectory || !git) return;
    return sessionEvents.onGitRefreshHint((hint) => {
      if (normalizePath(hint.directory) !== normalizePath(gitDirectory)) return;
      if (hint.paths?.length) clearDiffCache(gitDirectory, hint.paths);
      void fetchStatus(gitDirectory, git, { silent: true });
    });
  }, [clearDiffCache, fetchStatus, git, gitDirectory, showRepo]);

  const availableWorktreesByProject = useSessionUIStore((state) => state.availableWorktreesByProject);
  const projectLabel = useProjectsStore(React.useCallback((state) => {
    const project = resolveProjectForSessionDirectory(state.projects, availableWorktreesByProject, directory);
    if (!project) return null;
    return project.label?.trim() || project.path.split('/').filter(Boolean).pop() || project.path;
  }, [availableWorktreesByProject, directory]));

  const branch = gitStatus?.current?.trim() || null;
  const ahead = gitStatus?.ahead ?? 0;
  const behind = gitStatus?.behind ?? 0;
  const changed = React.useMemo(() => {
    if (worktreeCreationPending || awaitingPostBootstrap) return null;
    const files = gitStatus?.files ?? [];
    if (files.length === 0) return null;
    const stats = gitStatus?.diffStats;
    const { additions, deletions } = sumGitDiffStats(stats);
    return { files: files.length, additions, deletions, hasStats: Boolean(stats) };
  }, [awaitingPostBootstrap, gitStatus?.diffStats, gitStatus?.files, worktreeCreationPending]);

  const { context: contextLimit } = useContextWindowLimits(sessionId, directory ?? undefined);
  const contextSummary = useSessionMessagesSelector(
    sessionId ?? '',
    directory ?? undefined,
    React.useCallback((messages: Message[]) => ({
      contextUsage: computeContextUsage(messages, contextLimit),
      hasAssistant: messages.some((message) => message.role === 'assistant'),
      hasRunningCompaction: messages.some((message) => message.role === 'compaction' && message.status === 'running'),
    }), [contextLimit]),
    isSameContextSummary,
    false,
  );
  const sessionStatus = useDirectorySync(
    React.useCallback((state: State) => sessionId
      ? state.session_status[sessionId]?.type ?? (state.sessionStatusReady && !state.sessionStatusInvalidated?.[sessionId] ? 'idle' : 'unknown')
      : 'unknown', [sessionId]),
    directory ?? undefined,
  );
  const sessionBusy = sessionStatus === 'busy' || sessionStatus === 'retry';
  const settled = Boolean(sessionId) && sessionStatus === 'idle';
  const ownBreakdown = useSessionContextBreakdown(sessionId, directory, { enabled: isVisible('context') });
  const liveTotalTokens = contextSummary.contextUsage?.state === 'measured' ? contextSummary.contextUsage.totalTokens : null;
  const breakdownView = React.useMemo(
    () => (ownBreakdown.breakdown ? buildContextBreakdownView(ownBreakdown.breakdown, liveTotalTokens) : null),
    [liveTotalTokens, ownBreakdown.breakdown],
  );
  const isCompacted = contextSummary.contextUsage?.state === 'compacted' || ownBreakdown.breakdown?.compacted === true;
  const effectivePercent = isCompacted
    ? null
    : (breakdownView?.percentUsed ?? (contextSummary.contextUsage?.state === 'measured' ? contextSummary.contextUsage.percent : null));
  const effectiveUsed = isCompacted
    ? null
    : (breakdownView ? breakdownView.totalTokens : (contextSummary.contextUsage?.state === 'measured' ? contextSummary.contextUsage.totalTokens : null));
  const effectiveLimit = (breakdownView && breakdownView.contextWindow > 0 ? breakdownView.contextWindow : null)
    ?? contextSummary.contextUsage?.limit
    ?? null;
  const usageTone = effectivePercent === null ? null : resolveUsageTone(Math.round(effectivePercent));
  const reserveTokens = piSettings?.compaction.enabled ? piSettings.compaction.reserveTokens : null;
  const autoCompactRemaining = reserveTokens !== null && effectiveUsed !== null && effectiveLimit !== null
    ? Math.max(0, effectiveLimit - effectiveUsed - reserveTokens)
    : null;
  const freeRemaining = effectiveUsed !== null && effectiveLimit !== null
    ? Math.max(0, effectiveLimit - effectiveUsed)
    : null;
  const scopeKey = `${directory ?? ''}\0${sessionId ?? ''}`;
  const compacting = compactingScope === scopeKey;
  const compactDisabled = !sessionId || !contextSummary.hasAssistant || isCompacted || sessionBusy || contextSummary.hasRunningCompaction || compacting;

  const costRollup = useSubagentCostRollup(sessionId);
  const cost = costRollup.totalCost !== null && costRollup.totalCost > 0 ? costRollup.totalCost : null;

  const imagesVisible = isVisible('images');
  const planVisible = isVisible('plan');
  const pinsVisible = isVisible('pins');
  const statsVisible = isVisible('stats');
  const agentsVisible = isVisible('agents');
  const jobsVisible = isVisible('jobs');

  const sessionImages = useSessionMessagesSelector(
    sessionId && imagesVisible ? sessionId : '',
    directory ?? undefined,
    React.useCallback((messages: Message[], state: State) => collectSessionImages(messages, state.part, directory), [directory]),
    isSameSessionImageList,
    true,
  );

  const liveTelemetry = useSessionMessagesSelector(
    sessionBusy && statsVisible ? sessionId ?? '' : '',
    directory ?? undefined,
    selectRunningTurnTelemetry,
    isSameRunningTurnTelemetry,
    false,
  );
  const liveLastReplyCacheHit = useSessionMessagesSelector(
    sessionBusy && statsVisible ? sessionId ?? '' : '',
    directory ?? undefined,
    computeLastReplyCacheHit,
    Object.is,
    false,
  );
  const records = useSessionMessageRecords(sessionId ?? '', directory ?? undefined, { enabled: settled && statsVisible });
  const settledStats = React.useMemo(() => (settled && statsVisible ? getLatestCompletedTurnStats(records) : null), [records, settled, statsVisible]);
  const lastReplyCacheHit = React.useMemo(
    () => (settled && statsVisible ? computeLastReplyCacheHit(records.map((record) => record.info)) : liveLastReplyCacheHit),
    [liveLastReplyCacheHit, records, settled, statsVisible],
  );
  const activityStartedAt = useSessionActivityStartedAt(sessionId ?? '');
  const shownStats = sessionBusy ? liveTelemetry?.completed ?? null : settledStats;
  const elapsedMs = sessionBusy ? null : settledStats?.elapsedDurationMs ?? null;

  const creationPending = useSessionUIStore((state) => (
    sessionId !== null && state.pendingDraftSends.get(sessionId)?.sessionCreated === false
  ));
  const todoScope = React.useMemo<SessionTodoScope | null>(
    () => (planVisible && sessionId && directory && !creationPending ? { sessionId, directory } : null),
    [creationPending, directory, planVisible, sessionId],
  );
  const todoEntry = useSessionTodosEntry(todoScope);
  useObserveSessionTodos(todoScope);
  const todos = todoEntry.snapshot?.todos ?? [];
  const todoDone = todos.filter((todo) => todo.status === 'completed').length;

  const subagentRows = useSubagentRows(agentsVisible ? sessionId : null, directory);
  const piSubagents = usePiSubagents(agentsVisible ? sessionId : null);
  const totalAgents = subagentRows.length + piSubagents.subagents.length;
  const busyAgents = subagentRows.filter((row) => row.busy).length
    + piSubagents.subagents.filter((item) => item.status === 'running' || item.status === 'queued').length;
  const blockedAgents = subagentRows.filter((row) => row.blocked || row.asked).length;

  const rootId = jobsVisible && sessionId ? sessionId : '';
  const shellTreeIds = useTreeIds(rootId, useBackgroundShellsStore((state) => state.sessionIds));
  const imageTreeIds = useTreeIds(rootId, useBackgroundImagesStore((state) => state.sessionIds));
  const runningShells = useBackgroundShellsStore(useShallow(React.useCallback(
    (state) => (shellTreeIds.size === 0 ? [] : backgroundShellsOfSessions(state.byId, shellTreeIds)),
    [shellTreeIds],
  )));
  const runningImages = useBackgroundImagesStore(useShallow(React.useCallback(
    (state) => (imageTreeIds.size === 0 ? [] : backgroundImagesOfSessions(state.byId, imageTreeIds)),
    [imageTreeIds],
  )));
  const runningJobsCount = jobsVisible && sessionId ? runningShells.length + runningImages.length : 0;

  const directorySession = useSession(sessionId ?? '', directory ?? undefined);
  const globalSession = useGlobalSessionsStore(React.useCallback(
    (state) => (sessionId ? state.entityById.get(sessionId) : undefined),
    [sessionId],
  ));
  const pinnedEntries = React.useMemo(() => (pinsVisible ? getContextObligatoryMessages(directorySession ?? globalSession) : []), [directorySession, globalSession, pinsVisible]);
  const loadedTexts = useDirectorySync(
    useShallow((state: State) => pinnedEntries.map((entry) => firstText(state.part[entry.id], sessionId ?? undefined, entry.id))),
    directory ?? undefined,
  );
  const [fetched, setFetched] = React.useState<{ key: string; texts: ReadonlyMap<string, string | null> }>(() => ({ key: '', texts: new Map() }));
  const fetchKey = `${sessionId ?? ''}\u0000${directory ?? ''}`;
  const fetchedTexts = fetched.key === fetchKey ? fetched.texts : null;
  const unresolvedKey = pinsVisible
    ? pinnedEntries.filter((entry, index) => loadedTexts[index] === null && !fetchedTexts?.has(entry.id)).map((entry) => entry.id).join(' ')
    : '';
  React.useEffect(() => {
    if (!pinsVisible || !sessionId || !unresolvedKey) return;
    let cancelled = false;
    const ids = unresolvedKey.split(' ');
    void Promise.all(ids.map((id) => piClient.getSessionMessage(sessionId, id, directory).then((message) => firstText(message.parts, sessionId, id)).catch(() => null)))
      .then((texts) => {
        if (cancelled) return;
        setFetched((current) => {
          const next = new Map(current.key === fetchKey ? current.texts : []);
          ids.forEach((id, index) => next.set(id, texts[index]));
          return { key: fetchKey, texts: next };
        });
      });
    return () => { cancelled = true; };
  }, [directory, fetchKey, pinsVisible, sessionId, unresolvedKey]);
  const pinned = React.useMemo(
    () => pinnedEntries.map((entry, index) => ({ id: entry.id, text: loadedTexts[index] ?? fetchedTexts?.get(entry.id) ?? null })),
    [fetchedTexts, loadedTexts, pinnedEntries],
  );

  const handleCompact = async () => {
    if (!sessionId || compactDisabled) return;
    setCompactingScope(scopeKey);
    try {
      await compactSession(sessionId, null, directory);
    } catch (error) {
      toast.error(t('contextInspector.compact.error.failed', { reason: error instanceof Error ? error.message : String(error) }));
    } finally {
      setCompactingScope((current) => (current === scopeKey ? null : current));
    }
  };

  const renderers = {
    project: () => projectLabel ? (
      <WorkStatusRow
        icon="folder"
        label={t('chat.workStatus.item.project')}
        value={(
          <>
            <span dir="auto" className="truncate font-normal text-muted-foreground">{projectLabel}</span>
            <EndSlotPlaceholder />
          </>
        )}
      />
    ) : null,
    branch: () => repositoryEnabled && branch ? (
      <WorkStatusRow
        icon="git-branch"
        label={t('chat.workStatus.item.branch')}
        value={(
          <>
            <span dir="ltr" className="truncate font-normal text-foreground">{branch}</span>
            {ahead > 0 || behind > 0 ? (
              <span dir="ltr" className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
                {ahead > 0 ? `↑${ahead}` : ''}{ahead > 0 && behind > 0 ? ' ' : ''}{behind > 0 ? `↓${behind}` : ''}
              </span>
            ) : null}
            <RowChevron />
          </>
        )}
        onClick={mobileActions
          ? () => { mobileActions.openChanges(); leaveWorkStatus?.('tools'); }
          : directory ? () => { openContextPanelTab(directory, { mode: 'diff', diffScope: 'working' }); leaveWorkStatus?.('tools'); } : undefined}
        ariaLabel={t('chat.workStatus.action.openGit')}
      />
    ) : null,
    diff: () => repositoryEnabled && changed ? (
      <WorkStatusRow
        icon="file-diff"
        label={t('chat.workStatus.item.diff')}
        value={(
          <>
            {changed.hasStats && (changed.additions > 0 || changed.deletions > 0)
              ? <DiffCount added={changed.additions} removed={changed.deletions} />
              : <span>{changed.files}</span>}
            <RowChevron />
          </>
        )}
        onClick={mobileActions
          ? () => { mobileActions.openChanges(); leaveWorkStatus?.('tools'); }
          : directory ? () => { openContextPanelTab(directory, { mode: 'diff', diffScope: 'working' }); leaveWorkStatus?.('tools'); } : undefined}
        ariaLabel={t('chat.workStatus.action.openChanges')}
      />
    ) : null,
    context: () => {
      if (!sessionId && effectivePercent === null && ownBreakdown.error === null) return null;
      const ringColor = usageTone === 'critical' ? 'var(--status-error)' : usageTone === 'warn' ? 'var(--status-warning)' : 'var(--foreground)';
      const showHighWater = Boolean(sessionId) && !isCompacted && (usageTone === 'warn' || usageTone === 'critical');
      const canOpenDesktop = !mobileActions && !isMobile && Boolean(directory);
      const usageSummary = effectiveUsed !== null && effectiveLimit !== null && effectiveLimit > 0
        ? `${formatContextTokens(effectiveUsed)} / ${formatContextTokens(effectiveLimit)}`
        : null;
      const showMeter = effectivePercent !== null || (effectiveLimit !== null && effectiveLimit > 0);
      const thresholdPercent = reserveTokens !== null && effectiveLimit !== null && effectiveLimit > 0
        ? Math.max(0, Math.min(100, ((effectiveLimit - reserveTokens) / effectiveLimit) * 100))
        : null;
      const meterTooltip = autoCompactRemaining !== null
        ? t('contextInspector.window.toAutoCompact', { tokens: formatContextTokens(autoCompactRemaining) })
        : freeRemaining !== null
          ? t('contextInspector.window.free', { tokens: formatContextTokens(freeRemaining) })
          : null;
      return (
        <div data-work-status-item="context">
          <WorkStatusRow
            leading={<ContextRing percent={isCompacted ? 0 : (effectivePercent ?? 0)} arcColor={ringColor} className="size-3.5 text-muted-foreground" />}
            label={t('chat.workStatus.item.context')}
            value={(
              <>
                <span className={cn(usageTone === 'critical' && 'text-[var(--status-error-text)]', usageTone === 'warn' && 'text-[var(--status-warning-text)]')}>
                  {effectivePercent !== null ? `${formatPercentNumber(effectivePercent)}%` : UNKNOWN_VALUE}
                </span>
                {usageSummary ? (
                  <span dir="ltr" className="text-xs font-normal text-muted-foreground tabular-nums">{usageSummary}</span>
                ) : null}
                {canOpenDesktop ? <RowChevron /> : <EndSlotPlaceholder />}
              </>
            )}
            onClick={canOpenDesktop && directory ? () => { openContextOverview(directory); leaveWorkStatus?.('tools'); } : undefined}
            ariaLabel={canOpenDesktop ? t('chat.workStatus.action.openContext') : undefined}
          />
          {showMeter ? (
            <ContextUsageMeter
              percent={isCompacted ? 0 : (effectivePercent ?? 0)}
              tone={usageTone}
              thresholdPercent={thresholdPercent}
              tooltip={meterTooltip}
              touch={touch}
            />
          ) : null}
          {showHighWater ? (
            <div
              data-high-water-compact=""
              className={cn(
                'my-1 flex items-center justify-between gap-2 rounded-md px-2 py-1',
                touch ? 'mx-2.5' : 'ms-[27px] me-[26px]',
              )}
              style={usageTone === 'critical'
                ? { backgroundColor: 'var(--status-error-background)', color: 'var(--status-error-text)' }
                : { backgroundColor: 'var(--status-warning-background)', color: 'var(--status-warning-text)' }}
            >
              <span className="truncate text-xs tabular-nums">
                {autoCompactRemaining !== null
                  ? t('contextInspector.window.toAutoCompact', { tokens: formatContextTokens(autoCompactRemaining) })
                  : t('contextInspector.window.free', { tokens: formatContextTokens(freeRemaining ?? 0) })}
              </span>
              <Button variant="outline" size="xs" disabled={compactDisabled} onClick={() => void handleCompact()}>
                {compacting || contextSummary.hasRunningCompaction ? <Spinner className="size-3" /> : <Icon name="fullscreen-exit" className="size-3" />}
                <span>{compacting || contextSummary.hasRunningCompaction ? t('contextInspector.action.compacting') : t('contextInspector.action.compact')}</span>
              </Button>
            </div>
          ) : null}
        </div>
      );
    },
    cost: () => {
      if (cost === null) return null;
      const isExpanded = expanded.cost;
      return (
        <>
          <WorkStatusRow
            icon="sparkling-2"
            label={t('chat.workStatus.item.cost')}
            value={<><span>{formatCost(cost)}</span><ExpandChevron expanded={isExpanded} /></>}
            expanded={isExpanded}
            onClick={() => toggleExpanded('cost')}
          />
          {isExpanded ? <WorkStatusCostDetail rollup={costRollup} touch={touch} /> : null}
        </>
      );
    },
    images: () => {
      if (!sessionId || sessionImages.length === 0) return null;
      return (
        <>
          <WorkStatusRow
            icon="image"
            label={t('chat.workStatus.item.images')}
            value={<><span>{sessionImages.length}</span><ExpandChevron expanded={imagesExpanded} /></>}
            expanded={imagesExpanded}
            onClick={() => setImagesExpandedSession((current) => (current === sessionId ? null : sessionId))}
          />
          {imagesExpanded ? (
            <WorkStatusImagesDetail
              items={sessionImages}
              sessionId={sessionId}
              directory={directory}
              touch={touch}
              onLeave={leaveWorkStatus}
            />
          ) : null}
        </>
      );
    },
    stats: () => {
      if (!sessionId || (!sessionBusy && !settledStats && lastReplyCacheHit === null)) return null;
      const isExpanded = expanded.stats;
      let summary: React.ReactNode;
      if (sessionBusy) {
        const pieces: React.ReactNode[] = [];
        const liveRate = liveTelemetry?.completed?.generationTokensPerSecond ?? null;
        if (liveRate !== null) pieces.push(<span key="rate" dir="ltr">{formatThroughputRate(liveRate)}</span>);
        else if (liveTelemetry?.completed === null || liveTelemetry === null) pieces.push(t('chat.workStatus.telemetry.generating'));
        if (activityStartedAt !== undefined) pieces.push(<LiveElapsedSummary key="elapsed" startedAt={activityStartedAt} />);
        summary = joinSummaryPieces(pieces);
      } else {
        const pieces: React.ReactNode[] = [];
        if (shownStats?.generationTokensPerSecond !== null && shownStats?.generationTokensPerSecond !== undefined) {
          pieces.push(<span key="rate" dir="ltr">{formatThroughputRate(shownStats.generationTokensPerSecond)}</span>);
        }
        if (elapsedMs !== null) {
          pieces.push(<span key="elapsed" dir="ltr">{formatTelemetryDuration(elapsedMs)}</span>);
        }
        summary = pieces.length > 0
          ? joinSummaryPieces(pieces)
          : lastReplyCacheHit !== null
            ? `${lastReplyCacheHit.toFixed(1)}%`
            : UNKNOWN_VALUE;
      }
      return (
        <>
          <WorkStatusRow
            icon="bar-chart-2"
            label={t('chat.workStatus.item.stats')}
            value={<>{summary}<ExpandChevron expanded={isExpanded} /></>}
            expanded={isExpanded}
            tooltip={!sessionBusy && settledStats?.previousTurn ? t('chat.workStatus.telemetry.previousTurn') : undefined}
            onClick={() => toggleExpanded('stats')}
          />
          {isExpanded ? (
            <WorkStatusStatsDetail
              shown={shownStats}
              elapsedMs={elapsedMs}
              lastReplyCacheHit={lastReplyCacheHit}
              previousTurn={Boolean(settledStats?.previousTurn)}
              runningStartedAt={sessionBusy ? activityStartedAt : undefined}
              touch={touch}
            />
          ) : null}
        </>
      );
    },
    plan: () => {
      if (!todoScope || (todos.length === 0 && todoEntry.status !== 'error')) return null;
      const isExpanded = expanded.plan;
      const activeTodo = !isExpanded ? todos.find((todo) => todo.status === 'in_progress') ?? null : null;
      return (
        <>
          <WorkStatusRow
            icon="list-check-2"
            label={t('chat.workStatus.item.plan')}
            value={(
              <>
                <span className={cn(todoEntry.status === 'error' && 'text-[var(--status-error-text)]')}>
                  {todoEntry.status === 'error' ? t('chat.workStatus.tasks.loadFailed') : `${todoDone}/${todos.length}`}
                </span>
                <ExpandChevron expanded={isExpanded} />
              </>
            )}
            expanded={isExpanded}
            onClick={() => toggleExpanded('plan')}
          />
          {!isExpanded && activeTodo ? (
            <div data-work-status-plan-preview="">
              {touch ? (
                <WorkStatusRow
                  leading={<TodoStatusIcon status={activeTodo.status} />}
                  label={activeTodo.activeForm}
                  labelDir="auto"
                  tooltip={activeTodo.content}
                  className="ps-7"
                />
              ) : (
                <div className="tr-status-reveal flex items-stretch gap-2 ps-1.5 pe-1.5">
                  <span aria-hidden className="flex w-[13px] shrink-0 flex-col items-center">
                    <span className="h-1.5 w-px bg-[var(--tr-edge-muted)]" />
                    <TodoStatusIcon status={activeTodo.status} />
                  </span>
                  <HoverTooltip
                    side="top"
                    sideOffset={4}
                    contentClassName="max-w-[min(320px,calc(100vw-24px))] whitespace-normal break-words text-start"
                    label={activeTodo.content}
                  >
                    <span dir="auto" className="min-w-0 flex-1 truncate py-0.5 text-xs leading-4 text-foreground tr-ui-start-align" tabIndex={0}>
                      {activeTodo.activeForm}
                    </span>
                  </HoverTooltip>
                </div>
              )}
            </div>
          ) : null}
          {isExpanded ? (
            <WorkStatusPlanDetail
              scope={todoScope}
              entry={todoEntry}
              directory={directory}
              showAll={showAllTodos}
              onToggleShowAll={() => {
                if (!sessionId) return;
                setTodosExpandedSession((current) => (current === sessionId ? null : sessionId));
              }}
              touch={touch}
              onLeave={leaveWorkStatus}
            />
          ) : null}
        </>
      );
    },
    agents: () => {
      if (totalAgents <= 0) return null;
      const canOpenDesktop = !mobileActions && !isMobile && Boolean(directory);
      const hasBlocked = blockedAgents > 0;
      return (
        <WorkStatusRow
          icon={hasBlocked ? 'alert' : 'ai-agent'}
          iconColor={hasBlocked ? 'var(--status-warning)' : undefined}
          label={t('chat.workStatus.item.agents')}
          value={(
            <>
              <span
                dir="ltr"
                className={cn(hasBlocked && 'text-[var(--status-warning-text)]')}
                data-subagents-blocked-count={hasBlocked ? blockedAgents : undefined}
              >
                {hasBlocked ? `${blockedAgents}!` : busyAgents > 0 ? `${busyAgents}/${totalAgents}` : totalAgents}
              </span>
              {canOpenDesktop ? <RowChevron /> : <EndSlotPlaceholder />}
            </>
          )}
          onClick={canOpenDesktop && directory ? () => {
            openToolsHome(directory);
            leaveWorkStatus?.('tools');
          } : undefined}
        />
      );
    },
    jobs: () => {
      if (runningJobsCount <= 0) return null;
      const canOpenDesktop = !mobileActions && !isMobile && Boolean(directory);
      return (
        <WorkStatusRow
          icon="square-activity"
          label={t('chat.workStatus.item.jobs')}
          value={<><span>{runningJobsCount}</span>{canOpenDesktop ? <RowChevron /> : <EndSlotPlaceholder />}</>}
          onClick={canOpenDesktop && directory ? () => { openContextPanelTab(directory, { mode: 'tasks', dedupeKey: 'tasks' }); leaveWorkStatus?.('tools'); } : undefined}
        />
      );
    },
    pins: () => {
      if (pinned.length === 0) return null;
      const isExpanded = expanded.pins;
      return (
        <>
          <WorkStatusRow
            icon="pushpin"
            label={t('chat.workStatus.item.pins')}
            value={<><span>{pinned.length}</span><ExpandChevron expanded={isExpanded} /></>}
            expanded={isExpanded}
            onClick={() => toggleExpanded('pins')}
          />
          {isExpanded ? (
            <WorkStatusPinnedDetail
              sessionId={sessionId}
              directory={directory}
              pinned={pinned}
              touch={touch}
              onLeave={leaveWorkStatus}
            />
          ) : null}
        </>
      );
    },
  } satisfies Record<WorkStatusItemId, () => React.ReactNode>;

  const visibleEntries = itemOrder
    .filter((id) => isVisible(id))
    .map((id) => ({ id, node: renderers[id]() }))
    .filter((entry): entry is { id: WorkStatusItemId; node: React.ReactElement } => entry.node !== null);

  const renderedItems = visibleEntries.map(({ id, node }, index) => {
    const prevGroup = index > 0 ? ITEM_GROUP[visibleEntries[index - 1].id] : null;
    const startsNewGroup = prevGroup !== null && ITEM_GROUP[id] !== prevGroup;
    return (
      <div
        key={id}
        data-work-status-section={id}
        data-work-status-group-start={startsNewGroup ? 'true' : undefined}
        className={cn(startsNewGroup && 'mt-1.5')}
      >
        {node}
      </div>
    );
  });

  useReportWorkStatusPresence('flat', renderedItems.length > 0);

  return (
    <div className="flex flex-col" data-work-status-flat-rows="true">
      {renderedItems}
      {!sessionId ? (
        <p className="px-2 py-2 typography-meta text-muted-foreground" data-work-status-empty-session="true">
          {t('chat.workStatus.emptySessionHint')}
        </p>
      ) : null}
    </div>
  );
};
