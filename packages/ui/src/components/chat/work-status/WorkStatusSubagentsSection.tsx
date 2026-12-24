import React from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { WireSubagentSummary } from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { useI18n } from '@/lib/i18n';
import { useConfigStore } from '@/stores/useConfigStore';
import { useSessionDisplayStore } from '@/stores/useSessionDisplayStore';
import { useUIStore } from '@/stores/useUIStore';
import { usePiSubagentsStore } from '@/stores/usePiSubagentsStore';
import { usePiSubagents } from '@/hooks/usePiSubagents';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { ProgressGlyph } from '@/components/ui/progress-glyph';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { openPiSubagentTab, openSubagentsPanel, subagentModelLabel, subagentStatusLabelKey } from '@/components/chat/subagents/panel';
import { isPiSubagentRunning } from '@/components/chat/subagents/subagentDuration';
import { useDurationTickerNow } from '@/hooks/useDurationTicker';
import { formatCost } from './subagentCost';
import { formatCompactElapsed, formatTelemetryTokens } from './telemetry';
import { shouldFoldRows, useListFold } from './listFold';
import { WorkStatusCollapsibleSection, WorkStatusFoldRow, WorkStatusRow } from './WorkStatusPrimitives';
import { SubagentStatusRow } from './SubagentStatusRow';
import { useReportWorkStatusPresence } from './presenceContext';
import { useOpenChildSession } from './useOpenChildSession';
import { useSubagentRows, type SubagentRow } from './useSubagentRows';

const SUBAGENT_VIRTUAL_THRESHOLD = 24;
const FINISHED_SHOWN = 2;
const SUBAGENT_ROW_ESTIMATE_PX = 42;

type WorkStatusSubagentItem =
  | { kind: 'pi'; key: string; summary: WireSubagentSummary; finished: boolean }
  | { kind: 'session'; key: string; row: SubagentRow; finished: boolean };

const isPiSubagentFinished = (subagent: WireSubagentSummary): boolean => (
  subagent.status === 'completed'
  || subagent.status === 'failed'
  || subagent.status === 'stopped'
  || subagent.status === 'interrupted'
);

type Props = {
  sessionId: string | null;
  directory: string | null;
};

const SECTION_ID = 'subagents';

type PiSubagentLook = { icon: IconName; color: string | undefined };

const RUNNING_LOOK: PiSubagentLook = { icon: 'record-circle', color: 'var(--status-info)' };
const FAILED_LOOK: PiSubagentLook = { icon: 'close-circle', color: 'var(--status-error)' };
const COMPLETED_LOOK: PiSubagentLook = { icon: 'checkbox-circle', color: 'var(--status-success)' };
const DEFAULT_LOOK: PiSubagentLook = { icon: 'time', color: undefined };

function piSubagentLook(subagent: WireSubagentSummary): PiSubagentLook {
  switch (subagent.status) {
    case 'running':
    case 'queued':
      return RUNNING_LOOK;
    case 'failed':
      return FAILED_LOOK;
    case 'completed':
      return COMPLETED_LOOK;
    default:
      return DEFAULT_LOOK;
  }
}

const PiSubagentStats: React.FC<{ summary: WireSubagentSummary }> = ({ summary }) => {
  const running = isPiSubagentRunning(summary);
  const now = useDurationTickerNow(running);
  const durationMs = running
    ? Math.max(0, now - summary.startedAt)
    : summary.durationMs ?? (summary.endedAt !== undefined ? summary.endedAt - summary.startedAt : undefined);
  const duration = durationMs === undefined ? null : formatCompactElapsed(durationMs);
  const tokens = summary.tokens !== undefined && summary.tokens > 0 ? formatTelemetryTokens(summary.tokens) : null;
  const cost = summary.cost !== undefined && summary.cost > 0 ? formatCost(summary.cost) : null;
  const hasTrailing = tokens !== null || cost !== null;
  if (!duration && !hasTrailing) return null;
  return (
    <span dir="ltr" className="shrink-0 tabular-nums whitespace-nowrap">
      {duration ? (
        <span className={running ? 'text-[var(--status-info)]' : undefined}>{duration}</span>
      ) : null}
      {duration && tokens ? ' · ' : null}
      {tokens}
      {(duration || tokens) && cost ? ' · ' : null}
      {cost}
    </span>
  );
};

