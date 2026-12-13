import { describe, expect, test } from 'bun:test';

import type { AssistantMessage, Part, ToolInput } from '@/lib/pi/model';

import {
  aggregateCommandActivity,
  aggregateFileActivity,
  computeSessionTelemetrySummary,
  mergeContextEvents,
  readAssistantUsage,
  type SessionMessageRecord,
} from './contextInspectorModel';

const baseMessage = { id: '', sessionID: 'session', time: { created: 1_000 } };

type AssistantRecord = { info: AssistantMessage; parts: Part[] };

const assistantRecord = (
  id: string,
  tokens: { input: number; output: number; cacheRead?: number; cacheWrite?: number; reasoning?: number },
  parts: Part[] = [],
  createdAt = 1_000,
): AssistantRecord => {
  const cacheRead = tokens.cacheRead ?? 0;
  const cacheWrite = tokens.cacheWrite ?? 0;
  const message: AssistantMessage = {
    ...baseMessage,
    id,
    role: 'assistant',
    time: { created: createdAt, completed: createdAt + 500 },
    agent: 'build',
    providerID: 'anthropic',
    modelID: 'claude-sonnet-4-6',
    tokens: {
      input: tokens.input,
      output: tokens.output,
      cacheRead,
      cacheWrite,
      reasoning: tokens.reasoning,
      total: tokens.input + tokens.output + cacheRead + cacheWrite,
    },
  };
  return { info: message, parts };
};

const userRecord = (id: string, text: string, skills?: Array<{ id: string; name: string }>): SessionMessageRecord => ({
  info: {
    ...baseMessage,
    id,
    role: 'user',
    time: { created: 900 },
    skills,
  },
  parts: [{
    id: `${id}:text`,
    sessionID: 'session',
    messageID: id,
    type: 'text',
    text,
  }],
});

const completedToolPart = (id: string, tool: string, input: ToolInput, output = ''): Part => ({
  id,
  sessionID: 'session',
  messageID: 'assistant',
  type: 'tool',
  callID: id,
  tool,
  state: { status: 'completed', input, output, time: { start: 10, end: 20 } },
});

const failedToolPart = (id: string, tool: string, input: ToolInput, error: string, end: number): Part => ({
  id,
  sessionID: 'session',
  messageID: 'assistant',
  type: 'tool',
  callID: id,
  tool,
  state: { status: 'error', input, error, time: { start: 10, end } },
});

