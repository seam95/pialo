export interface WaterfallPhase {
  dnsMs?: number;
  tlsMs?: number;
  ttfbMs?: number;
  downloadMs?: number;
}

export interface WaterfallSpan {
  id: string;
  name: string;
  type: string;
  startMs: number;
  durationMs: number;
  parentId?: string;
  critical?: boolean;
  status?: number;
  phases?: WaterfallPhase;
}

export type WaterfallPhaseKind = "dns" | "tls" | "ttfb" | "download";

export interface WaterfallPhaseSegment {
  phase: WaterfallPhaseKind;
  startMs: number;
  durationMs: number;
}

export interface WaterfallSpanLayout {
  span: WaterfallSpan;
  startMs: number;
  endMs: number;
  segments: WaterfallPhaseSegment[];
  critical: boolean;
}

export interface WaterfallTick {
  atMs: number;
  label: string;
}

export interface WaterfallModel {
  spans: WaterfallSpanLayout[];
  startMs: number;
  endMs: number;
  ticks: WaterfallTick[];
  criticalIds: string[];
  types: string[];
}

export type WaterfallModelResult =
  | { ok: true; model: WaterfallModel }
  | { ok: false; error: string };

export interface WaterfallViewState {
  typeFilter?: string | null;
  selectedId?: string | null;
}

export const MAX_WATERFALL_SPANS = 5_000;

type Primitive = string | number | boolean | null | undefined;

const isStringValue = (value: Primitive): value is string => (
  Object.prototype.toString.call(value) === "[object String]"
);

const isNumberValue = (value: Primitive): value is number => (
  Object.prototype.toString.call(value) === "[object Number]" && Number.isFinite(value)
);

const isRecord = (value: Primitive | WaterfallSpan): boolean => (
  Object.prototype.toString.call(value) === "[object Object]"
);

export const formatWaterfallMs = (value: number): string => {
  const absolute = Math.abs(value);
  if (absolute >= 1000) return `${(value / 1000).toFixed(2)} s`;
  if (value === 0) return "0 ms";
  if (absolute >= 10) return `${Math.round(value)} ms`;
  return `${value.toFixed(1)} ms`;
};

const PHASE_SUM_TOLERANCE_MS = 1e-9;

const segmentsOf = (span: WaterfallSpan, errors: string[]): WaterfallPhaseSegment[] => {
  const phases = span.phases;
  if (phases === undefined) return [];
  const entries: [WaterfallPhaseKind, number | undefined][] = [
    ["dns", phases.dnsMs],
    ["tls", phases.tlsMs],
    ["ttfb", phases.ttfbMs],
    ["download", phases.downloadMs],
  ];
  const segments: WaterfallPhaseSegment[] = [];
  let offset = 0;
  let total = 0;
  for (const [phase, duration] of entries) {
    if (duration === undefined) continue;
    if (!isNumberValue(duration) || duration < 0) {
      errors.push(`span "${span.id}": phase ${phase} must be a non-negative number`);
      return [];
    }
    segments.push({ phase, startMs: span.startMs + offset, durationMs: duration });
    offset += duration;
    total += duration;
  }
  if (total > span.durationMs + PHASE_SUM_TOLERANCE_MS) {
    errors.push(`span "${span.id}": phases exceed the span duration`);
    return [];
  }
  return segments;
};

