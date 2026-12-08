import { describe, expect, test } from 'vitest';

import type { SessionSummary } from '@pialo/contracts';

import { PiHostError } from './errors.js';
import { createSessionManagementOps, type SessionManagementOpsDependencies } from './session-management-ops.js';
import type { SubsessionFamilyTarget } from './subsessions-family-tools.js';

const DIRECTORY = '/tmp/proj';

const summaryOf = (sessionId: string, parentId?: string): SessionSummary => {
  const summary: SessionSummary = {
    sessionId,
    directory: DIRECTORY,
    title: sessionId,
    model: null,
    thinkingLevel: 'medium',
    isStreaming: false,
    messageCount: 1,
    updatedAt: 1,
    live: true,
  };
  if (parentId !== undefined) summary.lineage = { kind: 'subsession', parentSessionId: parentId, name: sessionId };
  return summary;
};

const targetOf = (
  sessionId: string,
  status: 'working' | 'idle' | 'needs the user' = 'working',
): SubsessionFamilyTarget => ({
  sessionId,
  directory: DIRECTORY,
  title: sessionId,
  name: sessionId,
  status,
  inFamily: true,
});

interface Harness {
  ops: ReturnType<typeof createSessionManagementOps>;
  steered: Array<{ sessionId: string; text: string }>;
  sent: Array<{ sessionId: string; text: string }>;
  aborted: string[];
  cancelledWaits: string[];
  stoppedSubagents: string[];
  disposedBackground: string[];
  archivedIds: string[];
  released: string[][];
  archiveFailedIds: string[];
  notes: Array<{ sessionId: string; content: string; customType?: string; persistWhenIdle?: boolean }>;
  runningBackground: Map<string, number>;
  streaming: Set<string>;
  linkOverrides?: Map<string, string> | undefined;
}

const harness = (): Harness => {
  const summaries = [
    summaryOf('root-1'),
    summaryOf('managed-child', 'root-1'),
    summaryOf('managed-grand', 'managed-child'),
    summaryOf('collab-under-grand', 'managed-grand'),
    summaryOf('collab-child', 'root-1'),
    summaryOf('sibling-root'),
  ];
  const ownership = new Map<string, 'managed' | 'collaborative'>([
    ['managed-child', 'managed'],
    ['managed-grand', 'managed'],
    ['collab-under-grand', 'collaborative'],
    ['collab-child', 'collaborative'],
  ]);
  const parents = new Map<string, string>([
    ['managed-child', 'root-1'],
    ['managed-grand', 'managed-child'],
    ['collab-under-grand', 'managed-grand'],
    ['collab-child', 'root-1'],
  ]);
  const state: Harness = {
    // SAFETY: the real ops object replaces this placeholder once the harness is built.
    ops: undefined as never,
    steered: [],
    sent: [],
    aborted: [],
    cancelledWaits: [],
    stoppedSubagents: [],
    disposedBackground: [],
    archivedIds: [],
    released: [],
    archiveFailedIds: [],
    notes: [],
    runningBackground: new Map(),
    streaming: new Set<string>(),
  };
  const dependencies: SessionManagementOpsDependencies = {
    listSessions: async () => summaries,
    getSessionEntry: (sessionId) => {
      // Sessions absent from the list are cold on disk; listed sessions are
      // attached, whether they are streaming or sitting idle.
      if (!summaries.some((summary) => summary.sessionId === sessionId)) return undefined;
      // SAFETY: the ops only read isStreaming, webUi and sessionManager lineage from this stub.
      return {
        session: { isStreaming: state.streaming.has(sessionId), sessionManager: { getEntries: () => [] } },
        directory: DIRECTORY,
        disposed: false,
        lastSettlement: null,
        webUi: { pending: () => null },
        toolResponses: { hasPending: () => false },
      } as never;
    },
    isDeletionFrozen: () => false,
    isSessionRemoved: () => false,
    ensureAttached: async () => undefined,
    readMessages: async () => ({ messages: [], hasMore: false, oldestEntryId: null }),
    sendToSession: async (sessionId, text) => {
      state.sent.push({ sessionId, text });
    },
    steerSession: async (sessionId, text) => {
      state.steered.push({ sessionId, text });
    },
    parentOf: async (sessionId) => state.linkOverrides?.get(sessionId) ?? parents.get(sessionId),
    ownershipOf: (sessionId) => ownership.get(sessionId),
    abortSession: async (sessionId) => {
      state.aborted.push(sessionId);
    },
    stopSubagents: async (sessionId) => {
      state.stoppedSubagents.push(sessionId);
    },
    backgroundSnapshot: (sessionId) => (
      Array.from({ length: state.runningBackground.get(sessionId) ?? 0 }, (_, index) => (
        // SAFETY: ops read only status/command/startedAt/id from this wire stub.
        { status: 'running', command: `bun run dev ${index}`, startedAt: 0, id: `bg-${index}` } as never
      ))
    ),
    disposeBackground: async (sessionId) => {
      state.disposedBackground.push(sessionId);
      return { settled: true, timedOut: false, failed: 0 };
    },
    cancelSessionWaits: async (sessionId) => {
      state.cancelledWaits.push(sessionId);
    },
    archiveSessions: async (ids) => {
      state.archivedIds.push(...ids);
      return { failedIds: state.archiveFailedIds.filter((id) => ids.includes(id)) };
    },
    releaseTrackedSessions: async (ids) => {
      state.released.push([...ids]);
    },
    writeSessionNote: async (sessionId, content, options) => {
      const note: Harness['notes'][number] = { sessionId, content };
      if (options?.customType !== undefined) note.customType = options.customType;
      if (options?.persistWhenIdle === true) note.persistWhenIdle = true;
      state.notes.push(note);
    },
    buildFamilySnapshot: async () => null,
    isAutomatedTurn: () => false,
    parentSentTurns: new Map(),
  };
  state.ops = createSessionManagementOps(dependencies);
  return state;
};

