import React from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { SessionContextRequestSnapshot } from '@pialo/contracts';
import { Spinner } from '@/components/ui/spinner';
import { useSplitPaneResize } from '@/hooks/useSplitPaneResize';
import { useTrajectoryScrollSync, type TrajectoryDetailTab } from '@/hooks/useTrajectoryController';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { formatElapsedSeconds } from './trajectoryTimelineModel';
import type {
  TrajectoryCell,
  TrajectoryLayout,
  TrajectoryRequestInfo,
} from './trajectoryTypes';
import { TrajectoryDetailPanel } from './TrajectoryDetailPanel';
import { TrajectoryKindTag } from './TrajectoryDetailSections';

const VIRTUALIZATION_THRESHOLD = 100;
const VIRTUAL_ROW_ESTIMATE_PX = 34;
const VIRTUAL_OVERSCAN_ROWS = 12;
const DEFAULT_LEFT_PERCENT = 52;
const MIN_LEFT_PERCENT = 32;
const MAX_LEFT_PERCENT = 72;

type LedgerRow =
  | {
    kind: 'record';
    key: string;
    cell: TrajectoryCell;
    turn: number | null;
    turnStart: boolean;
    request?: TrajectoryRequestInfo;
    collapsibleTurn: boolean;
    hasToolChildren: boolean;
  }
  | {
    kind: 'summary';
    key: string;
    turn: number | null;
    turnStart: boolean;
    summaryKind: 'turn' | 'assistant' | 'tool';
    summaryCount: number;
    targetId: string;
  };

const buildLedgerRows = (
  layout: TrajectoryLayout,
  collapsedTurns: ReadonlySet<number>,
  collapsedAssistants: ReadonlySet<string>,
  collapsedTools: ReadonlySet<string>,
  timelineFocusIndexes: ReadonlySet<number> | null,
  searchMatchIndexes: ReadonlySet<number> | null,
): LedgerRow[] => {
  const rows: LedgerRow[] = [];
  const seenRequestIds = new Set<string>();

  const matchesActiveFilters = (cell: TrajectoryCell): boolean => {
    if (timelineFocusIndexes !== null && !timelineFocusIndexes.has(cell.index)) return false;
    if (searchMatchIndexes !== null && !searchMatchIndexes.has(cell.index)) return false;
    return true;
  };

  for (const turn of layout.turns) {
    const allTurnCells = turn.groups.flatMap((group) => group.cells);
    if (allTurnCells.length === 0) continue;

    if (searchMatchIndexes !== null || timelineFocusIndexes !== null) {
      const anyVisible = allTurnCells.some(matchesActiveFilters);
      if (!anyVisible) continue;
    }

    const collapsibleTurn = turn.turn !== null && allTurnCells.length > 1;
    const isTurnCollapsed = turn.turn !== null
      && collapsedTurns.has(turn.turn)
      && searchMatchIndexes === null
      && timelineFocusIndexes === null;

    if (isTurnCollapsed) {
      const firstCell = allTurnCells[0];
      if (firstCell) {
        rows.push({
          kind: 'record',
          key: `row:${firstCell.recordId}`,
          cell: firstCell,
          turn: turn.turn,
          turnStart: true,
          collapsibleTurn,
          hasToolChildren: false,
        });
      }
      rows.push({
        kind: 'summary',
        key: `summary:turn:${turn.turn}`,
        turn: turn.turn,
        turnStart: false,
        summaryKind: 'turn',
        summaryCount: allTurnCells.length - 1,
        targetId: String(turn.turn),
      });
      continue;
    }

    let isFirstInTurn = true;
    for (const group of turn.groups) {
      const toolCountByAssistant = new Map<string, number>();
      const subtoolCountByTool = new Map<string, number>();
      for (const cell of group.cells) {
        if (cell.kind === 'tool' && cell.parentMessageId) {
          toolCountByAssistant.set(cell.parentMessageId, (toolCountByAssistant.get(cell.parentMessageId) ?? 0) + 1);
        }
        if (cell.kind === 'subtool' && cell.parentToolId) {
          subtoolCountByTool.set(cell.parentToolId, (subtoolCountByTool.get(cell.parentToolId) ?? 0) + 1);
        }
      }

      for (const cell of group.cells) {
        if (searchMatchIndexes === null && timelineFocusIndexes === null) {
          if (cell.kind === 'tool' && cell.parentMessageId && collapsedAssistants.has(cell.parentMessageId)) {
            continue;
          }
          if (cell.kind === 'subtool' && cell.parentMessageId && collapsedAssistants.has(cell.parentMessageId)) {
            continue;
          }
          if (cell.kind === 'subtool' && cell.parentToolId && collapsedTools.has(cell.parentToolId)) {
            continue;
          }
        }
        if (!matchesActiveFilters(cell)) continue;

        let request: TrajectoryRequestInfo | undefined;
        if (cell.requestId && !seenRequestIds.has(cell.requestId)) {
          const found = layout.requestsById.get(cell.requestId);
          if (found && (cell.kind === 'message' || cell.kind === 'compacted')) {
            seenRequestIds.add(cell.requestId);
            request = found;
          }
        }

        const toolChildren = toolCountByAssistant.get(cell.recordId) ?? 0;
        const subChildren = subtoolCountByTool.get(cell.recordId) ?? 0;

        rows.push({
          kind: 'record',
          key: `row:${cell.recordId}`,
          cell,
          turn: turn.turn,
          turnStart: isFirstInTurn,
          request,
          collapsibleTurn,
          hasToolChildren: toolChildren > 0,
        });
        isFirstInTurn = false;

        if (searchMatchIndexes === null && timelineFocusIndexes === null) {
          if (cell.kind === 'message' && toolChildren > 0 && collapsedAssistants.has(cell.recordId)) {
            rows.push({
              kind: 'summary',
              key: `summary:assistant:${cell.recordId}`,
              turn: turn.turn,
              turnStart: false,
              summaryKind: 'assistant',
              summaryCount: toolChildren,
              targetId: cell.recordId,
            });
          } else if (cell.kind === 'tool' && subChildren > 0 && collapsedTools.has(cell.recordId)) {
            rows.push({
              kind: 'summary',
              key: `summary:tool:${cell.recordId}`,
              turn: turn.turn,
              turnStart: false,
              summaryKind: 'tool',
              summaryCount: subChildren,
              targetId: cell.recordId,
            });
          }
        }
      }
    }
  }
  return rows;
};