export const buildWaterfallModel = (spans: readonly WaterfallSpan[]): WaterfallModelResult => {
  const errors: string[] = [];
  if (!Array.isArray(spans)) return { ok: false, error: "spans: expected an array" };
  if (spans.length > MAX_WATERFALL_SPANS) {
    return { ok: false, error: `spans: expected at most ${MAX_WATERFALL_SPANS} spans` };
  }
  const ids = new Set<string>();
  for (const [index, span] of spans.entries()) {
    if (!isRecord(span)) {
      errors.push(`spans[${index}]: expected an object`);
      continue;
    }
    if (!isStringValue(span.id) || span.id.trim() === "") {
      errors.push(`spans[${index}].id: expected a non-empty string`);
      continue;
    }
    if (!isStringValue(span.name) || span.name.trim() === "") {
      errors.push(`spans[${index}].name: expected a non-empty string`);
      continue;
    }
    if (!isStringValue(span.type) || span.type.trim() === "") {
      errors.push(`spans[${index}].type: expected a non-empty string`);
      continue;
    }
    if (ids.has(span.id)) {
      errors.push(`spans[${index}].id: duplicate span id "${span.id}"`);
      continue;
    }
    ids.add(span.id);
    if (!isNumberValue(span.startMs) || span.startMs < 0) {
      errors.push(`span "${span.id}": startMs must be a non-negative number`);
    }
    if (!isNumberValue(span.durationMs) || span.durationMs < 0) {
      errors.push(`span "${span.id}": durationMs must not be negative`);
    }
    if (span.parentId !== undefined && !isStringValue(span.parentId)) {
      errors.push(`span "${span.id}": parentId must be a string`);
    }
    if (span.status !== undefined && !isNumberValue(span.status)) {
      errors.push(`span "${span.id}": status must be a number`);
    }
    if (span.critical !== undefined && Object.prototype.toString.call(span.critical) !== "[object Boolean]") {
      errors.push(`span "${span.id}": critical must be a boolean`);
    }
    if (span.phases !== undefined && !isRecord(span.phases)) {
      errors.push(`span "${span.id}": phases must be an object`);
    }
  }
  for (const span of spans) {
    if (isRecord(span) && span.parentId !== undefined && isStringValue(span.parentId) && !ids.has(span.parentId)) {
      errors.push(`span "${String(span.id)}": unknown parent "${span.parentId}"`);
    }
  }
  if (errors.length > 0) return { ok: false, error: errors.join("; ") };

  const pages = new Map<string, WaterfallSpan[]>();
  const roots: WaterfallSpan[] = [];
  for (const span of spans) {
    if (span.parentId === undefined) roots.push(span);
    else {
      const siblings = pages.get(span.parentId) ?? [];
      siblings.push(span);
      pages.set(span.parentId, siblings);
    }
  }

  const endOf = (span: WaterfallSpan): number => span.startMs + span.durationMs;
  const chainRoot = (roots.length > 0 ? roots : spans).reduce<WaterfallSpan | null>(
    (best, candidate) => best === null || endOf(candidate) > endOf(best) ? candidate : best,
    null,
  );
  const criticalIds: string[] = [];
  const visited = new Set<string>();
  let cursor = chainRoot;
  while (cursor !== null && !visited.has(cursor.id)) {
    const node = cursor;
    visited.add(node.id);
    criticalIds.push(node.id);
    const children = (pages.get(node.id) ?? []).filter((child) => child.startMs >= node.startMs);
    const next = children.reduce<WaterfallSpan | null>(
      (best, candidate) => best === null || endOf(candidate) > endOf(best) ? candidate : best,
      null,
    );
    cursor = next;
  }
  for (const span of spans) {
    if (span.critical === true && !visited.has(span.id)) {
      visited.add(span.id);
      criticalIds.push(span.id);
    }
  }

  const layouts: WaterfallSpanLayout[] = [];
  const types: string[] = [];
  for (const span of spans) {
    if (!types.includes(span.type)) types.push(span.type);
    layouts.push({
      span,
      startMs: span.startMs,
      endMs: endOf(span),
      segments: segmentsOf(span, errors),
      critical: visited.has(span.id),
    });
  }
  if (errors.length > 0) return { ok: false, error: errors.join("; ") };
  layouts.sort((left, right) => left.startMs - right.startMs);

  const startMs = layouts.reduce((minimum, span) => Math.min(minimum, span.startMs), 0);
  const endMs = layouts.reduce((maximum, span) => Math.max(maximum, span.endMs), 0);
  const tickCount = 5;
  const ticks: WaterfallTick[] = endMs <= 0
    ? [{ atMs: 0, label: formatWaterfallMs(0) }]
    : Array.from({ length: tickCount }, (_, index) => {
      const atMs = (endMs / (tickCount - 1)) * index;
      return { atMs, label: formatWaterfallMs(atMs) };
    });
  return {
    ok: true,
    model: { spans: layouts, startMs, endMs, ticks, criticalIds, types },
  };
};

export const filterWaterfallSpans = (model: WaterfallModel, type: string | null): WaterfallSpanLayout[] => (
  type === null ? model.spans : model.spans.filter((span) => span.span.type === type)
);
