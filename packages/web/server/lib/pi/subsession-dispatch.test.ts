import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { SessionSummary, WireJson } from '@pialo/contracts';

import { isRecord } from '../shared/object-guards.js';
import { createSubsessionDispatchRuntime, type ChildSettledInput, REPORT_CHAR_LIMIT } from './subsession-dispatch.js';
import { createSessionWakeBudget } from './session-wake-budget.js';

interface DispatchTestEntry {
  id: string;
  childSessionId: string;
  pendingDelivery?: { deliveryId: string } | null;
  held?: { bodies: string[] } | null;
  watchingBackground?: boolean;
}

interface DispatchTestQueuedRow {
  noteId: string;
  excerpt: string;
}

interface DispatchTestDocument {
  wakeStates: Record<string, { consecutiveAutoWakes: number }>;
  entries: DispatchTestEntry[];
  queuedSummaries: Record<string, DispatchTestQueuedRow[]>;
}

type SendRecord = {
  sessionId: string;
  content: string;
  customType: string;
  details: WireJson | undefined;
  deliverAs?: 'followUp' | 'steer' | undefined;
  wakeIfIdle?: boolean | undefined;
};

interface FakePendingDialog {
  id: string;
}

interface FakeToolResponses {
  hasPending: () => boolean;
  pendingToolCallId: () => string | null | undefined;
}

interface FakeSessionEntry {
  session: { isStreaming: boolean; isIdle: boolean; pendingMessageCount: number };
  directory: string;
  disposed: boolean;
  lastSettlement: null;
  awaitingSettlement: boolean;
  webUi: { pending: () => FakePendingDialog | null };
  toolResponses: FakeToolResponses;
}

const sessionEntry = (sessionId: string, streaming = false): FakeSessionEntry => ({
  session: { isStreaming: streaming, isIdle: !streaming, pendingMessageCount: 0 },
  directory: `/dirs/${sessionId}`,
  disposed: false,
  lastSettlement: null,
  awaitingSettlement: false,
  webUi: { pending: (): FakePendingDialog | null => null },
  toolResponses: { hasPending: () => false, pendingToolCallId: () => undefined },
});

const fakeSummary = (sessionId: string): SessionSummary => ({
  sessionId,
  directory: `/dirs/${sessionId}`,
  title: sessionId,
  model: null,
  thinkingLevel: 'medium',
  isStreaming: false,
  messageCount: 1,
  updatedAt: 1,
  live: false,
});

const settledInput = (overrides: Partial<ChildSettledInput> = {}): ChildSettledInput => ({
  childSessionId: 'child-a',
  parentSessionId: 'parent',
  parentDirectory: '/dirs/parent',
  childDirectory: '/dirs/child-a',
  ownership: 'collaborative' as const,
  wakeWhenDone: true,
  turnOrigin: 'agent' as const,
  ending: 'finished' as const,
  title: 'Child A',
  waitsOnUser: false,
  body: 'report body',
  leafId: 'leaf-1',
  ...overrides,
});

