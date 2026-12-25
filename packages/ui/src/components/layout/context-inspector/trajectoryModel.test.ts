import { describe, expect, test } from 'bun:test';
import type { SessionContextBreakdown } from '@pialo/contracts';
import type { AssistantMessage } from '@/lib/pi/model';
import type { SessionMessageRecord } from './contextInspectorModel';
import { buildTrajectoryLayout, resolveTrajectoryFocusTarget } from './trajectoryModel';
import { filterTrajectoryByQuery } from './trajectorySearch';
import {
  deriveTrajectoryTimeline,
  trajectoryTimelineFocusIndexes,
} from './trajectoryTimelineModel';

const baseUser = (id: string, text: string, created: number, entryID?: string): SessionMessageRecord => {
  const info: SessionMessageRecord['info'] = {
    id,
    sessionID: 's1',
    role: 'user',
    time: { created },
  };
  if (entryID) info.entryID = entryID;
  return {
    info,
    parts: [
      { id: `${id}:t0`, sessionID: 's1', messageID: id, type: 'text', text },
    ],
  };
};

const baseAssistant = (
  id: string,
  created: number,
  options: {
    entryID?: string;
    firstToken?: number;
    responseCompleted?: number;
    completed?: number;
    finish?: 'stop' | 'length' | 'tool-calls' | 'error';
    text?: string;
    reasoning?: string;
    errorMessage?: string;
    retry?: { attempt: number; at: number; error: { type: 'api'; message: string; status?: number } };
    tokens?: { input: number; output: number; cacheRead?: number; cacheWrite?: number; reasoning?: number };
    tools?: SessionMessageRecord['parts'];
  } = {},
): SessionMessageRecord => {
  const parts: SessionMessageRecord['parts'] = [];
  if (options.reasoning) {
    parts.push({
      id: `${id}:r0`,
      sessionID: 's1',
      messageID: id,
      type: 'reasoning',
      text: options.reasoning,
      time: { start: created },
    });
  }
  if (options.text) {
    parts.push({ id: `${id}:t0`, sessionID: 's1', messageID: id, type: 'text', text: options.text });
  }
  if (options.tools) {
    parts.push(...options.tools);
  }
  const time: AssistantMessage['time'] = { created };
  if (options.firstToken !== undefined) time.firstToken = options.firstToken;
  if (options.responseCompleted !== undefined) time.responseCompleted = options.responseCompleted;
  if (options.completed !== undefined) time.completed = options.completed;
  const info: SessionMessageRecord['info'] = {
    id,
    sessionID: 's1',
    role: 'assistant',
    agent: 'default',
    providerID: 'openai',
    modelID: 'gpt-5',
    time,
  };
  if (options.entryID) info.entryID = options.entryID;
  if (options.finish) info.finish = options.finish;
  if (options.tokens) info.tokens = options.tokens;
  if (options.retry) info.retry = options.retry;
  if (options.errorMessage) info.error = { type: 'api', message: options.errorMessage };
  return {
    info,
    parts,
  };
};