type Props = {
  layout: TrajectoryLayout;
  isWideLayout: boolean;
  collapsedTurns: ReadonlySet<number>;
  collapsedAssistants: ReadonlySet<string>;
  collapsedTools: ReadonlySet<string>;
  timelineFocusIndexes: ReadonlySet<number> | null;
  searchMatchIndexes: ReadonlySet<number> | null;
  selectedRecord: TrajectoryCell | null;
  selectedRequest: TrajectoryRequestInfo | null;
  activeTab: TrajectoryDetailTab;
  onTabChange: (tab: TrajectoryDetailTab) => void;
  codeWrapLines: boolean;
  onToggleCodeWrap: () => void;
  showUnixTime: boolean;
  onToggleUnixTime: () => void;
  serverSnapshot: SessionContextRequestSnapshot | null;
  serverLoading: boolean;
  serverError: string | null;
  fallbackSystemPrompt: string;
  hasOlderHistory: boolean;
  olderBusy: boolean;
  onLoadOlder: () => Promise<boolean>;
  focusScrollIndex: number | null;
  onFocusScrollHandled: () => void;
  onToggleTurn: (turn: number) => void;
  onToggleAssistant: (recordId: string) => void;
  onToggleTool: (recordId: string) => void;
  onSelectRecord: (recordId: string, inlineToggle?: boolean) => void;
  onSelectRequest: (requestId: string, inlineToggle?: boolean) => void;
  onOpenCall: (callId: string) => void;
  onClearSelection: () => void;
};