describe('context inspector model', () => {
  test('reads the request input as input plus both cache sides and deltas adjacent steps', () => {
    const records = [
      assistantRecord('a1', { input: 100, output: 40, cacheRead: 900, cacheWrite: 50 }),
      assistantRecord('a2', { input: 200, output: 30, cacheRead: 1_000, cacheWrite: 0 }),
    ];
    const usage = readAssistantUsage(records[0].info);
    expect(usage?.requestInput).toBe(1_050);
    expect(usage?.cacheHitPercent).toBeGreaterThan(0);

    const failed = assistantRecord('a3', { input: 500, output: 20 });
    failed.info.finish = 'error';
    expect(readAssistantUsage(failed.info)).toBeNull();
  });

  test('ranks files by estimated context weight and sums edit lines', () => {
    const records = [
      assistantRecord('a1', { input: 10, output: 10 }, [
        completedToolPart('t1', 'read', { path: '/repo/src/a.ts' }, 'x'.repeat(400)),
        completedToolPart('t2', 'read', { path: '/repo/src/a.ts' }, 'x'.repeat(400)),
        {
          id: 't3',
          sessionID: 'session',
          messageID: 'assistant',
          type: 'tool',
          callID: 't3',
          tool: 'edit',
          state: {
            status: 'completed',
            input: { path: '/repo/src/b.ts' },
            output: 'done',
            metadata: { files: [{ file: '/repo/src/b.ts', additions: 3, deletions: 1 }] },
            time: { start: 10, end: 20 },
          },
        },
      ]),
    ];
    const files = aggregateFileActivity(records);
    expect(files[0]).toMatchObject({
      path: '/repo/src/a.ts',
      name: 'a.ts',
      directory: '/repo/src',
      reads: 2,
      edits: 0,
    });
    expect(files[1]).toMatchObject({
      path: '/repo/src/b.ts',
      reads: 0,
      edits: 1,
      addedLines: 3,
      removedLines: 1,
    });
  });

  test('collects shell commands from tool parts and shell messages', () => {
    const records = [
      assistantRecord('a1', { input: 10, output: 10 }, [
        failedToolPart('t1', 'bash', { command: 'npm test' }, 'exit 1', 60),
        completedToolPart('t2', 'bash', { command: 'npm run build' }, 'built'),
      ]),
      {
        info: {
          ...baseMessage,
          id: 's1',
          role: 'shell',
          time: { created: 2_000, completed: 2_500 },
          shellID: 'shell-1',
          command: 'git status',
          status: 'exited',
          exit: 0,
          output: { output: 'clean', cursor: 0, size: 5, truncated: false },
        },
        parts: [],
      } satisfies SessionMessageRecord,
    ];
    const activity = aggregateCommandActivity(records);
    expect(activity.entries.map((entry) => entry.command)).toEqual(['npm test', 'npm run build', 'git status']);
    expect(activity.entries[0]).toMatchObject({ status: 'error', durationMs: 50, program: 'npm' });
    expect(activity.programCounts[0]).toEqual({ program: 'npm', count: 2 });
  });

  test('merges server events with skill loads, newest first', () => {
    const records = [
      userRecord('u1', 'Start', [{ id: 'skill-1', name: 'review' }]),
      assistantRecord('a1', { input: 1_000, output: 10 }),
    ];
    const events = mergeContextEvents(
      [{ id: 'server-1', kind: 'compaction', timestamp: 5_000, tokensBefore: 9_000 }],
      records,
    );
    expect(events.map((event) => event.kind)).toEqual(['compaction', 'skill_load']);
    expect(events.find((event) => event.kind === 'skill_load')?.label).toBe('review');
  });

  test('marks a partially loaded tail and keeps cost out of the loaded window when unknown', () => {
    const records = [userRecord('u1', 'Hello'), assistantRecord('a1', { input: 10, output: 5 })];
    const summary = computeSessionTelemetrySummary(records, 120);
    expect(summary.isPartialTail).toBe(true);
    expect(summary.loadedCount).toBe(2);
    expect(summary.cost).toBeNull();
    expect(computeSessionTelemetrySummary(records, 2).isPartialTail).toBe(false);
  });
});

import type { ContextRequestItem, SessionContextBreakdown, SessionContextRequestSnapshot } from '@pialo/contracts';

import { buildContextBreakdownView } from '@/components/chat/work-status/contextBreakdownView';
import {
  buildOverviewBreakdownGroups,
  buildTrendSeries,
  filterAndSortRequestItems,
  latestCompactionTimestamp,
  resolveRequestTargetFocus,
  summarizeLoadedStepsTiming,
  summarizeRequestItemPreview,
} from './contextInspectorModel';

const richBreakdown = (): SessionContextBreakdown => ({
  model: 'anthropic/claude-sonnet-4-6',
  contextWindow: 200_000,
  usedTokens: 10_000,
  compacted: false,
  measured: true,
  categories: [
    { id: 'messages', kind: 'used', tokens: 4_000 },
    { id: 'system_prompt', kind: 'used', tokens: 1_500 },
    { id: 'system_tools', kind: 'used', tokens: 500 },
    { id: 'mcp_tools', kind: 'used', tokens: 300 },
    { id: 'memory_files', kind: 'used', tokens: 200 },
    { id: 'skills', kind: 'used', tokens: 100 },
    { id: 'mcp_instructions', kind: 'used', tokens: 50 },
    { id: 'free_space', kind: 'free', tokens: 190_000 },
  ],
  memoryFiles: [{ path: '/repo/AGENTS.md', scope: 'project', tokens: 200 }],
  mcpTools: [{ name: 'mcp__github__pr', serverName: 'github', toolName: 'pr', exposure: 'direct', loaded: true, tokens: 300 }],
  mcpInstructions: [{ serverName: 'github', tokens: 50 }],
  skills: [{ name: 'review', path: '/repo/.agents/skills/review/SKILL.md', scope: 'project', tokens: 100 }],
  messageBreakdown: {
    toolResults: 2_500,
    assistantTextAndCalls: 1_200,
    reasoning: 200,
    userAndAttachments: 100,
    topTools: [{ name: 'bash', calls: 3, tokens: 1_800 }],
  },
  systemPromptSections: [{ name: 'base', tokens: 1_200 }, { name: 'pialo-todos', tokens: 300 }],
  systemTools: [{ name: 'bash', exposure: 'direct', loaded: true, tokens: 500 }],
});

