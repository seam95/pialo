import { describe, expect, test } from 'vitest';
import type { SessionEntry, ToolInfo } from '@earendil-works/pi-coding-agent';

import { WIRE_FRAME_BUDGET_BYTES, WIRE_RPC_ENVELOPE_SLACK_BYTES, utf8Bytes } from './wire-frame-budget.js';
import { createImageStore } from './image-store.js';
import { buildSessionContextRequest, type ContextRequestSessionInput } from './context-request.js';

const cwd = '/repo';
const start = Date.parse('2026-12-01T10:00:00.000Z');
const at = (offsetSeconds: number) => new Date(start + offsetSeconds * 1_000).toISOString();

function toolInfo(name: string, description: string, parameters: ToolInfo['parameters'] = { type: 'object' }): ToolInfo {
  return {
    name,
    description,
    parameters,
    exposure: 'direct',
    sourceInfo: { path: `/tools/${name}.ts`, source: 'builtin', scope: 'temporary', origin: 'top-level' },
  } satisfies ToolInfo;
}

const bashTool = toolInfo('bash', 'Run a command', { type: 'object', properties: { command: { type: 'string' } } });

function systemEntry(
  id: string,
  parentId: string | null,
  content: string,
  extra: { sections?: Record<string, string>; toolsAdded?: ToolInfo[] } = {},
  offset = 0,
): SessionEntry {
  // SAFETY: the fixture builds a system message with the sections and tool declarations the projector reads.
  return {
    type: 'message',
    id,
    parentId,
    timestamp: at(offset),
    message: { role: 'system', content, timestamp: start + offset * 1_000, ...extra },
  // SAFETY: the fixture supplies the entry fields the projector reads.
  } as SessionEntry;
}

function userEntry(id: string, parentId: string | null, text: string, offset = 0): SessionEntry {
  // SAFETY: the fixture builds a user message with the role, content and timestamp the projector reads.
  return {
    type: 'message',
    id,
    parentId,
    timestamp: at(offset),
    message: { role: 'user', content: text, timestamp: start + offset * 1_000 },
  } satisfies SessionEntry;
}

function assistantEntry(
  id: string,
  parentId: string | null,
  content: unknown[],
  options: { input?: number; cacheRead?: number; output?: number; stopReason?: string; offset?: number } = {},
): SessionEntry {
  const offset = options.offset ?? 0;
  // SAFETY: the fixture builds an assistant message with the fields the projector reads.
  return {
    type: 'message',
    id,
    parentId,
    timestamp: at(offset),
    message: {
      role: 'assistant',
      content,
      api: 'anthropic-messages',
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
      usage: {
        input: options.input ?? 1_000,
        output: options.output ?? 20,
        cacheRead: options.cacheRead ?? 4_000,
        cacheWrite: 100,
        totalTokens: (options.input ?? 1_000) + (options.cacheRead ?? 4_000) + 100 + (options.output ?? 20),
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.02 },
      },
      stopReason: options.stopReason ?? 'stop',
      timestamp: start + offset * 1_000,
    },
  } as SessionEntry;
}

function toolResultEntry(
  id: string,
  parentId: string | null,
  toolCallId: string,
  toolName: string,
  text: string,
  offset = 0,
): SessionEntry {
  // SAFETY: the fixture builds a tool result with the fields the projector pairs with its call.
  return {
    type: 'message',
    id,
    parentId,
    timestamp: at(offset),
    message: {
      role: 'toolResult',
      toolCallId,
      toolName,
      content: [{ type: 'text', text }],
      isError: false,
      timestamp: start + offset * 1_000,
    },
  } satisfies SessionEntry;
}