export const WorkStatusSubagentsSection: React.FC<Props> = ({ sessionId, directory }) => {
  const { t } = useI18n();
  const providers = useConfigStore((state) => state.providers);
  const animatedActivityIndicators = useSessionDisplayStore((state) => state.animatedActivityIndicators);
  const rows = useSubagentRows(sessionId, directory);
  const piSubagents = usePiSubagents(sessionId);
  const isMobile = useUIStore((state) => state.isMobile);
  const panelAvailable = !isMobile;
  const totalCount = rows.length + piSubagents.subagents.length;
  const combinedItems = React.useMemo<WorkStatusSubagentItem[]>(() => {
    const all: WorkStatusSubagentItem[] = [
      ...piSubagents.subagents.map((summary): WorkStatusSubagentItem => ({
        kind: 'pi',
        key: `pi:${summary.childSessionId}`,
        summary,
        finished: isPiSubagentFinished(summary),
      })),
      ...rows.map((row): WorkStatusSubagentItem => ({
        kind: 'session',
        key: `session:${row.child.id}`,
        row,
        finished: row.finished,
      })),
    ];
    const live = all.filter((item) => !item.finished);
    const finished = all.filter((item) => item.finished);
    return [...live, ...finished];
  }, [piSubagents.subagents, rows]);
  const [foldOpen, toggleFold] = useListFold(sessionId);
  const liveCount = React.useMemo(
    () => combinedItems.filter((item) => !item.finished).length,
    [combinedItems],
  );
  const foldLimit = liveCount + FINISHED_SHOWN;
  const folds = shouldFoldRows(combinedItems.length, foldLimit);
  const shownItems = folds && !foldOpen ? combinedItems.slice(0, foldLimit) : combinedItems;
  const [scrollElement, setScrollElement] = React.useState<HTMLElement | null>(null);
  const shouldVirtualize = shownItems.length > SUBAGENT_VIRTUAL_THRESHOLD;
  const virtualizer = useVirtualizer<HTMLElement, HTMLDivElement>({
    count: shouldVirtualize ? shownItems.length : 0,
    enabled: shouldVirtualize && scrollElement !== null,
    getScrollElement: () => scrollElement,
    estimateSize: () => SUBAGENT_ROW_ESTIMATE_PX,
    getItemKey: (index) => shownItems[index]?.key ?? index,
    overscan: 6,
  });

  const blockingRows = React.useMemo(
    () => rows.filter((row) => row.blocked || row.asked),
    [rows],
  );

  const openChildSession = useOpenChildSession(directory, sessionId);

  useReportWorkStatusPresence('subagents', totalCount > 0);

  if (totalCount === 0) return null;

  const busyPi = piSubagents.subagents.filter((item) => item.status === 'running' || item.status === 'queued').length;
  const busyChildren = rows.filter((row) => row.busy).length + busyPi;

  const renderSessionRow = (row: SubagentRow) => {
    const label = row.child.title?.trim() || t('chat.workStatus.subagent.untitled');
    return (
      <SubagentStatusRow
        key={row.child.id}
        row={row}
        directory={directory}
        onClick={directory ? () => openChildSession(row.child.id, label, row.child.directory) : undefined}
        ariaLabel={t('chat.workStatus.action.openSubagent', { name: label })}
      />
    );
  };

  const renderItem = (item: WorkStatusSubagentItem) => {
    if (item.kind === 'pi') {
      const subagent = item.summary;
      const label = subagent.description || t('chat.workStatus.subagent.untitled');
      const look = piSubagentLook(subagent);
      const finished = subagent.status === 'completed' || subagent.status === 'failed'
        || subagent.status === 'stopped' || subagent.status === 'interrupted';
      const handleOpen = sessionId
        ? () => {
            if (panelAvailable && directory) {
              openPiSubagentTab(directory, { sessionId, childSessionId: subagent.childSessionId, label });
            } else {
              usePiSubagentsStore.getState().openModal(sessionId, subagent.childSessionId);
            }
          }
        : undefined;
      const statusText = t(subagentStatusLabelKey(subagent.status));
      const modelText = subagentModelLabel(subagent, providers);
      const detailMeta = [
        subagent.role,
        subagent.status === 'completed' ? null : statusText,
        modelText,
      ].filter(Boolean).join(' · ');
      const fullMeta = [subagent.role, statusText, modelText].filter(Boolean).join(' · ');
      return (
        <WorkStatusRow
          key={subagent.childSessionId}
          onClick={handleOpen}
          ariaLabel={t('chat.workStatus.action.openSubagent', { name: label })}
          leading={(
            <span className="flex size-[13px] shrink-0 items-center justify-center">
              <Icon name={look.icon} className="size-3" style={look.color ? { color: look.color } : undefined} />
            </span>
          )}
          label={<span className={finished ? 'tr-title-rest' : 'text-foreground'}>{label}</span>}
          labelDir="auto"
          tooltip={fullMeta || undefined}
          detail={(
            <span className="flex min-w-0 items-baseline justify-between gap-2">
              <span dir="auto" className="tr-ui-start-align min-w-0 flex-1 truncate">{detailMeta}</span>
              <PiSubagentStats summary={subagent} />
            </span>
          )}
        />
      );
    }
    return renderSessionRow(item.row);
  };

  const summary = busyChildren > 0 ? (
    <span
      className="inline-flex items-center gap-1.5"
      aria-label={t('chat.workStatus.subagent.runningProgress', { running: busyChildren, total: totalCount })}
    >
      {animatedActivityIndicators ? (
        <ProgressGlyph state="subagent" className="size-3 text-[var(--status-info)]" />
      ) : (
        <Icon name="robot-2" className="size-3 text-[var(--status-info)]" aria-hidden="true" />
      )}
      <span dir="ltr">{`${busyChildren}/${totalCount}`}</span>
    </span>
  ) : totalCount;

  const collapsedContent = blockingRows.length > 0 ? (
    <>{blockingRows.map(renderSessionRow)}</>
  ) : undefined;

  return (
    <WorkStatusCollapsibleSection
      id={SECTION_ID}
      title={t('chat.workStatus.section.subagents')}
      icon="ai-agent"
      summary={summary}
      collapsedContent={collapsedContent}
      action={panelAvailable && directory ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="inline-flex shrink-0">
              <Button
                size="icon"
                variant="ghost"
                className="size-6 shrink-0 text-muted-foreground"
                onClick={() => openSubagentsPanel(directory, sessionId)}
                aria-label={t('chat.workStatus.subagent.openPanel')}
              >
                <Icon name="external-link" className="size-[13px]" />
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={6}>{t('chat.workStatus.subagent.openPanel')}</TooltipContent>
        </Tooltip>
      ) : undefined}
    >
      <ScrollableOverlay
        ref={setScrollElement}
        outerClassName="max-h-[21rem]"
        className={shouldVirtualize ? '[overflow-anchor:none]' : undefined}
        disableHorizontal
      >
        {shouldVirtualize && scrollElement ? (
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {virtualizer.getVirtualItems().map((virtualItem) => {
              const item = shownItems[virtualItem.index];
              if (!item) return null;
              return (
                <div
                  key={item.key}
                  data-index={virtualItem.index}
                  ref={virtualizer.measureElement}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${virtualItem.start}px)`,
                  }}
                >
                  {renderItem(item)}
                </div>
              );
            })}
          </div>
        ) : shownItems.map(renderItem)}
      </ScrollableOverlay>
      {folds ? (
        <WorkStatusFoldRow
          open={foldOpen}
          onToggle={toggleFold}
          label={t('chat.workStatus.list.earlier', { count: combinedItems.length - foldLimit })}
        />
      ) : null}
    </WorkStatusCollapsibleSection>
  );
};