export const TrajectoryTable: React.FC<Props> = ({
  layout,
  isWideLayout,
  collapsedTurns,
  collapsedAssistants,
  collapsedTools,
  timelineFocusIndexes,
  searchMatchIndexes,
  selectedRecord,
  selectedRequest,
  activeTab,
  onTabChange,
  codeWrapLines,
  onToggleCodeWrap,
  showUnixTime,
  onToggleUnixTime,
  serverSnapshot,
  serverLoading,
  serverError,
  fallbackSystemPrompt,
  hasOlderHistory,
  olderBusy,
  onLoadOlder,
  focusScrollIndex,
  onFocusScrollHandled,
  onToggleTurn,
  onToggleAssistant,
  onToggleTool,
  onSelectRecord,
  onSelectRequest,
  onOpenCall,
  onClearSelection,
}) => {
  const { t } = useI18n();
  const [scrollElement, setScrollElement] = React.useState<HTMLDivElement | null>(null);
  const scrollerRef = React.useRef<HTMLDivElement | null>(null);

  const attachScroller = React.useCallback((element: HTMLDivElement | null) => {
    scrollerRef.current = element;
    setScrollElement(element);
  }, []);

  const { containerRef: splitRef, percent: leftPercent, handleProps } = useSplitPaneResize({
    defaultPercent: DEFAULT_LEFT_PERCENT,
    minPercent: MIN_LEFT_PERCENT,
    maxPercent: MAX_LEFT_PERCENT,
  });

  const rows = React.useMemo(
    () => buildLedgerRows(
      layout,
      collapsedTurns,
      collapsedAssistants,
      collapsedTools,
      timelineFocusIndexes,
      searchMatchIndexes,
    ),
    [collapsedAssistants, collapsedTools, collapsedTurns, layout, searchMatchIndexes, timelineFocusIndexes],
  );

  const hasDetailOpen = selectedRecord !== null || selectedRequest !== null;
  const virtualizationEnabled = rows.length >= VIRTUALIZATION_THRESHOLD;

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollElement,
    estimateSize: () => VIRTUAL_ROW_ESTIMATE_PX,
    overscan: VIRTUAL_OVERSCAN_ROWS,
    enabled: virtualizationEnabled && scrollElement !== null,
  });

  const findRowPosition = React.useCallback((recordIndex: number): number =>
    rows.findIndex((row) => row.kind === 'record' && row.cell.index === recordIndex),
  [rows]);

  const findRowPositionByKey = React.useCallback((rowKey: string): number =>
    rows.findIndex((row) => row.key === rowKey),
  [rows]);

  const scrollToVirtualEnd = React.useCallback(() => {
    if (rows.length > 0) {
      rowVirtualizer.scrollToIndex(rows.length - 1, { align: 'end' });
    }
  }, [rowVirtualizer, rows.length]);

  const scrollToVirtualIndex = React.useCallback((index: number, align: 'start' | 'center' = 'center') => {
    rowVirtualizer.scrollToIndex(index, { align });
  }, [rowVirtualizer]);

  const historyStartKey = rows[0]?.key ?? 'empty';
  const { handleScroll, requestOlder, olderLocalLoading } = useTrajectoryScrollSync({
    scrollerRef,
    rowCount: rows.length,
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
  });

  const parentMessage = selectedRecord?.parentMessageId
    ? (layout.cellsById.get(selectedRecord.parentMessageId) ?? null)
    : null;
  const parentTool = selectedRecord?.parentToolId
    ? (layout.cellsById.get(selectedRecord.parentToolId) ?? null)
    : null;
  const parentRequest = selectedRecord?.kind === 'message' && selectedRecord.requestId
    ? (layout.requestsById.get(selectedRecord.requestId) ?? null)
    : null;
  const requestTargetCell = selectedRequest
    ? (layout.cellsById.get(selectedRequest.targetRecordId) ?? null)
    : null;

  const detailPanel = hasDetailOpen ? (
    <TrajectoryDetailPanel
      key={selectedRequest?.id ?? selectedRecord?.recordId ?? 'none'}
      cell={selectedRecord}
      request={selectedRequest}
      parentMessage={parentMessage}
      parentTool={parentTool}
      parentRequest={parentRequest}
      requestTargetCell={requestTargetCell}
      activeTab={activeTab}
      onTabChange={onTabChange}
      codeWrapLines={codeWrapLines}
      onToggleCodeWrap={onToggleCodeWrap}
      showUnixTime={showUnixTime}
      onToggleUnixTime={onToggleUnixTime}
      serverSnapshot={serverSnapshot}
      serverLoading={serverLoading}
      serverError={serverError}
      fallbackSystemPrompt={fallbackSystemPrompt}
      inline={!isWideLayout}
      onSelectRecord={(recordId) => onSelectRecord(recordId, false)}
      onSelectRequest={(requestId) => onSelectRequest(requestId, false)}
      onOpenCall={onOpenCall}
      onClose={onClearSelection}
    />
  ) : null;

  const olderLoading = olderBusy || olderLocalLoading;

  const expandSummary = (row: Extract<LedgerRow, { kind: 'summary' }>) => {
    if (row.summaryKind === 'turn') onToggleTurn(Number(row.targetId));
    else if (row.summaryKind === 'assistant') onToggleAssistant(row.targetId);
    else onToggleTool(row.targetId);
  };

  const summaryText = (row: Extract<LedgerRow, { kind: 'summary' }>): string => {
    if (row.summaryKind === 'turn') return t('contextInspector.trajectory.summary.steps', { count: row.summaryCount });
    if (row.summaryKind === 'assistant') return t('contextInspector.trajectory.summary.toolCalls', { count: row.summaryCount });
    return t('contextInspector.trajectory.summary.subCalls', { count: row.summaryCount });
  };

  const activeTurn = selectedRequest ? selectedRequest.turn : selectedRecord?.turn ?? null;

  const renderRow = (row: LedgerRow) => {
    if (row.kind === 'summary') {
      return (
        <div
          key={row.key}
          data-collapsed-summary={row.summaryKind}
          className="border-b border-edge-muted bg-[var(--surface-subtle)]"
        >
          <button
            type="button"
            onClick={() => expandSummary(row)}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-start typography-micro text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground"
          >
            <span className="font-mono text-[0.7rem]">…</span>
            <span>{summaryText(row)}</span>
          </button>
        </div>
      );
    }

    const { cell, request } = row;
    const isSelected = selectedRecord?.recordId === cell.recordId;
    const isRequestSelected = request !== undefined && selectedRequest?.id === request.id;
    const isTurnActive = row.turn !== null && activeTurn === row.turn && !cell.isInitialSystem;
    const showInlineDetail = !isWideLayout && (isSelected || isRequestSelected);

    const requestLabel = request
      ? t(
        request.purpose === 'compaction'
          ? 'contextInspector.trajectory.request.labelCompaction'
          : 'contextInspector.trajectory.request.label',
        { request: request.number },
      )
      : null;

    const previewPrimary = (() => {
      if (cell.kind === 'tool' || cell.kind === 'subtool') {
        return cell.codeProgram ? cell.codeProgram.description : (cell.toolName ?? cell.text);
      }
      if (cell.kind === 'message') {
        if (cell.text) return cell.text;
        if (row.hasToolChildren) return t('contextInspector.trajectory.layout.toolCallOnly');
        return t('contextInspector.trajectory.record.noContent');
      }
      if (cell.kind === 'system' && cell.isInitialSystem) {
        return t('contextInspector.trajectory.layout.initialSystemPrompt');
      }
      if (cell.kind === 'compacted') {
        return cell.text || t('contextInspector.trajectory.layout.compacted');
      }
      return cell.text || t('contextInspector.trajectory.record.noContent');
    })();

    const secondaryArgs = (cell.kind === 'tool' || cell.kind === 'subtool') && !cell.codeProgram
      ? cell.toolArgsSummary
      : undefined;

    const inlineResult = cell.kind === 'tool' || cell.kind === 'subtool'
      ? cell.resultSummary || (cell.state === 'running' ? '' : t('contextInspector.trajectory.record.noOutput'))
      : undefined;

    const attachmentBadges: string[] = [];
    if (cell.kind === 'user') {
      if ((cell.imageCount ?? 0) > 0) {
        attachmentBadges.push(t('contextInspector.trajectory.layout.imageCount', { count: cell.imageCount ?? 0 }));
      }
      if ((cell.fileCount ?? 0) > 0) {
        attachmentBadges.push(t('contextInspector.trajectory.layout.fileAttachments', { count: cell.fileCount ?? 0 }));
      }
    }

    return (
      <div
        key={row.key}
        data-record-index={cell.index}
        data-record-id={cell.recordId}
        data-kind={cell.kind}
        data-error={cell.isError ? 'true' : undefined}
        data-running={cell.state === 'running' ? 'true' : undefined}
        data-selected={isSelected ? 'true' : undefined}
        className="relative border-b border-edge-muted last:border-b-0"
      >
        {request && requestLabel ? (
          <div className="flex items-center gap-1.5 border-b border-edge-muted bg-[var(--surface-background)] px-3 py-1">
            <button
              type="button"
              aria-label={requestLabel}
              aria-pressed={isRequestSelected}
              onClick={(event) => {
                event.stopPropagation();
                onSelectRequest(request.id, !isWideLayout);
              }}
              className={cn(
                'inline-flex h-5 items-center gap-1.5 rounded-full border px-2 text-[0.6875rem] font-medium transition-colors',
                isRequestSelected
                  ? 'border-primary bg-interactive-selection text-interactive-selection-foreground'
                  : 'border-edge-muted bg-[var(--surface-elevated)] text-muted-foreground hover:border-edge-strong hover:text-foreground',
              )}
            >
              <span
                className="size-1.5 shrink-0 rounded-full"
                style={{
                  backgroundColor: request.status === 'error'
                    ? 'var(--status-error)'
                    : request.status === 'running'
                      ? 'var(--status-info)'
                      : 'var(--status-success)',
                }}
              />
              <span>{requestLabel}</span>
            </button>
          </div>
        ) : null}

        <div
          role="row"
          tabIndex={0}
          aria-selected={isSelected}
          onClick={() => onSelectRecord(cell.recordId, !isWideLayout)}
          onDoubleClick={(event) => {
            if (row.hasToolChildren && cell.kind === 'message') {
              event.preventDefault();
              onToggleAssistant(cell.recordId);
            } else if (row.turnStart && row.collapsibleTurn && row.turn !== null) {
              event.preventDefault();
              onToggleTurn(row.turn);
            }
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            onSelectRecord(cell.recordId, !isWideLayout);
          }}
          className={cn(
            'relative flex min-h-[30px] cursor-pointer items-center gap-2 px-3 py-1 text-start typography-micro transition-colors',
            isSelected ? 'tr-selected' : 'hover:bg-interactive-hover',
            cell.kind === 'subtool' && 'ps-6',
          )}
        >
          {isTurnActive ? (
            <span className="absolute inset-y-0 inset-s-0 w-[2px] bg-[color-mix(in_srgb,var(--primary)_40%,transparent)]" aria-hidden />
          ) : null}
          {isSelected ? (
            <span className="absolute inset-y-0 inset-s-0 w-[2.5px] bg-primary" aria-hidden />
          ) : null}

          {row.turnStart ? (
            <span className="w-10 shrink-0 text-[0.65rem] font-medium text-muted-foreground tabular-nums">
              {row.turn === null
                ? t('contextInspector.trajectory.section.betweenTurnsShort')
                : `#${row.turn}`}
            </span>
          ) : (
            <span className="w-10 shrink-0" aria-hidden />
          )}

          <TrajectoryKindTag kind={cell.kind} compact={!isWideLayout} />

          <span
            dir={(cell.kind === 'tool' || cell.kind === 'subtool') && !cell.codeProgram ? 'ltr' : undefined}
            className="flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden"
          >
            <span
              dir={cell.kind === 'tool' || cell.kind === 'subtool' ? 'ltr' : 'auto'}
              className={cn(
                'truncate tr-ui-start-align',
                cell.isError ? 'text-[var(--status-error-text)]' : 'text-foreground',
                (cell.kind === 'tool' || cell.kind === 'subtool') && 'font-mono text-[0.72rem] font-medium',
                cell.kind === 'message' && !cell.text && 'text-muted-foreground',
              )}
            >
              {previewPrimary}
            </span>
            {secondaryArgs ? (
              <span dir="ltr" className="min-w-0 shrink truncate font-mono text-[0.7rem] text-muted-foreground">
                {secondaryArgs}
              </span>
            ) : null}
            {inlineResult !== undefined && inlineResult.length > 0 ? (
              <span
                dir="ltr"
                className={cn(
                  'min-w-0 flex-1 truncate font-mono text-[0.7rem]',
                  cell.isError ? 'text-[var(--status-error-text)]' : 'text-muted-foreground',
                )}
              >
                <span aria-hidden className="me-1 opacity-60">→</span>
                {inlineResult}
              </span>
            ) : null}
            {attachmentBadges.map((badge) => (
              <span key={badge} className="shrink-0 rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[0.65rem] text-muted-foreground">
                {badge}
              </span>
            ))}
          </span>

          <span dir="ltr" className="flex shrink-0 items-center gap-2 text-[0.6875rem] tabular-nums text-muted-foreground">
            {cell.state === 'running' ? (
              <Spinner className="size-3" />
            ) : null}
            {cell.kind === 'message' && cell.output !== undefined ? (
              <span>{t('contextInspector.trajectory.unit.tokens', { value: cell.output.toLocaleString() })}</span>
            ) : null}
            {cell.state !== 'running' && cell.timeSeconds !== null ? (
              <span>{formatElapsedSeconds(cell.timeSeconds)}</span>
            ) : null}
          </span>
        </div>

        {showInlineDetail ? (
          <div className="px-3 py-2">{detailPanel}</div>
        ) : null}
      </div>
    );
  };

  const ledgerBody = (
    <div
      ref={attachScroller}
      data-trajectory-scroll=""
      onScroll={handleScroll}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClearSelection();
      }}
      className="min-h-0 flex-1 overflow-y-auto bg-[var(--surface-elevated)] [overflow-anchor:none]"
    >
      {hasOlderHistory ? (
        <div className="border-b border-edge-muted">
          <button
            type="button"
            disabled={olderLoading}
            onClick={() => requestOlder(false)}
            className="flex w-full items-center justify-center gap-1.5 py-1.5 typography-micro text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground disabled:opacity-60"
          >
            {olderLoading ? <Spinner className="size-3" /> : null}
            <span>
              {olderLoading
                ? t('contextInspector.trajectory.history.loadingEarlier')
                : t('contextInspector.trajectory.history.loadEarlier')}
            </span>
          </button>
        </div>
      ) : null}

      {rows.length === 0 ? (
        <div className="p-4 typography-micro text-muted-foreground">
          {t('contextInspector.trajectory.record.noContent')}
        </div>
      ) : virtualizationEnabled ? (
        <div
          role="grid"
          aria-rowcount={rows.length}
          className="relative w-full"
          style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
        >
          {rowVirtualizer.getVirtualItems().map((virtualItem) => {
            const row = rows[virtualItem.index];
            if (!row) return null;
            return (
              <div
                key={row.key}
                data-index={virtualItem.index}
                ref={rowVirtualizer.measureElement}
                className="absolute inset-x-0 top-0"
                style={{ transform: `translateY(${virtualItem.start}px)` }}
              >
                {renderRow(row)}
              </div>
            );
          })}
        </div>
      ) : (
        <div role="grid" aria-rowcount={rows.length}>{rows.map(renderRow)}</div>
      )}
    </div>
  );

  if (isWideLayout) {
    return (
      <div ref={splitRef} className="flex min-h-0 flex-1">
        <div
          className="flex min-h-0 min-w-0 flex-col"
          style={hasDetailOpen ? { width: `${leftPercent}%`, flex: 'none' } : { flex: 1 }}
        >
          {ledgerBody}
        </div>
        {hasDetailOpen ? (
          <>
            <div
              role="separator"
              tabIndex={0}
              aria-orientation="vertical"
              aria-label={t('contextInspector.trajectory.details.resize')}
              aria-valuemin={MIN_LEFT_PERCENT}
              aria-valuemax={MAX_LEFT_PERCENT}
              aria-valuenow={Math.round(leftPercent)}
              title={t('contextInspector.trajectory.details.resizeTitle')}
              {...handleProps}
              className="relative w-1.5 shrink-0 cursor-col-resize touch-none select-none after:absolute after:inset-y-0 after:inset-s-1/2 after:w-px after:-translate-x-1/2 rtl:after:translate-x-1/2 after:bg-[var(--border)] hover:after:bg-primary"
            />
            <div className="min-h-0 min-w-0 flex-1">{detailPanel}</div>
          </>
        ) : null}
      </div>
    );
  }

  return <div className="flex min-h-0 flex-1 flex-col">{ledgerBody}</div>;
};
