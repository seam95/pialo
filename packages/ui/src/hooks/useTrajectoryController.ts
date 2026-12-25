import React from 'react';
import type { SessionContextBreakdown } from '@pialo/contracts';
import type { SessionMessageRecord } from '@/components/layout/context-inspector/contextInspectorModel';
import {
  buildTrajectoryLayout,
  resolveTrajectoryFocusTarget,
} from '@/components/layout/context-inspector/trajectoryModel';
import { filterTrajectoryByQuery } from '@/components/layout/context-inspector/trajectorySearch';
import {
  deriveTrajectoryTimeline,
  trajectoryTimelineFocusIndexes,
} from '@/components/layout/context-inspector/trajectoryTimelineModel';
import type {
  RequestInspectTarget,
  TrajectoryTimeRange,
  TrajectoryTimelineMode,
} from '@/components/layout/context-inspector/trajectoryTypes';
import { useSessionMessageLoader, useSessionMessageLoadState } from '@/sync/sync-context';

export type TrajectoryDetailTab =
  | 'overview'
  | 'usage'
  | 'timing'
  | 'system-prompt'
  | 'tools'
  | 'preview'
  | 'raw'
  | 'args'
  | 'result'
  | 'schema';

const EMPTY_TURN_IDS: ReadonlySet<number> = new Set();
const EMPTY_RECORD_IDS: ReadonlySet<string> = new Set();
const HISTORY_PAGE_SIZE = 50;
const BOTTOM_FOLLOW_THRESHOLD_PX = 2;
const OLDER_LOAD_THRESHOLD_PX = 48;

type ControllerOptions = {
  sessionId: string;
  directory: string | null;
  records: readonly SessionMessageRecord[];
  serverBreakdown: SessionContextBreakdown | null;
  sessionModel: { providerName: string; modelName: string } | null;
  systemPrompt: string;
  pendingFocus: RequestInspectTarget | null;
  onFocusConsumed: () => void;
};

