import React from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { SessionContextRequestSnapshot } from '@pialo/contracts';
import { Icon } from '@/components/icon/Icon';
import { Spinner } from '@/components/ui/spinner';
import { useSplitPaneResize } from '@/hooks/useSplitPaneResize';
import { useTrajectoryScrollSync, type TrajectoryDetailTab } from '@/hooks/useTrajectoryController';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import type {
  TrajectoryCell,
  TrajectoryLayout,
  TrajectoryRequestInfo,
} from './trajectoryTypes';
import { TrajectoryDetailPanel } from './TrajectoryDetailPanel';
import { TrajectoryKindTag } from './TrajectoryDetailSections';

const VIRTUALIZATION_THRESHOLD = 100;
const VIRTUAL_ROW_ESTIMATE_PX = 30;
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
  const { t, locale } = useI18n();
  const isCompactLabelLocale = locale === 'zh-CN' || locale === 'zh-TW' || locale === 'ja' || locale === 'ko';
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

  const renderRow = (row: LedgerRow, rowIndex: number) => {
    if (row.kind === 'summary') {
      return (
        <div
          key={row.key}
          data-collapsed-summary={row.summaryKind}
          className="border-b border-edge-muted bg-[var(--surface-elevated)]"
        >
          <button
            type="button"
            onClick={() => expandSummary(row)}
            className={cn(
              'flex h-[20px] w-full items-center text-start text-[12px] leading-[16px] text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground focus-visible:shadow-[inset_0_0_0_1px_var(--primary)] focus-visible:outline-none',
              isCompactLabelLocale
                ? 'ps-[54px] @[620px]/trajectory-table:ps-[88px]'
                : 'ps-[54px] @[620px]/trajectory-table:ps-[120px]',
            )}
          >
            <span className="me-1.5 font-semibold text-muted-foreground/80">…</span>
            <span className="truncate">{summaryText(row)}</span>
          </button>
        </div>
      );
    }

    const { cell, request } = row;
    const isSelected = selectedRecord?.recordId === cell.recordId;
    const isRequestSelected = request !== undefined && selectedRequest?.id === request.id;
    const isTurnActive = row.turn !== null && activeTurn === row.turn && !cell.isInitialSystem;
    const showInlineDetail = !isWideLayout && (isSelected || isRequestSelected);
    const hideSectionBadge = Boolean(cell.isInitialSystem) || (cell.kind === 'system' && row.turn === null);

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
    const isNoOutputResult = inlineResult === t('contextInspector.trajectory.record.noOutput');

    const attachmentBadges: string[] = [];
    if (cell.kind === 'user') {
      if ((cell.imageCount ?? 0) > 0) {
        attachmentBadges.push(t('contextInspector.trajectory.layout.imageCount', { count: cell.imageCount ?? 0 }));
      }
      if ((cell.fileCount ?? 0) > 0) {
        attachmentBadges.push(t('contextInspector.trajectory.layout.fileAttachments', { count: cell.fileCount ?? 0 }));
      }
    }

    const isToolRow = cell.kind === 'tool' || cell.kind === 'subtool';
    const isToolCallOnlyAssistant = cell.kind === 'message' && !cell.text && row.hasToolChildren;
    const showTurnDivider = row.turnStart && rowIndex > 0 && !hideSectionBadge;
    const turnFullLabel = row.turn === null
      ? t('contextInspector.trajectory.section.betweenTurns')
      : t('contextInspector.trajectory.turn.label', { turn: row.turn });
    const turnDisplayLabel = row.turn === null
      ? t('contextInspector.trajectory.section.betweenTurnsShort')
      : turnFullLabel;

    return (
      <div
        key={row.key}
        data-record-index={cell.index}
        data-record-id={cell.recordId}
        data-kind={cell.kind}
        data-error={cell.isError ? 'true' : undefined}
        data-running={cell.state === 'running' ? 'true' : undefined}
        data-selected={isSelected ? 'true' : undefined}
        className={cn(
          'relative overflow-visible border-b border-edge-muted last:border-b-0',
          showTurnDivider && 'before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:z-[1] before:h-[2px] before:-translate-y-1/2 before:bg-edge',
        )}
      >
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
            'relative flex h-[30px] cursor-pointer items-center overflow-visible text-start text-[12px] leading-[18px] transition-colors focus-visible:shadow-[inset_0_0_0_1px_var(--primary)] focus-visible:outline-none',
            isSelected ? 'tr-selected' : 'hover:bg-interactive-hover',
          )}
        >
          <div
            className={cn(
              'relative flex h-full shrink-0 items-center justify-end overflow-visible pe-[3px] @[620px]/trajectory-table:pe-1',
              isCompactLabelLocale
                ? 'w-[50px] ps-[28px] @[620px]/trajectory-table:w-[84px] @[620px]/trajectory-table:ps-[36px]'
                : 'w-[50px] ps-[28px] @[620px]/trajectory-table:w-[116px] @[620px]/trajectory-table:ps-[36px]',
            )}
          >
            {isTurnActive ? (
              <span
                aria-hidden
                className={cn(
                  'pointer-events-none absolute -inset-y-px inset-s-0 z-[4] w-[2px]',
                  cell.isError
                    ? 'bg-[color-mix(in_srgb,var(--status-error)_28%,var(--surface-elevated))]'
                    : 'bg-[color-mix(in_srgb,var(--primary)_28%,var(--surface-elevated))]',
                )}
              />
            ) : null}
            {isSelected ? (
              <span
                aria-hidden
                className={cn(
                  'pointer-events-none absolute inset-y-0 inset-s-0 z-[5] w-[3px]',
                  cell.isError ? 'bg-[var(--status-error)]' : 'bg-primary',
                )}
              />
            ) : null}

            {request && requestLabel ? (
              <button
                type="button"
                aria-label={requestLabel}
                aria-pressed={isRequestSelected}
                data-label={requestLabel}
                data-request-status={request.status}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelectRequest(request.id, !isWideLayout);
                }}
                onDoubleClick={(event) => event.stopPropagation()}
                className={cn(
                  'group/req absolute top-[-8px] inset-s-1.5 z-[6] size-4 cursor-pointer border-0 bg-transparent p-0 focus-visible:outline-none @[620px]/trajectory-table:inset-s-3',
                  'before:absolute before:top-[5.5px] before:inset-s-[5.5px] before:size-[5px] before:rounded-full before:content-[""] before:transition-[background-color,box-shadow]',
                  isRequestSelected
                    ? 'before:bg-[color-mix(in_srgb,var(--primary)_22%,var(--surface-elevated))] before:shadow-[0_0_0_1.5px_var(--primary)]'
                    : request.status === 'error'
                      ? 'before:bg-[var(--status-error)] before:shadow-[0_0_0_2px_var(--surface-elevated)]'
                      : 'before:bg-muted-foreground/60 before:shadow-[0_0_0_2px_var(--surface-elevated)] hover:before:bg-primary focus-visible:before:bg-primary',
                  'after:pointer-events-none after:absolute after:top-[2px] after:inset-s-[17px] after:w-max after:whitespace-nowrap after:rounded-[2px] after:border after:border-edge-muted after:bg-[var(--surface-elevated)] after:px-1 after:font-mono after:text-[9px] after:leading-[12px] after:text-muted-foreground after:opacity-0 after:shadow-sm after:transition-opacity after:content-[attr(data-label)] hover:after:opacity-100 focus-visible:after:opacity-100',
                )}
              />
            ) : null}

            {row.turnStart && !hideSectionBadge ? (
              <span
                aria-label={turnFullLabel}
                className={cn(
                  'pointer-events-none absolute top-0 inset-s-0 z-[3] inline-flex w-max items-center rounded-ee-[3px] px-[5px] py-px font-mono text-[9px] leading-[11px] tabular-nums select-none whitespace-nowrap',
                  isTurnActive
                    ? 'bg-[color-mix(in_srgb,var(--primary)_18%,var(--surface-elevated))] text-primary'
                    : 'bg-[var(--surface-muted)] text-muted-foreground',
                )}
              >
                <span className="hidden @[620px]/trajectory-table:inline">{turnDisplayLabel}</span>
                <span className="@[620px]/trajectory-table:hidden">
                  {row.turn === null ? t('contextInspector.trajectory.section.betweenTurnsShort') : `#${row.turn}`}
                </span>
              </span>
            ) : null}

            <TrajectoryKindTag kind={cell.kind} responsive />
          </div>

          <div
            className={cn(
              'flex min-w-0 flex-1 items-center overflow-hidden pe-2 ps-1',
              cell.kind === 'subtool' && 'ps-5',
            )}
          >
            {isToolRow ? (
              <div
                dir={cell.codeProgram ? undefined : 'ltr'}
                className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden @[620px]/trajectory-table:grid @[620px]/trajectory-table:grid-cols-[clamp(180px,36cqw,480px)_minmax(0,1fr)] @[620px]/trajectory-table:gap-2"
              >
                <span className="flex min-w-0 shrink items-center gap-[7px] truncate">
                  {cell.codeProgram ? (
                    <>
                      <Icon name="code" className="size-3 shrink-0 text-muted-foreground" />
                      <span dir="auto" className={cn('truncate text-[12px]', cell.isError ? 'text-[var(--status-error-text)]' : 'text-foreground')}>
                        {previewPrimary}
                      </span>
                    </>
                  ) : (
                    <>
                      <span
                        dir="ltr"
                        className={cn(
                          'shrink-0 font-mono text-[12px] leading-[18px]',
                          cell.isError ? 'text-[var(--status-error-text)]' : 'text-foreground',
                        )}
                      >
                        {previewPrimary}
                      </span>
                      {secondaryArgs ? (
                        <span dir="ltr" className="min-w-0 flex-1 truncate font-mono text-[12px] leading-[18px] text-muted-foreground">
                          {secondaryArgs}
                        </span>
                      ) : null}
                    </>
                  )}
                </span>
                {inlineResult !== undefined && inlineResult.length > 0 ? (
                  <span
                    dir="ltr"
                    className={cn(
                      'flex min-w-0 flex-1 items-center truncate font-mono text-[12px] leading-[18px]',
                      cell.isError
                        ? 'text-[var(--status-error-text)]'
                        : isNoOutputResult
                          ? 'text-muted-foreground/60'
                          : 'text-muted-foreground',
                    )}
                  >
                    <span aria-hidden className="me-2 shrink-0 text-muted-foreground/60">→</span>
                    <span className="min-w-0 truncate">{inlineResult}</span>
                  </span>
                ) : null}
              </div>
            ) : (
              <span className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                <span
                  dir="auto"
                  className={cn(
                    'min-w-0 truncate tr-ui-start-align text-[12px] leading-[18px]',
                    cell.isError
                      ? 'text-[var(--status-error-text)]'
                      : isToolCallOnlyAssistant
                        ? 'text-muted-foreground'
                        : 'text-foreground',
                  )}
                >
                  {previewPrimary}
                </span>
                {attachmentBadges.map((badge) => (
                  <span key={badge} className="shrink-0 rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10px] leading-none text-muted-foreground">
                    {badge}
                  </span>
                ))}
              </span>
            )}

            {cell.state === 'running' ? (
              <Spinner className="ms-2 size-3 shrink-0" />
            ) : null}
          </div>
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
      className="@container/trajectory-table min-h-0 flex-1 overflow-x-hidden overflow-y-auto bg-[var(--surface-elevated)] [overflow-anchor:none]"
    >
      {hasOlderHistory ? (
        <div className="border-b border-edge-muted">
          <button
            type="button"
            disabled={olderLoading}
            onClick={() => requestOlder(false)}
            className="flex h-[29px] w-full items-center justify-center gap-1.5 text-[12px] text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground disabled:opacity-60"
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
                {renderRow(row, virtualItem.index)}
              </div>
            );
          })}
        </div>
      ) : (
        <div role="grid" aria-rowcount={rows.length}>{rows.map((row, index) => renderRow(row, index))}</div>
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
