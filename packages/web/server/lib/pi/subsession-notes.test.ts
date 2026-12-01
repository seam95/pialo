import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { SessionManager } from '@earendil-works/pi-coding-agent';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { SessionSummary } from '@pialo/contracts';

import { sanitizeNoteExcerpt, createSubsessionNotesStore, SUBSESSION_NOTES_MAX } from './subsession-notes.js';
import { createProjectTrustRuntime } from './project-trust.js';
import { startPromptCapture, turnOriginOf, withQueuedPrompt } from './prompt-display.js';
import { appendDetachedSessionLineage, appendSessionLineage, hasAnySessionLineageHistory, lineageOfManager, parseSessionLineageRecordLine } from './session-lineage.js';
import { createSubsessionsRuntime, type SubsessionsSessionEntry } from './subsessions-host.js';

let root = '';

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tr-notes-')));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const noteFile = (parentSessionId: string): string => path.join(root, 'subsession-notes', `${parentSessionId}.json`);

interface StoredNote {
  noteId: string;
  childSessionId: string;
  ending: string;
  turnOrigin: string;
  deliveredToContextAt?: number;
  wakeConsumed?: boolean;
}

const readNotes = (parentSessionId: string): StoredNote[] => {
  // SAFETY: the store writes this document shape; the test only reads the fields it asserts on.
  const parsed = JSON.parse(fs.readFileSync(noteFile(parentSessionId), 'utf8')) as { notes: StoredNote[] };
  return parsed.notes;
};

describe('subsession note excerpts', () => {
  test('sanitizes control chars, quotes/brackets, normalizes newlines to ⏎, and truncates at 400 chars', () => {
    expect(sanitizeNoteExcerpt('a\u0000 b\r\nc "q" <x>  ')).toEqual({
      excerpt: "a b ⏎ c 'q' ‹x›",
      totalChars: 15,
    });
    const truncated = sanitizeNoteExcerpt('x'.repeat(450));
    expect(truncated.excerpt).toHaveLength(400);
    expect(truncated.totalChars).toBe(450);
    const emoji = sanitizeNoteExcerpt('🙂'.repeat(500));
    expect(emoji.excerpt).toBe('🙂'.repeat(400));
    expect(emoji.totalChars).toBe(500);
  });
});