describe('subsession dispatch', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-dispatch-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  const file = (): string => path.join(root, 'subsession-dispatch.json');

  const harness = (options: {
    streamingChildren?: string[];
    pendingDialog?: Record<string, string>;
    failSends?: boolean;
    isLeadSession?: (sessionId: string) => boolean;
    isLeadImmediateWake?: () => boolean;
    leadBatchWindowMs?: number;
    leadIdleSettleMs?: number;
  } = {}) => {
    let clock = 1_000_000;
    const timers: Array<{ at: number; fn: () => void }> = [];
    const schedule = (delayMs: number, fn: () => void): void => {
      timers.push({ at: clock + delayMs, fn });
    };
    const advance = async (ms: number): Promise<void> => {
      clock += ms;
      const due = timers.filter((timer) => timer.at <= clock);
      for (const timer of due) timer.fn();
      for (let round = 0; round < 10; round += 1) await runtime.flushWrites();
    };
    const entries = new Map<string, ReturnType<typeof sessionEntry>>();
    const sessions = new Map<string, SessionSummary>();
    const attached: string[] = [];
    const sends: SendRecord[] = [];
    const branchDeliveries = new Set<string>();
    let ownWork: { running: string[]; waitsOnAnswer: boolean } | null = null;
    let failSends = options.failSends === true;
    const setFailSends = (value: boolean): void => {
      failSends = value;
    };
    const runtime = createSubsessionDispatchRuntime({
      dataDir: root,
      budget: createSessionWakeBudget({ now: () => clock }),
      getSessionEntry: (sessionId) => entries.get(sessionId),
      isDeletionFrozen: () => false,
      isSessionRemoved: (sessionId) => sessionId === 'deleted-session',
      findSession: async (sessionId) => sessions.get(sessionId) ?? null,
      ensureAttached: async (sessionId) => {
        attached.push(sessionId);
        entries.set(sessionId, sessionEntry(sessionId));
      },
      sendHostMessage: async (sessionId, content, sendOptions) => {
        if (failSends) throw new Error('send failed');
        sends.push({
          sessionId,
          content,
          customType: sendOptions.customType,
          details: sendOptions.details,
          deliverAs: sendOptions.deliverAs,
          wakeIfIdle: sendOptions.wakeIfIdle,
        });
        // SAFETY: the runtime always sends a details object carrying the deliveryId it persisted.
        const details = sendOptions.details as { deliveryId?: string } | undefined;
        branchDeliveries.add(String(details?.deliveryId));
      },
      parentBranchHasDelivery: async (_parentSessionId, deliveryId) => branchDeliveries.has(deliveryId),
      ownWorkProbe: async () => ownWork,
      onQueuedNotesChanged: () => {},
      isLeadSession: options.isLeadSession,
      isLeadImmediateWake: options.isLeadImmediateWake,
      leadBatchWindowMs: options.leadBatchWindowMs,
      leadIdleSettleMs: options.leadIdleSettleMs,
      now: () => clock,
      schedule,
    });
    entries.set('parent', sessionEntry('parent'));
    sessions.set('parent', fakeSummary('parent'));
    for (const child of options.streamingChildren ?? []) entries.set(child, sessionEntry(child, true));
    for (const [child, dialogId] of Object.entries(options.pendingDialog ?? {})) {
      const entry = sessionEntry(child);
      entry.webUi.pending = () => ({ id: dialogId });
      entries.set(child, entry);
    }
    return {
      runtime,
      sends,
      attached,
      entries,
      sessions,
      advance,
      clockNow: () => clock,
      branchDeliveries,
      setFailSends,
      setOwnWork: (value: { running: string[]; waitsOnAnswer: boolean } | null) => {
        ownWork = value;
      },
      readDocument: (): DispatchTestDocument => {
        // SAFETY: the dispatch store writes this exact document shape and the test reads only these fields.
        return JSON.parse(fs.readFileSync(file(), 'utf8')) as DispatchTestDocument;
      },
    };
  };

  test('delivers child A report immediately without waiting for sibling B that stays working', async () => {
    const h = harness({ streamingChildren: ['child-b'] });
    h.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-a', childDirectory: '/dirs/child-a',
      ownership: 'collaborative', wakeWhenDone: true,
    });
    await h.runtime.onChildSettled(settledInput());
    expect(h.sends).toHaveLength(1);
    expect(h.sends[0]?.sessionId).toBe('parent');
    expect(h.sends[0]?.content).toContain('report body');
    expect(h.sends[0]?.customType).toBe('subsession-report');
  });

  test('persists deliveryId before sending and deduplicates on retry when parent branch already contains deliveryId', async () => {
    const h = harness();
    h.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-a', childDirectory: '/dirs/child-a',
      ownership: 'collaborative', wakeWhenDone: true,
    });
    h.setFailSends(true);
    await h.runtime.onChildSettled(settledInput());
    expect(h.sends).toHaveLength(0);
    const stored = h.readDocument().entries[0]?.pendingDelivery;
    expect(stored?.deliveryId).toBeDefined();
    const deliveryId = String(stored?.deliveryId);
    h.branchDeliveries.add(deliveryId);

    await h.advance(4_000);
    expect(h.sends).toHaveLength(0);
    expect(h.readDocument().entries[0]?.pendingDelivery).toBeUndefined();
    expect(h.branchDeliveries.has(deliveryId)).toBe(true);
  });

  test('attaches cold unarchived parent before delivery and skips waking archived parent', async () => {
    const h = harness();
    h.entries.delete('parent');
    h.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-a', childDirectory: '/dirs/child-a',
      ownership: 'collaborative', wakeWhenDone: true,
    });
    await h.runtime.onChildSettled(settledInput());
    expect(h.attached).toContain('parent');
    expect(h.sends).toHaveLength(1);

    h.sessions.set('parent', { ...fakeSummary('parent'), archivedAt: 123 });
    h.entries.delete('parent');
    h.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-c', childDirectory: '/dirs/child-c',
      ownership: 'collaborative', wakeWhenDone: true,
    });
    const attachedBefore = h.attached.length;
    await h.runtime.onChildSettled(settledInput({ childSessionId: 'child-c', childDirectory: '/dirs/child-c', body: 'c report' }));
    expect(h.attached).toHaveLength(attachedBefore);
    expect(h.sends).toHaveLength(1);
    expect(h.readDocument().entries.some((entry) => entry.childSessionId === 'child-c' && entry.pendingDelivery)).toBe(true);
  });

  test('holds managed child report while ownWork runs, flushes with running list at 30 minutes, and emits background_ended after 30s grace when work disappears silently', async () => {
    const h = harness();
    h.entries.set('child-a', sessionEntry('child-a'));
    h.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-a', childDirectory: '/dirs/child-a',
      ownership: 'managed', wakeWhenDone: true,
    });
    h.setOwnWork({ running: ['bun run serve (12m)'], waitsOnAnswer: false });
    await h.runtime.onChildSettled(settledInput({ ownership: 'managed', body: 'deployed the service' }));
    expect(h.sends).toHaveLength(0);
    expect(h.readDocument().entries[0]?.held?.bodies).toEqual(['deployed the service']);

    await h.advance(61_000);
    expect(h.sends).toHaveLength(0);

    await h.advance(30 * 60_000);
    expect(h.sends).toHaveLength(1);
    expect(h.sends[0]?.content).toContain('deployed the service');
    expect(h.sends[0]?.content).toContain('bun run serve');
    expect(h.readDocument().entries[0]?.watchingBackground).toBe(true);

    h.setOwnWork(null);
    await h.advance(60_000);
    await h.advance(30_000);
    expect(h.sends).toHaveLength(2);
    expect(h.sends[1]?.content).toContain('no longer');
  });

  test('keeps collaborative every-turn reporting, 10s debounced needs_user wake, and context-injected queuedSummaries for non-waking turns', async () => {
    const h = harness();
    h.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-a', childDirectory: '/dirs/child-a',
      ownership: 'collaborative', wakeWhenDone: true,
    });
    await h.runtime.onChildSettled(settledInput({ turnOrigin: 'user', body: 'user driven turn' }));
    expect(h.sends).toHaveLength(0);
    const snapshot = await h.runtime.listQueuedNotes('parent');
    expect(snapshot.notes).toHaveLength(1);
    expect(snapshot.notes[0]?.excerpt).toContain('user driven turn');
    expect(snapshot.wakePausedReason).toBeNull();

    await h.runtime.onChildSettled(settledInput({ body: 'agent finished its part' }));
    expect(h.sends).toHaveLength(1);
    expect(h.sends[0]?.wakeIfIdle).toBe(true);

    const waiting = harness({ pendingDialog: { 'child-a': 'dialog-1' } });
    waiting.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-a', childDirectory: '/dirs/child-a',
      ownership: 'collaborative', wakeWhenDone: true,
    });
    waiting.runtime.onChildNeedsInputChanged('child-a');
    await waiting.advance(5_000);
    expect(waiting.sends).toHaveLength(0);
    await waiting.advance(6_000);
    expect(waiting.sends).toHaveLength(1);
    const deliveredDetails = waiting.sends[0]?.details;
    expect(isRecord(deliveredDetails) ? deliveredDetails.kind : undefined).toBe('needs_user');
  });

  test('moves corrupt dispatch file to .corrupt backup and refuses writes after unreadable load failure', async () => {
    fs.writeFileSync(file(), '{"version":1 "entries": broken');
    const h = harness();
    expect(fs.readdirSync(root).some((name) => name.startsWith('subsession-dispatch.json.corrupt-'))).toBe(true);
    h.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-a', childDirectory: '/dirs/child-a',
      ownership: 'collaborative', wakeWhenDone: true,
    });
    await h.runtime.onChildSettled(settledInput());
    expect(h.sends).toHaveLength(1);

    fs.rmSync(file());
    fs.mkdirSync(file());
    const broken = harness();
    broken.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-z', childDirectory: '/dirs/child-z',
      ownership: 'collaborative', wakeWhenDone: true,
    });
    await expect(broken.runtime.onChildSettled(settledInput({ childSessionId: 'child-z', childDirectory: '/dirs/child-z' }))).rejects.toThrow();
  });

  test('bounds report body to 16,000 chars preserving head and tail with session_read hint, and evicts completed collaborative entries before active managed entries over 200', async () => {
    const h = harness();
    h.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-a', childDirectory: '/dirs/child-a',
      ownership: 'collaborative', wakeWhenDone: true,
    });
    const body = `HEADMARK\n${'x'.repeat(REPORT_CHAR_LIMIT * 2)}\nTAILMARK`;
    await h.runtime.onChildSettled(settledInput({ body }));
    const sent = h.sends[0]?.content ?? '';
    expect(sent.length).toBeLessThanOrEqual(REPORT_CHAR_LIMIT);
    expect(sent).toContain('HEADMARK');
    expect(sent).toContain('TAILMARK');
    expect(sent).toContain('session_read');

    for (let index = 0; index < 199; index += 1) {
      const child = `bulk-${index}`;
      h.runtime.registerChild({
        parentSessionId: 'parent', parentDirectory: '/dirs/parent',
        childSessionId: child, childDirectory: `/dirs/${child}`,
        ownership: 'collaborative', wakeWhenDone: true,
      });
      await h.runtime.onChildSettled(settledInput({
        childSessionId: child,
        childDirectory: `/dirs/${child}`,
        body: 'ok',
      }));
    }
    h.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'managed-live', childDirectory: '/dirs/managed-live',
      ownership: 'managed', wakeWhenDone: true,
    });
    h.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'extra-child', childDirectory: '/dirs/extra-child',
      ownership: 'collaborative', wakeWhenDone: true,
    });
    await h.runtime.flushWrites();
    const document = h.readDocument();
    expect(document.entries).toHaveLength(200);
    expect(document.entries.some((entry) => entry.childSessionId === 'managed-live')).toBe(true);
    expect(document.entries.some((entry) => entry.childSessionId === 'extra-child')).toBe(true);
    expect(document.entries.some((entry) => entry.childSessionId === 'bulk-0')).toBe(false);
  });

  test('reports pending or queued deliveries for a parent until delivered', async () => {
    const h = harness();
    h.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-a', childDirectory: '/dirs/child-a',
      ownership: 'collaborative', wakeWhenDone: true,
    });
    expect(h.runtime.hasPendingDeliveryForParent('parent')).toBe(false);
    expect(h.runtime.hasPendingDeliveryForParent('other')).toBe(false);

    h.setFailSends(true);
    await h.runtime.onChildSettled(settledInput());
    expect(h.runtime.hasPendingDeliveryForParent('parent')).toBe(true);
    expect(h.runtime.hasPendingDeliveryForParent('other')).toBe(false);

    h.setFailSends(false);
    await h.advance(4_000);
    expect(h.sends).toHaveLength(1);
    expect(h.runtime.hasPendingDeliveryForParent('parent')).toBe(false);
  });

  test('batches routine managed Lead reports while siblings run and flushes on window or urgent events', async () => {
    let immediate = false;
    const h = harness({
      streamingChildren: ['child-b'],
      isLeadSession: (id) => id === 'parent',
      isLeadImmediateWake: () => immediate,
      leadBatchWindowMs: 10_000,
      leadIdleSettleMs: 1_000,
    });
    h.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-a', childDirectory: '/dirs/child-a',
      ownership: 'managed', wakeWhenDone: true,
    });
    h.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-b', childDirectory: '/dirs/child-b',
      ownership: 'managed', wakeWhenDone: true,
    });

    await h.runtime.onChildSettled(settledInput({ childSessionId: 'child-a', ownership: 'managed', body: 'part A', leafId: 'a1' }));
    expect(h.sends).toHaveLength(0);
    expect(h.runtime.hasPendingDeliveryForParent('parent')).toBe(true);
    expect((await h.runtime.listQueuedNotes('parent')).notes.map((n) => n.childSessionId)).toEqual(['child-a']);

    await h.advance(2_000);
    expect(h.sends).toHaveLength(0);

    const childB = h.entries.get('child-b');
    if (childB) childB.session.isStreaming = false;
    await h.runtime.onChildSettled(settledInput({ childSessionId: 'child-b', ownership: 'managed', body: 'part B', leafId: 'b1' }));
    expect(h.sends).toHaveLength(0);

    await h.advance(1_000);
    expect(h.sends).toHaveLength(1);
    expect(h.sends[0]?.content).toContain('<subsession-report-batch count="2">');
    expect(h.sends[0]?.content).toContain('part A');
    expect(h.sends[0]?.content).toContain('part B');
    expect(h.runtime.hasPendingDeliveryForParent('parent')).toBe(false);

    await h.runtime.onChildSettled(settledInput({ childSessionId: 'child-a', ownership: 'managed', body: 'queued before fail', leafId: 'a2' }));
    expect(h.sends).toHaveLength(1);
    await h.runtime.onChildSettled(settledInput({ childSessionId: 'child-b', ownership: 'managed', ending: 'failed', body: 'boom', leafId: 'b2' }));
    expect(h.sends).toHaveLength(3);
    expect(h.sends[1]?.content).toContain('queued before fail');
    expect(h.sends[2]?.content).toContain('boom');

    await h.runtime.onChildSettled(settledInput({ childSessionId: 'child-a', ownership: 'managed', body: 'queued before watchdog', leafId: 'a3' }));
    expect(h.sends).toHaveLength(3);
    await h.runtime.enqueueWatchdogNotice('child-b', { kind: 'stalled', body: 'stuck 15m' });
    expect(h.sends).toHaveLength(5);
    expect(h.sends[3]?.content).toContain('queued before watchdog');
    expect(h.sends[4]?.content).toContain('stuck 15m');

    immediate = true;
    await h.runtime.onChildSettled(settledInput({ childSessionId: 'child-a', ownership: 'managed', body: 'immediate report', leafId: 'a4' }));
    expect(h.sends).toHaveLength(6);
    expect(h.sends[5]?.content).toContain('immediate report');
  });

  test('restores persisted batched Lead reports on restart', async () => {
    const first = harness({
      streamingChildren: ['child-b'],
      isLeadSession: (id) => id === 'parent',
      leadBatchWindowMs: 5_000,
      leadIdleSettleMs: 1_000,
    });
    first.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-a', childDirectory: '/dirs/child-a',
      ownership: 'managed', wakeWhenDone: true,
    });
    await first.runtime.onChildSettled(settledInput({ childSessionId: 'child-a', ownership: 'managed', body: 'saved across restart', leafId: 'a1' }));
    await first.runtime.flushWrites();
    first.runtime.stop();

    const second = harness({
      isLeadSession: (id) => id === 'parent',
      leadBatchWindowMs: 5_000,
      leadIdleSettleMs: 1_000,
    });
    second.runtime.start();
    expect(second.runtime.hasPendingDeliveryForParent('parent')).toBe(true);
    await second.advance(1_000);
    expect(second.sends).toHaveLength(1);
    expect(second.sends[0]?.content).toContain('saved across restart');
    second.runtime.stop();
  });

  test('reschedules parent batched Lead reports when another managed child is disposed', async () => {
    const h = harness({
      streamingChildren: ['child-b'],
      isLeadSession: (id) => id === 'parent',
      leadBatchWindowMs: 10_000,
      leadIdleSettleMs: 1_000,
    });
    h.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-a', childDirectory: '/dirs/child-a',
      ownership: 'managed', wakeWhenDone: true,
    });
    h.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-b', childDirectory: '/dirs/child-b',
      ownership: 'managed', wakeWhenDone: true,
    });

    await h.runtime.onChildSettled(settledInput({ childSessionId: 'child-a', ownership: 'managed', body: 'part A', leafId: 'a1' }));
    await h.advance(1_000);
    expect(h.sends).toHaveLength(0);
    const childB = h.entries.get('child-b');
    if (!childB) throw new Error('expected child-b entry');
    childB.disposed = true;
    await h.runtime.onChildDisposed('child-b');

    await h.advance(1_000);
    expect(h.sends.some((entry) => entry.content.includes('part A'))).toBe(true);
    h.runtime.stop();
  });

  test('reschedules parent batched Lead reports on onSessionDeleted and when a held child is disposed', async () => {
    const deletedHarness = harness({
      streamingChildren: ['child-b'],
      isLeadSession: (id) => id === 'parent',
      leadBatchWindowMs: 10_000,
      leadIdleSettleMs: 1_000,
    });
    deletedHarness.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-a', childDirectory: '/dirs/child-a',
      ownership: 'managed', wakeWhenDone: true,
    });
    deletedHarness.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-b', childDirectory: '/dirs/child-b',
      ownership: 'managed', wakeWhenDone: true,
    });
    await deletedHarness.runtime.onChildSettled(settledInput({ childSessionId: 'child-a', ownership: 'managed', body: 'after delete', leafId: 'a1' }));
    await deletedHarness.advance(1_000);
    expect(deletedHarness.sends).toHaveLength(0);
    await deletedHarness.runtime.onSessionDeleted('child-b');
    await deletedHarness.advance(1_000);
    expect(deletedHarness.sends.some((entry) => entry.content.includes('after delete'))).toBe(true);
    deletedHarness.runtime.stop();

    const heldHarness = harness({
      isLeadSession: (id) => id === 'parent',
      leadBatchWindowMs: 10_000,
      leadIdleSettleMs: 1_000,
    });
    heldHarness.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-a', childDirectory: '/dirs/child-a',
      ownership: 'managed', wakeWhenDone: true,
    });
    heldHarness.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-b', childDirectory: '/dirs/child-b',
      ownership: 'managed', wakeWhenDone: true,
    });
    heldHarness.setOwnWork({ running: ['bg-cmd'], waitsOnAnswer: false });
    await heldHarness.runtime.onChildSettled(settledInput({ childSessionId: 'child-b', ownership: 'managed', body: 'child-b held', leafId: 'b1' }));
    heldHarness.setOwnWork(null);
    await heldHarness.runtime.onChildSettled(settledInput({ childSessionId: 'child-a', ownership: 'managed', body: 'after held dispose', leafId: 'a1' }));
    await heldHarness.advance(1_000);
    expect(heldHarness.sends).toHaveLength(0);
    await heldHarness.runtime.onChildDisposed('child-b');
    await heldHarness.advance(1_000);
    expect(heldHarness.sends.some((entry) => entry.content.includes('after held dispose'))).toBe(true);
    heldHarness.runtime.stop();
  });
});
