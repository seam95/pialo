export interface FlameFrame {
  id: string;
  name: string;
  file?: string;
  line?: number;
}

export interface FlameSample {
  stack: string[];
  durationMs: number;
}

export interface FlameBlock {
  frameId: string;
  depth: number;
  startMs: number;
  endMs: number;
  sampleStart: number;
  sampleEnd: number;
}

export interface FlameFrameTotals {
  frameId: string;
  inclusiveMs: number;
  selfMs: number;
  samples: number;
  blocks: number;
}

export interface FlameChartModel {
  frames: Map<string, FlameFrame>;
  blocks: FlameBlock[];
  totals: Map<string, FlameFrameTotals>;
  totalMs: number;
  idleMs: number;
  maxDepth: number;
}

export type FlameModelResult =
  | { ok: true; model: FlameChartModel }
  | { ok: false; error: string };

export interface FlameViewState {
  startMs?: number;
  endMs?: number;
  query?: string;
  selectedFrameId?: string | null;
}

export const MAX_FLAME_FRAMES = 20_000;
export const MAX_FLAME_SAMPLES = 20_000;
export const MAX_FLAME_DEPTH = 128;
export const MAX_FLAME_STACK_ENTRIES = 100_000;

type Primitive = string | number | boolean | null | undefined;

const isStringValue = (value: Primitive): value is string => (
  Object.prototype.toString.call(value) === "[object String]"
);

const isNumberValue = (value: Primitive): value is number => (
  Object.prototype.toString.call(value) === "[object Number]" && Number.isFinite(value)
);

const isRecord = (value: Primitive | FlameFrame | FlameSample): boolean => (
  Object.prototype.toString.call(value) === "[object Object]"
);

const validateFrames = (frames: readonly FlameFrame[], errors: string[]): Map<string, FlameFrame> | null => {
  if (!Array.isArray(frames)) {
    errors.push("frames: expected an array");
    return null;
  }
  if (frames.length > MAX_FLAME_FRAMES) {
    errors.push(`frames: expected at most ${MAX_FLAME_FRAMES} frames`);
    return null;
  }
  const byId = new Map<string, FlameFrame>();
  for (const [index, frame] of frames.entries()) {
    if (!isRecord(frame)) {
      errors.push(`frames[${index}]: expected an object`);
      return null;
    }
    if (!isStringValue(frame.id) || frame.id.trim() === "") {
      errors.push(`frames[${index}].id: expected a non-empty string`);
      return null;
    }
    if (!isStringValue(frame.name) || frame.name.trim() === "") {
      errors.push(`frames[${index}].name: expected a non-empty string`);
      return null;
    }
    if (frame.file !== undefined && !isStringValue(frame.file)) {
      errors.push(`frames[${index}].file: expected a string`);
      return null;
    }
    if (frame.line !== undefined && (!isNumberValue(frame.line) || !Number.isInteger(frame.line) || frame.line < 0)) {
      errors.push(`frames[${index}].line: expected a non-negative integer`);
      return null;
    }
    if (byId.has(frame.id)) {
      errors.push(`frames[${index}].id: duplicate frame id "${frame.id}"`);
      return null;
    }
    byId.set(frame.id, frame);
  }
  return byId;
};

