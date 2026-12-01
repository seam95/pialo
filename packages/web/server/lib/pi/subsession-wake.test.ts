import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { SessionManager, type ExtensionAPI, type ToolDefinition } from '@earendil-works/pi-coding-agent';

import { appendSessionLineage } from './session-lineage.js';
import { createSubsessionNotesStore } from './subsession-notes.js';
import type { LinkedRosterSnapshot } from './subsession-roster.js';
import {
  createSubsessionWakeController,
  MAX_CONSECUTIVE_AUTO_WAKES,
  MAX_WAKE_TURN_STARTS,
  SIDE_SESSIONS_EVENT_ROUTINE,
  SIDE_SESSIONS_EVENT_WAITING,
} from './subsession-wake.js';
import { registerSubsessionTools, START_SESSION_TOOL } from './subsessions-tools.js';
import type { SubsessionsSessionEntry } from './subsessions-host.js';

let root = '';
let directory = '';

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tr-wake-')));
  directory = path.join(root, 'project');
  fs.mkdirSync(directory, { recursive: true });
});

afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(root, { recursive: true, force: true });
});

interface ParentFake {
  entry: SubsessionsSessionEntry;
  setSettlement: (settlement: SubsessionsSessionEntry['lastSettlement']) => void;
}

function parentFake(): ParentFake {
  let settlement: SubsessionsSessionEntry['lastSettlement'] = null;
  const sessionSurface = {
    sessionId: 'parent-1',
    isStreaming: false,
    isIdle: true,
    pendingMessageCount: 0,
    sessionManager: { getEntries: () => [] },
  };
  // SAFETY: the wake path reads only idle flags and the manager surface mirrored here.
  const session = sessionSurface as never;
  // SAFETY: the wake path reads only the fields mapped here from the parent entry.
  const entry: SubsessionsSessionEntry = {
    session,
    directory,
    disposed: false,
    lastSettlement: null,
    webUi: { pending: () => null },
    toolResponses: { hasPending: () => false, pendingToolCallId: () => null },
    get settlement() { return settlement; },
  } as never;
  return {
    entry,
    setSettlement: (value) => { settlement = value; entry.lastSettlement = value; },
  };
}

function childEntry(interactionId: () => string | null): SubsessionsSessionEntry {
  const manager = SessionManager.create(directory);
  appendSessionLineage(manager, { kind: 'subsession', parentSessionId: 'parent-1', name: 'child' });
  const sessionSurface = {
    sessionId: 'child-1',
    isStreaming: false,
    isIdle: true,
    pendingMessageCount: 0,
    sessionManager: manager,
  };
  // SAFETY: the wake path reads only these session fields from the child entry.
  const session = sessionSurface as never;
  return {
    session,
    directory,
    disposed: false,
    lastSettlement: null,
    webUi: {
      pending: () => {
        const id = interactionId();
        if (id === null) return null;
        // SAFETY: the wake path reads only the dialog id.
        return { id } as never;
      },
    },
    toolResponses: { hasPending: () => false, pendingToolCallId: () => null },
  };
}

const rosterOf = (
  members: Array<{ sessionId: string; status: LinkedRosterSnapshot['sessions'][number]['status']; interactionId?: string }>,
): LinkedRosterSnapshot => ({
  rootSessionId: 'parent-1',
  callerSessionId: 'parent-1',
  sessions: members.map((member) => {
    const info: LinkedRosterSnapshot['sessions'][number] = {
      sessionId: member.sessionId,
      directory,
      title: member.sessionId,
      name: member.sessionId,
      status: member.status,
      isRoot: false,
      wakeParentWhenDone: true,
    };
    if (member.interactionId !== undefined) info.interactionId = member.interactionId;
    return info;
  }),
  waitingSessionIds: members.filter((member) => member.status === 'needs the user').map((member) => member.sessionId),
  workingSessionIds: members.filter((member) => member.status === 'working').map((member) => member.sessionId),
});

