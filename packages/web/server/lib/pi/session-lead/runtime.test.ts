import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { SessionSummary } from '@pialo/contracts';

import { createSessionMetadataStore } from '../../host-sessions/session-metadata-store.js';
import type { LeadCarrierRecord, MetadataStore } from './metadata-store.js';
import { createSessionLeadRuntime } from './runtime.js';
import { AFTER_CACHE_BUFFER_MS, CLAUDE_CACHE_TTL_MS } from './sleep-compaction.js';

const summary = (sessionId: string, overrides: Partial<SessionSummary> = {}): SessionSummary => ({
  sessionId,
  directory: '/repo',
  title: sessionId,
  model: null,
  thinkingLevel: 'medium',
  isStreaming: false,
  messageCount: 1,
  updatedAt: 1,
  live: true,
  ...overrides,
});

describe('session lead runtime archive guard', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-lead-runtime-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('treats archived leads as inactive and skips sleep compaction', async () => {
    let clock = 1_000_000;
    const timers: Array<{ at: number; fn: () => void }> = [];
    const realMetadataStore = createSessionMetadataStore({ dataDir: root });
    const metadataStore: MetadataStore = {
      get: async (sessionId) => {
        // SAFETY: the real metadata store returns the JSON record parsed by leadMetadataOf.
        return await realMetadataStore.get(sessionId) as LeadCarrierRecord;
      },
      setSessionMetadata: async (sessionId, patch, options) => {
        const stored = await realMetadataStore.setSessionMetadata(sessionId, patch, options?.directory === undefined ? {} : { directory: options.directory });
        // SAFETY: the real metadata store returns the persisted JSON metadata record.
        return { metadata: stored as LeadCarrierRecord };
      },
    };
    const archivedIds = new Set<string>();
    const summaries = new Map<string, SessionSummary>([
      ['lead-1', summary('lead-1')],
      ['lead-2', summary('lead-2', { archivedAt: 123 })],
    ]);
    const compactions: string[] = [];

    const runtime = createSessionLeadRuntime({
      dataDir: root,
      metadataStore,
      hasLineageHistory: () => false,
      summaryOf: (sessionId) => summaries.get(sessionId) ?? null,
      isArchived: (sessionId) => archivedIds.has(sessionId),
      activeChildrenOf: async () => [],
      sameProject: (left, right) => left === right,
      withTreeLock: async (_id, operation) => operation(),
      appendManagedLineage: () => {},
      rollBackLineage: () => {},
      registerDispatch: () => {},
      releaseDispatch: async () => {},
      reloadSession: async () => {},
      wakeLead: async () => {},
      isBusy: () => false,
      hasPendingDialog: () => false,
      lastTurnEndedAtOf: () => clock - 10 * 60_000,
      contextTokensOf: async () => 250_000,
      contextWindowOf: async () => 1_000_000,
      modelFamilyOf: () => 'claude',
      cacheWarmingKeepsWarm: async () => false,
      quiet: { isQuiet: () => false, mark: () => {}, clear: () => {} },
      compact: async (sessionId) => { compactions.push(sessionId); },
      onCompactCancelled: () => {},
      publishMetadataChanged: () => {},
      directoryOf: () => '/repo',
      now: () => clock,
      schedule: (delayMs, fn) => { timers.push({ at: clock + delayMs, fn }); },
    });

    await runtime.setEnabled({ sessionId: 'lead-1', directory: '/repo', enabled: true });
    await runtime.setEnabled({ sessionId: 'lead-2', directory: '/repo', enabled: true });
    await runtime.briefStore.applyUpdate('lead-1', { brief: '# Goal\nLead 1' });
    await runtime.briefStore.applyUpdate('lead-2', { brief: '# Goal\nLead 2' });

    expect(await runtime.isActiveLead('lead-1')).toBe(true);
    expect(await runtime.isActiveLead('lead-2')).toBe(false);

    archivedIds.add('lead-1');
    expect(await runtime.isActiveLead('lead-1')).toBe(false);

    clock += CLAUDE_CACHE_TTL_MS + AFTER_CACHE_BUFFER_MS + 1;
    for (const timer of timers) timer.fn();
    for (let round = 0; round < 30; round += 1) await Promise.resolve();

    expect(compactions).toEqual([]);
    const approved = await runtime.approveModel('lead-1', 'anthropic/claude-sonnet-4');
    expect(approved).toEqual(['anthropic/claude-sonnet-4']);
    expect(await runtime.approveModel('lead-1', 'anthropic/claude-sonnet-4')).toEqual(['anthropic/claude-sonnet-4']);
    await Promise.all([
      runtime.approveModel('lead-1', 'openai/gpt-5'),
      runtime.approveModel('lead-1', 'google/gemini-2.5-pro'),
    ]);
    expect(await runtime.readApprovedModels('lead-1')).toEqual([
      'anthropic/claude-sonnet-4',
      'openai/gpt-5',
      'google/gemini-2.5-pro',
    ]);
    runtime.stop();
  });
});