describe('subsession note store', () => {
  test('keeps the newest 32 notes and confirms delivery and wake in two stages', async () => {
    const store = createSubsessionNotesStore({ dataDir: root, now: () => 1 });
    for (let index = 0; index < SUBSESSION_NOTES_MAX + 1; index += 1) {
      await store.append({
        parentSessionId: 'parent-1',
        childSessionId: `child-${index}`,
        title: `Task ${index}`,
        ending: 'finished',
        turnOrigin: 'agent',
        text: `report ${index}`,
      });
    }
    const kept = await store.list('parent-1');
    expect(kept).toHaveLength(SUBSESSION_NOTES_MAX);
    expect(kept[0]?.childSessionId).toBe('child-1');
    const first = kept[0];
    if (!first) throw new Error('missing note');
    await store.markDelivered('parent-1', [first.noteId], 99);
    let stored = (await store.list('parent-1'))[0];
    expect(stored?.deliveredToContextAt).toBe(99);
    expect(stored?.wakeConsumed).toBeUndefined();
    await store.markWakeConsumed('parent-1', [first.noteId]);
    stored = (await store.list('parent-1'))[0];
    expect(stored?.wakeConsumed).toBe(true);
    await store.remove('parent-1');
    expect(fs.existsSync(noteFile('parent-1'))).toBe(false);
  });

  test('persists wakeWhenDone and removes child notes across all parents', async () => {
    const store = createSubsessionNotesStore({ dataDir: root });
    await store.append({
      parentSessionId: 'parent-1', childSessionId: 'child-x', title: 'X',
      ending: 'finished', turnOrigin: 'agent', text: 'x1', wakeWhenDone: false,
    });
    await store.append({
      parentSessionId: 'parent-2', childSessionId: 'child-x', title: 'X',
      ending: 'finished', turnOrigin: 'agent', text: 'x2', wakeWhenDone: true,
    });
    await store.append({
      parentSessionId: 'parent-2', childSessionId: 'child-y', title: 'Y',
      ending: 'finished', turnOrigin: 'agent', text: 'y',
    });

    expect((await store.list('parent-1'))[0]?.wakeWhenDone).toBe(false);
    await store.removeChildAcrossParents('child-x');

    expect(fs.existsSync(noteFile('parent-1'))).toBe(false);
    expect((await store.list('parent-2')).map((note) => note.childSessionId)).toEqual(['child-y']);
  });

  test('removes only one child notes from the parent queue', async () => {
    const store = createSubsessionNotesStore({ dataDir: root });
    await store.append({
      parentSessionId: 'parent-1', childSessionId: 'child-a', title: 'A',
      ending: 'finished', turnOrigin: 'user', text: 'a',
    });
    await store.append({
      parentSessionId: 'parent-1', childSessionId: 'child-b', title: 'B',
      ending: 'finished', turnOrigin: 'user', text: 'b',
    });

    await store.removeChild('parent-1', 'child-a');

    expect((await store.list('parent-1')).map((note) => note.childSessionId)).toEqual(['child-b']);
  });

  test('collapses a multi-line title and keeps it within the schema bound', async () => {
    const store = createSubsessionNotesStore({ dataDir: root, now: () => 1 });
    const note = await store.append({
      parentSessionId: 'parent-1',
      childSessionId: 'child-1',
      title: `Line one\nLine two ${'x'.repeat(300)}`,
      ending: 'finished',
      turnOrigin: 'agent',
      text: 'done',
    });
    expect(note.title.split('\n')).toHaveLength(1);
    expect(note.title.length).toBeLessThanOrEqual(200);
    expect((await store.list('parent-1'))[0]?.title).toBe(note.title);
  });
});

describe('per-message turn origin', () => {
  test('binds turnOrigin per queued message so concurrent user and agent prompts never overwrite each other', async () => {
    const delivered: AgentMessage[] = [];
    const agent = {
      prompt: async (input: AgentMessage | AgentMessage[]) => {
        const messages = Array.isArray(input) ? input : [input];
        delivered.push(...messages);
      },
      steer: async (message: AgentMessage) => { delivered.push(message); },
      followUp: async (message: AgentMessage) => { delivered.push(message); },
    };
    // SAFETY: prompt capture only reads the agent and session manager surfaces used below.
    const session = {
      agent,
      sessionManager: { appendMessage: () => undefined },
    } as never;
    const fromAgent: AgentMessage = { role: 'user', content: 'first task', timestamp: 1 };
    startPromptCapture(session, undefined, undefined, 'agent');
    await agent.prompt([fromAgent]);
    const fromUser: AgentMessage = { role: 'user', content: 'user follow-up', timestamp: 2 };
    withQueuedPrompt(session, undefined, undefined, () => agent.steer(fromUser), 'user');
    expect(turnOriginOf(fromAgent)).toBe('agent');
    expect(turnOriginOf(fromUser)).toBe('user');
    expect(turnOriginOf(delivered[0] ?? fromUser)).toBe('agent');
    expect(turnOriginOf(delivered[1] ?? fromUser)).toBe('user');
  });
});

