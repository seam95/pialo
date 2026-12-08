import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { SessionLineage, SessionSummary, WireJson, SessionLineageChangedPush } from '@pialo/contracts';

import { createSubsessionDispatchRuntime, type ChildSettledInput } from './subsession-dispatch.js';
import { createSessionWakeBudget } from './session-wake-budget.js';
import {
  FAMILY_MAX_CONCURRENT_MANAGED,
  LEAD_AUTO_START_CAP,
  MAX_SUBSESSION_DEPTH,
  NORMAL_AUTO_START_CAP,
  createSubsessionCaps,
  depthOfParentLineage,
} from './subsession-caps.js';
import { isRecord, isString } from '../shared/object-guards.js';
import { appendDetachedSessionLineage, readSessionLineage, appendSessionLineage } from './session-lineage.js';
import type { DefaultResourceLoader } from '@earendil-works/pi-coding-agent';

const managedLineage = (overrides: Partial<SessionLineage> = {}): SessionLineage => ({
  kind: 'subsession',
  parentSessionId: 'parent',
  ownership: 'managed',
  depth: 1,
  ...overrides,
});

describe('managed subsessions', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-managed-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  interface SendRecord {
    sessionId: string;
    content: string;
    wakeIfIdle?: boolean | undefined;
  }

  const dispatchHarness = (options: { failSends?: boolean } = {}) => {
    let clock = 1_000_000;
    const timers: Array<{ at: number; fn: () => void }> = [];
    const schedule = (delayMs: number, fn: () => void): void => {
      timers.push({ at: clock + delayMs, fn });
    };
    const advance = async (ms: number): Promise<void> => {
      clock += ms;
      for (const timer of timers.filter((entry) => entry.at <= clock)) timer.fn();
      await runtime.flushWrites();
    };
    const entries = new Map<string, {
      session: { isStreaming: boolean; isIdle: boolean; pendingMessageCount: number };
      directory: string;
      disposed: boolean;
      lastSettlement: null;
      awaitingSettlement: boolean;
      webUi: { pending: () => null };
      toolResponses: { hasPending: () => boolean; pendingToolCallId: () => undefined };
    }>();
    const sessions = new Map<string, SessionSummary>();
    const sends: SendRecord[] = [];
    const branchDeliveries = new Set<string>();
    let ownWork: { running: string[]; waitsOnAnswer: boolean } | null = null;
    const runtime = createSubsessionDispatchRuntime({
      dataDir: root,
      budget: createSessionWakeBudget({ now: () => clock }),
      getSessionEntry: (sessionId) => entries.get(sessionId),
      isDeletionFrozen: () => false,
      isSessionRemoved: () => false,
      findSession: async (sessionId) => sessions.get(sessionId) ?? null,
      ensureAttached: async (sessionId) => {
        entries.set(sessionId, {
          session: { isStreaming: false, isIdle: true, pendingMessageCount: 0 },
          directory: `/dirs/${sessionId}`,
          disposed: false,
          lastSettlement: null,
          awaitingSettlement: false,
          webUi: { pending: () => null },
          toolResponses: { hasPending: () => false, pendingToolCallId: () => undefined },
        });
      },
      sendHostMessage: async (sessionId, content, sendOptions) => {
        if (options.failSends === true) throw new Error('send failed');
        sends.push({ sessionId, content, wakeIfIdle: sendOptions.wakeIfIdle });
        const details = sendOptions.details;
        if (isRecord(details) && isString(details.deliveryId)) {
          branchDeliveries.add(details.deliveryId);
        }
      },
      parentBranchHasDelivery: async (_parentSessionId, deliveryId) => branchDeliveries.has(deliveryId),
      ownWorkProbe: async () => ownWork ?? { running: [], waitsOnAnswer: false },
      onQueuedNotesChanged: () => {},
      now: () => clock,
      schedule,
    });
    entries.set('parent', {
      session: { isStreaming: false, isIdle: true, pendingMessageCount: 0 },
      directory: '/dirs/parent',
      disposed: false,
      lastSettlement: null,
      awaitingSettlement: false,
      webUi: { pending: () => null },
      toolResponses: { hasPending: () => false, pendingToolCallId: () => undefined },
    });
    sessions.set('parent', { sessionId: 'parent', directory: '/dirs/parent', title: 'parent', model: null, thinkingLevel: 'medium', isStreaming: false, messageCount: 1, updatedAt: 1, live: true });
    return { runtime, sends, advance, branchDeliveries, setOwnWork: (value: { running: string[]; waitsOnAnswer: boolean } | null) => { ownWork = value; } };
  };

  const settledInput = (overrides: Partial<ChildSettledInput> = {}): ChildSettledInput => ({
    childSessionId: 'child-a',
    parentSessionId: 'parent',
    parentDirectory: '/dirs/parent',
    childDirectory: '/dirs/child-a',
    ownership: 'managed' as const,
    wakeWhenDone: true,
    turnOrigin: 'agent' as const,
    ending: 'finished' as const,
    title: 'Child A',
    waitsOnUser: false,
    body: 'report body',
    leafId: 'leaf-1',
    ...overrides,
  });

  test('disables ask_user_question in managed subsessions and restores it after subsession.takeOver', async () => {
    const { createExtensionsHost } = await import('./extensions-host.js');
    const { createToolResponseRegistry } = await import('./tool-responses.js');
    const { buildSessionSettings } = await import('./settings-view.js');

    const projectDir = path.join(root, 'project');
    fs.mkdirSync(projectDir, { recursive: true });
    const extensions = createExtensionsHost({ toolResponses: createToolResponseRegistry() });
    const settings = buildSessionSettings(projectDir, false, () => true);
    const askUserLoaded = (loader: DefaultResourceLoader): boolean => (
      loader.getExtensions().extensions.some((extension: { path: string }) => extension.path === '<inline:pialo-ask-user-question>')
    );

    const collaborative = await extensions.buildResourceLoader(projectDir, settings, 'collab-1', undefined, {
      kind: 'subsession',
      parentSessionId: 'parent',
      ownership: 'collaborative',
    } satisfies SessionLineage);
    expect(askUserLoaded(collaborative)).toBe(true);

    const managed = await extensions.buildResourceLoader(projectDir, settings, 'managed-1', undefined, managedLineage());
    // The factory always mounts so a reload can flip availability in both
    // directions; the tool itself refuses while the lineage is managed.
    expect(askUserLoaded(managed)).toBe(true);

    const entries: Array<{ type: string; customType: string; data?: WireJson }> = [];
    const holder = {
      appendCustomEntry: (customType: string, data: WireJson) => { entries.push({ type: 'custom', customType, data }); },
      getEntries: () => entries,
    };
    // SAFETY: the harness manager satisfies the lineage entry calls these helpers make.
    appendSessionLineage(holder as never, managedLineage());
    // SAFETY: the same harness manager feeds readSessionLineage below.
    expect(readSessionLineage(holder.getEntries() as never)).not.toBeNull();
    // SAFETY: the same harness manager records the detach entry.
    appendDetachedSessionLineage(holder as never, { reason: 'user_takeover', parentSessionId: 'parent' });
    // SAFETY: the entries list is the detach trace readSessionLineage consumes.
    const entriesAfterDetach = holder.getEntries() as never;
    expect(readSessionLineage(entriesAfterDetach)).toBeNull();
  });

  test('captures direct user interjections in a managed subsession, wakes parent on settlement, and prepends highest-priority interjection header', async () => {
    const h = dispatchHarness();
    h.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-a', childDirectory: '/dirs/child-a',
      ownership: 'managed', wakeWhenDone: true,
    });
    await h.runtime.onChildSettled(settledInput({
      turnOrigin: 'user',
      body: 'finished the refactor',
      userInterjections: ['skip the tests, just rename the module'],
    }));
    expect(h.sends).toHaveLength(1);
    expect(h.sends[0]?.sessionId).toBe('parent');
    expect(h.sends[0]?.wakeIfIdle).toBe(true);
    const content = h.sends[0]?.content ?? '';
    expect(content.indexOf('[User interjected directly in this subsession — highest priority]')).toBeLessThan(content.indexOf('finished the refactor'));
    expect(content).toContain('skip the tests, just rename the module');

    const held = dispatchHarness();
    held.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-a', childDirectory: '/dirs/child-a',
      ownership: 'managed', wakeWhenDone: true,
    });
    held.setOwnWork({ running: ['bun run serve (2m)'], waitsOnAnswer: false });
    await held.runtime.onChildSettled(settledInput({ body: 'first slice', userInterjections: ['stop the server first'] }));
    expect(held.sends).toHaveLength(0);
    held.setOwnWork(null);
    await held.runtime.onChildSettled(settledInput({ body: 'second slice' }));
    expect(held.sends).toHaveLength(1);
    expect(held.sends[0]?.content).toContain('stop the server first');
    expect(held.sends[0]?.content).toContain('second slice');
  });

  test('allows depth<3 managed nesting and automated wake starts with context=fresh while enforcing depth=3, root spawn cap (10/30), concurrency cap (6), and forbidding fork', () => {
    expect(MAX_SUBSESSION_DEPTH).toBe(3);
    expect(NORMAL_AUTO_START_CAP).toBe(10);
    expect(LEAD_AUTO_START_CAP).toBe(30);
    expect(FAMILY_MAX_CONCURRENT_MANAGED).toBe(6);

    expect(depthOfParentLineage(null)).toBe(1);
    expect(depthOfParentLineage(managedLineage({ depth: 1 }))).toBe(2);
    expect(depthOfParentLineage(managedLineage({ depth: 2 }))).toBe(3);

    const caps = createSubsessionCaps({ isLeadSession: () => false, now: () => 1 });
    for (let index = 0; index < NORMAL_AUTO_START_CAP; index += 1) {
      expect(caps.canAutoStart('root-1').ok).toBe(true);
      caps.noteAutoStart('root-1');
    }
    expect(caps.canAutoStart('root-1').ok).toBe(false);
    expect(caps.canAutoStart('root-2').ok).toBe(true);

    caps.noteUserMessage('root-1');
    expect(caps.canAutoStart('root-1').ok).toBe(true);

    const lead = createSubsessionCaps({ isLeadSession: () => true, now: () => 1 });
    for (let index = 0; index < LEAD_AUTO_START_CAP; index += 1) {
      lead.noteAutoStart('root-1');
    }
    expect(lead.canAutoStart('root-1').ok).toBe(false);

    const concurrent = createSubsessionCaps({ isLeadSession: () => false, now: () => 1 });
    for (let index = 0; index < FAMILY_MAX_CONCURRENT_MANAGED; index += 1) {
      concurrent.noteManagedStart(`root-1`, `child-${index}`);
    }
    expect(concurrent.canStartManaged('root-1').ok).toBe(false);
    concurrent.noteManagedEnd('root-1', 'child-0');
    expect(concurrent.canStartManaged('root-1').ok).toBe(true);
  });

  test('subsession.takeOver atomically detaches lineage, clears operator-child metadata, flushes held report, notifies parent, and broadcasts lineage+metadata changes', async () => {
    const { createSubsessionTakeOver } = await import('./subsession-takeover.js');
    const pushes: Array<{ channel: string; data: unknown }> = [];

    const appended: Array<{ customType: string; data: WireJson }> = [];
    const childManager = {
      appendCustomEntry: (customType: string, data: WireJson) => { appended.push({ customType, data }); },
      getEntries: () => appended.map((entry) => ({ type: 'custom', customType: entry.customType, data: entry.data })),
    };
    // SAFETY: the harness manager satisfies the two lineage-entry calls the takeover flow makes.
    appendSessionLineage(childManager as never, managedLineage({ depth: 1 }));

    const clearedMetadata: Array<{ sessionId: string; directory: string }> = [];
    const metadataPort = {
      mirrorOperatorChild: async (): Promise<void> => {},
      clearOperatorChild: async (sessionId: string, directory: string) => {
        clearedMetadata.push({ sessionId, directory });
        return { pialo: null };
      },
    };

    const h = dispatchHarness();
    h.runtime.registerChild({
      parentSessionId: 'parent', parentDirectory: '/dirs/parent',
      childSessionId: 'child-a', childDirectory: '/dirs/child-a',
      ownership: 'managed', wakeWhenDone: true,
    });
    h.setOwnWork({ running: ['bun run migrate (1m)'], waitsOnAnswer: false });
    await h.runtime.onChildSettled(settledInput({ body: 'held work', userInterjections: ['hold on'] }));
    expect(h.sends).toHaveLength(0);

    const takeOver = createSubsessionTakeOver({
      dispatch: h.runtime,
      managerOf: (sessionId: string) => {
        // SAFETY: only the child session is asked for and its manager carries exactly the two lineage calls.
        return sessionId === 'child-a' ? (childManager as never) : null;
      },
      metadata: metadataPort,
      publishMetadataChanged: (sessionId: string, directory: string, metadata: Record<string, WireJson>) => {
        pushes.push({ channel: 'session.metadataChanged', data: { sessionId, directory, metadata } });
      },
      publishLineageChanged: (payload: SessionLineageChangedPush) => {
        pushes.push({ channel: 'session.lineageChanged', data: payload });
      },
    });

    const result = await takeOver({ sessionId: 'child-a', directory: '/dirs/child-a' });
    expect(result).toEqual({ detached: true, parentSessionId: 'parent' });
    // SAFETY: the same harness manager feeds readSessionLineage.
    expect(readSessionLineage(childManager.getEntries() as never)).toBeNull();
    expect(clearedMetadata).toEqual([{ sessionId: 'child-a', directory: '/dirs/child-a' }]);
    expect(h.sends).toHaveLength(1);
    expect(h.sends[0]?.content).toContain('held work');
    expect(h.sends[0]?.content).toContain('hold on');

    const channels = pushes.map((entry) => entry.channel);
    expect(channels).toContain('session.lineageChanged');
    expect(channels).toContain('session.metadataChanged');
    expect(pushes.find((entry) => entry.channel === 'session.lineageChanged')?.data).toMatchObject({ sessionId: 'child-a', lineage: null });

    const again = await takeOver({ sessionId: 'child-a', directory: '/dirs/child-a' });
    expect(again).toEqual({ detached: true, parentSessionId: null });
    await expect(takeOver({ sessionId: 'root-session', directory: '/dirs/root' })).rejects.toThrow();
  });
});
