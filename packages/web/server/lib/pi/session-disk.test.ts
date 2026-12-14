import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { SessionManager } from '@earendil-works/pi-coding-agent';
import type { TranscriptMessage } from '@pialo/contracts';

import { createSessionDisk, paginateTranscript } from './session-disk.js';
import { createSessionLifecycle } from './session-lifecycle.js';
import { utf8Bytes, WIRE_MESSAGE_BUDGET_BYTES, WIRE_TRUNCATION_MARKER } from './wire-frame-budget.js';

// SAFETY: the fixture supplies every field the transcript union reads for an assistant message.
const assistantCall = (toolCallId: string): TranscriptMessage => ({
  role: 'assistant',
  content: [{ type: 'toolCall', id: toolCallId, name: 'stage7_huge', arguments: {} }],
  api: 'openai-completions',
  provider: 'custom',
  model: 'test-model',
  usage: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
  stopReason: 'toolUse',
  timestamp: 1,
  entryId: 'entry-assistant',
} as TranscriptMessage);

// SAFETY: the fixture supplies every field the transcript union reads for a tool result.
const hugeToolResult = (toolCallId: string, textBytes: number): TranscriptMessage => ({
  role: 'toolResult',
  toolCallId,
  toolName: 'stage7_huge',
  content: [{ type: 'text', text: 'x'.repeat(textBytes) }],
  isError: false,
  timestamp: 2,
  entryId: 'entry-result',
} as TranscriptMessage);

describe('transcript pagination wire budget', () => {
  test('an oversized tool result is truncated in place and keeps its tool call pairing', () => {
    const toolCallId = 'call-oversized';
    const messages = [assistantCall(toolCallId), hugeToolResult(toolCallId, WIRE_MESSAGE_BUDGET_BYTES + 1024)];
    const page = paginateTranscript(messages, {});
    expect(page.messages).toHaveLength(2);
    const [call, result] = page.messages;
    expect(call?.role).toBe('assistant');
    expect(result?.role).toBe('toolResult');
    if (result?.role !== 'toolResult') throw new Error('expected a tool result');
    expect(result.toolCallId).toBe(toolCallId);
    expect(result.entryId).toBe('entry-result');
    const text = Array.isArray(result.content) && result.content[0]?.type === 'text'
      ? result.content[0].text
      : '';
    expect(text.endsWith(WIRE_TRUNCATION_MARKER.trim()) || text.includes(WIRE_TRUNCATION_MARKER)).toBe(true);
    for (const message of page.messages) {
      expect(utf8Bytes(JSON.stringify(message))).toBeLessThanOrEqual(WIRE_MESSAGE_BUDGET_BYTES);
    }
    expect(page.hasMore).toBe(false);
  });

  test('a page below the per-message cap stays untouched', () => {
    const messages = [assistantCall('call-small'), hugeToolResult('call-small', 1024)];
    const page = paginateTranscript(messages, {});
    const result = page.messages[1];
    if (result?.role !== 'toolResult') throw new Error('expected a tool result');
    const text = Array.isArray(result.content) && result.content[0]?.type === 'text'
      ? result.content[0].text
      : '';
    expect(text).toBe('x'.repeat(1024));
    expect(page.oldestEntryId).toBe('entry-assistant');
  });

  test('the newest group is selected under a limit and still fits the wire budget', () => {
    const messages = [
      assistantCall('call-old'),
      hugeToolResult('call-old', WIRE_MESSAGE_BUDGET_BYTES + 1),
      assistantCall('call-new'),
      hugeToolResult('call-new', WIRE_MESSAGE_BUDGET_BYTES + 1),
    ];
    const page = paginateTranscript(messages, { limit: 2 });
    expect(page.messages).toHaveLength(2);
    expect(page.messages[0]?.role).toBe('assistant');
    expect(page.messages[1]?.role).toBe('toolResult');
    expect(page.hasMore).toBe(true);
    for (const message of page.messages) {
      expect(utf8Bytes(JSON.stringify(message))).toBeLessThanOrEqual(WIRE_MESSAGE_BUDGET_BYTES);
    }
  });
});