describe('overview breakdown model', () => {
  test('groups five colored categories with expandable details and the live delta', () => {
    const breakdown = richBreakdown();
    const view = buildContextBreakdownView(breakdown, 12_000);
    const model = buildOverviewBreakdownGroups(view, breakdown, 2);

    expect(model.groups.map((group) => group.id)).toEqual([
      'tool_results',
      'assistant',
      'system',
      'tool_defs',
      'user',
    ]);
    expect(model.groups.map((group) => group.color)).toEqual([
      'var(--chart-3)',
      'var(--chart-1)',
      'var(--muted-foreground)',
      'var(--chart-5)',
      'var(--chart-2)',
    ]);
    expect(model.freeRow?.tokens).toBe(188_000);
    expect(model.resources.map((group) => [group.id, group.count])).toEqual([
      ['loaded_mcp_tools', 1],
      ['memory_files', 1],
      ['skills', 1],
    ]);
    expect(model.sinceLastUpdateTokens).toBe(2_000);
    expect(model.fallback).toBe(false);
    expect(model.loadedSkillCount).toBe(2);
    const system = model.groups.find((group) => group.id === 'system');
    expect(system?.items.map((item) => item.name)).toEqual([
      'base',
      'pialo-todos',
      '/repo/AGENTS.md',
      'review',
      'github',
    ]);
    const toolDefs = model.groups.find((group) => group.id === 'tool_defs');
    expect(toolDefs?.items.map((item) => item.kind)).toEqual(['system_tool', 'mcp_server']);
    expect(model.groups.find((group) => group.id === 'tool_results')?.items[0]).toMatchObject({
      name: 'bash',
      calls: 3,
    });
  });

  test('hides the split and the percentages for a compacted session', () => {
    const breakdown = { ...richBreakdown(), compacted: true };
    const view = buildContextBreakdownView(breakdown, null);
    const model = buildOverviewBreakdownGroups(view, breakdown, 0);
    expect(model.compacted).toBe(true);
    expect(model.groups).toEqual([]);
  });

  test('collects deferred categories, deferred tool groups, and latest compaction timestamp', () => {
    const breakdown: SessionContextBreakdown = {
      ...richBreakdown(),
      categories: [
        ...richBreakdown().categories,
        { id: 'mcp_tools_deferred', kind: 'deferred', tokens: 27_800 },
        { id: 'system_tools_deferred', kind: 'deferred', tokens: 3_900 },
      ],
      mcpTools: [
        ...richBreakdown().mcpTools,
        { name: 'mcp__github__list', serverName: 'github', toolName: 'list', exposure: 'deferred', loaded: false, tokens: 900 },
      ],
      systemTools: [
        ...(richBreakdown().systemTools ?? []),
        { name: 'docx_edit', exposure: 'deferred', loaded: false, tokens: 1_200 },
      ],
      events: [
        { id: 'c1', kind: 'compaction', timestamp: 1_700_000_000_000 },
        { id: 'c2', kind: 'compaction', timestamp: 1_700_100_000_000 },
      ],
    };
    const view = buildContextBreakdownView(breakdown, null);
    const model = buildOverviewBreakdownGroups(view, breakdown, 1);

    expect(model.deferredRows.map((row) => [row.id, row.tokens])).toEqual([
      ['mcp_tools_deferred', 27_800],
      ['system_tools_deferred', 3_900],
    ]);
    expect(model.resources.map((group) => [group.id, group.count])).toEqual([
      ['loaded_mcp_tools', 1],
      ['memory_files', 1],
      ['skills', 1],
      ['deferred_mcp_tools', 1],
      ['deferred_system_tools', 1],
    ]);
    expect(latestCompactionTimestamp(breakdown, [])).toBe(1_700_100_000_000);
  });

  test('summarizes loaded step duration and average decode rate', () => {
    const summary = summarizeLoadedStepsTiming([
      {
        id: 'step:1',
        stepId: 's1',
        index: 0,
        turn: 1,
        role: 'assistant',
        timestamp: 1_000,
        windowTokens: 5_000,
        delta: null,
        prefixTokens: 2_000,
        assistantTokens: 1_000,
        toolResultTokens: 2_000,
        cacheReadTokens: 4_000,
        cacheWriteTokens: 0,
        uncachedInputTokens: 1_000,
        cacheHitPercent: 80,
        durationMs: 2_000,
        outputTokens: 100,
        cost: 0.01,
        flag: null,
      },
      {
        id: 'step:2',
        stepId: 's2',
        index: 1,
        turn: 1,
        role: 'assistant',
        timestamp: 4_000,
        windowTokens: 6_000,
        delta: 1_000,
        prefixTokens: 2_000,
        assistantTokens: 1_500,
        toolResultTokens: 2_500,
        cacheReadTokens: 5_000,
        cacheWriteTokens: 0,
        uncachedInputTokens: 1_000,
        cacheHitPercent: 83.3,
        durationMs: 3_000,
        outputTokens: 150,
        cost: 0.01,
        flag: null,
      },
    ]);
    expect(summary).toEqual({
      totalDurationMs: 5_000,
      avgTokensPerSecond: 50,
      stepCount: 2,
    });
  });

  test('keeps only distinguishable coarse groups when the server breakdown is missing', () => {
    const breakdown = richBreakdown();
    const view = buildContextBreakdownView(breakdown, null);
    const model = buildOverviewBreakdownGroups(view, null, 1);
    expect(model.fallback).toBe(true);
    expect(model.groups.map((group) => group.id)).toEqual(['assistant', 'system', 'tool_defs']);
    expect(model.groups.every((group) => group.items.length === 0)).toBe(true);
  });
});