export function useTrajectoryController({
  sessionId,
  directory,
  records,
  serverBreakdown,
  sessionModel,
  systemPrompt,
  pendingFocus,
  onFocusConsumed,
}: ControllerOptions) {
  const messageLoader = useSessionMessageLoader();
  const loadState = useSessionMessageLoadState(sessionId, directory ?? undefined);

  const [historyTailLimit, setHistoryTailLimit] = React.useState(HISTORY_PAGE_SIZE);
  const [actualDuration, setActualDuration] = React.useState(false);
  const [collapsedTurns, setCollapsedTurns] = React.useState<ReadonlySet<number>>(EMPTY_TURN_IDS);
  const [collapsedAssistants, setCollapsedAssistants] = React.useState<ReadonlySet<string>>(EMPTY_RECORD_IDS);
  const [collapsedTools, setCollapsedTools] = React.useState<ReadonlySet<string>>(EMPTY_RECORD_IDS);
  const [timelineRange, setTimelineRange] = React.useState<TrajectoryTimeRange | null>(null);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [selectedRecordId, setSelectedRecordId] = React.useState<string | null>(null);
  const [selectedRequestId, setSelectedRequestId] = React.useState<string | null>(null);
  const [activeTab, setActiveTab] = React.useState<TrajectoryDetailTab>('overview');
  const [codeWrapLines, setCodeWrapLines] = React.useState(false);
  const [showUnixTime, setShowUnixTime] = React.useState(false);
  const [focusScrollIndex, setFocusScrollIndex] = React.useState<number | null>(null);

  const pendingFocusRef = React.useRef(pendingFocus);
  const onFocusConsumedRef = React.useRef(onFocusConsumed);

  React.useEffect(() => {
    pendingFocusRef.current = pendingFocus;
  }, [pendingFocus]);

  React.useEffect(() => {
    onFocusConsumedRef.current = onFocusConsumed;
  }, [onFocusConsumed]);

  React.useEffect(() => {
    if (!directory || !sessionId) return undefined;
    return messageLoader.retainSessionHistory({ directory, sessionID: sessionId }, 'browsing');
  }, [directory, messageLoader, sessionId]);

  const layout = React.useMemo(
    () => buildTrajectoryLayout({
      records,
      serverBreakdown,
      sessionModel,
      systemPrompt,
      visibleTailLimit: historyTailLimit,
    }),
    [historyTailLimit, records, serverBreakdown, sessionModel, systemPrompt],
  );

  const timelineMode: TrajectoryTimelineMode = actualDuration ? 'duration' : 'sequence';
  const timelineModel = React.useMemo(
    () => deriveTrajectoryTimeline(layout.turns, timelineMode),
    [layout.turns, timelineMode],
  );
  const timelineFocusIndexes = React.useMemo(
    () => trajectoryTimelineFocusIndexes(timelineModel, timelineRange),
    [timelineModel, timelineRange],
  );
  const searchMatchIndexes = React.useMemo(
    () => filterTrajectoryByQuery(layout.turns, searchQuery),
    [layout.turns, searchQuery],
  );

  const hasServerOlderHistory = !loadState.complete && Boolean(loadState.cursor);
  const olderServerLoading = loadState.status === 'loading' && loadState.loadingKind === 'older';
  const hasOlderHistory = layout.hiddenPrefixCount > 0 || hasServerOlderHistory;

  const loadEarlier = React.useCallback(async (): Promise<boolean> => {
    if (layout.hiddenPrefixCount > 0) {
      setHistoryTailLimit((current) => current + HISTORY_PAGE_SIZE);
      return true;
    }
    if (directory && sessionId && hasServerOlderHistory) {
      await messageLoader.loadOlder({ directory, sessionID: sessionId });
      return true;
    }
    return false;
  }, [directory, hasServerOlderHistory, layout.hiddenPrefixCount, messageLoader, sessionId]);

  React.useEffect(() => {
    const target = pendingFocusRef.current;
    if (!target) return;
    const resolution = resolveTrajectoryFocusTarget(layout, records, target);
    if (!resolution) {
      pendingFocusRef.current = null;
      onFocusConsumedRef.current();
      return;
    }
    if (resolution.requiredTailLimit !== undefined && resolution.requiredTailLimit > historyTailLimit) {
      setHistoryTailLimit(resolution.requiredTailLimit);
      return;
    }
    pendingFocusRef.current = null;
    if (resolution.turn !== null) {
      const targetTurn = resolution.turn;
      setCollapsedTurns((current) => {
        if (!current.has(targetTurn)) return current;
        const next = new Set(current);
        next.delete(targetTurn);
        return next;
      });
    }
    if (resolution.assistantRecordId !== undefined) {
      const targetAssistant = resolution.assistantRecordId;
      setCollapsedAssistants((current) => {
        if (!current.has(targetAssistant)) return current;
        const next = new Set(current);
        next.delete(targetAssistant);
        return next;
      });
    }
    if (resolution.toolRecordId !== undefined) {
      const targetTool = resolution.toolRecordId;
      setCollapsedTools((current) => {
        if (!current.has(targetTool)) return current;
        const next = new Set(current);
        next.delete(targetTool);
        return next;
      });
    }
    const clearFiltersIfHidden = (recordIndex: number | undefined) => {
      if (recordIndex === undefined) return;
      if (searchMatchIndexes !== null && !searchMatchIndexes.has(recordIndex)) {
        setSearchQuery('');
      }
      if (timelineFocusIndexes !== null && !timelineFocusIndexes.has(recordIndex)) {
        setTimelineRange(null);
      }
    };
    if (resolution.requestId !== undefined) {
      setSelectedRequestId(resolution.requestId);
      setSelectedRecordId(null);
      setActiveTab('overview');
      const req = layout.requestsById.get(resolution.requestId);
      const cell = req ? layout.cellsById.get(req.targetRecordId) : undefined;
      if (cell) {
        clearFiltersIfHidden(cell.index);
        setFocusScrollIndex(cell.index);
      }
    } else if (resolution.recordId !== undefined) {
      setSelectedRecordId(resolution.recordId);
      setSelectedRequestId(null);
      const cell = layout.cellsById.get(resolution.recordId) ?? null;
      setActiveTab('overview');
      if (cell) {
        clearFiltersIfHidden(cell.index);
        setFocusScrollIndex(cell.index);
      }
    }
    onFocusConsumedRef.current();
  }, [historyTailLimit, layout, pendingFocus, records, searchMatchIndexes, timelineFocusIndexes]);

  const collapsibleTurnIds = React.useMemo(() => {
    const ids: number[] = [];
    for (const turn of layout.turns) {
      if (turn.turn === null) continue;
      const cellCount = turn.groups.reduce((sum, group) => sum + group.cells.length, 0);
      if (cellCount > 1) ids.push(turn.turn);
    }
    return ids;
  }, [layout.turns]);

  const collapsibleAssistantIds = React.useMemo(() => {
    const ids: string[] = [];
    for (const cell of layout.cellsById.values()) {
      if (cell.kind === 'tool' && cell.parentMessageId !== undefined && !ids.includes(cell.parentMessageId)) {
        ids.push(cell.parentMessageId);
      }
    }
    return ids;
  }, [layout.cellsById]);

  const collapsibleToolIds = React.useMemo(() => {
    const ids: string[] = [];
    for (const cell of layout.cellsById.values()) {
      if (cell.kind === 'subtool' && cell.parentToolId !== undefined && !ids.includes(cell.parentToolId)) {
        ids.push(cell.parentToolId);
      }
    }
    return ids;
  }, [layout.cellsById]);

  const allTurnsCollapsed = collapsibleTurnIds.length > 0
    && collapsibleTurnIds.every((id) => collapsedTurns.has(id));
  const allAssistantsCollapsed = collapsibleAssistantIds.length > 0
    && collapsibleAssistantIds.every((id) => collapsedAssistants.has(id));
  const allSubCallsCollapsed = collapsibleToolIds.length > 0
    && collapsibleToolIds.every((id) => collapsedTools.has(id));

  const toggleTurn = React.useCallback((turnId: number) => {
    setCollapsedTurns((current) => {
      const next = new Set(current);
      if (next.has(turnId)) next.delete(turnId);
      else next.add(turnId);
      return next;
    });
  }, []);

  const toggleAssistant = React.useCallback((recordId: string) => {
    setCollapsedAssistants((current) => {
      const next = new Set(current);
      if (next.has(recordId)) next.delete(recordId);
      else next.add(recordId);
      return next;
    });
  }, []);

  const toggleTool = React.useCallback((recordId: string) => {
    setCollapsedTools((current) => {
      const next = new Set(current);
      if (next.has(recordId)) next.delete(recordId);
      else next.add(recordId);
      return next;
    });
  }, []);

  const toggleAllTurns = React.useCallback(() => {
    setCollapsedTurns((current) => {
      const everyCollapsed = collapsibleTurnIds.length > 0 && collapsibleTurnIds.every((id) => current.has(id));
      return everyCollapsed ? EMPTY_TURN_IDS : new Set(collapsibleTurnIds);
    });
  }, [collapsibleTurnIds]);

  const toggleAllAssistants = React.useCallback(() => {
    setCollapsedAssistants((current) => {
      const everyCollapsed = collapsibleAssistantIds.length > 0 && collapsibleAssistantIds.every((id) => current.has(id));
      return everyCollapsed ? EMPTY_RECORD_IDS : new Set(collapsibleAssistantIds);
    });
  }, [collapsibleAssistantIds]);

  const toggleAllSubCalls = React.useCallback(() => {
    setCollapsedTools((current) => {
      const everyCollapsed = collapsibleToolIds.length > 0 && collapsibleToolIds.every((id) => current.has(id));
      return everyCollapsed ? EMPTY_RECORD_IDS : new Set(collapsibleToolIds);
    });
  }, [collapsibleToolIds]);

  const selectRecordById = React.useCallback((recordId: string, inlineToggle = false) => {
    setSelectedRequestId(null);
    if (inlineToggle && selectedRecordId === recordId) {
      setSelectedRecordId(null);
      return;
    }
    setSelectedRecordId(recordId);
    setActiveTab('overview');
  }, [selectedRecordId]);

  const selectRecordByIndex = React.useCallback((index: number, inlineToggle = false) => {
    const cell = layout.cellsByIndex.get(index);
    if (!cell) return;
    if (cell.turn !== null && collapsedTurns.has(cell.turn)) {
      const turnId = cell.turn;
      setCollapsedTurns((current) => {
        const next = new Set(current);
        next.delete(turnId);
        return next;
      });
    }
    if (cell.parentMessageId !== undefined && collapsedAssistants.has(cell.parentMessageId)) {
      const parentId = cell.parentMessageId;
      setCollapsedAssistants((current) => {
        const next = new Set(current);
        next.delete(parentId);
        return next;
      });
    }
    if (cell.parentToolId !== undefined && collapsedTools.has(cell.parentToolId)) {
      const parentId = cell.parentToolId;
      setCollapsedTools((current) => {
        const next = new Set(current);
        next.delete(parentId);
        return next;
      });
    }
    if (searchMatchIndexes !== null && !searchMatchIndexes.has(index)) {
      setSearchQuery('');
    }
    if (timelineFocusIndexes !== null && !timelineFocusIndexes.has(index)) {
      setTimelineRange(null);
    }
    selectRecordById(cell.recordId, inlineToggle);
    setFocusScrollIndex(index);
  }, [collapsedAssistants, collapsedTools, collapsedTurns, layout.cellsByIndex, searchMatchIndexes, selectRecordById, timelineFocusIndexes]);

  const selectRequestById = React.useCallback((requestId: string, inlineToggle = false) => {
    setSelectedRecordId(null);
    if (inlineToggle && selectedRequestId === requestId) {
      setSelectedRequestId(null);
      return;
    }
    setSelectedRequestId(requestId);
    setActiveTab('overview');
  }, [selectedRequestId]);

  const openCallByCallId = React.useCallback((callId: string) => {
    const cell = layout.cellsById.get(`tool:${callId}`);
    if (!cell) return;
    selectRecordByIndex(cell.index);
  }, [layout.cellsById, selectRecordByIndex]);

  const clearSelection = React.useCallback(() => {
    setSelectedRecordId(null);
    setSelectedRequestId(null);
  }, []);

  const selectedRecord = selectedRecordId !== null ? (layout.cellsById.get(selectedRecordId) ?? null) : null;
  const selectedRequest = selectedRequestId !== null ? (layout.requestsById.get(selectedRequestId) ?? null) : null;
  const needsServerRequestDetails = Boolean(selectedRecord?.kind === 'system' && selectedRecord.isInitialSystem)
    || ((selectedRecord?.kind === 'tool' || selectedRecord?.kind === 'subtool') && activeTab === 'schema');

  return {
    layout,
    timelineMode,
    timelineModel,
    actualDuration,
    setActualDuration,
    collapsedTurns,
    collapsedAssistants,
    collapsedTools,
    allTurnsCollapsed,
    allAssistantsCollapsed,
    allSubCallsCollapsed,
    toggleTurn,
    toggleAssistant,
    toggleTool,
    toggleAllTurns,
    toggleAllAssistants,
    toggleAllSubCalls,
    timelineRange,
    setTimelineRange,
    timelineFocusIndexes,
    searchQuery,
    setSearchQuery,
    searchMatchIndexes,
    selectedRecord,
    selectedRequest,
    selectedIndex: selectedRecord?.index ?? null,
    activeTab,
    setActiveTab,
    codeWrapLines,
    setCodeWrapLines,
    showUnixTime,
    setShowUnixTime,
    selectRecordById,
    selectRecordByIndex,
    selectRequestById,
    openCallByCallId,
    clearSelection,
    hasOlderHistory,
    olderServerLoading,
    loadEarlier,
    focusScrollIndex,
    clearFocusScrollIndex: React.useCallback(() => setFocusScrollIndex(null), []),
    needsServerRequestDetails,
  };
}