describe('reading a session branch without mounting it', () => {
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  let root = '';
  let directory = '';

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-session-disk-branch-'));
    directory = path.join(root, 'project');
    fs.mkdirSync(directory, { recursive: true });
    process.env.PI_CODING_AGENT_DIR = path.join(root, 'agent');
  });

  afterEach(() => {
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('a branch with a dangling ToolWrite call is read without repairing the transcript', async () => {
    const manager = SessionManager.create(directory);
    manager.appendMessage({ role: 'user', content: 'Persist this', timestamp: 1 });
    // SAFETY: the fixture supplies every field the persisted assistant message reads.
    manager.appendMessage({
      role: 'assistant',
      content: [{ type: 'toolCall', id: 'call-todo', name: 'TodoWrite', arguments: { todos: [] } }],
      api: 'openai-completions',
      provider: 'custom',
      model: 'test-model',
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: 'toolUse',
      timestamp: 2,
    } as never);
    const file = manager.getSessionFile();
    if (!file) throw new Error('the fixture session was not persisted');
    const before = fs.statSync(file).size;
    const disk = createSessionDisk({
      lifecycle: createSessionLifecycle(),
      validateDirectoryPath: async (candidate) => ({ ok: true, directory: candidate }),
      buildSettings: () => { throw new Error('not used by a branch read'); },
      getGeneration: async () => { throw new Error('not used by a branch read'); },
      readArchivedSessions: async () => ({ ok: true, archivedAtById: new Map() }),
    });

    const branch = await disk.readSessionBranch(manager.getSessionId(), directory);

    expect(branch.filter((entry) => entry.type === 'message')).toHaveLength(2);
    expect(fs.statSync(file).size).toBe(before);
  });
});

describe('relocating a session to another directory', () => {
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  let root = '';
  let source = '';
  let destination = '';

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-session-relocate-'));
    source = path.join(root, 'checkout');
    destination = path.join(root, 'project');
    fs.mkdirSync(source, { recursive: true });
    fs.mkdirSync(destination, { recursive: true });
    process.env.PI_CODING_AGENT_DIR = path.join(root, 'agent');
  });

  afterEach(() => {
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
    fs.rmSync(root, { recursive: true, force: true });
  });

  const createDisk = () => createSessionDisk({
    lifecycle: createSessionLifecycle(),
    validateDirectoryPath: async (candidate) => ({ ok: true, directory: candidate }),
    buildSettings: () => { throw new Error('not used by a branch read'); },
    getGeneration: async () => { throw new Error('not used by a branch read'); },
    readArchivedSessions: async () => ({ ok: true, archivedAtById: new Map() }),
  });

  test('rewrites the header and keeps the message history in the destination', async () => {
    const manager = SessionManager.create(source);
    manager.appendMessage({ role: 'user', content: 'keep this message', timestamp: 1 });
    const sessionId = manager.getSessionId();
    const sourceFile = manager.getSessionFile();
    if (!sourceFile) throw new Error('the fixture session was not persisted');

    const moved = await createDisk().relocateSessionDirectory({
      sessionId,
      sourceDirectory: source,
      destinationDirectory: destination,
    });

    expect(moved.to).toBe(destination);
    expect(fs.existsSync(sourceFile)).toBe(false);
    const targetFile = SessionManager.findById(destination, sessionId);
    if (!targetFile) throw new Error('the relocated session was not found');
    const lines = String(fs.readFileSync(targetFile, 'utf8')).trim().split('\n');
    const firstLine = lines[0] ?? '';
    expect(JSON.parse(firstLine)).toMatchObject({ type: 'session', id: sessionId, cwd: destination });
    expect(lines.some((line) => line.includes('"customType":"pialo.session.directory-relocation"'))).toBe(true);

    const branch = await createDisk().readSessionBranch(sessionId, destination);
    expect(branch.some((entry) => entry.type === 'message')).toBe(true);
  });

  test('lists sessions under the requested roots only', async () => {
    const manager = SessionManager.create(source);
    manager.appendMessage({ role: 'user', content: 'inside', timestamp: 1 });
    const disk = createDisk();

    const listed = await disk.listSessionsUnderRoots([root]);
    expect(listed.map((entry) => entry.sessionId)).toContain(manager.getSessionId());
    expect(await disk.listSessionsUnderRoots([path.join(root, 'elsewhere')])).toEqual([]);
  });

  test('leaves the source in place when the session is unknown', async () => {
    await expect(createDisk().relocateSessionDirectory({
      sessionId: 'missing-session',
      sourceDirectory: source,
      destinationDirectory: destination,
    })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
  });

  test('reads the current turn reply with its messageId and stops at a trailing user turn', async () => {
    const manager = SessionManager.create(source);
    const sessionId = manager.getSessionId();
    manager.appendMessage({ role: 'user', content: 'first prompt', timestamp: 100 });
    manager.appendMessage({
      role: 'assistant',
      content: [{ type: 'text', text: 'First **answer**' }],
      api: 'openai-completions',
      provider: 'custom',
      model: 'test-model',
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason: 'stop',
      timestamp: 200,
    });

    const disk = createDisk();
    expect(await disk.readLastAssistantReply(source, sessionId)).toEqual({
      text: 'First **answer**',
      messageId: `pi:${sessionId}:200:assistant`,
    });

    manager.appendMessage({ role: 'user', content: 'second prompt that fails before a reply', timestamp: 300 });
    expect(await disk.readLastAssistantReply(source, sessionId)).toEqual({ text: '' });
  });
});