describe('trend series model', () => {
  test('prefers server trend steps with their real entry ids and per-step cost', () => {
    const breakdown = {
      ...richBreakdown(),
      trendSteps: [{
        entryId: 'entry-9',
        index: 4,
        turn: 2,
        role: 'assistant' as const,
        label: 'Step 5',
        timestamp: 5_000,
        windowTokens: 9_000,
        delta: 800,
        prefixTokens: 3_000,
        assistantTokens: 1_000,
        toolResultTokens: 5_000,
        cacheReadTokens: 7_000,
        cacheWriteTokens: 500,
        uncachedInputTokens: 1_500,
        cacheHitPercent: 77.8,
        durationMs: 4_200,
        cost: 0.031,
        flag: 'cache_miss' as const,
        missedCost: 0.012,
      }],
    };
    const series = buildTrendSeries([], breakdown);
    expect(series).toHaveLength(1);
    expect(series[0]).toMatchObject({
      id: 'step:entry-9',
      stepId: 'entry-9',
      cost: 0.031,
      flag: 'cache_miss',
      missedCost: 0.012,
    });
  });

  test('falls back to loaded records with the transcript entry id and the completed response time', () => {
    const record = assistantRecord('message-1', { input: 1_000, output: 50, cacheRead: 2_000 });
    record.info.entryID = 'transcript-1';
    record.info.time = { created: 1_000, responseCompleted: 2_500, completed: 3_000 };
    const series = buildTrendSeries([{ info: record.info, parts: [] }], null);
    expect(series[0]).toMatchObject({ stepId: 'transcript-1', durationMs: 1_500, delta: null });
    expect(series[0]?.id).toBe('step:transcript-1');
  });
});