function harness() {
  const notes = createSubsessionNotesStore({ dataDir: root });
  const parent = parentFake();
  let interaction: string | null = 'confirm-1';
  const child = childEntry(() => interaction);
  const entries = new Map<string, SubsessionsSessionEntry>([
    ['parent-1', parent.entry],
    ['child-1', child],
  ]);
  let snapshot = rosterOf([{ sessionId: 'child-1', status: 'needs the user', interactionId: 'dialog:confirm-1' }]);
  const sent: Array<{ sessionId: string; content: string }> = [];
  const controller = createSubsessionWakeController({
    notes,
    buildLinkedFamilyRoster: async () => snapshot,
    getSessionEntry: (sessionId) => entries.get(sessionId),
    isEnabled: () => true,
    isDeletionFrozen: () => false,
    isSessionRemoved: () => false,
    sendSideSessionsEvent: async (sessionId, content) => { sent.push({ sessionId, content }); },
    needsUserDebounceMs: 10_000,
  });
  return {
    notes,
    parent,
    child,
    entries,
    sent,
    controller,
    setSnapshot: (value: LinkedRosterSnapshot) => { snapshot = value; },
    setInteraction: (value: string | null) => { interaction = value; },
  };
}

const agentNote = (notes: ReturnType<typeof createSubsessionNotesStore>, text = 'child output') => notes.append({
  parentSessionId: 'parent-1',
  childSessionId: 'child-1',
  title: 'Child',
  ending: 'finished',
  turnOrigin: 'agent',
  text,
});

