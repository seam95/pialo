import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { SessionManager } from '@earendil-works/pi-coding-agent';

import {
  SUBAGENT_FORK_ENTRY_TYPE,
  SUBAGENT_FORK_TOOL_RESULT,
  captureSubagentFork,
  displaySubagentTranscriptOf,
  writeSubagentFork,
} from './subagent-fork.js';
import {
  SUBSESSION_FORK_ENTRY_TYPE,
  appendSubsessionForkBoundary,
  captureSessionForkSnapshot,
  copySessionBranchEntries,
  writeSessionForkSnapshot,
} from './session-fork-snapshot.js';

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-subagent-fork-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  let dir = tempDirs.pop();
  while (dir !== undefined) {
    fs.rmSync(dir, { recursive: true, force: true });
    dir = tempDirs.pop();
  }
});

const user = (text: string, timestamp: number) => ({
  role: 'user' as const,
  content: text,
  timestamp,
});

const assistant = (
  timestamp: number,
  content: Array<{ type: 'text'; text: string } | { type: 'toolCall'; id: string; name: string; arguments: Record<string, string> }>,
) => ({
  role: 'assistant' as const,
  timestamp,
  api: 'openai-completions',
  provider: 'fixture',
  model: 'parent',
  stopReason: 'toolUse' as const,
  usage: {
    input: 1, output: 1, cacheRead: 0, cacheWrite: 1, totalTokens: 3,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.01 },
  },
  content,
});