describe('/btw isolation', () => {
  test('isolates /btw forks both at session.fork (detaches inherited lineage) and via async readSessionMetadata', async () => {
    const directory = path.join(root, 'project');
    fs.mkdirSync(directory, { recursive: true });
    const manager = SessionManager.create(directory);
    appendSessionLineage(manager, {
      kind: 'subsession',
      parentSessionId: 'parent-1',
      sharedCheckout: true,
    });
    expect(lineageOfManager(manager)).not.toBeNull();
    appendDetachedSessionLineage(manager, { reason: 'user_fork', parentSessionId: 'parent-1' });
    expect(lineageOfManager(manager)).toBeNull();
    expect(hasAnySessionLineageHistory(manager)).toBe(true);
    const detachedLine = JSON.stringify({
      type: 'custom',
      customType: 'pialo:session-lineage',
      data: { version: 1, kind: 'detached', reason: 'user_fork' },
    });
    expect(parseSessionLineageRecordLine(detachedLine)).toEqual({ kind: 'detached' });

    const btwSessions = new Set<string>(['child-btw']);
    const runtime = createSubsessionsRuntime({
      dataDir: root,
      trust: createProjectTrustRuntime({ dataDir: root }),
      operations: operationStub(),
      getSessionEntry: (sessionId) => sessionId === 'child-btw'
        ? entryFor(manager, { awaitingSettlement: false })
        : undefined,
      getParent: () => undefined,
      toolResponses: { forSession: () => mailboxStub() },
      isSubsession: () => true,
      isDeletionFrozen: () => false,
      isSessionRemoved: () => false,
      listSessions: async () => [],
      listLiveEntries: () => [],
      loadDefinitions: async () => { throw new Error('unused'); },
      createSubsession: async () => { throw new Error('unused'); },
      promoteSubagent: async () => { throw new Error('unused'); },
      sendSideSessionsEvent: async () => undefined,
      ensureAttached: async () => undefined,
      readMessages: async () => ({ messages: [] }),
      sendToSession: async () => undefined,
      readSessionMetadata: async (sessionId) => (btwSessions.has(sessionId) ? { pialo: { kind: 'btw' } } : {}),
    });
    await runtime.onSessionSettled('child-btw');
    expect(fs.existsSync(noteFile('parent-1'))).toBe(false);
  });
});

function mailboxStub(): ReturnType<Parameters<typeof createSubsessionsRuntime>[0]['toolResponses']['forSession']> {
  // SAFETY: the note and wake paths read only these two mailbox methods.
  return { hasPending: () => false, pendingToolCallId: () => null } as never;
}

function operationStub(): Parameters<typeof createSubsessionsRuntime>[0]['operations'] {
  // SAFETY: the note and disposal paths use only acceptedOperationOf, firstSettledAtOf, and markFirstSettled.
  return {
    acceptedOperationOf: () => null,
    firstSettledAtOf: () => 0,
    markFirstSettled: async () => undefined,
  } as never;
}

function entryFor(
  manager: SessionManager,
  overrides: Partial<SubsessionsSessionEntry> = {},
): SubsessionsSessionEntry {
  return {
    // SAFETY: the note and wake paths read only the session fields mirrored on this stub.
    session: {
      sessionId: 'child-1',
      sessionName: 'Child task',
      sessionManager: manager,
      isStreaming: false,
    } as never,
    directory: path.join(root, 'project'),
    disposed: false,
    lastSettlement: null,
    webUi: { pending: () => null },
    toolResponses: mailboxStub(),
    ...overrides,
  };
}

