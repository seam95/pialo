import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import type { WireJson } from '@pialo/contracts';

import { extractUsageFromFile } from './extract.js';

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-usage-extract-'));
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

function writeSession(entries: WireJson[], name = 'ses_fixture'): string {
  const file = path.join(tempDir(), `${name}.jsonl`);
  fs.writeFileSync(file, `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`);
  return file;
}

const iso = (ms: number): string => new Date(ms).toISOString();

type HeaderOverrides = {
  parentSession?: string;
  timestamp?: string;
  id?: string;
  cwd?: string;
};

type UsageOverrides = {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  reasoning?: number;
};

type AssistantOverrides = {
  stopReason?: string;
  content?: WireJson[];
  usage?: WireJson;
  thinkingLevel?: string;
};

type ToolResultOverrides = {
  content?: WireJson[];
  isError?: boolean;
  durationMs?: number;
};

const header = (overrides: HeaderOverrides = {}): WireJson => ({
  type: 'session',
  version: 3,
  id: 'ses_fixture',
  timestamp: iso(1_000),
  cwd: '/project',
  ...overrides,
});

const usage = (overrides: UsageOverrides = {}): WireJson => ({
  input: 10,
  output: 20,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 30,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.01 },
  ...overrides,
});

const userEntry = (id: string, parentId: string | null, text: string, ts: number): WireJson => ({
  type: 'message',
  id,
  parentId,
  timestamp: iso(ts),
  message: { role: 'user', content: text, timestamp: ts },
});

const assistantEntry = (
  id: string,
  parentId: string | null,
  ts: number,
  overrides: AssistantOverrides = {},
): WireJson => ({
  type: 'message',
  id,
  parentId,
  timestamp: iso(ts),
  message: {
    role: 'assistant',
    api: 'openai-completions',
    provider: 'anthropic',
    model: 'claude-sonnet-4',
    stopReason: 'stop',
    timestamp: ts,
    usage: usage(),
    content: [{ type: 'text', text: 'answer' }],
    ...overrides,
  },
});

const toolResultEntry = (
  id: string,
  parentId: string | null,
  ts: number,
  toolCallId: string,
  overrides: ToolResultOverrides = {},
): WireJson => ({
  type: 'message',
  id,
  parentId,
  timestamp: iso(ts),
  message: {
    role: 'toolResult',
    toolCallId,
    toolName: 'read',
    content: [{ type: 'text', text: 'result' }],
    isError: false,
    timestamp: ts,
    ...overrides,
  },
});

const toolCall = (id: string, name = 'read'): WireJson => ({
  type: 'toolCall',
  id,
  name,
  arguments: {},
});

const load = async (entries: WireJson[], options: { kind?: 'session' | 'subagent' } = {}) => {
  const file = writeSession(entries);
  const extracted = await extractUsageFromFile(file, {
    kind: options.kind ?? 'session',
    ownerSessionId: null,
  });
  if (!extracted) throw new Error('The fixture session was not extracted');
  return extracted;
};