type ScrollSyncOptions = {
  scrollerRef: React.RefObject<HTMLDivElement | null>;
  rowCount: number;
  historyStartKey: string;
  hasOlderHistory: boolean;
  olderBusy: boolean;
  onLoadOlder: () => Promise<boolean>;
  focusScrollIndex: number | null;
  onFocusScrollHandled: () => void;
  virtualizationEnabled: boolean;
  scrollToVirtualEnd?: () => void;
  scrollToVirtualIndex?: (index: number, align?: 'start' | 'center') => void;
  findRowPosition?: (recordIndex: number) => number;
  findRowPositionByKey?: (rowKey: string) => number;
};

export function useTrajectoryScrollSync({
  scrollerRef,
  rowCount,
  historyStartKey,
  hasOlderHistory,
  olderBusy,
  onLoadOlder,
  focusScrollIndex,
  onFocusScrollHandled,
  virtualizationEnabled,
  scrollToVirtualEnd,
  scrollToVirtualIndex,
  findRowPosition,
  findRowPositionByKey,
}: ScrollSyncOptions) {
  const initializedRef = React.useRef(false);
  const followsTailRef = React.useRef(true);
  const loadingOlderRef = React.useRef(false);
  const olderAnchorRef = React.useRef<{ startKey: string; scrollHeight: number; scrollTop: number } | null>(null);
  const [olderLocalLoading, setOlderLocalLoading] = React.useState(false);

  const requestOlder = React.useCallback((requireTop: boolean) => {
    const pane = scrollerRef.current;
    if (!pane || !hasOlderHistory || loadingOlderRef.current || olderBusy) return;
    if (requireTop && pane.scrollTop > OLDER_LOAD_THRESHOLD_PX) return;
    loadingOlderRef.current = true;
    setOlderLocalLoading(true);
    olderAnchorRef.current = {
      startKey: historyStartKey,
      scrollHeight: pane.scrollHeight,
      scrollTop: pane.scrollTop,
    };
    void onLoadOlder().then((advanced) => {
      if (!advanced) olderAnchorRef.current = null;
    }).finally(() => {
      loadingOlderRef.current = false;
      setOlderLocalLoading(false);
    });
  }, [hasOlderHistory, historyStartKey, olderBusy, onLoadOlder, scrollerRef]);

  const handleScroll = React.useCallback((event: React.UIEvent<HTMLDivElement>) => {
    const pane = event.currentTarget;
    followsTailRef.current = pane.scrollHeight - pane.clientHeight - pane.scrollTop <= BOTTOM_FOLLOW_THRESHOLD_PX;
    requestOlder(true);
  }, [requestOlder]);

  React.useLayoutEffect(() => {
    const pane = scrollerRef.current;
    if (!pane) return;
    const anchor = olderAnchorRef.current;
    if (anchor && anchor.startKey !== historyStartKey) {
      if (virtualizationEnabled) {
        const nextIndex = findRowPositionByKey?.(anchor.startKey) ?? -1;
        if (nextIndex >= 0) scrollToVirtualIndex?.(nextIndex, 'start');
      } else {
        pane.scrollTop = anchor.scrollTop + (pane.scrollHeight - anchor.scrollHeight);
      }
      olderAnchorRef.current = null;
      followsTailRef.current = false;
      return;
    }
    if (!initializedRef.current) {
      initializedRef.current = true;
      followsTailRef.current = true;
      if (virtualizationEnabled) scrollToVirtualEnd?.();
      else pane.scrollTop = pane.scrollHeight;
      return;
    }
    if (!followsTailRef.current) return;
    if (virtualizationEnabled) scrollToVirtualEnd?.();
    else pane.scrollTop = pane.scrollHeight;
  }, [findRowPositionByKey, historyStartKey, rowCount, scrollerRef, scrollToVirtualEnd, scrollToVirtualIndex, virtualizationEnabled]);

  React.useEffect(() => {
    if (focusScrollIndex === null) return;
    const pane = scrollerRef.current;
    if (!pane) return;
    followsTailRef.current = false;
    if (virtualizationEnabled && findRowPosition && scrollToVirtualIndex) {
      const pos = findRowPosition(focusScrollIndex);
      if (pos >= 0) scrollToVirtualIndex(pos);
    } else {
      const target = pane.querySelector(`[data-record-index="${focusScrollIndex}"]`);
      if (target instanceof HTMLElement) {
        target.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      }
    }
    onFocusScrollHandled();
  }, [findRowPosition, focusScrollIndex, onFocusScrollHandled, scrollerRef, scrollToVirtualIndex, virtualizationEnabled]);

  return {
    handleScroll,
    requestOlder,
    olderLocalLoading,
  };
}