const requestItem = (partial: Partial<ContextRequestItem> & Pick<ContextRequestItem, 'id' | 'category'>): ContextRequestItem => ({
  kind: 'user',
  title: partial.id,
  tokens: 100,
  isNew: false,
  step: 0,
  turn: 0,
  timestamp: 1,
  meta: {},
  ...partial,
});

describe('request inspector model', () => {
  const items: ContextRequestItem[] = [
    requestItem({ id: 'system', category: 'system', kind: 'system_prompt', tokens: 900 }),
    requestItem({ id: 'user-1', category: 'user', tokens: 40, isNew: true }),
    requestItem({ id: 'tool-1', category: 'tool_result', kind: 'tool_result', toolName: 'bash', toolCallId: 'call-1', tokens: 400, isNew: true }),
    requestItem({ id: 'tool-2', category: 'tool_result', kind: 'tool_result', toolName: 'read', toolCallId: 'call-2', tokens: 120, isNew: true }),
    requestItem({ id: 'assistant-1', category: 'assistant', kind: 'assistant', tokens: 60 }),
  ];

  test('filters by category, search query, and new-only, then sorts by size', () => {
    expect(filterAndSortRequestItems(items, { filter: 'user', diffOnly: false, sort: 'order' }).map((item) => item.id))
      .toEqual(['user-1']);
    expect(filterAndSortRequestItems(items, { filter: 'all', diffOnly: true, sort: 'order' }).map((item) => item.id))
      .toEqual(['user-1', 'tool-1', 'tool-2']);
    expect(filterAndSortRequestItems(items, { filter: 'all', diffOnly: false, sort: 'size' }).map((item) => item.id))
      .toEqual(['system', 'tool-1', 'tool-2', 'assistant-1', 'user-1']);
    expect(filterAndSortRequestItems(items, { filter: 'all', diffOnly: false, sort: 'order', query: 'bash' }).map((item) => item.id))
      .toEqual(['tool-1']);
  });

  test('extracts concise argument and result previews for tool items', () => {
    const toolPreview = summarizeRequestItemPreview(requestItem({
      id: 'tool-bash',
      category: 'tool_result',
      kind: 'tool_result',
      title: 'bash',
      toolName: 'bash',
      toolArgs: { command: 'bun test src/a.test.ts' },
      toolResult: '\n  12 pass\n  0 fail',
    }));
    expect(toolPreview).toEqual({
      primary: 'bash',
      secondary: 'bun test src/a.test.ts',
      result: '12 pass',
    });
  });

  test('resolves a tool call id precisely among several tools in one step', () => {
    const snapshot: SessionContextRequestSnapshot = {
      model: null,
      contextWindow: 200_000,
      selectedStepId: 'current',
      totalTokens: 1_000,
      compacted: false,
      truncated: false,
      steps: [{
        id: 'step-2',
        index: 1,
        turn: 1,
        role: 'assistant',
        label: 'Step 2',
        timestamp: 2,
        windowTokens: 900,
        delta: 100,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        uncachedInputTokens: 900,
        cacheHitPercent: 0,
        durationMs: 1_000,
        flag: 'cache_miss',
      }],
      toolSchemas: {},
      items: items.map((item) => (item.id === 'tool-1' ? { ...item, entryId: 'step-2' } : item)),
    };
    expect(resolveRequestTargetFocus(snapshot, { toolCallId: 'call-2' })).toBe('tool-2');
    expect(resolveRequestTargetFocus(snapshot, { entryId: 'step-2' })).toBe('tool-1');
    expect(resolveRequestTargetFocus(snapshot, { toolName: 'read' })).toBe('tool-2');
    expect(resolveRequestTargetFocus(snapshot, { latestCacheMiss: true })).toBe('tool-1');
    expect(resolveRequestTargetFocus(snapshot, { toolCallId: 'missing' })).toBeNull();
  });
});
