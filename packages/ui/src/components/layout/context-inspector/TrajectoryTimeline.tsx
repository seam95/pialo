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

const ASSISTANT_DECODING_COLOR = 'color-mix(in srgb, var(--status-info) 55%, var(--status-error))';
const ASSISTANT_TTFT_COLOR = `color-mix(in srgb, ${ASSISTANT_DECODING_COLOR} 50%, var(--surface-subtle))`;

const spanBaseColor = (span: TrajectoryTimelineSpan): string => {
  if (span.isError) return 'var(--status-error)';
  if (span.kind === 'system' || span.kind === 'compacted') return 'var(--muted-foreground)';
  if (span.kind === 'user') return 'var(--status-info)';
  if (span.kind === 'context') return 'color-mix(in srgb, var(--status-success) 68%, var(--muted-foreground))';
  if (span.kind === 'message') return ASSISTANT_DECODING_COLOR;
  return 'var(--status-warning)';
};

const spanBackground = (span: TrajectoryTimelineSpan): string => {
  if (
    span.kind === 'message'
    && !span.isError
    && span.ttftMs !== null
    && span.decodingMs !== null
    && span.ttftMs + span.decodingMs > 0
  ) {
    const ttftPct = (span.ttftMs / (span.ttftMs + span.decodingMs)) * 100;
    return `linear-gradient(to right, ${ASSISTANT_TTFT_COLOR} 0, ${ASSISTANT_TTFT_COLOR} ${ttftPct}%, ${ASSISTANT_DECODING_COLOR} ${ttftPct}%, ${ASSISTANT_DECODING_COLOR} 100%)`;
  }
  return spanBaseColor(span);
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
    <div
      aria-hidden
      className="relative w-[44px] shrink-0 border-e border-edge-muted text-[10px] leading-none text-muted-foreground select-none"
    >
      <span className="absolute inset-e-[3px] top-[7px] flex h-[8px] items-center justify-end text-end">
        {t('contextInspector.trajectory.column.input')}
      </span>
      <span className="absolute inset-e-[3px] top-[21px] flex h-[8px] items-center justify-end text-end">
        {t('contextInspector.trajectory.column.model')}
      </span>
      <span className="absolute inset-e-[3px] top-[35px] flex h-[8px] items-center justify-end text-end">
        {t('contextInspector.trajectory.column.tools')}
      </span>
    </div>
  );

  if (model === null) {
    return (
      <section
        ref={rootRef}
        aria-label={t('contextInspector.trajectory.timeline.aria')}
        className="grid h-[50px] shrink-0 grid-cols-[44px_minmax(0,1fr)] overflow-hidden border-b border-edge bg-[var(--surface-subtle)] select-none"
      >
        {laneLabels}
        <div className="relative flex items-center justify-center typography-micro text-muted-foreground">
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
      className="grid h-[50px] shrink-0 grid-cols-[44px_minmax(0,1fr)] overflow-hidden border-b border-edge bg-[var(--surface-subtle)] select-none"
    >
      {laneLabels}
      <div
        ref={trackRef}
        dir="ltr"
        tabIndex={0}
        aria-label={t('contextInspector.trajectory.timeline.overviewAria')}
        data-panning={panning ? 'true' : undefined}
        className={cn(
          'relative min-w-0 overflow-hidden touch-none outline-none focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary',
          panning ? 'cursor-grabbing' : 'cursor-crosshair',
        )}
        {...trackHandlers}
      >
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
                onPointerMove={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
                // oxlint-disable-next-line pialo/no-physical-sides -- timeline boundary button anchors the LTR start of the time axis
                className="absolute left-0 top-0 bottom-0 z-20 flex w-7 items-center justify-start border-0 bg-[linear-gradient(to_right,var(--surface-subtle)_0,var(--surface-subtle)_38%,transparent_100%)] pl-[3px] text-[13px] leading-none text-muted-foreground opacity-75 transition-opacity hover:opacity-100 focus-visible:shadow-[inset_0_0_0_1px_var(--primary)] focus-visible:outline-none disabled:cursor-default"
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
            className="pointer-events-none absolute inset-y-0 left-0 z-10 w-[2px] bg-primary"
            style={{ left: `clamp(0px, calc(${hover.fraction * 100}% - 1px), calc(100% - 2px))` }}
          />
        ) : null}

        {visibleRange !== null ? (
          <>
            <div
              aria-hidden
              className={cn(
                // oxlint-disable-next-line pialo/no-physical-sides -- timeline selection overlay uses left/width inside dir="ltr"
                'pointer-events-none absolute inset-y-0 left-0 z-10 min-w-px shadow-[-100vw_0_0_100vw_color-mix(in_srgb,var(--surface-elevated)_58%,transparent),100vw_0_0_100vw_color-mix(in_srgb,var(--surface-elevated)_58%,transparent)]',
                draft === null
                  ? 'bg-[color-mix(in_srgb,var(--primary)_12%,transparent)]'
                  : 'bg-[color-mix(in_srgb,var(--primary)_18%,transparent)]',
              )}
              style={{
                left: `${visibleRange.start * 100}%`,
                width: `${(visibleRange.end - visibleRange.start) * 100}%`,
              }}
            />
            <div
              aria-hidden
              className={cn(
                // oxlint-disable-next-line pialo/no-physical-sides -- timeline selection edges use left/width inside dir="ltr"
                'pointer-events-none absolute inset-y-0 left-0 z-20 min-w-px before:absolute before:inset-y-0 before:left-0 before:bg-primary after:absolute after:inset-y-0 after:right-0 after:bg-primary',
                draft === null
                  ? 'before:w-[3px] after:w-[3px]'
                  : 'before:w-[2px] after:w-[2px]',
              )}
              style={{
                left: `${visibleRange.start * 100}%`,
                width: `${(visibleRange.end - visibleRange.start) * 100}%`,
              }}
            />
          </>
        ) : null}

        <div
          aria-hidden
          // oxlint-disable-next-line pialo/no-physical-sides -- timeline turn ticks project along LTR time domain
          className="pointer-events-none absolute inset-y-0 left-0 z-10"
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
                className="absolute inset-y-0 left-0 w-[0.5px] bg-edge"
                style={{ left: `${((boundary.time - model.start) / fullDuration) * 100}%` }}
              />
            ))}
        </div>

        <div
          data-timeline-domain=""
          // oxlint-disable-next-line pialo/no-physical-sides -- timeline spans project along LTR time domain
          className="absolute top-[7px] bottom-[7px] left-0 z-[5]"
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
              const gapExpr = `min(${Math.max(0.08, rawWidthPct * 0.08)}%, 2px)`;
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

              const isQuietKind = span.kind === 'system' || span.kind === 'compacted';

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
                        'absolute left-0 h-[8px] rounded-[1px] transition-opacity',
                        mode === 'sequence' ? 'w-[8px] min-w-[8px]' : 'min-w-[2px]',
                        !matchesSearch
                          ? 'opacity-15'
                          : !inRange
                            ? 'opacity-20'
                            : isQuietKind && !span.isError
                              ? 'opacity-75'
                              : 'opacity-100',
                        isSelected
                          ? 'z-10 opacity-100 shadow-[0_0_0_1px_var(--surface-subtle),0_0_0_2px_var(--primary)]'
                          : isHovered
                            ? 'z-10 opacity-100 shadow-[0_0_0_1px_var(--surface-subtle),0_0_0_2px_color-mix(in_srgb,var(--primary)_80%,transparent)]'
                            : undefined,
                      )}
                      style={{
                        left: mode === 'sequence'
                          ? `calc(${leftPct}% + 1px)`
                          : `calc(${leftPct}% + ${gapExpr})`,
                        width: mode === 'sequence'
                          ? '8px'
                          : span.isRunning || rawWidthPct <= 0
                            ? '2px'
                            : `max(2px, calc(${rawWidthPct}% - 2 * ${gapExpr}))`,
                        top: `${span.lane * 14}px`,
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
