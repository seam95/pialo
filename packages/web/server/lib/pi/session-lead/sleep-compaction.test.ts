import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import type { LeadBriefStore } from './brief-store.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  AFTER_CACHE_BUFFER_MS,
  CLAUDE_CACHE_TTL_MS,
  DEFAULT_CACHE_TTL_MS,
  SLEEP_COMPACTION_MIN_TOKENS,
  SLEEP_COMPACTION_WINDOW_SHARE,
  createSleepCompaction,
  cacheTtlMsOf,
} from './sleep-compaction.js';

const flushEventLoop = async (): Promise<void> => {
  for (let round = 0; round < 30; round += 1) await Promise.resolve();
};

const harness = (options: {
  now?: () => number;
  hasPendingInput?: (sessionId: string) => Promise<boolean> | boolean;
  isBusy?: (sessionId: string) => boolean;
  hasPendingDialog?: (sessionId: string) => boolean;
} = {}) => {
  let clock = 1_000_000;
  const timers: Array<{ at: number; fn: () => void }> = [];
  const schedule = (delayMs: number, fn: () => void): void => {
    timers.push({ at: clock + delayMs, fn });
  };
  const advance = async (ms: number): Promise<void> => {
    clock += ms;
    for (const timer of [...timers].sort((left, right) => left.at - right.at)) {
      if (timer.at <= clock) {
        timer.fn();
        for (let round = 0; round < 5; round += 1) await flushEventLoop();
      }
    }
  };
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-lead-sleep-'));
  const briefs = new Map<string, string>();
  // SAFETY: the stub satisfies the LeadBriefStore surface the scheduler reads.
  const briefStore = {
    read: async (sessionId: string) => {
      const text = briefs.get(sessionId);
      return text === undefined || text.trim().length === 0 ? null : { text, chars: text.length };
    },
    readEntry: async (sessionId: string) => briefs.get(`entry:${sessionId}`) ?? null,
    applyUpdate: async (sessionId: string, input: { brief?: string }) => {
      const text = input.brief ?? '';
      briefs.set(sessionId, text);
      return { ok: true as const, document: text, warn: false, strands: [], chars: text.length };
    },
    syncEntrySnapshot: async (sessionId: string) => {
      briefs.set(`entry:${sessionId}`, briefs.get(sessionId) ?? '');
    },
    briefPathOf: (sessionId: string) => `${dataDir}/leads/${sessionId}.md`,
    entryPathOf: (sessionId: string) => `${dataDir}/leads/${sessionId}.entry.md`,
    remove: async () => {},
  } as LeadBriefStore;
  const compactions: string[] = [];
  const cancelled: string[] = [];
  const entrySyncs: string[] = [];
  const quietMarks: string[] = [];
  const quietClears: string[] = [];
  const hookOutcomes: Array<{ cancel?: true; compaction?: { summary: string; firstKeptEntryId: string; tokensBefore: number } }> = [];
  const runtime = createSleepCompaction({
    dataDir,
    briefStore,
    now: () => clock,
    schedule,
    isQuietCompaction: () => false,
    markQuiet: (sessionId) => { quietMarks.push(sessionId); },
    clearQuiet: (sessionId) => { quietClears.push(sessionId); },
    compact: async (sessionId) => {
      compactions.push(sessionId);
      hookOutcomes.push(await runtime.handleBeforeCompact(sessionId, { firstKeptEntryId: 'entry-1' }));
    },
    onCompactCancelled: (sessionId) => { cancelled.push(sessionId); },
    syncEntrySnapshot: async (sessionId) => { entrySyncs.push(sessionId); },
    isActiveLead: async () => true,
    isBusy: options.isBusy ?? (() => false),
    lastTurnEndedAtOf: () => clock - 10 * 60_000,
    contextTokensOf: async () => 210_000,
    contextWindowOf: async () => 1_000_000,
    modelFamilyOf: () => 'claude',
    cacheWarmingKeepsWarm: async () => false,
    hasPendingDialog: options.hasPendingDialog ?? (() => false),
    hasPendingInput: options.hasPendingInput,
  });
  return {
    runtime,
    briefStore,
    dropBrief: (sessionId: string) => briefs.delete(sessionId),
    advance,
    compactions,
    cancelled,
    entrySyncs,
    quietMarks,
    quietClears,
    hookOutcomes,
    clockNow: () => clock,
    dataDir,
    tokensThreshold: SLEEP_COMPACTION_MIN_TOKENS,
  };
};