describe('capturing a parent fork', () => {
  test('keeps the model-visible prefix and closes every sibling tool call once', () => {
    const dir = tempDir();
    const parent = SessionManager.create(dir, dir);
    parent.appendMessage(user('first question', 1));
    parent.appendUsage('parent', 'fixture', 'parent', {
      input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.01 },
    }, 'parent-usage');
    parent.appendMessage(assistant(2, [
      { type: 'toolCall', id: 'call-a', name: 'Agent', arguments: { task: 'a' } },
      { type: 'toolCall', id: 'call-b', name: 'Agent', arguments: { task: 'b' } },
      { type: 'toolCall', id: 'call-c', name: 'Agent', arguments: { task: 'c' } },
    ]));
    parent.appendMessage(assistant(3, [{ type: 'text', text: 'later answer' }]));

    const snapshot = captureSubagentFork(parent, 'call-a');
    expect(snapshot).not.toBeNull();
    if (!snapshot) throw new Error('The fork was not captured');
    expect(snapshot.toolCalls.map((call) => call.id)).toEqual(['call-a', 'call-b', 'call-c']);
    expect(snapshot.entries.some((entry) => entry.type === 'usage')).toBe(true);

    const firstTarget = SessionManager.create(dir, dir);
    const secondTarget = SessionManager.create(dir, dir);
    writeSubagentFork(firstTarget, snapshot);
    writeSubagentFork(secondTarget, snapshot);
    const first = firstTarget;
    const second = secondTarget;
    const prefix = (manager: SessionManager) => manager.buildSessionProjection().messages
      .filter((message) => message.role !== 'toolResult')
      .map((message) => JSON.stringify(message));
    expect(prefix(first)).toEqual(prefix(second));

    const copied = first.getEntries().flatMap((entry) => (entry.type === 'message' ? [entry.message] : []));
    expect(copied.filter((message) => message.role === 'toolResult')).toHaveLength(3);
    for (const id of ['call-a', 'call-b', 'call-c']) {
      const results = copied.filter((message) => message.role === 'toolResult' && message.toolCallId === id);
      expect(results).toHaveLength(1);
      expect(JSON.stringify(results[0])).toContain(SUBAGENT_FORK_TOOL_RESULT);
      expect(results[0]).toMatchObject({ isError: false });
    }
    expect(displaySubagentTranscriptOf(first)).toEqual([]);
    expect(first.getEntries().some((entry) => entry.type === 'usage')).toBe(false);
    expect(first.getEntries().some((entry) => entry.type === 'custom' && entry.customType === SUBAGENT_FORK_ENTRY_TYPE)).toBe(true);

    const reopened = SessionManager.open(first.getSessionFile() ?? '');
    expect(reopened.getBranch().length).toBe(first.getBranch().length);
  });

  test('uses the dispatch point on the current branch', () => {
    const dir = tempDir();
    const parent = SessionManager.create(dir, dir);
    const root = parent.appendMessage(user('root', 1));
    const earlier = parent.appendMessage(assistant(2, [{ type: 'text', text: 'OLD BRANCH ANSWER' }, { type: 'toolCall', id: 'call_0', name: 'Agent', arguments: {} }]));
    parent.branch(root);
    parent.appendMessage(user('new branch request', 4));
    const dispatch = parent.appendMessage(assistant(5, [{ type: 'toolCall', id: 'call_0', name: 'Agent', arguments: {} }]));

    const snapshot = captureSubagentFork(parent, 'call_0');
    expect(snapshot?.anchorId).toBe(dispatch);
    expect(snapshot?.anchorId).not.toBe(earlier);
    if (!snapshot) throw new Error('The fork was not captured');
    const child = SessionManager.create(dir, dir);
    writeSubagentFork(child, snapshot);
    const history = JSON.stringify(child.buildSessionProjection().messages);
    expect(history).toContain('new branch request');
    expect(history).not.toContain('OLD BRANCH ANSWER');
  });

  test('does not copy the parent session ownership into the child', () => {
    const dir = tempDir();
    const parent = SessionManager.create(dir, dir);
    parent.appendCustomEntry('pialo:session-lineage', { version: 1, kind: 'subsession', parentSessionId: 'root' });
    parent.appendCustomEntry('pialo:subagent-promoted', { version: 1, sessionId: 'other', phase: 'done' });
    parent.appendMessage(user('request', 1));
    parent.appendMessage(assistant(2, [{ type: 'toolCall', id: 'call-a', name: 'Agent', arguments: {} }]));
    const snapshot = captureSubagentFork(parent, 'call-a');
    if (!snapshot) throw new Error('The fork was not captured');
    const child = SessionManager.create(dir, dir);
    writeSubagentFork(child, snapshot);
    const types = child.getEntries().flatMap((entry) => entry.type === 'custom' ? [entry.customType] : []);
    expect(types).not.toContain('pialo:session-lineage');
    expect(types).not.toContain('pialo:subagent-promoted');
  });

  test('copies the branch summary at the dispatch point', () => {
    const dir = tempDir();
    const parent = SessionManager.create(dir, dir);
    const root = parent.appendMessage(user('root', 1));
    parent.appendMessage(user('old branch', 2));
    parent.branch(root);
    parent.branchWithSummary(root, 'Summary of the old branch');
    parent.appendMessage(user('current request', 4));
    parent.appendMessage(assistant(5, [{ type: 'toolCall', id: 'call_0', name: 'Agent', arguments: {} }]));

    const snapshot = captureSubagentFork(parent, 'call_0');
    if (!snapshot) throw new Error('The fork was not captured');
    const child = SessionManager.create(dir, dir);
    writeSubagentFork(child, snapshot);
    expect(JSON.stringify(child.buildSessionProjection().messages)).toContain('Summary of the old branch');
  });

  test('drops a usage entry from the copied prefix and keeps the parent intact', () => {
    const dir = tempDir();
    const parent = SessionManager.create(dir, dir);
    parent.appendMessage(user('question', 1));
    parent.appendMessage(assistant(2, [{ type: 'toolCall', id: 'call-a', name: 'Agent', arguments: {} }]));
    const before = parent.getEntries().length;
    const snapshot = captureSubagentFork(parent, 'call-a');
    if (!snapshot) throw new Error('The fork was not captured');
    const child = SessionManager.create(dir, dir);
    writeSubagentFork(child, snapshot);
    expect(child.getEntries().filter((entry) => entry.type === 'message')).toHaveLength(3);
    expect(parent.getEntries()).toHaveLength(before);
  });

  test('refuses a tool call that is not in the transcript', () => {
    const dir = tempDir();
    const parent = SessionManager.create(dir, dir);
    parent.appendMessage(user('question', 1));
    expect(captureSubagentFork(parent, 'missing')).toBeNull();
  });
});