describe('subsession wake engine', () => {
  test('wakes parent on needs-the-user after 10s debounce even without a settled note in queue, deduplicated by interactionId', async () => {
    vi.useFakeTimers();
    const h = harness();
    h.controller.onSessionNeedsInputChanged('child-1');
    await vi.advanceTimersByTimeAsync(9_999);
    await h.controller.maybeWakeParent('parent-1');
    expect(h.sent).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1);
    await h.controller.maybeWakeParent('parent-1');
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]?.content).toBe(SIDE_SESSIONS_EVENT_WAITING);
    expect(h.sent[0]?.content).toContain('needs the user');

    h.controller.onSessionNeedsInputChanged('child-1');
    await vi.advanceTimersByTimeAsync(10_000);
    await h.controller.maybeWakeParent('parent-1');
    expect(h.sent).toHaveLength(1);

    h.setInteraction('confirm-2');
    h.setSnapshot(rosterOf([{ sessionId: 'child-1', status: 'needs the user', interactionId: 'dialog:confirm-2' }]));
    h.controller.onSessionNeedsInputChanged('child-1');
    await vi.advanceTimersByTimeAsync(10_000);
    await h.controller.maybeWakeParent('parent-1');
    expect(h.sent).toHaveLength(2);
    h.controller.dispose();
  });

  test('re-arms the debounce when the roster first reports a waiting session', async () => {
    vi.useFakeTimers();
    const h = harness();
    await h.controller.maybeWakeParent('parent-1');
    expect(h.sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(10_000);
    await h.controller.maybeWakeParent('parent-1');
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]?.content).toBe(SIDE_SESSIONS_EVENT_WAITING);
    h.controller.dispose();
  });

  test('waits until all sibling subsessions leave working state before sending <side-sessions-event> without duplicating note body', async () => {
    const h = harness();
    h.setSnapshot(rosterOf([
      { sessionId: 'child-1', status: 'done' },
      { sessionId: 'child-2', status: 'working' },
    ]));
    await agentNote(h.notes);
    await h.controller.maybeWakeParent('parent-1');
    expect(h.sent).toHaveLength(0);

    h.setSnapshot(rosterOf([
      { sessionId: 'child-1', status: 'done' },
      { sessionId: 'child-2', status: 'done' },
    ]));
    await h.controller.maybeWakeParent('parent-1');
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]?.content).toBe(SIDE_SESSIONS_EVENT_ROUTINE);
    expect(h.sent[0]?.content).not.toContain('child output');
    const stored = await h.notes.list('parent-1');
    expect(stored[0]?.wakeConsumed).toBe(true);
    h.controller.dispose();
  });

  test('holds wake after parent abort/error or 10 consecutive auto-wakes until user sends a message', async () => {
    const h = harness();
    h.setSnapshot(rosterOf([{ sessionId: 'child-1', status: 'done' }]));
    for (let index = 0; index < MAX_CONSECUTIVE_AUTO_WAKES; index += 1) {
      await agentNote(h.notes, `output ${index}`);
      await h.controller.maybeWakeParent('parent-1');
    }
    expect(h.sent).toHaveLength(MAX_CONSECUTIVE_AUTO_WAKES);
    expect(h.controller.pauseReasonOf('parent-1')).toBe('wake_cap');

    await agentNote(h.notes, 'eleventh output');
    await h.controller.maybeWakeParent('parent-1');
    expect(h.sent).toHaveLength(MAX_CONSECUTIVE_AUTO_WAKES);

    h.controller.noteParentUserMessage('parent-1');
    expect(h.controller.pauseReasonOf('parent-1')).toBeNull();
    await h.controller.maybeWakeParent('parent-1');
    expect(h.sent).toHaveLength(MAX_CONSECUTIVE_AUTO_WAKES + 1);

    h.controller.noteParentTurnEnded('parent-1', { stopReason: 'aborted' });
    expect(h.controller.pauseReasonOf('parent-1')).toBe('stopped');
    await agentNote(h.notes, 'after abort');
    await h.controller.maybeWakeParent('parent-1');
    expect(h.sent).toHaveLength(MAX_CONSECUTIVE_AUTO_WAKES + 1);

    h.controller.noteParentUserMessage('parent-1');
    expect(h.controller.pauseReasonOf('parent-1')).toBeNull();
    await h.controller.maybeWakeParent('parent-1');
    expect(h.sent).toHaveLength(MAX_CONSECUTIVE_AUTO_WAKES + 2);

    h.controller.noteParentTurnEnded('parent-1', { stopReason: 'error' });
    expect(h.controller.pauseReasonOf('parent-1')).toBe('stopped');
    await agentNote(h.notes, 'after error');
    await h.controller.maybeWakeParent('parent-1');
    expect(h.sent).toHaveLength(MAX_CONSECUTIVE_AUTO_WAKES + 2);
    h.controller.dispose();
  });

  test('allows fresh start_session up to 5 times in side-sessions-event wake turns, rejects fork and non-wake agent turns', async () => {
    const tools = new Map<string, ToolDefinition>();
    // SAFETY: registerSubsessionTools calls only registerTool on the extension API.
    const recorder = Object.assign({} as ExtensionAPI, {
      registerTool: (tool: ToolDefinition) => { tools.set(tool.name, tool); },
    });
    const notes = createSubsessionNotesStore({ dataDir: root });
    const parent = parentFake();
    const entries = new Map<string, SubsessionsSessionEntry>([['parent-1', parent.entry]]);
    let activeWake = false;
    const controller = createSubsessionWakeController({
      notes,
      buildLinkedFamilyRoster: async () => rosterOf([{ sessionId: 'child-1', status: 'done' }]),
      getSessionEntry: (sessionId) => entries.get(sessionId),
      isEnabled: () => true,
      isDeletionFrozen: () => false,
      isSessionRemoved: () => false,
      sendSideSessionsEvent: async () => { activeWake = true; },
    });
    let started = 0;
    let agentOrigin = false;
    const startedContexts: Array<string | undefined> = [];
    registerSubsessionTools(recorder, 'parent-1', directory, {
      disabled: () => false,
      resolveConfig: async () => ({ model: { provider: 'fixture', id: 'parent' }, thinking: 'off' }),
      startSession: async (input) => {
        started += 1;
        startedContexts.push(input.context);
        return {
          sessionId: `child-${started}`,
          directory,
          title: input.title,
          model: null,
          thinkingLevel: 'off',
          isStreaming: false,
          messageCount: 0,
          updatedAt: 1,
          live: true,
        };
      },
      createOfferShell: async () => { throw new Error('unused'); },
      handOffSession: async () => { throw new Error('unused'); },
      fulfillOfferBrief: async () => { throw new Error('unused'); },
      createProposal: async () => { throw new Error('unused'); },
      startProposal: async () => { throw new Error('unused'); },
      dismissProposal: async () => { throw new Error('unused'); },
      offerDecision: async () => 'ask',
      muteOffers: () => {},
      // SAFETY: this test never asks the mailbox for a waiter.
      toolResponses: { forSession: () => ({}) as never },
      turnContext: { isUserTurn: () => false, proposalTurnId: () => 'turn:1' },
      isAutoWakeTurn: () => controller.isAutoWakeTurn('parent-1'),
      canStartInWakeTurn: () => controller.canStartInWakeTurn('parent-1'),
      noteWakeTurnStart: () => controller.noteWakeTurnStart('parent-1'),
      isAgentOriginTurn: () => agentOrigin,
    });
    const tool = tools.get(START_SESSION_TOOL);
    if (!tool) throw new Error('missing start_session');
    const freshArgs = { initiation: 'user_asked', title: 'Next step', prompt: 'Finish Task 15', background: 'x'.repeat(100) };
    const forkArgs = { initiation: 'user_asked', title: 'Forked step', prompt: 'Finish Task 15', context: 'fork' };
    // SAFETY: the tool reads only hasPendingMessages from the tool context.
    const ctx = { hasPendingMessages: () => false } as never;

    const executeStart = async (callId: string, args: typeof freshArgs | typeof forkArgs) => {
      // SAFETY: start_session returns text content and an optional error flag.
      return await tool.execute(callId, args, undefined, undefined, ctx) as { content: Array<{ text?: string }>; isError?: boolean };
    };

    const nonWake = await executeStart('call-0', freshArgs);
    expect(nonWake.isError).toBe(true);
    expect(started).toBe(0);

    await agentNote(notes, 'phase-2 hit context limit');
    await controller.maybeWakeParent('parent-1');
    expect(activeWake).toBe(true);

    const forkBlocked = await executeStart('call-fork', forkArgs);
    expect(forkBlocked.isError).toBe(true);
    expect(forkBlocked.content[0]?.text).toContain('fresh');

    agentOrigin = true;
    const agentBlocked = await executeStart('call-agent-origin', freshArgs);
    expect(agentBlocked.isError).toBe(true);
    agentOrigin = false;

    for (let index = 0; index < MAX_WAKE_TURN_STARTS; index += 1) {
      const ok = await executeStart(`call-${index + 1}`, freshArgs);
      expect(ok.isError).toBeUndefined();
    }
    expect(started).toBe(MAX_WAKE_TURN_STARTS);
    expect(startedContexts.every((value) => value === 'fresh')).toBe(true);

    const capped = await executeStart('call-cap', freshArgs);
    expect(capped.isError).toBe(true);
    expect(capped.content[0]?.text).toContain('start cap');
    expect(started).toBe(MAX_WAKE_TURN_STARTS);

    controller.noteParentUserMessage('parent-1');
    await agentNote(notes, 'next batch');
    await controller.maybeWakeParent('parent-1');
    const afterReset = await executeStart('call-after-reset', freshArgs);
    expect(afterReset.isError).toBeUndefined();
    expect(started).toBe(MAX_WAKE_TURN_STARTS + 1);

    controller.noteParentAgentMessage('parent-1');
    const afterAgentMsg = await executeStart('call-after-agent-msg', freshArgs);
    expect(afterAgentMsg.isError).toBe(true);
    controller.dispose();
  });

  test('marks isAutoWakeTurn during sendSideSessionsEvent, respects mid-turn user reset, and rolls back on delivery error', async () => {
    const notes = createSubsessionNotesStore({ dataDir: root });
    const parent = parentFake();
    const entries = new Map<string, SubsessionsSessionEntry>([['parent-1', parent.entry]]);
    const snapshot = rosterOf([{ sessionId: 'child-1', status: 'done' }]);
    const observedDuringSend: boolean[] = [];
    let simulateUserResetMidTurn = false;
    let shouldFail = false;

    const controller = createSubsessionWakeController({
      notes,
      buildLinkedFamilyRoster: async () => snapshot,
      getSessionEntry: (sessionId) => entries.get(sessionId),
      isEnabled: () => true,
      isDeletionFrozen: () => false,
      isSessionRemoved: () => false,
      sendSideSessionsEvent: async (sessionId) => {
        observedDuringSend.push(controller.isAutoWakeTurn(sessionId));
        if (shouldFail) throw new Error('send failed');
        if (simulateUserResetMidTurn) controller.noteParentUserMessage(sessionId);
        controller.noteParentTurnEnded(sessionId, { stopReason: 'stop' });
      },
      needsUserDebounceMs: 10_000,
    });

    await agentNote(notes, 'first');
    await controller.maybeWakeParent('parent-1');
    expect(observedDuringSend).toEqual([true]);
    expect(controller.isAutoWakeTurn('parent-1')).toBe(false);

    shouldFail = true;
    await agentNote(notes, 'retryable');
    await controller.maybeWakeParent('parent-1');
    expect(controller.isAutoWakeTurn('parent-1')).toBe(false);
    shouldFail = false;

    // 4 more wakes succeed up to 4 total, then mid-turn user message resets counter to 0 before reaching cap 5.
    simulateUserResetMidTurn = true;
    await controller.maybeWakeParent('parent-1');
    simulateUserResetMidTurn = false;
    for (let index = 0; index < 5; index += 1) {
      await agentNote(notes, `after reset ${index}`);
      await controller.maybeWakeParent('parent-1');
    }
    expect(observedDuringSend).toHaveLength(8);
    controller.dispose();
  });

  test('uses SIDE_SESSIONS_EVENT_WAITING when a sibling is already waiting and ignores wakeWhenDone=false after archive', async () => {
    vi.useFakeTimers();
    const h = harness();
    h.controller.onSessionNeedsInputChanged('child-1');
    await vi.advanceTimersByTimeAsync(10_000);
    await h.controller.maybeWakeParent('parent-1');
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]?.content).toBe(SIDE_SESSIONS_EVENT_WAITING);

    // Child-1 is still waiting (already notified); child-2 finishes routinely -> still uses WAITING template.
    h.setSnapshot(rosterOf([
      { sessionId: 'child-1', status: 'needs the user', interactionId: 'dialog:confirm-1' },
      { sessionId: 'child-2', status: 'done' },
    ]));
    await h.notes.append({
      parentSessionId: 'parent-1',
      childSessionId: 'child-2',
      title: 'Child 2',
      ending: 'finished',
      turnOrigin: 'agent',
      text: 'child-2 output',
      wakeWhenDone: true,
    });
    await h.controller.maybeWakeParent('parent-1');
    expect(h.sent).toHaveLength(2);
    expect(h.sent[1]?.content).toBe(SIDE_SESSIONS_EVENT_WAITING);

    // Note from an archived/deleted child with wakeWhenDone=false must not wake even when child is absent from roster.
    await h.notes.append({
      parentSessionId: 'parent-1',
      childSessionId: 'child-archived',
      title: 'Silent archived',
      ending: 'finished',
      turnOrigin: 'agent',
      text: 'silent',
      wakeWhenDone: false,
    });
    await h.controller.maybeWakeParent('parent-1');
    expect(h.sent).toHaveLength(2);

    // Detaching clears active needs-user timer/tracking cleanly.
    h.setInteraction('confirm-3');
    h.setSnapshot(rosterOf([{ sessionId: 'child-1', status: 'needs the user', interactionId: 'dialog:confirm-3' }]));
    h.controller.onSessionNeedsInputChanged('child-1');
    h.controller.onSessionDetached('child-1');
    h.setSnapshot(rosterOf([]));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.sent).toHaveLength(2);
    h.controller.dispose();
  });
});