describe('lead sleep compaction', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-lead-sleep-root-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('runs zero-LLM sleep compaction via session_before_compact after cache TTL + 30s when tokens >= min(200k, 75% window) and brief exists, updating entry.md quietly', async () => {
    expect(SLEEP_COMPACTION_MIN_TOKENS).toBe(200_000);
    expect(SLEEP_COMPACTION_WINDOW_SHARE).toBe(0.75);
    expect(CLAUDE_CACHE_TTL_MS).toBe(5 * 60_000);
    expect(DEFAULT_CACHE_TTL_MS).toBe(60 * 60_000);
    expect(AFTER_CACHE_BUFFER_MS).toBe(30_000);
    expect(cacheTtlMsOf('claude-sonnet-4')).toBe(CLAUDE_CACHE_TTL_MS);
    expect(cacheTtlMsOf('gpt-5')).toBe(DEFAULT_CACHE_TTL_MS);

    const h = harness();
    await h.briefStore.applyUpdate('lead-1', { brief: '# Goal\nShip the parser.' });
    h.runtime.armSleepTimer('lead-1');

    // Before TTL + 30s the timer must not fire.
    await h.advance(CLAUDE_CACHE_TTL_MS);
    expect(h.compactions).toEqual([]);

    await h.advance(AFTER_CACHE_BUFFER_MS + 1);
    expect(h.compactions).toEqual(['lead-1']);

    // The compact call ran with a live token and the before_compact hook issued the zero-LLM result.
    expect(h.hookOutcomes).toHaveLength(1);
    // SAFETY: hookOutcomes holds exactly one BeforeCompactOutcome from the harness compact stub.
    const outcome = h.hookOutcomes[0] as { cancel?: true; compaction?: { summary: string; firstKeptEntryId: string; tokensBefore: number } };
    expect(outcome.cancel).toBeUndefined();
    expect(outcome.compaction?.summary).toContain('Ship the parser.');
    expect(h.entrySyncs).toEqual(['lead-1']);
  });

  test('skips sleep compaction when brief is missing and returns { cancel: true } if brief read fails during an active sleep token, never falling back to paid LLM compaction', async () => {
    const h = harness();
    h.runtime.armSleepTimer('lead-2');
    await h.advance(CLAUDE_CACHE_TTL_MS + AFTER_CACHE_BUFFER_MS + 1);
    expect(h.compactions).toEqual([]);

    const missing = await h.runtime.handleBeforeCompact('lead-2', { firstKeptEntryId: 'entry-1' });
    expect(missing).toEqual({});

    // A brief that disappears while a token is live reads as a failure: cancel, never paid fallback.
    await h.briefStore.applyUpdate('lead-3', { brief: '# Temp' });
    const token = h.runtime.issueSleepToken('lead-3');
    expect(token).not.toBeNull();
    h.dropBrief('lead-3');
    const corrupt = await h.runtime.handleBeforeCompact('lead-3', { firstKeptEntryId: 'entry-1' });
    expect(corrupt).toEqual({ cancel: true });
    expect(h.cancelled).toEqual(['lead-3']);
    expect(h.compactions).toEqual([]);
  });

  test('falls through to Pi default compaction when no sleep token is active (manual /compact), and skips when cacheWarming keeps session warm or turn starts', async () => {
    const h = harness();
    await h.briefStore.applyUpdate('lead-1', { brief: '# Goal\nWarm keeper.' });

    // Manual /compact without a token: fall through.
    const manual = await h.runtime.handleBeforeCompact('lead-1', { firstKeptEntryId: 'entry-1' });
    expect(manual).toEqual({});

    // cacheWarming keeps the session warm: no timer is armed.
    const warm = harness();
    await warm.briefStore.applyUpdate('lead-1', { brief: '# Goal\nWarm.' });
    warm.runtime.setCacheWarmingProbe(async () => true);
    warm.runtime.armSleepTimer('lead-1');
    await warm.advance(DEFAULT_CACHE_TTL_MS + AFTER_CACHE_BUFFER_MS + 1);
    expect(warm.compactions).toEqual([]);

    // A turn start cancels the pending timer.
    h.runtime.armSleepTimer('lead-1');
    h.runtime.onTurnStarted('lead-1');
    await h.advance(DEFAULT_CACHE_TTL_MS + AFTER_CACHE_BUFFER_MS + 1);
    expect(h.compactions).toEqual([]);
  });

  test('skips sleep compaction while pending input exists and compacts once cleared on next idle', async () => {
    let pending = true;
    const h = harness({ hasPendingInput: () => pending });
    await h.briefStore.applyUpdate('lead-1', { brief: '# Goal\nWait for pending.' });
    h.runtime.armSleepTimer('lead-1');

    await h.advance(CLAUDE_CACHE_TTL_MS + AFTER_CACHE_BUFFER_MS + 1);
    expect(h.compactions).toEqual([]);
    expect(h.quietMarks).toEqual([]);

    pending = false;
    h.runtime.armSleepTimer('lead-1');
    await h.advance(CLAUDE_CACHE_TTL_MS + AFTER_CACHE_BUFFER_MS + 1);
    expect(h.compactions).toEqual(['lead-1']);
  });

  test('fails closed when checking pending input throws and cancels before_compact if input arrives after token issuance', async () => {
    const failing = harness({ hasPendingInput: async () => { throw new Error('dispatch unreadable'); } });
    await failing.briefStore.applyUpdate('lead-1', { brief: '# Goal\nFail closed.' });
    failing.runtime.armSleepTimer('lead-1');
    await failing.advance(CLAUDE_CACHE_TTL_MS + AFTER_CACHE_BUFFER_MS + 1);
    expect(failing.compactions).toEqual([]);
    expect(failing.quietMarks).toEqual([]);

    let latePending = false;
    const late = harness({ hasPendingInput: () => latePending });
    await late.briefStore.applyUpdate('lead-2', { brief: '# Goal\nCancel on late input.' });
    const token = late.runtime.issueSleepToken('lead-2');
    expect(token).not.toBeNull();
    latePending = true;
    const outcome = await late.runtime.handleBeforeCompact('lead-2', { firstKeptEntryId: 'entry-1' });
    expect(outcome).toEqual({ cancel: true });
    expect(late.cancelled).toEqual(['lead-2']);
    expect(late.quietClears).toContain('lead-2');
  });
});
