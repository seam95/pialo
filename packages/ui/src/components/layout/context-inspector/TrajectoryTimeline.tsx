import React from 'react';
import { Spinner } from '@/components/ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  fractionOfRange,
  useTrajectoryTimelineInteraction,
} from '@/hooks/useTrajectoryTimelineInteraction';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import {
  formatClockTimestamp,
  formatDurationMillis,
} from './trajectoryTimelineModel';
import type {
  TrajectoryRecordKind,
  TrajectoryTimeRange,
  TrajectoryTimelineMode,
  TrajectoryTimelineModel,
  TrajectoryTimelineSpan,
} from './trajectoryTypes';

const TIMELINE_TOOLTIP_DELAY_MS = 500;

const KIND_KEYS = {
  system: 'contextInspector.trajectory.kind.system',
  user: 'contextInspector.trajectory.kind.user',
  context: 'contextInspector.trajectory.kind.context',
  compacted: 'contextInspector.trajectory.kind.compacted',
  message: 'contextInspector.trajectory.kind.assistant',
  tool: 'contextInspector.trajectory.kind.tool',
  subtool: 'contextInspector.trajectory.kind.subtool',
} satisfies Record<TrajectoryRecordKind, I18nKey>;

const spanBaseColor = (span: TrajectoryTimelineSpan): string => {
  if (span.isError) return 'var(--status-error)';
  if (span.kind === 'system') return 'var(--muted-foreground)';
  if (span.kind === 'user' || span.kind === 'context') return 'var(--chart-2)';
  if (span.kind === 'message' || span.kind === 'compacted') return 'var(--chart-1)';
  if (span.kind === 'subtool') return 'var(--chart-5)';
  return 'var(--chart-3)';
};

const spanBackground = (span: TrajectoryTimelineSpan): string => {
  const color = spanBaseColor(span);
  if (
    span.kind === 'message'
    && !span.isError
    && span.ttftMs !== null
    && span.decodingMs !== null
    && span.ttftMs + span.decodingMs > 0
  ) {
    const ttftPct = (span.ttftMs / (span.ttftMs + span.decodingMs)) * 100;
    return `linear-gradient(to right, color-mix(in srgb, ${color} 40%, transparent) ${ttftPct}%, ${color} ${ttftPct}%)`;
  }
  return color;
};

type Props = {
  model: TrajectoryTimelineModel | null;
  mode: TrajectoryTimelineMode;
  range: TrajectoryTimeRange | null;
  hasEarlierRecords: boolean;
  loadingEarlier: boolean;
  onLoadEarlier: () => void;
  selectedIndex: number | null;
  searchMatchIndexes: ReadonlySet<number> | null;
  onRangeChange: (range: TrajectoryTimeRange | null) => void;
  onRecordSelect: (index: number) => void;
  onRecordFocus: (index: number) => void;
};