describe('settlement and shutdown notes', () => {
  test('resets the auto-wake guard only for a user-origin message, not for session_send', async () => {
    const directory = path.join(root, 'project');
    fs.mkdirSync(directory, { recursive: true });
    const childManager = SessionManager.create(directory);
    appendSessionLineage(childManager, { kind: 'subsession', parentSessionId: 'parent-1', name: 'child' });
    // SAFETY: the session manager accepts any JSON message; the note reads only the assistant text.
    childManager.appendMessage({ role: 'assistant', content: [{ type: 'text', text: 'child result' }], timestamp: 1 } as never);
    const child = entryFor(childManager, { lastSettlement: { stopReason: 'stop' }, activeTurnOrigin: 'agent' });
    const parentManager = SessionManager.create(directory);
    const parent = entryFor(parentManager, {});
    // SAFETY: the wake path reads only these session fields from the stub.
    parent.session = { ...parent.session, sessionId: 'parent-1', isIdle: true, pendingMessageCount: 0 } as never;
    const summaries: SessionSummary[] = [
      { sessionId: 'parent-1', directory, title: 'Parent', model: null, thinkingLevel: 'medium', isStreaming: false, messageCount: 1, updatedAt: 1, live: true },
      { sessionId: 'child-1', directory, title: 'Child task', model: null, thinkingLevel: 'medium', isStreaming: false, messageCount: 1, updatedAt: 1, live: true, lineage: { kind: 'subsession', parentSessionId: 'parent-1', name: 'child' } },
    ];
    const events: string[] = [];
    const runtime = createSubsessionsRuntime({
      dataDir: root,
      trust: createProjectTrustRuntime({ dataDir: root }),
      // SAFETY: this path only reads acceptedOperationOf and firstSettledAtOf.
      operations: { acceptedOperationOf: () => null, firstSettledAtOf: () => undefined } as never,
      getSessionEntry: (sessionId) => (sessionId === 'parent-1' ? parent : sessionId === 'child-1' ? child : undefined),
      getParent: () => undefined,
      toolResponses: { forSession: () => mailboxStub() },
      isSubsession: () => true,
      isDeletionFrozen: () => false,
      isSessionRemoved: () => false,
      listSessions: async () => summaries,
      listLiveEntries: () => [parent, child],
      loadDefinitions: async () => { throw new Error('unused'); },
      createSubsession: async () => { throw new Error('unused'); },
      promoteSubagent: async () => { throw new Error('unused'); },
      sendSideSessionsEvent: async (sessionId) => { events.push(sessionId); },
      ensureAttached: async () => undefined,
      readMessages: async () => ({ messages: [] }),
      sendToSession: async () => undefined,
      readSessionMetadata: async () => ({}),
    });
    await runtime.onSessionSettled('child-1');
    await vi.waitFor(() => {
      expect(events).toEqual(['parent-1']);
    });
    expect(runtime.isAutoWakeTurn('parent-1')).toBe(true);
    runtime.onUserMessageStarted('parent-1', 'agent');
    expect(runtime.isAutoWakeTurn('parent-1')).toBe(true);
    runtime.onUserMessageStarted('parent-1', 'user');
    expect(runtime.isAutoWakeTurn('parent-1')).toBe(false);
    runtime.dispose();
  });

  test('records notes without an operation record or an attached parent and writes lost notes on shutdown', async () => {
    const directory = path.join(root, 'project');
    fs.mkdirSync(directory, { recursive: true });
    const manager = SessionManager.create(directory);
    appendSessionLineage(manager, { kind: 'subsession', parentSessionId: 'parent-1', name: 'promoted' });
    // SAFETY: the session manager accepts any JSON message; the note reads only the assistant text.
    manager.appendMessage({ role: 'assistant', content: [{ type: 'text', text: 'finished work' }], timestamp: 1 } as never);
    const entry = entryFor(manager, { awaitingSettlement: false, lastSettlement: { stopReason: 'stop' } });
    const runtime = createSubsessionsRuntime({
      dataDir: root,
      trust: createProjectTrustRuntime({ dataDir: root }),
      // SAFETY: a promoted child has no operation record, so only these two reads are reachable.
      operations: {
        acceptedOperationOf: () => null,
        firstSettledAtOf: () => undefined,
        markFirstSettled: async () => { throw new Error('an unknown operation must not be marked'); },
      } as never,
      getSessionEntry: (sessionId) => (sessionId === 'child-1' ? entry : undefined),
      getParent: () => undefined,
      toolResponses: { forSession: () => mailboxStub() },
      isSubsession: () => true,
      isDeletionFrozen: () => false,
      isSessionRemoved: () => false,
      listSessions: async () => [],
      listLiveEntries: () => [entry],
      loadDefinitions: async () => { throw new Error('unused'); },
      createSubsession: async () => { throw new Error('unused'); },
      promoteSubagent: async () => { throw new Error('unused'); },
      sendSideSessionsEvent: async () => undefined,
      ensureAttached: async () => undefined,
      readMessages: async () => ({ messages: [] }),
      sendToSession: async () => undefined,
      readSessionMetadata: async () => ({}),
    });
    await runtime.onSessionSettled('child-1');
    const settled = readNotes('parent-1');
    expect(settled).toHaveLength(1);
    expect(settled[0]?.ending).toBe('finished');

    entry.awaitingSettlement = true;
    await runtime.onShutdown();
    const shutdown = readNotes('parent-1');
    expect(shutdown).toHaveLength(2);
    expect(shutdown[1]?.ending).toBe('lost');
    runtime.dispose();
  });
});