describe('buildTrajectoryLayout', () => {
  test('projects 7 record kinds, attachments, between-turns compaction, code program, and nested subtools', () => {
    const records: SessionMessageRecord[] = [
      {
        info: { id: 'u1', sessionID: 's1', role: 'user', time: { created: 1000 }, entryID: 'eu1' },
        parts: [
          { id: 'u1:t', sessionID: 's1', messageID: 'u1', type: 'text', text: 'Inspect files' },
          { id: 'u1:f1', sessionID: 's1', messageID: 'u1', type: 'file', mime: 'image/png', filename: 'shot.png', url: '/api/pi/images/s1/abc' },
          { id: 'u1:f2', sessionID: 's1', messageID: 'u1', type: 'file', mime: 'text/plain', filename: 'notes.txt', url: 'data:text/plain;base64,aGk=' },
        ],
      },
      baseAssistant('a1', 1100, {
        entryID: 'ea1',
        firstToken: 1300,
        responseCompleted: 2100,
        finish: 'tool-calls',
        reasoning: 'Think first',
        text: 'Running codemode',
        tokens: { input: 100, cacheRead: 400, cacheWrite: 50, output: 80, reasoning: 30 },
        retry: { attempt: 1, at: 1050, error: { type: 'api', message: 'rate limited' } },
        tools: [
          {
            id: 'c1',
            sessionID: 's1',
            messageID: 'a1',
            type: 'tool',
            callID: 'call-1',
            tool: 'codemode',
            reportedDurationMs: 650,
            state: {
              status: 'completed',
              input: { description: 'Read package info', code: 'return await tools.read({ path: "package.json" });', language: 'typescript' },
              output: '{"ok":true}',
              time: { start: 2100, end: 2750 },
              metadata: {
                toolCalls: [
                  { tool: 'read', status: 'completed', input: { path: 'package.json' }, durationMs: 120 },
                  { tool: 'grep', status: 'error', input: { pattern: 'foo' }, durationMs: 45, error: 'no match' },
                ],
              },
            },
          },
        ],
      }),
      {
        info: { id: 'ctx1', sessionID: 's1', role: 'synthetic', text: 'Background job finished', time: { created: 2800 }, entryID: 'ectx1' },
        parts: [],
      },
      {
        info: { id: 'cmp1', sessionID: 's1', role: 'compaction', status: 'completed', reason: 'auto', summary: 'Compacted earlier turns', time: { created: 3000 }, entryID: 'ecmp1' },
        parts: [],
      },
      baseUser('u2', 'Next step', 4000, 'eu2'),
      baseAssistant('a2', 4100, {
        entryID: 'ea2',
        text: 'Working...',
      }),
    ];

    const breakdown: SessionContextBreakdown = {
      model: 'gpt-5',
      contextWindow: 128000,
      usedTokens: 630,
      compacted: false,
      measured: true,
      categories: [],
      memoryFiles: [],
      mcpTools: [],
      mcpInstructions: [],
      skills: [],
      trendSteps: [
        {
          entryId: 'ea1',
          index: 0,
          turn: 1,
          role: 'assistant',
          label: 'Step 1',
          timestamp: 1100,
          windowTokens: 550,
          delta: 550,
          prefixTokens: 100,
          assistantTokens: 80,
          toolResultTokens: 0,
          cacheReadTokens: 400,
          cacheWriteTokens: 50,
          uncachedInputTokens: 100,
          cacheHitPercent: 72.7,
          durationMs: 1000,
          cost: 0.012,
          flag: 'cache_miss',
        },
      ],
    };

    const layout = buildTrajectoryLayout({
      records,
      serverBreakdown: breakdown,
      sessionModel: { providerName: 'OpenAI', modelName: 'GPT-5' },
      systemPrompt: 'You are a helpful coding assistant.',
      visibleTailLimit: 50,
    });

    const kinds = new Set([...layout.cellsById.values()].map((cell) => cell.kind));
    expect(kinds).toEqual(new Set(['system', 'user', 'context', 'compacted', 'message', 'tool', 'subtool']));

    const userCell = layout.cellsById.get('user:u1');
    expect(userCell?.imageCount).toBe(1);
    expect(userCell?.fileCount).toBe(1);

    expect(layout.cellsById.get('system:initial')?.turn).toBeNull();
    expect(userCell?.turn).toBe(1);

    const compactionTurn = layout.turns.find(
      (turn) => turn.turn === null && turn.groups.some((group) => group.kind === 'compaction'),
    );
    expect(compactionTurn?.groups[0]?.cells[0]?.kind).toBe('compacted');

    const toolCell = layout.cellsById.get('tool:call-1');
    expect(toolCell?.codeProgram?.description).toBe('Read package info');
    expect(toolCell?.codeProgram?.language).toBe('typescript');
    expect(toolCell?.timeSeconds).toBeCloseTo(0.65);

    const subtoolErr = layout.cellsById.get('subtool:call-1:1');
    expect(subtoolErr?.isError).toBe(true);
    expect(subtoolErr?.parentToolId).toBe('tool:call-1');
    expect(subtoolErr?.toolArgsSummary).toBe('{"pattern": "foo"}');
    expect(subtoolErr?.timeSeconds).toBeCloseTo(0.045);

    const runningAssistant = layout.cellsById.get('assistant:a2');
    expect(runningAssistant?.state).toBe('running');
    expect(runningAssistant?.timeSeconds).toBeNull();

    const req1 = layout.requestsById.get('req:a1');
    expect(req1?.number).toBe(1);
    expect(req1?.toolCallCount).toBe(1);
    expect(req1?.subtoolCallCount).toBe(2);
    expect(req1?.retryAttempt).toBe(1);
    expect(req1?.retryError).toBe('rate limited');
    expect(req1?.cost).toBe(0.012);
    expect(req1?.flag).toBe('cache_miss');
  });

  test('keeps full-window request numbering and cumulative usage when slicing tail', () => {
    const records: SessionMessageRecord[] = [
      baseUser('u1', 'One', 100),
      baseAssistant('a1', 200, { completed: 500, finish: 'stop', text: 'First', tokens: { input: 10, output: 5 } }),
      baseUser('u2', 'Two', 600),
      baseAssistant('a2', 700, { completed: 1000, finish: 'stop', text: 'Second', tokens: { input: 20, output: 15 } }),
      baseUser('u3', 'Three', 1100),
      baseAssistant('a3', 1200, { completed: 1500, finish: 'stop', text: 'Third', tokens: { input: 30, output: 25 } }),
    ];

    const layout = buildTrajectoryLayout({
      records,
      serverBreakdown: null,
      sessionModel: null,
      systemPrompt: '',
      visibleTailLimit: 2,
    });

    expect(layout.hiddenPrefixCount).toBe(4);
    expect(layout.cellsById.has('user:u1')).toBe(false);
    expect(layout.cellsById.has('user:u3')).toBe(true);
    const req3 = layout.requestsById.get('req:a3');
    expect(req3?.number).toBe(3);
    expect(req3?.cumulativeUsage?.input).toBe(60);
    expect(req3?.cumulativeUsage?.output).toBe(45);
  });

  test('marks errored assistant replies and tools as error', () => {
    const records: SessionMessageRecord[] = [
      baseUser('u1', 'Run', 100),
      baseAssistant('a1', 200, {
        completed: 500,
        finish: 'error',
        errorMessage: 'API timeout',
        tools: [
          {
            id: 'c1',
            sessionID: 's1',
            messageID: 'a1',
            type: 'tool',
            callID: 'call-err',
            tool: 'bash',
            state: {
              status: 'error',
              input: { command: 'exit 1' },
              error: 'Command failed',
              output: 'stderr line',
              time: { start: 300, end: 400 },
            },
          },
        ],
      }),
    ];

    const layout = buildTrajectoryLayout({
      records,
      serverBreakdown: null,
      sessionModel: null,
      systemPrompt: '',
      visibleTailLimit: 50,
    });

    expect(layout.cellsById.get('assistant:a1')?.isError).toBe(true);
    expect(layout.cellsById.get('tool:call-err')?.isError).toBe(true);
    expect(layout.cellsById.get('tool:call-err')?.outputDetail).toBe('stderr line');
  });
});