describe('reading one Pi transcript', () => {
  test('collects all four usage sources and sanitizes damaged values', async () => {
    const extracted = await load([
      header(),
      userEntry('u1', null, 'first question', 2_000),
      assistantEntry('a1', 'u1', 3_000, {
        stopReason: 'toolUse',
        content: [toolCall('call-1')],
        usage: usage({ reasoning: 5 }),
      }),
      toolResultEntry('r1', 'a1', 3_100, 'call-1', { durationMs: 120 }),
      { type: 'usage', id: 'x1', parentId: 'r1', timestamp: iso(3_200), kind: 'cache_warm', provider: 'openai', model: 'gpt-5', usage: usage({ input: 1, output: 2 }) },
      { type: 'compaction', id: 'c1', parentId: 'x1', timestamp: iso(3_300), summary: 's', firstKeptEntryId: 'u1', tokensBefore: 3, usage: usage({ input: 4, output: 5 }) },
      { type: 'branch_summary', id: 'b1', parentId: 'c1', timestamp: iso(3_400), fromId: 'u1', summary: 's', usage: usage({ input: 6, output: 7 }) },
      assistantEntry('a2', 'b1', 3_500, { stopReason: 'error' }),
      assistantEntry('a3', 'a2', 3_600, { usage: usage({ input: -5, output: Number.NaN, cacheRead: 3 }) }),
      { type: 'message', id: 'broken', parentId: 'a3' },
    ]);

    expect(extracted.kind).toBe('session');
    expect(extracted.sessionId).toBe('ses_fixture');
    expect(extracted.cwd).toBe('/project');
    expect(extracted.promptTimestamps).toEqual([2_000]);
    expect(extracted.usageEvents).toHaveLength(6);
    expect(extracted.usageEvents[0]).toMatchObject({
      ts: 3_000,
      kind: 'step',
      providerID: 'anthropic',
      modelID: 'claude-sonnet-4',
      variant: null,
      input: 10,
      output: 20,
      reasoning: 5,
      cacheRead: 0,
      cacheWrite: 0,
      cost: 0.01,
    });
    expect(extracted.usageEvents[1]).toMatchObject({ kind: 'other', providerID: 'openai', modelID: 'gpt-5', input: 1, output: 2 });
    expect(extracted.usageEvents[2]).toMatchObject({ kind: 'other', input: 4, output: 5 });
    expect(extracted.usageEvents[3]).toMatchObject({ kind: 'other', input: 6, output: 7 });
    expect(extracted.usageEvents[4]).toMatchObject({ kind: 'step', input: 10, output: 20 });
    expect(extracted.usageEvents[5]).toMatchObject({ kind: 'step', input: 0, output: 0, cacheRead: 3 });
    expect(extracted.toolEvents).toEqual([
      { ts: 3_000, name: 'read', status: 'succeeded', durationMs: 120 },
    ]);
  });

  test('skips everything up to a background subagent fork boundary', async () => {
    const extracted = await load([
      header(),
      userEntry('u1', null, 'parent question', 2_000),
      assistantEntry('a1', 'u1', 3_000),
      { type: 'custom', id: 'f1', parentId: 'a1', timestamp: iso(3_100), customType: 'pialo:subagent-fork', data: { version: 1, anchorId: null } },
      userEntry('u2', 'f1', 'delegated task', 4_000),
      assistantEntry('a2', 'u2', 5_000),
    ], { kind: 'subagent' });

    expect(extracted.promptTimestamps).toEqual([4_000]);
    expect(extracted.usageEvents).toHaveLength(1);
    expect(extracted.usageEvents[0]?.ts).toBe(5_000);
  });

  test('skips a copied prefix up to an explicit subsession fork boundary', async () => {
    const extracted = await load([
      header(),
      userEntry('u1', null, 'inherited question', 2_000),
      assistantEntry('a1', 'u1', 3_000),
      { type: 'compaction', id: 'c1', parentId: 'a1', timestamp: iso(3_100), summary: 's', firstKeptEntryId: 'u1', tokensBefore: 3, usage: usage() },
      { type: 'branch_summary', id: 'b1', parentId: 'c1', timestamp: iso(3_200), fromId: 'u1', summary: 's', usage: usage() },
      { type: 'custom', id: 'f1', parentId: 'b1', timestamp: iso(3_300), customType: 'pialo:subsession-fork', data: { version: 1, anchorId: 'a1' } },
      userEntry('u2', 'f1', 'new question', 4_000),
      assistantEntry('a2', 'u2', 5_000),
    ]);

    expect(extracted.promptTimestamps).toEqual([4_000]);
    expect(extracted.usageEvents).toHaveLength(1);
    expect(extracted.usageEvents[0]?.ts).toBe(5_000);
  });

  test('falls back to the last synthetic fork tool result for a legacy subsession', async () => {
    const extracted = await load([
      header(),
      userEntry('u1', null, 'inherited question', 2_000),
      assistantEntry('a1', 'u1', 3_000),
      toolResultEntry('r1', 'a1', 3_100, 'call-1', {
        content: [{ type: 'text', text: '[Forked session context] The parent tool call was omitted in this session; continue with the task in the first user message.' }],
      }),
      assistantEntry('a2', 'r1', 5_000),
    ]);

    expect(extracted.promptTimestamps).toEqual([]);
    expect(extracted.usageEvents).toHaveLength(1);
    expect(extracted.usageEvents[0]?.ts).toBe(5_000);
  });

  test('falls back to the first subsession lineage entry and ignores a later detached one', async () => {
    const extracted = await load([
      header(),
      userEntry('u1', null, 'copied question', 2_000),
      assistantEntry('a1', 'u1', 3_000),
      { type: 'custom', id: 'l1', parentId: 'a1', timestamp: iso(3_500), customType: 'pialo:session-lineage', data: { version: 1, kind: 'subsession', parentSessionId: 'parent-1' } },
      { type: 'custom', id: 'l2', parentId: 'l1', timestamp: iso(3_600), customType: 'pialo:session-lineage', data: { version: 1, kind: 'detached', reason: 'user_fork' } },
      assistantEntry('a2', 'l2', 5_000),
    ]);

    expect(extracted.usageEvents).toHaveLength(1);
    expect(extracted.usageEvents[0]?.ts).toBe(5_000);
  });

  test('falls back to the header timestamp for a manually forked session without markers', async () => {
    const extracted = await load([
      header({ parentSession: 'parent-1', timestamp: iso(4_000) }),
      userEntry('u1', null, 'inherited question', 2_000),
      assistantEntry('a1', 'u1', 3_000),
      userEntry('u2', 'a1', 'the fork point question', 4_000),
      assistantEntry('a2', 'u2', 5_000),
    ]);

    expect(extracted.promptTimestamps).toEqual([]);
    expect(extracted.usageEvents).toHaveLength(1);
    expect(extracted.usageEvents[0]?.ts).toBe(5_000);
  });

  test('uses the largest boundary when a subsession is forked again', async () => {
    const extracted = await load([
      header({ parentSession: 'parent-1', timestamp: iso(4_500) }),
      userEntry('u1', null, 'inherited question', 2_000),
      assistantEntry('a1', 'u1', 3_000),
      { type: 'custom', id: 'f1', parentId: 'a1', timestamp: iso(3_100), customType: 'pialo:subsession-fork', data: { version: 1, anchorId: null } },
      userEntry('u2', 'f1', 'first fork question', 4_000),
      assistantEntry('a2', 'u2', 4_400),
      assistantEntry('a3', 'a2', 5_000),
    ]);

    expect(extracted.promptTimestamps).toEqual([]);
    expect(extracted.usageEvents).toHaveLength(1);
    expect(extracted.usageEvents[0]?.ts).toBe(5_000);
  });

  test('keeps the thinking level of the active branch across a fork', async () => {
    const extracted = await load([
      header(),
      { type: 'thinking_level_change', id: 't1', parentId: null, timestamp: iso(1_500), thinkingLevel: 'high' },
      assistantEntry('a1', 't1', 2_000),
      { type: 'custom', id: 'f1', parentId: 'a1', timestamp: iso(2_100), customType: 'pialo:subsession-fork', data: { version: 1, anchorId: null } },
      assistantEntry('a2', 'f1', 3_000),
      assistantEntry('a3', 'a2', 3_500, { thinkingLevel: 'low' }),
      { type: 'thinking_level_change', id: 't2', parentId: 'a3', timestamp: iso(3_600), thinkingLevel: 'off' },
      assistantEntry('a4', 't2', 4_000),
    ]);

    expect(extracted.usageEvents.map((event) => event.variant)).toEqual(['high', 'low', null]);
  });

  test('does not inherit a thinking level from an abandoned branch', async () => {
    const extracted = await load([
      header(),
      userEntry('u1', null, 'question', 2_000),
      { type: 'thinking_level_change', id: 't1', parentId: 'u1', timestamp: iso(2_100), thinkingLevel: 'high' },
      assistantEntry('a1', 't1', 3_000),
      { type: 'thinking_level_change', id: 't2', parentId: 'u1', timestamp: iso(3_100), thinkingLevel: 'medium' },
      assistantEntry('a2', 't2', 4_000),
    ]);

    expect(extracted.usageEvents.map((event) => event.variant)).toEqual(['high', 'medium']);
  });

  test('pairs tool calls with results from anywhere after the fork boundary', async () => {
    const extracted = await load([
      header(),
      { type: 'custom', id: 'f1', parentId: null, timestamp: iso(1_050), customType: 'pialo:subsession-fork', data: { version: 1, anchorId: null } },
      userEntry('u1', 'f1', 'question', 1_000),
      assistantEntry('a1', 'u1', 2_000, {
        stopReason: 'toolUse',
        content: [toolCall('late', 'bash'), toolCall('missing', 'read'), toolCall('failed', 'edit'), toolCall('ignored', 'write')],
      }),
      toolResultEntry('r1', 'a1', 9_000, 'late', { durationMs: 50 }),
      toolResultEntry('r2', 'a1', 9_100, 'failed', { isError: true, durationMs: 75 }),
      toolResultEntry('r3', 'a1', 9_200, 'ignored', {
        content: [{ type: 'text', text: '[Forked session context] The parent tool call was omitted in this session; continue with the task in the first user message.' }],
      }),
    ]);

    expect(extracted.toolEvents).toEqual([
      { ts: 2_000, name: 'bash', status: 'succeeded', durationMs: 50 },
      { ts: 2_000, name: 'read', status: 'unfinished', durationMs: null },
      { ts: 2_000, name: 'edit', status: 'failed', durationMs: 75 },
      { ts: 2_000, name: 'write', status: 'unfinished', durationMs: null },
    ]);
  });

  test('ignores a file that is not a Pi session', async () => {
    const file = writeSession([{ type: 'message', id: 'x' }]);
    await expect(extractUsageFromFile(file, { kind: 'session', ownerSessionId: null })).resolves.toBeNull();
  });
});