describe('session management interventions', () => {
  test('allows ancestor to steer running managed descendant, rejecting siblings, collaborative, child-to-parent, and cross-family', async () => {
    const h = harness();
    h.streaming.add('managed-child');
    await h.ops.sendMessage('root-1', targetOf('managed-child'), 'focus on the failing test', undefined, undefined, undefined, { delivery: 'steer' });
    expect(h.steered).toEqual([{ sessionId: 'managed-child', text: 'focus on the failing test' }]);
    expect(h.sent).toEqual([]);

    await expect(h.ops.sendMessage('managed-grand', targetOf('managed-child'), 'x', undefined, undefined, undefined, { delivery: 'steer' }))
      .rejects.toBeInstanceOf(PiHostError);
    await expect(h.ops.sendMessage('root-1', targetOf('collab-child'), 'x', undefined, undefined, undefined, { delivery: 'steer' }))
      .rejects.toBeInstanceOf(PiHostError);
    await expect(h.ops.sendMessage('sibling-root', targetOf('managed-child'), 'x', undefined, undefined, undefined, { delivery: 'steer' }))
      .rejects.toBeInstanceOf(PiHostError);
    await expect(h.ops.sendMessage('managed-child', targetOf('root-1', 'idle'), 'x', undefined, undefined, undefined, { delivery: 'steer' }))
      .rejects.toBeInstanceOf(PiHostError);
    expect(h.steered).toHaveLength(1);

    await h.ops.sendMessage('root-1', targetOf('managed-child'), 'queued note', undefined, undefined, undefined, {});
    expect(h.sent).toEqual([{ sessionId: 'managed-child', text: 'queued note' }]);
    expect(h.steered).toHaveLength(1);
  });

  test('session_stop cascades to nested managed descendants, cancels waits, keeps background unless stopBackground, rejects non-managed targets', async () => {
    const h = harness();
    h.runningBackground.set('managed-child', 1);
    const report = await h.ops.stopSession('root-1', targetOf('managed-child'), { reason: 'stuck in a loop' });
    expect(h.aborted).toEqual(['managed-grand', 'managed-child']);
    expect(h.cancelledWaits).toEqual(['managed-grand', 'managed-child']);
    expect(h.stoppedSubagents).toEqual(['managed-grand', 'managed-child']);
    expect(h.disposedBackground).toEqual([]);
    expect(h.notes.map((note) => note.sessionId)).toEqual(['managed-grand', 'managed-child']);
    expect(h.notes.every((note) => note.content.includes('not instructions'))).toBe(true);
    expect(h.notes.some((note) => note.content.includes('stuck in a loop'))).toBe(true);
    expect(report).toContain('managed-child');
    expect(report).toContain('1 descendant');

    const stopAll = harness();
    stopAll.runningBackground.set('managed-grand', 2);
    await stopAll.ops.stopSession('root-1', targetOf('managed-child'), { stopBackground: true });
    expect(stopAll.disposedBackground).toEqual(['managed-grand', 'managed-child']);

    await expect(harness().ops.stopSession('root-1', targetOf('collab-child'))).rejects.toBeInstanceOf(PiHostError);
    await expect(harness().ops.stopSession('sibling-root', targetOf('managed-child'))).rejects.toBeInstanceOf(PiHostError);
    await expect(harness().ops.stopSession('managed-child', targetOf('root-1', 'idle'))).rejects.toBeInstanceOf(PiHostError);
  });

  test('stop notes persist while idle, carry a dedicated type, and the cascade survives lineage cycles', async () => {
    const h = harness();
    const report = await h.ops.stopSession('root-1', targetOf('managed-child'), { reason: 'stuck' });
    expect(h.notes.every((note) => note.customType === 'session-stopped' && note.persistWhenIdle === true)).toBe(true);
    expect(report).toContain('1 descendant');

    const cyclic = harness();
    cyclic.linkOverrides = new Map([['managed-grand', 'managed-child']]);
    const cycleReport = await cyclic.ops.stopSession('root-1', targetOf('managed-child'));
    expect(cyclic.aborted).toEqual(['managed-grand', 'managed-child']);
    expect(cycleReport).toContain('1 descendant');
  });

  test('archive releases only successfully archived sessions and reports failures', async () => {
    const h = harness();
    h.archiveFailedIds = ['managed-grand'];
    await expect(h.ops.archiveSession('root-1', targetOf('managed-child', 'idle'))).rejects.toBeInstanceOf(PiHostError);
    expect(h.released).toEqual([]);

    const ok = harness();
    await ok.ops.archiveSession('root-1', targetOf('managed-child', 'idle'));
    expect(ok.released).toEqual([['managed-grand', 'managed-child']]);
  });

  test('session_archive archives idle managed descendants and rejects busy or non-managed targets', async () => {
    const h = harness();
    const report = await h.ops.archiveSession('root-1', targetOf('managed-child', 'idle'));
    expect(h.archivedIds).toEqual(['managed-grand', 'managed-child']);
    expect(report).toContain('Archived');
    expect(h.archivedIds).not.toContain('collab-under-grand');
    expect(h.archivedIds).not.toContain('collab-child');

    const busyTurn = harness();
    busyTurn.streaming.add('managed-grand');
    await expect(busyTurn.ops.archiveSession('root-1', targetOf('managed-child', 'idle'))).rejects.toBeInstanceOf(PiHostError);
    expect(busyTurn.archivedIds).toEqual([]);

    const busyBackground = harness();
    busyBackground.runningBackground.set('managed-grand', 1);
    await expect(busyBackground.ops.archiveSession('root-1', targetOf('managed-child', 'idle'))).rejects.toBeInstanceOf(PiHostError);

    const busyCollaborative = harness();
    busyCollaborative.streaming.add('collab-under-grand');
    await expect(busyCollaborative.ops.archiveSession('root-1', targetOf('managed-child', 'idle'))).rejects.toBeInstanceOf(PiHostError);

    await expect(harness().ops.archiveSession('root-1', targetOf('collab-child', 'idle'))).rejects.toBeInstanceOf(PiHostError);
    await expect(harness().ops.archiveSession('sibling-root', targetOf('managed-child', 'idle'))).rejects.toBeInstanceOf(PiHostError);
  });
});