const validateSamples = (
  samples: readonly FlameSample[],
  frames: ReadonlyMap<string, FlameFrame>,
  errors: string[],
): boolean => {
  if (samples.length > MAX_FLAME_SAMPLES) {
    errors.push(`samples: expected at most ${MAX_FLAME_SAMPLES} samples`);
    return false;
  }
  let entries = 0;
  if (!Array.isArray(samples)) {
    errors.push("samples: expected an array");
    return false;
  }
  for (const [index, sample] of samples.entries()) {
    if (!isRecord(sample)) {
      errors.push(`samples[${index}]: expected an object`);
      return false;
    }
    if (!isNumberValue(sample.durationMs) || sample.durationMs < 0) {
      errors.push(`samples[${index}].durationMs: expected a non-negative number`);
      return false;
    }
    if (!Array.isArray(sample.stack)) {
      errors.push(`samples[${index}].stack: expected an array`);
      return false;
    }
    if (sample.stack.length > MAX_FLAME_DEPTH) {
      errors.push(`samples[${index}].stack: expected at most ${MAX_FLAME_DEPTH} frames`);
      return false;
    }
    entries += sample.stack.length;
    if (entries > MAX_FLAME_STACK_ENTRIES) {
      errors.push(`samples: expected at most ${MAX_FLAME_STACK_ENTRIES} stack entries`);
      return false;
    }
    for (const frameId of sample.stack) {
      if (!isStringValue(frameId) || !frames.has(frameId)) {
        errors.push(`samples[${index}].stack: unknown frame "${String(frameId)}"`);
        return false;
      }
    }
  }
  return true;
};

export const buildFlameChartModel = (
  frames: readonly FlameFrame[],
  samples: readonly FlameSample[],
): FlameModelResult => {
  const errors: string[] = [];
  const byId = validateFrames(frames, errors);
  if (byId === null) return { ok: false, error: errors.join("; ") };
  if (!validateSamples(samples, byId, errors)) return { ok: false, error: errors.join("; ") };

  const totals = new Map<string, FlameFrameTotals>();
  for (const frame of frames) {
    totals.set(frame.id, { frameId: frame.id, inclusiveMs: 0, selfMs: 0, samples: 0, blocks: 0 });
  }

  const blocks: FlameBlock[] = [];
  let active: FlameBlock[] = [];
  let previousKey: string | null = null;
  let previousIndex = -2;
  let totalMs = 0;
  let idleMs = 0;
  let maxDepth = 0;

  for (const [index, sample] of samples.entries()) {
    const duration = sample.durationMs;
    totalMs += duration;
    maxDepth = Math.max(maxDepth, sample.stack.length);
    if (sample.stack.length === 0) {
      idleMs += duration;
      active = [];
      previousKey = null;
      continue;
    }
    const key = sample.stack.join("\u0000");
    const startMs = totalMs - duration;
    if (key === previousKey && index === previousIndex + 1) {
      for (const block of active) {
        block.endMs += duration;
        block.sampleEnd = index;
      }
    } else {
      active = [];
      for (const [depth, frameId] of sample.stack.entries()) {
        const block: FlameBlock = {
          frameId,
          depth,
          startMs,
          endMs: startMs + duration,
          sampleStart: index,
          sampleEnd: index,
        };
        blocks.push(block);
        active.push(block);
        const frameTotals = totals.get(frameId);
        if (frameTotals !== undefined) frameTotals.blocks += 1;
      }
    }
    previousKey = key;
    previousIndex = index;
    const seen = new Set<string>();
    for (const frameId of sample.stack) {
      const frameTotals = totals.get(frameId);
      if (frameTotals === undefined || seen.has(frameId)) continue;
      seen.add(frameId);
      frameTotals.inclusiveMs += duration;
      frameTotals.samples += 1;
    }
    const leaf = sample.stack[sample.stack.length - 1];
    if (leaf !== undefined) {
      const leafTotals = totals.get(leaf);
      if (leafTotals !== undefined) leafTotals.selfMs += duration;
    }
  }

  blocks.sort((left, right) => left.startMs - right.startMs || left.depth - right.depth);
  return {
    ok: true,
    model: { frames: byId, blocks, totals, totalMs, idleMs, maxDepth },
  };
};

export const flameFrameLabel = (frame: FlameFrame | undefined, frameId: string): string => (
  frame === undefined || frame.name === "" ? frameId : frame.name
);

export const flameMatchCount = (model: FlameChartModel, query: string): number => {
  const needle = query.trim().toLowerCase();
  if (needle === "") return 0;
  let count = 0;
  for (const frame of model.frames.values()) {
    if (frame.name.toLowerCase().includes(needle) || (frame.file ?? "").toLowerCase().includes(needle)) count += 1;
  }
  return count;
};
