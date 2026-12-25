import type {
  TrajectoryAssistantMetrics,
  TrajectoryCell,
  TrajectoryRecordKind,
  TrajectoryTimeRange,
  TrajectoryTimelineMode,
  TrajectoryTimelineModel,
  TrajectoryTimelineSpan,
  TrajectoryTimelineTurnBoundary,
  TrajectoryTurnModel,
} from './trajectoryTypes';

const laneFor = (kind: TrajectoryRecordKind): 0 | 1 | 2 => {
  if (kind === 'tool' || kind === 'subtool') return 2;
  if (kind === 'message' || kind === 'compacted') return 1;
  return 0;
};

const isFiniteNumber = (value: number | null | undefined): value is number =>
  value !== null && value !== undefined && Number.isFinite(value);

type AssistantSegments = {
  ttftMs: number | null;
  decodingMs: number | null;
};

const assistantSegmentsOf = (
  metrics: TrajectoryAssistantMetrics | undefined,
): AssistantSegments => {
  if (!metrics?.timingRecorded) return { ttftMs: null, decodingMs: null };
  const start = metrics.stepStartTime;
  const first = metrics.firstTokenTime;
  const completed = metrics.completedTime;
  if (
    !isFiniteNumber(start)
    || !isFiniteNumber(first)
    || !isFiniteNumber(completed)
    || first < start
    || completed < first
  ) {
    return { ttftMs: null, decodingMs: null };
  }
  return { ttftMs: first - start, decodingMs: completed - first };
};

const spanFromCell = (cell: TrajectoryCell, start: number, end: number): TrajectoryTimelineSpan => {
  const segments = assistantSegmentsOf(cell.assistantMetrics);
  const durationMs = isFiniteNumber(cell.timeSeconds) ? Math.max(0, cell.timeSeconds * 1_000) : null;
  return {
    start,
    end,
    index: cell.index,
    recordId: cell.recordId,
    isError: cell.isError === true,
    isRunning: cell.state === 'running',
    kind: cell.kind,
    label: cell.text,
    lane: laneFor(cell.kind),
    startedAt: isFiniteNumber(cell.startedAt) ? cell.startedAt : null,
    durationMs,
    ttftMs: segments.ttftMs,
    decodingMs: segments.decodingMs,
  };
};

export function deriveTrajectoryTimeline(
  turns: readonly TrajectoryTurnModel[],
  mode: TrajectoryTimelineMode,
): TrajectoryTimelineModel | null {
  if (mode === 'sequence') {
    const spans: TrajectoryTimelineSpan[] = [];
    const turnBoundaries: TrajectoryTimelineTurnBoundary[] = [];
    for (const turn of turns) {
      const cells = turn.groups.flatMap((group) => group.cells);
      if (cells.length === 0) continue;
      if (turn.turn !== null) {
        turnBoundaries.push({ turn: turn.turn, time: spans.length });
      }
      for (let offset = 0; offset < cells.length; offset += 1) {
        const cell = cells[offset];
        if (!cell) continue;
        spans.push(spanFromCell(cell, spans.length, spans.length + 1));
      }
    }
    if (spans.length === 0) return null;
    return { start: 0, end: spans.length, spans, turnBoundaries };
  }

  const timedTurns = turns.flatMap((turn) => {
    const rawSpans = turn.groups.flatMap((group) =>
      group.cells.flatMap((cell): TrajectoryTimelineSpan[] => {
        if (!isFiniteNumber(cell.startedAt)) return [];
        const durationMs = isFiniteNumber(cell.timeSeconds) ? Math.max(0, cell.timeSeconds * 1_000) : 0;
        return [spanFromCell(cell, cell.startedAt, cell.startedAt + durationMs)];
      }),
    );
    return rawSpans.length === 0 ? [] : [{ turn: turn.turn, rawSpans }];
  });

  const allRawSpans = timedTurns.flatMap((entry) => entry.rawSpans);
  if (allRawSpans.length === 0) return null;

  const removedIdleBySpan = new Map<TrajectoryTimelineSpan, number>();
  let removedIdle = 0;
  let coveredUntil: number | null = null;
  for (const span of [...allRawSpans].sort((left, right) => left.start - right.start || left.end - right.end)) {
    if (coveredUntil !== null && span.start > coveredUntil) {
      removedIdle += span.start - coveredUntil;
    }
    removedIdleBySpan.set(span, removedIdle);
    coveredUntil = coveredUntil === null ? span.end : Math.max(coveredUntil, span.end);
  }

  const spans: TrajectoryTimelineSpan[] = [];
  const turnBoundaries: TrajectoryTimelineTurnBoundary[] = [];
  for (const entry of timedTurns) {
    const projected = entry.rawSpans.map((span): TrajectoryTimelineSpan => {
      const offset = removedIdleBySpan.get(span) ?? 0;
      return {
        ...span,
        start: span.start - offset,
        end: span.end - offset,
      };
    });
    spans.push(...projected);
    if (entry.turn !== null && projected.length > 0) {
      turnBoundaries.push({
        turn: entry.turn,
        time: Math.min(...projected.map((span) => span.start)),
      });
    }
  }

  return {
    start: Math.min(...spans.map((span) => span.start)),
    end: Math.max(...spans.map((span) => span.end)),
    spans,
    turnBoundaries,
  };
}

export function trajectoryTimelineFocusIndexes(
  model: TrajectoryTimelineModel | null,
  range: TrajectoryTimeRange | null,
): ReadonlySet<number> | null {
  if (model === null || range === null) return null;
  const matched = new Set<number>();
  for (const span of model.spans) {
    if (span.start <= range.end && span.end >= range.start) {
      matched.add(span.index);
    }
  }
  return matched;
}

export function formatDurationMillis(milliseconds: number | null): string {
  if (milliseconds === null || !Number.isFinite(milliseconds)) return '—';
  if (milliseconds < 1_000) {
    return `${Math.round(milliseconds).toLocaleString()} ms`;
  }
  return `${(milliseconds / 1_000).toFixed(milliseconds < 10_000 ? 2 : 1)} s`;
}

export function formatElapsedSeconds(seconds: number | null): string {
  return formatDurationMillis(seconds === null ? null : seconds * 1_000);
}

export function formatLocalTimestamp(timestamp: number | null): string {
  if (timestamp === null || !Number.isFinite(timestamp)) return '—';
  const date = new Date(timestamp);
  const pad2 = (value: number) => String(value).padStart(2, '0');
  const pad3 = (value: number) => String(value).padStart(3, '0');
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}.${pad3(date.getMilliseconds())}`;
}

export function formatClockTimestamp(timestamp: number | null): string {
  if (timestamp === null || !Number.isFinite(timestamp)) return '—';
  const date = new Date(timestamp);
  const pad2 = (value: number) => String(value).padStart(2, '0');
  const pad3 = (value: number) => String(value).padStart(3, '0');
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}.${pad3(date.getMilliseconds())}`;
}