describe('timeline, search, and cross-view focus', () => {
  test('projects sequence and idle-compressed duration timelines with TTFT segments', () => {
    const records: SessionMessageRecord[] = [
      baseUser('u1', 'Hi', 1000),
      baseAssistant('a1', 1200, {
        firstToken: 1500,
        responseCompleted: 2200,
        finish: 'stop',
        text: 'Hello',
        tokens: { input: 10, output: 70 },
      }),
      baseUser('u2', 'Later', 10000),
      baseAssistant('a2', 10100, {
        firstToken: 10300,
        responseCompleted: 11100,
        finish: 'stop',
        text: 'Back',
        tokens: { input: 20, output: 80 },
      }),
    ];
    const layout = buildTrajectoryLayout({
      records,
      serverBreakdown: null,
      sessionModel: null,
      systemPrompt: '',
      visibleTailLimit: 50,
    });

    const seqModel = deriveTrajectoryTimeline(layout.turns, 'sequence');
    expect(seqModel).not.toBeNull();
    expect(seqModel?.start).toBe(0);
    expect(seqModel?.end).toBe(4);
    expect(seqModel?.turnBoundaries).toEqual([
      { turn: 1, time: 0 },
      { turn: 2, time: 2 },
    ]);

    const durModel = deriveTrajectoryTimeline(layout.turns, 'duration');
    expect(durModel).not.toBeNull();
    const totalSpan = (durModel?.end ?? 0) - (durModel?.start ?? 0);
    expect(totalSpan).toBeLessThan(3000);
    const assistantSpan = durModel?.spans.find((span) => span.recordId === 'assistant:a1');
    expect(assistantSpan?.lane).toBe(1);
    expect(assistantSpan?.ttftMs).toBe(300);
    expect(assistantSpan?.decodingMs).toBe(700);

    const focused = trajectoryTimelineFocusIndexes(seqModel, { start: 1, end: 1.5 });
    expect(focused?.has(2)).toBe(true);
    expect(focused?.has(4)).toBe(false);
  });

  test('searches folded subtools and resolves focus target expanding tail limit', () => {
    const records: SessionMessageRecord[] = [
      baseUser('u1', 'Old turn', 100, 'eu1'),
      baseAssistant('a1', 200, {
        entryID: 'ea1',
        completed: 500,
        finish: 'tool-calls',
        tools: [
          {
            id: 'c1',
            sessionID: 's1',
            messageID: 'a1',
            type: 'tool',
            callID: 'old-call',
            tool: 'codemode',
            state: {
              status: 'completed',
              input: { code: 'tools.grep({ pattern: "needle-secret" })' },
              output: 'found',
              time: { start: 250, end: 400 },
              metadata: {
                toolCalls: [
                  { tool: 'grep', status: 'completed', input: { pattern: 'needle-secret' }, durationMs: 50 },
                ],
              },
            },
          },
        ],
      }),
      baseUser('u2', 'Latest', 1000, 'eu2'),
      baseAssistant('a2', 1100, { entryID: 'ea2', completed: 1200, finish: 'stop', text: 'Done' }),
    ];

    const sliced = buildTrajectoryLayout({
      records,
      serverBreakdown: null,
      sessionModel: null,
      systemPrompt: '',
      visibleTailLimit: 2,
    });
    const focus = resolveTrajectoryFocusTarget(sliced, records, { toolCallId: 'old-call' });
    expect(focus?.recordId).toBe('tool:old-call');
    expect(focus?.requiredTailLimit).toBeGreaterThanOrEqual(4);

    const full = buildTrajectoryLayout({
      records,
      serverBreakdown: null,
      sessionModel: null,
      systemPrompt: '',
      visibleTailLimit: 50,
    });
    const matched = filterTrajectoryByQuery(full.turns, 'needle-secret');
    const subtool = full.cellsById.get('subtool:old-call:0');
    expect(subtool).toBeDefined();
    expect(matched?.has(subtool?.index ?? -1)).toBe(true);

    const subFocus = resolveTrajectoryFocusTarget(sliced, records, { toolName: 'grep' });
    expect(subFocus?.recordId).toBe('subtool:old-call:0');
    expect(subFocus?.requiredTailLimit).toBeGreaterThanOrEqual(4);
  });

  test('does not inject synthetic system:initial when full history contains an explicit system message', () => {
    const records: SessionMessageRecord[] = [
      {
        info: { id: 'sys-0', sessionID: 's1', role: 'system', text: 'Real prompt', description: 'Base', time: { created: 50 }, entryID: 'esys0' },
        parts: [],
      },
      baseUser('u1', 'One', 100, 'eu1'),
      baseAssistant('a1', 200, { entryID: 'ea1', completed: 300, finish: 'stop', text: 'Hi' }),
      baseUser('u2', 'Two', 400, 'eu2'),
      baseAssistant('a2', 500, { entryID: 'ea2', completed: 600, finish: 'stop', text: 'Yo' }),
    ];

    const sliced = buildTrajectoryLayout({
      records,
      serverBreakdown: null,
      sessionModel: null,
      systemPrompt: 'Latest prompt',
      visibleTailLimit: 2,
    });
    expect(sliced.cellsById.has('system:initial')).toBe(false);

    const sysFocus = resolveTrajectoryFocusTarget(sliced, records, { entryId: 'esys0' });
    expect(sysFocus?.recordId).toBe('system:sys-0');
  });
});
