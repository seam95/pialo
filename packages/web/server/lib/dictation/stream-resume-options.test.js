import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  canResumeDictationStream,
  createDictationStreamOrphans,
  isDictationResumeRequest,
  segmentLimitsForProvider,
} from './stream-resume-options.js';

describe('dictation resume requests', () => {
  it('accepts a resent acknowledgement position and rejects anything else', () => {
    expect(isDictationResumeRequest({ ackSeq: 3 })).toBe(true);
    expect(isDictationResumeRequest({ ackSeq: -1 })).toBe(true);
    for (const value of [null, undefined, {}, { ackSeq: 1.5 }, { ackSeq: '3' }, { ackSeq: -2 }, 'resume']) {
      expect(isDictationResumeRequest(value)).toBe(false);
    }
  });

  it('only resumes when the server already acknowledged that position', () => {
    expect(canResumeDictationStream(5, { ackSeq: 3 })).toBe(true);
    expect(canResumeDictationStream(3, { ackSeq: 3 })).toBe(true);
    expect(canResumeDictationStream(2, { ackSeq: 3 })).toBe(false);
  });
});

describe('dictation segment limits', () => {
  it('gives the compatible provider longer segments so it truncates less often', () => {
    expect(segmentLimitsForProvider('openai-compatible')).toEqual({ minSeconds: 30, maxSeconds: 60 });
  });

  it('keeps the configured limits for the local provider', () => {
    expect(segmentLimitsForProvider('local', { minSeconds: 2, maxSeconds: 4 }))
      .toEqual({ minSeconds: 2, maxSeconds: 4 });
    expect(segmentLimitsForProvider(undefined)).toEqual({ minSeconds: 15, maxSeconds: 25 });
  });
});

describe('orphaned dictation streams', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('hands an orphaned stream to the reconnecting socket', () => {
    const released = [];
    const orphans = createDictationStreamOrphans({
      ttlMs: 50,
      release: (dictationId, manager) => released.push([dictationId, manager]),
    });

    orphans.orphan('d1', 'manager-a');
    expect(orphans.has('d1')).toBe(true);
    expect(orphans.adopt('d1')).toBe('manager-a');
    expect(orphans.has('d1')).toBe(false);
    expect(released).toEqual([]);
  });

  it('releases the model of a stream nobody resumed', () => {
    vi.useFakeTimers();
    const released = [];
    const orphans = createDictationStreamOrphans({
      ttlMs: 5000,
      release: (dictationId, manager) => released.push([dictationId, manager]),
    });

    orphans.orphan('d1', 'manager-a');
    vi.advanceTimersByTime(5000);
    expect(released).toEqual([['d1', 'manager-a']]);
    expect(orphans.adopt('d1')).toBeNull();
  });

  it('releases everything left when the runtime stops', () => {
    const released = [];
    const orphans = createDictationStreamOrphans({
      ttlMs: 1000,
      release: (dictationId, manager) => released.push([dictationId, manager]),
    });

    orphans.orphan('d1', 'manager-a');
    orphans.orphan('d2', 'manager-b');
    orphans.releaseAll();
    expect(released).toEqual([['d1', 'manager-a'], ['d2', 'manager-b']]);
    expect(orphans.has('d1')).toBe(false);
  });
});
