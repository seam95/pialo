import { describe, expect, test } from 'bun:test';

import type { AssistantMessage, Part, ToolInput } from '@/lib/pi/model';

import {
  aggregateCommandActivity,
  aggregateFileActivity,
  buildBrowserEntries,
  buildEvolutionSteps,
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

const compactionRecord = (id: string): SessionMessageRecord => ({
  info: {
    ...baseMessage,
    id,
    role: 'compaction',
    time: { created: 2_000 },
    status: 'completed',
    reason: 'auto',
    summary: 'Trimmed the early turns',
    tokens: { input: 100, output: 20, total: 120 },
  },
  parts: [],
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

    const steps = buildEvolutionSteps(records);
    expect(steps.map((step) => step.windowTokens)).toEqual([1_050, 1_200]);
    expect(steps[0].delta).toBeNull();
    expect(steps[1].delta).toBe(150);
  });

  test('folds repeated tools inside one assistant message and estimates messages without usage', () => {
    const records = [
      assistantRecord('a1', { input: 10, output: 10 }, [
        completedToolPart('t1', 'edit', { path: '/repo/a.ts' }),
        completedToolPart('t2', 'edit', { path: '/repo/b.ts' }),
        completedToolPart('t3', 'read', { path: '/repo/a.ts' }),
      ]),
      {
        info: {
          ...baseMessage,
          id: 'a2',
          role: 'assistant',
          time: { created: 3_000 },
          agent: 'build',
          providerID: 'anthropic',
          modelID: 'claude-sonnet-4-6',
        },
        parts: [{
          id: 'a2:text',
          sessionID: 'session',
          messageID: 'a2',
          type: 'text',
          text: 'x'.repeat(400),
        }],
      } satisfies SessionMessageRecord,
    ];
    const entries = buildBrowserEntries(records);
    expect(entries[0].label).toBe('edit (2) + read');
    expect(entries[1].hasUsage).toBe(false);
    expect(entries[1].estimatedTokens).toBe(100);
  });

  test('draws a negative recovery bar for a compaction step', () => {
    const records = [
      assistantRecord('a1', { input: 5_000, output: 100 }),
      compactionRecord('c1'),
      assistantRecord('a2', { input: 2_000, output: 80 }),
    ];
    const steps = buildEvolutionSteps(records);
    const compaction = steps.find((step) => step.role === 'compaction');
    expect(compaction?.flag).toBe('compaction');
    expect(compaction?.delta).toBe(-3_000);
    expect(steps[2].delta).toBeNull();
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

  test('merges server events with skill loads and spikes, newest first', () => {
    const records = [
      userRecord('u1', 'Start', [{ id: 'skill-1', name: 'review' }]),
      assistantRecord('a1', { input: 1_000, output: 10 }),
      assistantRecord('a2', { input: 4_000, output: 10 }, [], 4_000),
    ];
    const steps = buildEvolutionSteps(records);
    const events = mergeContextEvents(
      [{ id: 'server-1', kind: 'compaction', timestamp: 5_000, tokensBefore: 9_000 }],
      steps,
      records,
    );
    expect(events.map((event) => event.kind)).toEqual(['compaction', 'spike', 'skill_load']);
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
