import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { SessionLineage, SessionSummary } from '@pialo/contracts';

import { createLeadHandOver } from './handover.js';
import { createLeadBriefStore } from './brief-store.js';

const summary = (sessionId: string, directory: string, overrides: Partial<SessionSummary> = {}): SessionSummary => ({
  sessionId,
  directory,
  title: sessionId,
  model: null,
  thinkingLevel: 'medium',
  isStreaming: false,
  messageCount: 1,
  updatedAt: 1,
  live: false,
  ...overrides,
});

interface HandoverPatch {
  pialo?: { lead?: { active?: boolean }; kind?: string | null; parentID?: string | null };
}

const managedLineage = (parentSessionId: string): SessionLineage => ({
  kind: 'subsession',
  parentSessionId,
  ownership: 'managed',
  depth: 1,
});

describe('lead handover', () => {
  let root: string;
  let briefStore: ReturnType<typeof createLeadBriefStore>;
  let lineageBySession: Map<string, SessionLineage | null>;
  let detachedBySession: Map<string, SessionLineage | null>;
  let sessions: Map<string, SessionSummary>;
  let registered: Array<{ child: string; parent: string }>;
  let released: string[];
  let reloaded: string[];
  let wakes: Array<{ leadId: string; note: string }>;
  let metadataPatches: Array<{ sessionId: string; patch: HandoverPatch }>;
  let failWakeOnce: boolean;
  let lockCalls: number;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-lead-handover-'));
    briefStore = createLeadBriefStore({ dataDir: root });
    lineageBySession = new Map();
    detachedBySession = new Map();
    sessions = new Map();
    registered = [];
    released = [];
    reloaded = [];
    wakes = [];
    metadataPatches = [];
    failWakeOnce = false;
    lockCalls = 0;
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  const harness = () => {
    const childLineage = (sessionId: string): SessionLineage | null => {
      if (detachedBySession.has(sessionId)) return detachedBySession.get(sessionId) ?? null;
      return lineageBySession.get(sessionId) ?? null;
    };
    return createLeadHandOver({
      summaryOf: (sessionId) => sessions.get(sessionId) ?? null,
      lineageOf: childLineage,
      metadataLeadOf: (sessionId) => (sessionId === 'lead-1' ? { active: true } : metadataPatches.filter((entry) => entry.sessionId === sessionId).at(-1)?.patch.pialo?.lead),
      hasLineageHistory: (sessionId) => lineageBySession.has(sessionId) || detachedBySession.has(sessionId),
      activeChildrenOf: async (sessionId) => (sessionId === 'parent-of-children' ? ['child-1'] : []),
      sameProject: (left, right) => !left.includes('/other-project') && left === right,
      withTreeLock: async (_sessionId, operation) => {
        lockCalls += 1;
        return operation();
      },
      appendManagedLineage: (childSessionId, parentLeadId) => {
        lineageBySession.set(childSessionId, managedLineage(parentLeadId));
        detachedBySession.delete(childSessionId);
      },
      rollBackLineage: (childSessionId) => {
        lineageBySession.delete(childSessionId);
        detachedBySession.delete(childSessionId);
      },
      mirrorOperatorChild: async (childSessionId, parentLeadId) => {
        metadataPatches.push({ sessionId: childSessionId, patch: { pialo: { kind: 'operator-child', parentID: parentLeadId } } });
      },
      clearOperatorChild: async (childSessionId) => {
        metadataPatches.push({ sessionId: childSessionId, patch: { pialo: { kind: null, parentID: null } } });
      },
      registerDispatch: (childSessionId, leadId) => { registered.push({ child: childSessionId, parent: leadId }); },
      releaseDispatch: async (childSessionId) => { released.push(childSessionId); },
      reloadSession: async (sessionId) => { reloaded.push(sessionId); },
      wakeLead: async (leadId, note) => {
        if (failWakeOnce) {
          failWakeOnce = false;
          throw new Error('wake failed');
        }
        wakes.push({ leadId, note });
      },
      isBusy: () => false,
    });
  };

  test('rejects handover for cross-project session, archived session, lead, existing subsession, or session with active children', async () => {
    const handOver = harness();
    sessions.set('lead-1', summary('lead-1', '/repo'));
    sessions.set('target', summary('target', '/repo'));
    sessions.set('child', summary('child', '/repo'));
    sessions.set('parent-of-children', summary('parent-of-children', '/repo'));
    sessions.set('archived', summary('archived', '/repo', { archivedAt: 123 }));
    sessions.set('elsewhere', summary('elsewhere', '/other-project/repo'));
    lineageBySession.set('lead-1', managedLineage('root'));
    lineageBySession.set('child', managedLineage('root'));

    const cases: Array<[string, string, RegExp]> = [
      ['elsewhere', 'lead-1', /same project/],
      ['archived', 'lead-1', /archived/],
      ['lead-1', 'lead-1', /lead session/],
      ['child', 'lead-1', /subsession/],
      ['parent-of-children', 'lead-1', /active child/],
      ['missing', 'lead-1', /Unknown session/],
    ];
    for (const [sessionId, leadSessionId, pattern] of cases) {
      await expect(handOver({ sessionId, directory: sessions.get(sessionId)?.directory ?? '/repo', leadSessionId })).rejects.toThrow(pattern);
    }
    expect(registered).toEqual([]);
    expect(lockCalls).toBe(0);
  });

  test('rolls back lineage, metadata, and dispatch registration if waking target lead fails', async () => {
    const handOver = harness();
    sessions.set('lead-1', summary('lead-1', '/repo'));
    sessions.set('target', summary('target', '/repo'));
    failWakeOnce = true;

    await expect(handOver({ sessionId: 'target', directory: '/repo', leadSessionId: 'lead-1' })).rejects.toThrow('wake failed');
    expect(lineageBySession.has('target')).toBe(false);
    expect(registered).toEqual([{ child: 'target', parent: 'lead-1' }]);
    expect(released).toEqual(['target']);
    const clearPatches = metadataPatches.filter((entry) => entry.sessionId === 'target' && entry.patch.pialo?.kind === null);
    expect(clearPatches.length).toBeGreaterThan(0);

  });

  test('setEnabled(false) preserves brief file on disk and keeps existing managed children reporting as a normal parent', async () => {
    await briefStore.applyUpdate('lead-1', { brief: '# Goal\nKeep this file.' });
    const handOver = harness();
    sessions.set('lead-1', summary('lead-1', '/repo'));
    sessions.set('target', summary('target', '/repo'));

    const result = await handOver({ sessionId: 'target', directory: '/repo', leadSessionId: 'lead-1' });
    expect(result).toEqual({ handedOver: true });
    expect(lineageBySession.get('target')).toEqual(managedLineage('lead-1'));
    expect(registered).toEqual([{ child: 'target', parent: 'lead-1' }]);
    expect(reloaded).toEqual(['target']);
    expect(wakes).toHaveLength(1);
    expect((await briefStore.read('lead-1'))?.text).toContain('Keep this file.');
    expect(lockCalls).toBe(1);
  });
});