export const TrajectoryTimeline: React.FC<Props> = ({
  model,
  mode,
  range,
  hasEarlierRecords,
  loadingEarlier,
  onLoadEarlier,
  selectedIndex,
  searchMatchIndexes,
  onRangeChange,
  onRecordSelect,
  onRecordFocus,
}) => {
  const { t } = useI18n();
  const {
    rootRef,
    trackRef,
    draft,
    hover,
    panning,
    fullDuration,
    domainStart,
    domainDuration,
    clearHover,
    trackHandlers,
  } = useTrajectoryTimelineInteraction({
    model,
    mode,
    range,
    selectedIndex,
    onRangeChange,
    onRecordSelect,
    onRecordFocus,
  });

  const laneLabels = (
    <div className="flex w-12 shrink-0 flex-col justify-between py-1.5 pe-2 text-end text-[0.65rem] leading-none text-muted-foreground select-none">
      <span>{t('contextInspector.trajectory.column.input')}</span>
      <span>{t('contextInspector.trajectory.column.model')}</span>
      <span>{t('contextInspector.trajectory.column.tools')}</span>
    </div>
  );

  if (model === null) {
    return (
      <section
        ref={rootRef}
        aria-label={t('contextInspector.trajectory.timeline.aria')}
        className="flex h-16 shrink-0 items-stretch border-b border-edge bg-[var(--surface-background)] px-3 py-1"
      >
        {laneLabels}
        <div className="relative flex flex-1 items-center justify-center rounded-sm border border-edge-muted bg-[var(--surface-elevated)] typography-micro text-muted-foreground">
          {t('contextInspector.trajectory.timeline.noTimingData')}
        </div>
      </section>
    );
  }

  const activeRange = draft ?? range;
  const visibleRange = activeRange
    ? fractionOfRange(activeRange, domainStart, domainDuration, model.start, model.end)
    : null;
  const showsEarlierBoundary = hasEarlierRecords && domainStart === model.start;

  const domainLeftPercent = (-(domainStart - model.start) / domainDuration) * 100;
  const domainWidthPercent = (fullDuration / domainDuration) * 100;

  return (
    <section
      ref={rootRef}
      aria-label={t('contextInspector.trajectory.timeline.aria')}
      className="flex h-16 shrink-0 items-stretch border-b border-edge bg-[var(--surface-background)] px-3 py-1"
    >
      {laneLabels}
      <div
        ref={trackRef}
        dir="ltr"
        tabIndex={0}
        aria-label={t('contextInspector.trajectory.timeline.overviewAria')}
        data-panning={panning ? 'true' : undefined}
        className={cn(
          'relative min-w-0 flex-1 overflow-hidden rounded-sm border border-edge-muted bg-[var(--surface-elevated)] outline-none focus-visible:ring-1 focus-visible:ring-primary',
          panning ? 'cursor-grabbing' : 'cursor-crosshair',
        )}
        {...trackHandlers}
      >
        <div className="pointer-events-none absolute inset-x-0 top-1/3 h-px bg-edge-muted" aria-hidden />
        <div className="pointer-events-none absolute inset-x-0 top-2/3 h-px bg-edge-muted" aria-hidden />

        {showsEarlierBoundary ? (
          <Tooltip delayDuration={TIMELINE_TOOLTIP_DELAY_MS}>
            <TooltipTrigger asChild>
              <button
                type="button"
                data-earlier-history=""
                aria-label={loadingEarlier
                  ? t('contextInspector.trajectory.history.loadingEarlier')
                  : t('contextInspector.trajectory.history.loadEarlier')}
                disabled={loadingEarlier}
                onClick={(event) => {
                  event.stopPropagation();
                  onLoadEarlier();
                }}
                onPointerEnter={(event) => {
                  event.stopPropagation();
                  clearHover();
                }}
                onPointerDown={(event) => event.stopPropagation()}
                // oxlint-disable-next-line pialo/no-physical-sides -- timeline tracks stay LTR along the time axis
                className="absolute left-0 top-0 bottom-0 z-20 flex w-5 items-center justify-center border-r border-edge-muted bg-[var(--surface-muted)] text-[0.7rem] text-muted-foreground hover:bg-interactive-hover hover:text-foreground"
              >
                {loadingEarlier ? <Spinner className="size-3" /> : '…'}
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={4}>
              {loadingEarlier
                ? t('contextInspector.trajectory.history.loadingEarlier')
                : t('contextInspector.trajectory.history.clickToLoadEarlier')}
            </TooltipContent>
          </Tooltip>
        ) : null}

        {hover !== null && hover.recordIndex === null && draft === null ? (
          <div
            aria-hidden
            // oxlint-disable-next-line pialo/no-physical-sides -- timeline hover line uses measured left fraction inside dir="ltr"
            className="pointer-events-none absolute inset-y-0 left-0 z-10 w-px bg-[color-mix(in_srgb,var(--foreground)_32%,transparent)]"
            style={{ left: `${hover.fraction * 100}%` }}
          />
        ) : null}

        {visibleRange !== null ? (
          <div
            aria-hidden
            // oxlint-disable-next-line pialo/no-physical-sides -- timeline selection window uses left/width inside dir="ltr"
            className="pointer-events-none absolute inset-y-0 left-0 z-10 border-x border-primary bg-[color-mix(in_srgb,var(--primary)_14%,transparent)]"
            style={{
              left: `${visibleRange.start * 100}%`,
              width: `${Math.max(0.2, (visibleRange.end - visibleRange.start) * 100)}%`,
            }}
          />
        ) : null}

        <div
          aria-hidden
          // oxlint-disable-next-line pialo/no-physical-sides -- timeline turn ticks project along LTR time domain
          className="pointer-events-none absolute inset-y-0 left-0"
          style={{
            left: `${domainLeftPercent}%`,
            width: `${domainWidthPercent}%`,
          }}
        >
          {model.turnBoundaries
            .filter((boundary) => boundary.time > model.start && boundary.time >= domainStart && boundary.time <= domainStart + domainDuration)
            .map((boundary) => (
              <span
                key={boundary.turn}
                data-turn={boundary.turn}
                // oxlint-disable-next-line pialo/no-physical-sides -- timeline turn tick uses left% inside dir="ltr"
                className="absolute inset-y-0 left-0 w-px bg-edge"
                style={{ left: `${((boundary.time - model.start) / fullDuration) * 100}%` }}
              />
            ))}
        </div>

        <div
          data-timeline-domain=""
          // oxlint-disable-next-line pialo/no-physical-sides -- timeline spans project along LTR time domain
          className="absolute inset-y-0 left-0"
          style={{
            left: `${domainLeftPercent}%`,
            width: `${domainWidthPercent}%`,
          }}
        >
          {model.spans
            .filter((span) => span.index === selectedIndex || (span.end >= domainStart && span.start <= domainStart + domainDuration))
            .map((span) => {
              const leftPct = ((span.start - model.start) / fullDuration) * 100;
              const rawWidthPct = ((span.end - span.start) / fullDuration) * 100;
              const widthPct = span.isRunning || rawWidthPct <= 0 ? 0 : Math.max(0.35, rawWidthPct);
              const isSelected = span.index === selectedIndex;
              const isHovered = hover?.recordIndex === span.index;
              const matchesSearch = searchMatchIndexes === null || searchMatchIndexes.has(span.index);
              const inRange = activeRange === null || (span.start <= activeRange.end && span.end >= activeRange.start);
              const dimmed = !matchesSearch || !inRange;

              const heading = t(KIND_KEYS[span.kind]);
              const rangeLine = span.startedAt === null
                ? null
                : span.durationMs === null
                  ? t('contextInspector.trajectory.timeline.started', { time: formatClockTimestamp(span.startedAt) })
                  : `${formatClockTimestamp(span.startedAt)} → ${formatClockTimestamp(span.startedAt + span.durationMs)}`;
              const timingParts: string[] = [];
              if (span.durationMs !== null) {
                timingParts.push(t('contextInspector.trajectory.timeline.total', {
                  duration: formatDurationMillis(span.durationMs),
                }));
              }
              if (span.ttftMs !== null && span.decodingMs !== null) {
                timingParts.push(t('contextInspector.trajectory.timeline.ttftDecoding', {
                  ttft: formatDurationMillis(span.ttftMs),
                  decoding: formatDurationMillis(span.decodingMs),
                }));
              }

              return (
                <Tooltip key={span.index} delayDuration={TIMELINE_TOOLTIP_DELAY_MS}>
                  <TooltipTrigger asChild>
                    <span
                      data-timeline-span={span.kind}
                      data-timeline-record-index={span.index}
                      data-error={span.isError ? 'true' : undefined}
                      data-selected={isSelected ? 'true' : undefined}
                      data-dimmed={dimmed ? 'true' : undefined}
                      className={cn(
                        // oxlint-disable-next-line pialo/no-physical-sides -- timeline bars position with left/width inside dir="ltr"
                        'absolute left-0 rounded-[2px] transition-opacity',
                        widthPct === 0 ? 'w-[3px]' : 'min-w-[3px]',
                        dimmed ? 'opacity-25' : 'opacity-90 hover:opacity-100',
                        (isSelected || isHovered) && 'z-10 opacity-100 ring-1 ring-foreground ring-offset-1 ring-offset-[var(--surface-elevated)]',
                      )}
                      style={{
                        left: `${leftPct}%`,
                        width: widthPct === 0 ? '3px' : `${widthPct}%`,
                        top: `calc(${span.lane * 33.333}% + 3px)`,
                        height: 'calc(33.333% - 6px)',
                        background: spanBackground(span),
                      }}
                    />
                  </TooltipTrigger>
                  <TooltipContent side="bottom" sideOffset={6} className="max-w-xs whitespace-pre-line font-mono text-[0.6875rem]">
                    <div className="font-sans font-medium text-foreground">{heading}</div>
                    {span.label ? <div className="truncate font-sans text-muted-foreground">{span.label}</div> : null}
                    {rangeLine ? <div className="tabular-nums text-muted-foreground">{rangeLine}</div> : null}
                    {timingParts.length > 0 ? <div className="tabular-nums text-foreground">{timingParts.join(' · ')}</div> : null}
                  </TooltipContent>
                </Tooltip>
              );
            })}
        </div>
      </div>
    </section>
  );
};