function makeSession(
  branch: SessionEntry[],
  overrides: Partial<ContextRequestSessionInput> = {},
): ContextRequestSessionInput {
  return {
    sessionId: 'session-1',
    model: { id: 'claude-sonnet-4-6', provider: 'anthropic', contextWindow: 200_000 },
    routedModel: undefined,
    systemPrompt: '',
    resourceLoader: {
      getAgentsFiles: () => ({ agentsFiles: [{ path: '/repo/AGENTS.md', content: 'Project rule' }] }),
    },
    sessionManager: {
      getBranch: () => branch,
      getLeafId: () => branch[branch.length - 1]?.id ?? null,
    },
    getAllTools: () => [bashTool],
    getContextUsage: () => ({ tokens: 9_000, contextWindow: 200_000, percent: 4.5 }),
    ...overrides,
  };
}

const images = createImageStore();

describe('buildSessionContextRequest', () => {
  test('builds the current request with prefix blocks, conversation blocks, and snapshot-level tool schemas', () => {
    const branch = [
      systemEntry('s1', null, 'Base prompt', { sections: { preamble: 'Follow the rules.' }, toolsAdded: [bashTool] }, 1),
      userEntry('u1', 's1', 'List files', 2),
      assistantEntry('a1', 'u1', [{ type: 'toolCall', id: 'call-1', name: 'bash', arguments: { command: 'ls' } }], { offset: 3 }),
      toolResultEntry('t1', 'a1', 'call-1', 'bash', 'a.txt', 4),
      assistantEntry('a2', 't1', [{ type: 'text', text: 'One file' }], { offset: 5 }),
    ];
    const snapshot = buildSessionContextRequest(makeSession(branch), cwd, images);

    expect(snapshot.selectedStepId).toBe('current');
    expect(snapshot.items.map((item) => item.kind)).toEqual([
      'system_prompt',
      'prompt_sections',
      'instruction_files',
      'tool_definitions',
      'user',
      'assistant',
      'tool_result',
      'assistant',
    ]);
    const toolResult = snapshot.items.find((item) => item.kind === 'tool_result');
    expect(toolResult).toMatchObject({ toolCallId: 'call-1', toolName: 'bash', toolResult: 'a.txt' });
    expect(toolResult?.toolArgs).toEqual({ command: 'ls' });
    expect(snapshot.toolSchemas.bash?.description).toBe('Run a command');
    expect(snapshot.toolSchemas.bash?.parameters).toEqual({
      type: 'object',
      properties: { command: { type: 'string' } },
    });
    const assistantItems = snapshot.items.filter((item) => item.kind === 'assistant');
    expect(assistantItems.map((item) => item.isNew)).toEqual([false, true]);
    expect(assistantItems[1]?.title).toBe(`Step ${(snapshot.steps[snapshot.steps.length - 1]?.index ?? 0) + 1}`);
    expect(snapshot.items.find((item) => item.kind === 'instruction_files')?.content).toContain('/repo/AGENTS.md');
  });

  test('projects a historical assistant step from its parent and keeps the historical tool declarations', () => {
    const historicalTool = toolInfo('read', 'Read a file');
    const branch = [
      systemEntry('s1', null, 'Base prompt', { toolsAdded: [historicalTool] }, 1),
      userEntry('u1', 's1', 'First question', 2),
      assistantEntry('a1', 'u1', [{ type: 'text', text: 'First answer' }], { offset: 3 }),
      userEntry('u2', 'a1', 'Second question', 4),
      assistantEntry('a2', 'u2', [{ type: 'text', text: 'Second answer' }], { offset: 5 }),
    ];
    const session = makeSession(branch, { getAllTools: () => [toolInfo('new_tool', 'Added later')] });
    const snapshot = buildSessionContextRequest(session, cwd, images, 'a2');

    const text = snapshot.items.flatMap((item) => [item.content ?? '', item.toolResult ?? '']).join('\n');
    expect(text).not.toContain('Second answer');
    expect(text).toContain('First answer');
    expect(text).toContain('Second question');
    expect(snapshot.selectedStepId).toBe('a2');
    expect(snapshot.totalTokens).toBe(5_100);
    expect(Object.keys(snapshot.toolSchemas)).toEqual(['read']);
    expect(snapshot.items.filter((item) => item.category !== 'system' && item.category !== 'tool_def').map((item) => item.isNew))
      .toEqual([false, true, true]);
  });

  test('falls back to the runtime tool set for a historical step without declarations', () => {
    const branch = [
      userEntry('u1', null, 'Question without a system prompt', 1),
      assistantEntry('a1', 'u1', [{ type: 'text', text: 'Answer' }], { offset: 2 }),
    ];
    const session = makeSession(branch, {
      systemPrompt: 'Current runtime prompt',
      getAllTools: () => [toolInfo('read', 'Read a file')],
    });
    const snapshot = buildSessionContextRequest(session, cwd, images, 'a1');

    expect(snapshot.toolSchemas.read?.description).toBe('Read a file');
    expect(snapshot.items.some((item) => item.kind === 'system_prompt')).toBe(false);
  });

  test('treats a missing parent entry as an empty baseline', () => {
    const branch = [
      systemEntry('s1', null, 'Base prompt', {}, 1),
      assistantEntry('a1', 'missing-parent', [{ type: 'text', text: 'Answer' }], { offset: 2 }),
    ];
    const snapshot = buildSessionContextRequest(makeSession(branch), cwd, images, 'a1');

    expect(snapshot.items.filter((item) => item.category !== 'system' && item.category !== 'tool_def')).toEqual([]);
    expect(snapshot.totalTokens).toBe(5_100);
  });

  test('uses the compaction projection, skips the duplicated system message, and filters excluded bash output', () => {
    const compactionSystem = {
      role: 'system',
      content: 'Compacted prefix',
      timestamp: start,
    };
    // SAFETY: the fixture supplies the compaction fields the projector reads.
    const compactionEntry = {
      type: 'compaction',
      id: 'c1',
      parentId: 'a1',
      timestamp: at(4),
      summary: 'Compacted summary text',
      firstKeptEntryId: 'u1',
      tokensBefore: 50_000,
      systemMessage: compactionSystem,
    } as SessionEntry;
    // SAFETY: the fixture supplies the bash execution fields the projector filters on.
    const excludedBashEntry = {
      type: 'message',
      id: 'b1',
      parentId: 'c1',
      timestamp: at(5),
      message: {
        role: 'bashExecution',
        command: 'echo hidden',
        output: 'hidden',
        exitCode: 0,
        cancelled: false,
        truncated: false,
        excludeFromContext: true,
        timestamp: start + 5_000,
      },
    } as SessionEntry;
    // SAFETY: the fixture supplies the bash execution fields the projector reads.
    const includedBashEntry = {
      type: 'message',
      id: 'b2',
      parentId: 'b1',
      timestamp: at(6),
      message: {
        role: 'bashExecution',
        command: 'echo shown',
        output: 'shown',
        exitCode: 0,
        cancelled: false,
        truncated: false,
        timestamp: start + 6_000,
      },
    } as SessionEntry;
    const branch: SessionEntry[] = [
      systemEntry('s1', null, 'Original prefix', {}, 1),
      userEntry('u1', 's1', 'Old question', 2),
      assistantEntry('a1', 'u1', [{ type: 'text', text: 'Old answer' }], { offset: 3 }),
      compactionEntry,
      excludedBashEntry,
      includedBashEntry,
    ];
    const snapshot = buildSessionContextRequest(makeSession(branch), cwd, images);

    expect(snapshot.items.filter((item) => item.kind === 'system_prompt')).toHaveLength(1);
    expect(snapshot.items.find((item) => item.kind === 'system_prompt')?.content).toBe('Compacted prefix');
    expect(snapshot.items.find((item) => item.kind === 'compaction_summary')?.content).toBe('Compacted summary text');
    expect(snapshot.compacted).toBe(true);
    const allText = snapshot.items.flatMap((item) => [item.content ?? '', item.toolResult ?? '']).join('\n');
    expect(allText).not.toContain('hidden');
    expect(allText).toContain('shown');
    expect(snapshot.items.find((item) => item.content === 'echo shown\nshown')?.category).toBe('user');

    const compactionStep = buildSessionContextRequest(makeSession(branch), cwd, images, 'c1');
    expect(compactionStep.selectedStepId).toBe('c1');
    expect(compactionStep.items.find((item) => item.kind === 'compaction_summary')).toBeDefined();
  });

  test('projects image references and strips non-model fields from raw entries', () => {
    // SAFETY: the fixture supplies the user message with the image block the projector rewrites.
    const imageEntry = {
      type: 'message',
      id: 'u1',
      parentId: 's1',
      timestamp: at(2),
      message: {
        role: 'user',
        content: [
          { type: 'image', data: 'aGVsbG8=', mimeType: 'image/png' },
          { type: 'text', text: 'Look at this' },
        ],
        timestamp: start + 2_000,
      },
    } as SessionEntry;
    // SAFETY: the fixture supplies the assistant message with the non-model fields the projector strips.
    const assistantWithExtras = {
      type: 'message',
      id: 'a1',
      parentId: 'u1',
      timestamp: at(3),
      message: {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'Let me look', thinkingSignature: 'opaque-signature' },
          { type: 'text', text: 'I see it' },
          { type: 'toolCall', id: 'call-1', name: 'bash', arguments: {}, thoughtSignature: 'opaque-call' },
        ],
        api: 'anthropic-messages',
        provider: 'anthropic',
        model: 'claude-sonnet-4-6',
        usage: {
          input: 1_000,
          output: 20,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 1_020,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: 'toolUse',
        nestedCalls: { call: { structuredContent: { hidden: true } } },
        structuredContent: { hidden: true },
        details: { hidden: true },
        timestamp: start + 3_000,
      },
    } as SessionEntry;
    const branch = [
      systemEntry('s1', null, 'Base prompt', {}, 1),
      imageEntry,
      assistantWithExtras,
    ];
    const snapshot = buildSessionContextRequest(makeSession(branch), cwd, images);
    const raw = JSON.stringify(snapshot.items.map((item) => item.raw));

    expect(raw).not.toContain('aGVsbG8=');
    expect(raw).not.toContain('opaque-signature');
    expect(raw).not.toContain('opaque-call');
    expect(raw).not.toContain('structuredContent');
    expect(raw).not.toContain('nestedCalls');
    expect(raw).not.toContain('details');
    expect(snapshot.items.find((item) => item.kind === 'assistant')?.thinking).toBe('Let me look');
  });

  test('truncates oversized strings and keeps the final frame inside the wire budget', () => {
    const oversized = userEntry('u1', 's1', 'x'.repeat(70_000), 2);
    const small = buildSessionContextRequest(makeSession([systemEntry('s1', null, 'Base', {}, 1), oversized]), cwd, images);
    const userItem = small.items.find((item) => item.kind === 'user');
    expect(userItem?.truncated).toBe(true);
    expect(userItem?.content?.endsWith('[truncated for wire transport]')).toBe(true);
    expect(utf8Bytes(userItem?.content ?? '')).toBeLessThanOrEqual(64 * 1024);

    const branch: SessionEntry[] = [systemEntry('s0', null, 'Base', {}, 0)];
    let parent = 's0';
    for (let index = 0; index < 3_000; index += 1) {
      const id = `u${index}`;
      branch.push(userEntry(id, parent, 'y'.repeat(6_000), index + 1));
      parent = id;
    }
    const snapshot = buildSessionContextRequest(makeSession(branch), cwd, images);
    const budget = WIRE_FRAME_BUDGET_BYTES - WIRE_RPC_ENVELOPE_SLACK_BYTES;
    expect(utf8Bytes(JSON.stringify(snapshot))).toBeLessThanOrEqual(budget);
    expect(snapshot.truncated).toBe(true);
  });

  test('refuses a step id that is not on the branch', () => {
    const branch = [systemEntry('s1', null, 'Base', {}, 1), userEntry('u1', 's1', 'Hello', 2)];
    try {
      buildSessionContextRequest(makeSession(branch), cwd, images, 'missing');
      throw new Error('expected an error');
    } catch (error) {
      expect(error).toMatchObject({ code: 'ENTRY_NOT_FOUND' });
    }
  });
});
