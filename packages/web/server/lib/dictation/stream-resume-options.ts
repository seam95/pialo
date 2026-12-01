export interface DictationResumeRequest {
  ackSeq: number;
}

export interface DictationSegmentLimits {
  minSeconds: number;
  maxSeconds: number;
}

export const DICTATION_RESUME_TTL_MS = 30_000;
export const DICTATION_IDLE_RECLAIM_MS = 5 * 60 * 1000;

const DEFAULT_SEGMENT_LIMITS: DictationSegmentLimits = { minSeconds: 15, maxSeconds: 25 };
const COMPATIBLE_SEGMENT_LIMITS: DictationSegmentLimits = { minSeconds: 30, maxSeconds: 60 };

export function isDictationResumeRequest(value: unknown): value is DictationResumeRequest {
  if (typeof value !== 'object' || value === null || !('ackSeq' in value)) {
    return false;
  }
  const { ackSeq } = value;
  return typeof ackSeq === 'number' && Number.isInteger(ackSeq) && ackSeq >= -1;
}

export function segmentLimitsForProvider(
  provider: string | undefined,
  defaults: DictationSegmentLimits = DEFAULT_SEGMENT_LIMITS,
): DictationSegmentLimits {
  return provider === 'openai-compatible' ? COMPATIBLE_SEGMENT_LIMITS : defaults;
}

export function canResumeDictationStream(ackSeq: number, resume: DictationResumeRequest): boolean {
  return ackSeq >= resume.ackSeq;
}

export interface DictationStreamOrphans<TManager> {
  orphan(dictationId: string, manager: TManager): void;
  adopt(dictationId: string): TManager | null;
  releaseAll(): void;
  has(dictationId: string): boolean;
}

export function createDictationStreamOrphans<TManager>(options: {
  ttlMs?: number;
  release: (dictationId: string, manager: TManager) => void;
}): DictationStreamOrphans<TManager> {
  const ttlMs = options.ttlMs ?? DICTATION_RESUME_TTL_MS;
  const entries = new Map<string, { manager: TManager; timer: ReturnType<typeof setTimeout> }>();

  const forget = (dictationId: string): TManager | null => {
    const entry = entries.get(dictationId);
    if (!entry) {
      return null;
    }
    clearTimeout(entry.timer);
    entries.delete(dictationId);
    return entry.manager;
  };

  return {
    orphan(dictationId, manager) {
      forget(dictationId);
      const timer = setTimeout(() => {
        forget(dictationId);
        options.release(dictationId, manager);
      }, ttlMs);
      timer.unref?.();
      entries.set(dictationId, { manager, timer });
    },
    adopt(dictationId) {
      return forget(dictationId);
    },
    releaseAll() {
      for (const dictationId of Array.from(entries.keys())) {
        const manager = forget(dictationId);
        if (manager) {
          options.release(dictationId, manager);
        }
      }
    },
    has(dictationId) {
      return entries.has(dictationId);
    },
  };
}