describe('branch-tip fork snapshots', () => {
  test('closes the last assistant tool call with a synthetic result', () => {
    const dir = tempDir();
    const parent = SessionManager.create(dir, dir);
    parent.appendMessage(user('go', 1));
    parent.appendMessage(assistant(2, [{ type: 'toolCall', id: 'call-tip', name: 'start_session', arguments: { proposal_id: 'task_0123456789ab' } }]));
    const snapshot = captureSessionForkSnapshot(parent, null);
    expect(snapshot?.toolCalls).toEqual([{ id: 'call-tip', name: 'start_session' }]);
    if (!snapshot) throw new Error('The snapshot was not captured');
    const child = SessionManager.create(dir, dir);
    writeSessionForkSnapshot(child, snapshot, {
      skipSessionInfo: true,
      toolResultText: '[synthetic]',
    });
    const result = child.getBranch().find((entry) => entry.type === 'message' && entry.message.role === 'toolResult');
    if (!result || result.type !== 'message' || result.message.role !== 'toolResult') {
      throw new Error('The synthetic tool result was not written');
    }
    expect(result.message.toolCallId).toBe('call-tip');
  });

  test('captures unanswered sibling tool calls at branch-tip after partial results or trailing usage', () => {
    const dir = tempDir();
    const parent = SessionManager.create(dir, dir);
    parent.appendMessage(user('go', 1));
    parent.appendMessage(assistant(2, [
      { type: 'toolCall', id: 'call-read', name: 'read', arguments: { path: 'a.ts' } },
      { type: 'toolCall', id: 'call-start', name: 'start_session', arguments: { proposal_id: 'task_0123456789ab' } },
    ]));
    parent.appendMessage({
      role: 'toolResult',
      toolCallId: 'call-read',
      toolName: 'read',
      content: [{ type: 'text', text: 'file body' }],
      isError: false,
      timestamp: 3,
    });
    parent.appendUsage('parent', 'fixture', 'parent', {
      input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.01 },
    }, 'trailing');
    const snapshot = captureSessionForkSnapshot(parent, null);
    expect(snapshot?.toolCalls).toEqual([{ id: 'call-start', name: 'start_session' }]);
    if (!snapshot) throw new Error('The snapshot was not captured');
    const child = SessionManager.create(dir, dir);
    writeSessionForkSnapshot(child, snapshot, {
      skipSessionInfo: true,
      toolResultText: '[synthetic]',
    });
    const results = child.getBranch().flatMap((entry) => (
      entry.type === 'message' && entry.message.role === 'toolResult' ? [entry.message.toolCallId] : []
    ));
    expect(results).toEqual(['call-read', 'call-start']);
  });

  test('keeps pre-summary messages and target session headers when replaying branch_summary', () => {
    const dir = tempDir();
    const parent = SessionManager.create(dir, dir);
    const root = parent.appendMessage(user('root keep', 1));
    const abandoned = parent.appendMessage(user('abandoned branch', 2));
    parent.branch(root);
    parent.branchWithSummary(root, 'Summary of abandoned branch');
    parent.appendMessage(user('after summary', 3));
    expect(abandoned).toBeTruthy();

    const snapshot = captureSessionForkSnapshot(parent, null);
    if (!snapshot) throw new Error('The snapshot was not captured');
    const child = SessionManager.create(dir, dir);
    child.appendSessionInfo('Child shell');
    child.appendCustomEntry('pialo:session-lineage', { version: 1, kind: 'subsession', parentSessionId: 'p1' });
    writeSessionForkSnapshot(child, snapshot, {
      skipSessionInfo: true,
      toolResultText: '[synthetic]',
    });
    const branch = child.getBranch();
    const text = JSON.stringify(branch);
    expect(text).toContain('Child shell');
    expect(text).toContain('pialo:session-lineage');
    expect(text).toContain('root keep');
    expect(text).toContain('Summary of abandoned branch');
    expect(text).toContain('after summary');
  });
});

describe('the visible subsession fork boundary', () => {
  test('marks a fork point once and drops an inherited boundary on a second copy', () => {
    const dir = tempDir();
    const source = SessionManager.create(dir, dir);
    source.appendMessage(user('inherited question', 1));
    appendSubsessionForkBoundary(source);
    source.appendMessage(user('new question', 2));

    const boundary = source.getEntries().find((entry) => entry.type === 'custom' && entry.customType === SUBSESSION_FORK_ENTRY_TYPE);
    expect(boundary).toMatchObject({ type: 'custom', customType: SUBSESSION_FORK_ENTRY_TYPE, data: { version: 1, anchorId: null } });

    const copy = SessionManager.create(dir, dir);
    copySessionBranchEntries(copy, source.getBranch());
    const copied = copy.getEntries();
    expect(copied.some((entry) => entry.type === 'custom' && entry.customType === SUBSESSION_FORK_ENTRY_TYPE)).toBe(false);
    const text = JSON.stringify(copied);
    expect(text).toContain('inherited question');
    expect(text).toContain('new question');
  });
});