describe('lost turns and cleanup', () => {
  test('records lost turn when session terminates while awaitingSettlement=true and cleans up on parent delete', async () => {
    const directory = path.join(root, 'project');
    fs.mkdirSync(directory, { recursive: true });
    const manager = SessionManager.create(directory);
    appendSessionLineage(manager, { kind: 'subsession', parentSessionId: 'parent-1' });
    // SAFETY: the session manager accepts any JSON message here; the assistant text is all the note reads.
    manager.appendMessage({ role: 'assistant', content: [{ type: 'text', text: 'partial work' }], timestamp: 1 } as never);
    const entry = entryFor(manager, { awaitingSettlement: true });
    const parentEntry = entryFor(manager);
    const runtime = createSubsessionsRuntime({
      dataDir: root,
      trust: createProjectTrustRuntime({ dataDir: root }),
      operations: operationStub(),
      getSessionEntry: (sessionId) => {
        if (sessionId === 'child-1') return entry;
        if (sessionId === 'parent-1') return parentEntry;
        return undefined;
      },
      getParent: () => undefined,
      toolResponses: { forSession: () => mailboxStub() },
      isSubsession: () => true,
      isDeletionFrozen: () => false,
      isSessionRemoved: () => false,
      listSessions: async () => [],
      listLiveEntries: () => [],
      loadDefinitions: async () => { throw new Error('unused'); },
      createSubsession: async () => { throw new Error('unused'); },
      promoteSubagent: async () => { throw new Error('unused'); },
      sendSideSessionsEvent: async () => undefined,
      ensureAttached: async () => undefined,
      readMessages: async () => ({ messages: [] }),
      sendToSession: async () => undefined,
      readSessionMetadata: async () => ({}),
    });
    await runtime.onSessionDisposed('child-1');
    const stored = readNotes('parent-1');
    expect(stored).toHaveLength(1);
    expect(stored[0]?.ending).toBe('lost');
    expect(stored[0]?.childSessionId).toBe('child-1');

    // Simulates lifecycle.dispose passing the entry after removing it from lifecycle.sessions.
    const removedEntry = entryFor(manager, { awaitingSettlement: true });
    await runtime.onSessionDisposed('child-removed', removedEntry);
    const afterRemoved = readNotes('parent-1');
    expect(afterRemoved).toHaveLength(2);
    expect(afterRemoved[1]?.ending).toBe('lost');

    fs.mkdirSync(path.join(root, 'subsession-proposals'), { recursive: true });
    fs.writeFileSync(path.join(root, 'subsession-proposals', 'parent-1.json'), '{}');
    await runtime.onSessionDeleted('parent-1');
    expect(fs.existsSync(noteFile('parent-1'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'subsession-proposals', 'parent-1.json'))).toBe(false);
    runtime.dispose();
  });

  test('live detachment switches extension systemPrompt back to top-level prompt', async () => {
    const directory = path.join(root, 'project');
    fs.mkdirSync(directory, { recursive: true });
    const manager = SessionManager.create(directory);
    appendSessionLineage(manager, { kind: 'subsession', parentSessionId: 'parent-1', name: 'child' });
    const liveEntry = entryFor(manager);
    const runtime = createSubsessionsRuntime({
      dataDir: root,
      trust: createProjectTrustRuntime({ dataDir: root }),
      operations: operationStub(),
      getSessionEntry: (sessionId) => (sessionId === 'child-1' ? liveEntry : undefined),
      getParent: () => undefined,
      toolResponses: { forSession: () => mailboxStub() },
      isSubsession: () => lineageOfManager(manager) !== null,
      isDeletionFrozen: () => false,
      isSessionRemoved: () => false,
      listSessions: async () => [],
      listLiveEntries: () => [],
      loadDefinitions: async () => { throw new Error('unused'); },
      createSubsession: async () => { throw new Error('unused'); },
      promoteSubagent: async () => { throw new Error('unused'); },
      sendSideSessionsEvent: async () => undefined,
      ensureAttached: async () => undefined,
      readMessages: async () => ({ messages: [] }),
      sendToSession: async () => undefined,
      readSessionMetadata: async () => ({}),
    });
    let beforeAgentStart: ((event: { systemPrompt: string; messageType: 'user' | 'custom' }) => { systemPrompt: string } | undefined) | undefined;
    const ext = runtime.extension('child-1', directory, lineageOfManager(manager));
    // SAFETY: test inspects only registerTool and before_agent_start registration on ExtensionAPI.
    const fakePi = {
      registerTool: () => {},
      on: (name: string, handler: typeof beforeAgentStart) => {
        if (name === 'before_agent_start') beforeAgentStart = handler;
      },
    } as never;
    if ('factory' in ext) ext.factory(fakePi);
    else ext(fakePi);

    const before = beforeAgentStart?.({ systemPrompt: 'BASE', messageType: 'user' });
    expect(before?.systemPrompt).toContain('You are a session started from another session');

    await runtime.detachSubsession({ sessionId: 'child-1', directory, reason: 'parent_deleted', parentTitle: 'Parent' });
    const after = beforeAgentStart?.({ systemPrompt: 'BASE', messageType: 'user' });
    expect(after?.systemPrompt).toContain('Starting other sessions');
    expect(after?.systemPrompt).not.toContain('You are a session started from another session');
    runtime.dispose();
  });

  test('records child context usage, publishes queued notes snapshot, and clears it once delivered', async () => {
    const directory = path.join(root, 'project-notes');
    fs.mkdirSync(directory, { recursive: true });
    const childManager = SessionManager.create(directory);
    appendSessionLineage(childManager, { kind: 'subsession', parentSessionId: 'parent-1', name: 'phase-2' });
    childManager.appendMessage({
      role: 'assistant',
      content: [{ type: 'text', text: 'Task 14 done, context nearly full' }],
      api: 'openai-responses',
      provider: 'fixture',
      model: 'big',
      usage: { input: 900_000, output: 25_000, cacheRead: 0, cacheWrite: 0, totalTokens: 925_000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason: 'stop',
      timestamp: 1,
    });
    const childEntry: SubsessionsSessionEntry = {
      // SAFETY: only the inspected session fields are read by recordNote.
      session: {
        sessionId: 'child-1',
        sessionName: 'Phase 2',
        model: { provider: 'fixture', id: 'big', contextWindow: 1_000_000 },
        sessionManager: childManager,
        getContextUsage: () => ({ tokens: 925_000, contextWindow: 1_000_000, percent: 92.5 }),
        settingsManager: {
          getCompactionSettings: () => ({ enabled: true, reserveTokens: 200_000, keepRecentTokens: 20_000 }),
        },
      } as never,
      directory,
      disposed: false,
      lastSettlement: { stopReason: 'stop' },
      activeTurnOrigin: 'agent',
      webUi: { pending: () => null },
      toolResponses: { hasPending: () => false, pendingToolCallId: () => null },
    };
    const parentManager = SessionManager.create(directory);
    const parentEntry = entryFor(parentManager, { lastSettlement: { stopReason: 'stop' } });
    const published: Array<{ parent: string; notes: number; paused: string | null }> = [];

    const runtime = createSubsessionsRuntime({
      dataDir: root,
      trust: createProjectTrustRuntime({ dataDir: root }),
      operations: operationStub(),
      getSessionEntry: (sessionId) => (sessionId === 'child-1' ? childEntry : sessionId === 'parent-1' ? parentEntry : undefined),
      getParent: () => undefined,
      toolResponses: { forSession: () => mailboxStub() },
      isSubsession: (sessionId) => sessionId === 'child-1',
      isDeletionFrozen: () => false,
      isSessionRemoved: () => false,
      listSessions: async () => [
        { sessionId: 'parent-1', directory, title: 'Parent', model: null, thinkingLevel: 'off', isStreaming: false, messageCount: 0, updatedAt: 1, live: true },
        { sessionId: 'child-1', directory, title: 'Phase 2', model: null, thinkingLevel: 'off', isStreaming: false, messageCount: 1, updatedAt: 2, live: true, lineage: { kind: 'subsession', parentSessionId: 'parent-1', name: 'phase-2' } },
      ],
      listLiveEntries: () => [],
      loadDefinitions: async () => { throw new Error('unused'); },
      createSubsession: async () => { throw new Error('unused'); },
      promoteSubagent: async () => { throw new Error('unused'); },
      sendSideSessionsEvent: async () => undefined,
      ensureAttached: async () => undefined,
      readMessages: async () => ({ messages: [] }),
      sendToSession: async () => undefined,
      publishQueuedNotes: (snapshot) => {
        published.push({ parent: snapshot.parentSessionId, notes: snapshot.notes.length, paused: snapshot.wakePausedReason });
      },
      readSessionMetadata: async () => ({}),
    });

    await runtime.onSessionSettled('child-1');
    const queued = await runtime.listQueuedNotes('parent-1');
    expect(queued.notes).toHaveLength(1);
    expect(queued.notes[0]?.contextUsage).toEqual({
      tokens: 925_000,
      contextWindow: 1_000_000,
      percent: 92.5,
      compactAtTokens: 800_000,
    });
    expect(published[0]).toEqual({ parent: 'parent-1', notes: 1, paused: null });

    await runtime.onSessionDeleted('child-1');
    expect(published.some((item) => item.parent === 'parent-1' && item.notes === 0)).toBe(true);
    expect((await runtime.listQueuedNotes('parent-1')).notes).toHaveLength(0);

    await runtime.onSessionSettled('child-1');
    await runtime.injectContext('parent-1', [{ role: 'user', content: 'continue', timestamp: 2 }]);
    await runtime.onSessionSettled('parent-1');
    const afterDelivery = await runtime.listQueuedNotes('parent-1');
    expect(afterDelivery.notes).toHaveLength(0);
    expect(published[published.length - 1]).toEqual({ parent: 'parent-1', notes: 0, paused: null });
    runtime.dispose();
  });

  test('persists 400+ non-BMP emoji excerpts and strips BiDi controls', async () => {
    const store = createSubsessionNotesStore({ dataDir: root });
    const note = await store.append({
      parentSessionId: 'parent-emoji',
      childSessionId: 'child-emoji',
      title: 'Emoji Child',
      ending: 'finished',
      turnOrigin: 'agent',
      text: `\u202E${'🙂'.repeat(450)}\u2028done`,
    });
    expect([...note.excerpt]).toHaveLength(400);
    expect(note.totalChars).toBe(454);
    expect(note.excerpt).not.toContain('\u202E');
    expect(note.excerpt).not.toContain('\u2028');
    const listed = await store.list('parent-emoji');
    expect(listed).toHaveLength(1);
    expect(listed[0]?.totalChars).toBe(454);
  });
});
