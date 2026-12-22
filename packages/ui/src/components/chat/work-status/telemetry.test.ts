import { describe, expect, test } from 'bun:test';
import type { AssistantMessage, Part, SyntheticMessage, TextPart, TokenUsageInfo, UserMessage } from '@/lib/pi/model';
import { projectPiMessage } from '@/lib/pi/projection';
import { formatCompactElapsed, formatTelemetryDuration, formatTelemetryTokens, formatThroughputRate, getLatestCompletedTurnStats, getRunningTurnTelemetry, isSameRunningTurnTelemetry, mergeTimeIntervals, sumIntervalsDuration } from './telemetry';

const user: UserMessage = { id: 'u1', sessionID: 'session-1', role: 'user', time: { created: 0 } };
const baseTokens = (): TokenUsageInfo => ({ input: 100, output: 100, reasoning: 0, cache: { read: 0, write: 0 } });
const assistant = (overrides: Partial<AssistantMessage> = {}): AssistantMessage => ({
  id: 'a1', sessionID: 'session-1', role: 'assistant',
  agent: 'build', providerID: 'test', modelID: 'test',
  time: { created: 1000, completed: 5000 }, cost: 0,
  tokens: baseTokens(),
  ...overrides,
});
const tool = (start: number, end: number, overrides: Partial<Extract<Part, { type: 'tool' }>> = {}): Part => ({
  id: `tool-${start}`, sessionID: user.sessionID, messageID: 'a1', type: 'tool', tool: 'bash', callID: `call-${start}-${end}`,
  state: { status: 'completed', input: {}, output: '', metadata: {}, time: { start, end } },
  ...overrides,
});
const measuredTool = (callID: string, reportedDurationMs: number | null, end = 6000): Part => ({
  id: callID, sessionID: user.sessionID, messageID: 'a1', type: 'tool', tool: 'bash', callID,
  reportedDurationMs,
  state: { status: 'completed', input: {}, output: '', metadata: {}, time: { start: end, end } },
});
const text = (start: number): TextPart => ({ id: `text-${start}`, sessionID: user.sessionID, messageID: 'a1', type: 'text', text: '', time: { start } });
const turn = (info = assistant(), parts: Part[] = []) => [{ info: user, parts: [] }, { info, parts }];

describe('turn telemetry', () => {
  test('merges unsorted parallel, nested, adjoining and invalid tool intervals', () => {
    expect(mergeTimeIntervals([])).toEqual([]);
    const merged = mergeTimeIntervals([[3000, 4000], [1000, 3000], [1500, 2500], [6000, 7000], [NaN, 1], [9, 8]]);
    expect(merged).toEqual([[1000, 4000], [6000, 7000]]);
    expect(sumIntervalsDuration(merged)).toBe(4000);
  });

  test('counts output once and selects a timing window per step', () => {
    type Sample = { count: number; modelMs: number; firstWaitMs: number; output: number; reasoning: number; visibleReasoning: boolean };
    const samples: Sample[] = [
      { count: 14, modelMs: 12000, firstWaitMs: 7000, output: 1000, reasoning: 100, visibleReasoning: true },
      { count: 1, modelMs: 18379, firstWaitMs: 13005, output: 1473, reasoning: 192, visibleReasoning: true },
      { count: 19, modelMs: 10000, firstWaitMs: 9000, output: 700, reasoning: 690, visibleReasoning: false },
      { count: 1, modelMs: 9923, firstWaitMs: 8551, output: 4300, reasoning: 0, visibleReasoning: false },
    ];
    const records: Array<{ info: AssistantMessage | UserMessage; parts: Part[] }> = [{ info: { ...user, time: { created: 0 } }, parts: [] }];
    let created = 100;
    let index = 0;
    for (const sample of samples) {
      for (let i = 0; i < sample.count; i += 1) {
        index += 1;
        const id = `step-${index}`;
        records.push({
          info: assistant({
            id,
            time: { created, firstToken: created + sample.firstWaitMs, completed: created + sample.modelMs },
            tokens: { input: 100, output: sample.output, reasoning: sample.reasoning, cache: { read: 0, write: 0 } },
          }),
          parts: [{
            id: `${id}:reasoning`,
            sessionID: user.sessionID,
            messageID: id,
            type: 'reasoning',
            text: sample.visibleReasoning ? 'r'.repeat(sample.reasoning) : '',
            time: { start: created + sample.firstWaitMs },
          }],
        });
        created += sample.modelMs + 1000;
      }
    }
    const stats = getLatestCompletedTurnStats(records);
    expect(stats?.stepsCount).toBe(35);
    expect(stats?.totalGeneratedTokens).toBe(33073);
    expect(stats?.reasoningTokens).toBe(14702);
    expect(stats?.turnTtftMs).toBeCloseTo(8301.6, 1);
    expect(stats?.generationTokensPerSecond).toBeCloseTo(33073 / 275.297, 5);
    expect(stats?.tokensPerSecond).toBeCloseTo(33073 / 386.302, 5);
  });

  test('switches only the affected step at the burst boundary and measures UTF-16 reasoning text', () => {
    const step = (output: number, overrides: Partial<AssistantMessage> = {}, parts: Part[] = []) =>
      getLatestCompletedTurnStats(turn(assistant({
        time: { created: 1000, firstToken: 2000, completed: 3000 },
        tokens: { input: 100, output, reasoning: 0, cache: { read: 0, write: 0 } },
        ...overrides,
      }), parts));

    expect(step(3000)?.generationTokensPerSecond).toBe(3000);
    expect(step(3001)?.generationTokensPerSecond).toBe(1500.5);
    expect(step(2, { tokens: { input: 100, output: 2, reasoning: 2, cache: { read: 0, write: 0 } } }, [
      { id: 'reasoning', sessionID: user.sessionID, messageID: 'a1', type: 'reasoning', text: '😀', time: { start: 2000 } },
    ])?.generationTokensPerSecond).toBe(2);
    expect(step(100, { time: { created: 1000, firstToken: 5000, completed: 5000 } })?.generationTokensPerSecond).toBe(25);
    const zeroDuration = step(100, { time: { created: 1000, firstToken: 1000, completed: 1000 } });
    expect(zeroDuration?.totalLlmDurationMs).toBe(0);
    expect(zeroDuration?.totalGeneratedTokens).toBe(100);
    expect(zeroDuration?.generationTokensPerSecond).toBeNull();
    expect(zeroDuration?.tokensPerSecond).toBeNull();
  });

  test('formats durations, counts and approximate throughput', () => {
    expect(formatTelemetryDuration(0)).toBe('0.0s');
    expect(formatTelemetryDuration(49)).toBe('<0.1s');
    expect(formatTelemetryDuration(50)).toBe('0.1s');
    expect(formatTelemetryDuration(1234)).toBe('1.2s');
    expect(formatTelemetryDuration(84000)).toBe('1m 24s');
    expect(formatTelemetryDuration(2796044)).toBe('46m 36s');
    expect(formatTelemetryDuration(119_600)).toBe('2m 0s');
    expect(formatTelemetryDuration(84600)).toBe('1m 25s');
    expect(formatTelemetryDuration(59960)).toBe('1m 0s');
    expect(formatTelemetryDuration(60040)).toBe('1m 0s');
    expect(formatCompactElapsed(0)).toBe('0s');
    expect(formatCompactElapsed(466_000)).toBe('7m 46s');
    expect(formatCompactElapsed(3_720_000)).toBe('1h 2m');
    expect(formatTelemetryTokens(0)).toBe('0');
    expect(formatTelemetryTokens(500)).toBe('500');
    expect(formatTelemetryTokens(1234)).toBe('1.2K');
    expect(formatTelemetryTokens(1500000)).toBe('1.5M');
    expect(formatThroughputRate(52.3)).toBe('~52 tok/s');
  });

  test('aggregates a multi-step turn, subtracting the tool union and counting Pi output once', () => {
    const records = turn(assistant({
      time: { created: 10000, completed: 20000 }, cost: 0.01,
      tokens: { input: 1000, output: 200, reasoning: 100, cache: { read: 2000, write: 0 } },
    }), [text(11500), { id: 'reasoning', sessionID: user.sessionID, messageID: 'a1', type: 'reasoning', text: 'r'.repeat(100), time: { start: 11500 } }, tool(13000, 15000), tool(14000, 16000)]);
    records.push({ info: assistant({ id: 'a2', time: { created: 21000, completed: 24000 }, cost: 0.005,
      tokens: { input: 1500, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
    }), parts: [text(21500)] });
    const stats = getLatestCompletedTurnStats(records);
    expect(stats).toEqual({ stepsCount: 2, toolCallsCount: 2, lastAssistantMessageId: 'a2', previousTurn: false, elapsedDurationMs: 24000, totalToolDurationMs: 3000, totalToolDurationMinMs: 3000, totalToolDurationMaxMs: 3000,
      totalLlmDurationMs: 10000, totalGenerationDurationMs: 8000, outputTokens: 300, reasoningTokens: 100, requestInputTokens: 4500, totalGeneratedTokens: 300, effectiveGeneratedTokens: 300,
      inputTokens: 2500, cost: 0.015, tokensPerSecond: 30, responseTokensPerSecond: null, generationTokensPerSecond: 37.5, avgTtftMs: 1000, avgFirstOutputMs: 1000, firstOutputSampleCount: 2, turnTtftMs: 1000, cacheHitPercent: (2000 / 4500) * 100 });
  });

  test('uses measured tool durations as a batch range and hides an ambiguous range', () => {
    const turnWithMeasured = (durations: number[]) => {
      const records = turn(assistant({
        time: { created: 1000, responseCompleted: 5000 },
        tokens: { input: 100, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
      }), durations.map((duration, index) => measuredTool(`call-${index}`, duration)));
      records.push({ info: assistant({ id: 'final', time: { created: 6000, completed: 7000 } }), parts: [] });
      return getLatestCompletedTurnStats(records);
    };

    const measured = turnWithMeasured([472936, 288]);
    expect(measured?.toolCallsCount).toBe(2);
    expect(measured?.totalToolDurationMs).toBe(472936);
    expect(measured?.totalToolDurationMinMs).toBe(472936);
    expect(measured?.totalToolDurationMaxMs).toBe(473224);
    expect(formatTelemetryDuration(measured?.totalToolDurationMinMs ?? 0)).toBe('7m 53s');
    expect(formatTelemetryDuration(measured?.totalToolDurationMaxMs ?? 0)).toBe('7m 53s');

    const ambiguous = turnWithMeasured([1000, 900]);
    expect(ambiguous?.totalToolDurationMinMs).toBe(1000);
    expect(ambiguous?.totalToolDurationMaxMs).toBe(1900);
    expect(formatTelemetryDuration(ambiguous?.totalToolDurationMinMs ?? 0)).not.toBe(formatTelemetryDuration(ambiguous?.totalToolDurationMaxMs ?? 0));

    const exactIntervals = getLatestCompletedTurnStats(turn(assistant(), [tool(1600, 2500), tool(2000, 3000)]));
    expect(exactIntervals?.totalToolDurationMs).toBe(1400);
    expect(exactIntervals?.totalToolDurationMinMs).toBe(1400);
    expect(exactIntervals?.totalToolDurationMaxMs).toBe(1400);
  });

  test('hides missing or mixed tool timing without losing independent model speed', () => {
    const records = turn(assistant({
      time: { created: 1000, firstToken: 1500, responseCompleted: 5000 },
      tokens: { input: 100, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
    }), [measuredTool('missing', null)]);
    records.push({ info: assistant({ id: 'final', time: { created: 6000, firstToken: 6200, completed: 7000 },
      tokens: { input: 100, output: 100, reasoning: 0, cache: { read: 0, write: 0 } } }), parts: [] });
    const missing = getLatestCompletedTurnStats(records);
    expect(missing?.toolCallsCount).toBe(1);
    expect(missing?.totalToolDurationMs).toBeNull();
    expect(missing?.totalToolDurationMinMs).toBeNull();
    expect(missing?.tokensPerSecond).toBe(200 / 5);
    expect(missing?.generationTokensPerSecond).toBeCloseTo(200 / 4.3, 5);

    const mixed = getLatestCompletedTurnStats(turn(assistant({ time: { created: 1000, responseCompleted: 5000, completed: 5000 } }), [
      tool(2000, 3000),
      measuredTool('measured', 800),
    ]));
    expect(mixed?.totalToolDurationMs).toBeNull();
    expect(mixed?.totalToolDurationMinMs).toBeNull();
    expect(mixed?.totalToolDurationMaxMs).toBeNull();

    const duplicate = getLatestCompletedTurnStats(turn(assistant({ time: { created: 1000, responseCompleted: 5000, completed: 5000 } }), [
      measuredTool('same', 800),
      measuredTool('same', 800),
    ]));
    expect(duplicate?.toolCallsCount).toBe(1);
    expect(duplicate?.totalToolDurationMinMs).toBe(800);
    expect(duplicate?.totalToolDurationMaxMs).toBe(800);
  });

  test('counts Pi model and overlapping tool timings when tools run after the reply ends', () => {
    const step = projectPiMessage({
      role: 'assistant', entryId: 'entry-1', timestamp: 1000, durationMs: 500,
      provider: 'provider', model: 'model', stopReason: 'toolUse', content: [],
      usage: { input: 100, output: 100, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    }, user.sessionID);
    if (!step) throw new Error('expected a transcript record');

    const final = assistant({ id: 'a2', time: { created: 4000, completed: 4500 } });
    const records = [
      { info: user, parts: [] },
      { info: step.info, parts: [tool(1600, 2500), tool(2000, 3000)] },
      { info: final, parts: [] },
    ];
    expect(getLatestCompletedTurnStats(records)).toMatchObject({
      elapsedDurationMs: 4500, totalLlmDurationMs: 1000, totalToolDurationMs: 1400, tokensPerSecond: 200,
    });
    expect(getLatestCompletedTurnStats(records.slice(0, -1))).toBeNull();
  });

  test('first output averages the host\'s recorded first output across steps, a tool-first step included', () => {
    // A step that opens with a tool call has no text start for TTFT, but
    // the host still records its first output.
    const records = turn(assistant({ time: { created: 1000, firstToken: 1400, completed: 5000 } }), [text(1000), tool(1400, 4000)]);
    records.push({ info: assistant({ id: 'a2', time: { created: 6000, firstToken: 6200, completed: 7000 } }), parts: [] });
    const stats = getLatestCompletedTurnStats(records);
    expect(stats?.avgFirstOutputMs).toBe(300);
    expect(stats?.avgTtftMs).toBeNull();
  });

  test('first output averages recorded samples and ignores missing or out-of-window records', () => {
    const missing = [...turn(assistant({ time: { created: 1000, firstToken: 1400, completed: 5000 } }))];
    missing.push({ info: assistant({ id: 'a2', time: { created: 6000, completed: 7000 } }), parts: [] });
    const partial = getLatestCompletedTurnStats(missing);
    expect(partial?.avgFirstOutputMs).toBe(400);
    expect(partial?.firstOutputSampleCount).toBe(1);
    expect(getLatestCompletedTurnStats(turn(assistant({ time: { created: 1000, firstToken: 900, completed: 5000 } })))?.avgFirstOutputMs).toBeNull();
    expect(getLatestCompletedTurnStats(turn(assistant({ time: { created: 1000, firstToken: 6000, completed: 5000 } })))?.avgFirstOutputMs).toBeNull();
  });

  test('omits elapsed time when turn boundary timestamps are invalid', () => {
    const invalidStartStats = getLatestCompletedTurnStats([
      { info: { ...user, time: { created: Number.NaN } }, parts: [] },
      { info: assistant(), parts: [] },
    ]);
    const invalidEndStats = getLatestCompletedTurnStats([
      { info: { ...user, time: { created: 6000 } }, parts: [] },
      { info: assistant(), parts: [] },
    ]);

    expect(invalidStartStats?.elapsedDurationMs).toBeNull();
    expect(invalidEndStats?.elapsedDurationMs).toBeNull();
  });

  test('uses only the latest user-bounded turn', () => {
    const records = [...turn(), ...turn(assistant({ id: 'new' }))];
    expect(getLatestCompletedTurnStats(records)?.stepsCount).toBe(1);
    expect(getLatestCompletedTurnStats(records)?.lastAssistantMessageId).toBe('new');
  });

  test('a plumbing message after the final step does not hide the finished turn', () => {
    const synthetic: SyntheticMessage = { id: 's1', sessionID: user.sessionID, role: 'synthetic', time: { created: 6000 }, text: 'plugin prompt' };
    const records = [...turn(assistant(), [text(1500)]), { info: synthetic, parts: [] }];
    expect(getLatestCompletedTurnStats(records)?.lastAssistantMessageId).toBe('a1');
  });

  test('a prompt with no reply yet yields the turn before it, flagged as previous', () => {
    const previous = getLatestCompletedTurnStats([...turn(), { info: { ...user, id: 'u2' }, parts: [] }]);
    expect(previous?.lastAssistantMessageId).toBe('a1');
    expect(previous?.previousTurn).toBe(true);
    expect(getLatestCompletedTurnStats(turn())?.previousTurn).toBe(false);
    expect(getLatestCompletedTurnStats([{ info: user, parts: [] }])).toBeNull();
    expect(getLatestCompletedTurnStats([{ info: user, parts: [] }, { info: { ...user, id: 'u2' }, parts: [] }])).toBeNull();
    expect(getLatestCompletedTurnStats([
      ...turn(assistant({ time: { created: 1000 } })), { info: { ...user, id: 'u2' }, parts: [] },
    ])).toBeNull();
  });

  test('does not publish unfinished or truncated turns, or substitute older results', () => {
    expect(getLatestCompletedTurnStats(null)).toBeNull();
    expect(getLatestCompletedTurnStats([])).toBeNull();
    expect(getLatestCompletedTurnStats([{ info: assistant(), parts: [] }])).toBeNull();
    expect(getLatestCompletedTurnStats([...turn(), ...turn(assistant({ time: { created: 1000 } }))])).toBeNull();
    expect(getLatestCompletedTurnStats([
      ...turn(assistant({ time: { created: 1000 } })), { info: assistant({ id: 'a2' }), parts: [] },
    ])).toBeNull();
  });

  test('recomputes after history materializes and after same-ID message or part corrections', () => {
    const info = assistant();
    expect(getLatestCompletedTurnStats([{ info, parts: [] }])).toBeNull();
    expect(getLatestCompletedTurnStats(turn(info))?.tokensPerSecond).toBe(25);
    expect(getLatestCompletedTurnStats(turn({ ...info, tokens: { ...baseTokens(), output: 200 } }))?.tokensPerSecond).toBe(50);
    expect(getLatestCompletedTurnStats(turn(info, [tool(2000, 4000)]))?.tokensPerSecond).toBe(50);
    // A second directory/runtime may reuse IDs but must never reuse the result.
    expect(getLatestCompletedTurnStats(turn(info))?.tokensPerSecond).toBe(25);
  });

  test('missing usage in one step invalidates whole-turn usage, not valid durations', () => {
    const missing = assistant({ id: 'a2', time: { created: 5000, completed: 6000 } });
    Reflect.deleteProperty(missing, 'tokens');
    Reflect.deleteProperty(missing, 'cost');
    const stats = getLatestCompletedTurnStats([...turn(), { info: missing, parts: [] }]);
    expect(stats?.stepsCount).toBe(2);
    expect(stats?.totalLlmDurationMs).toBe(5000);
    expect(stats?.tokensPerSecond).toBeNull();
    expect(stats?.inputTokens).toBeNull();
    expect(stats?.cost).toBeNull();
  });

  test('missing reasoning still uses output, while invalid or oversized reasoning hides token speed', () => {
    const tokens = baseTokens();
    Reflect.deleteProperty(tokens, 'reasoning');
    const withoutBreakdown = getLatestCompletedTurnStats(turn(assistant({ tokens })));
    expect(withoutBreakdown?.totalGeneratedTokens).toBe(100);
    expect(withoutBreakdown?.tokensPerSecond).toBe(25);
    expect(withoutBreakdown?.generationTokensPerSecond).toBe(25);
    for (const output of [-1, NaN, Infinity]) {
      expect(getLatestCompletedTurnStats(turn(assistant({ tokens: { ...baseTokens(), output } })))?.totalGeneratedTokens).toBeNull();
    }
    for (const reasoning of [-1, NaN, Infinity, 101]) {
      const invalid = getLatestCompletedTurnStats(turn(assistant({ tokens: { ...baseTokens(), reasoning } })));
      expect(invalid?.totalGeneratedTokens).toBeNull();
      expect(invalid?.tokensPerSecond).toBeNull();
      expect(invalid?.generationTokensPerSecond).toBeNull();
      expect(invalid?.totalLlmDurationMs).toBe(4000);
    }
  });

  test('sums request input once and keeps the unrounded cache hit ratio', () => {
    const stats = getLatestCompletedTurnStats(turn(assistant({
      tokens: {
        input: 351854, output: 33073, reasoning: 14702,
        cache: { read: 6805457, write: 0 },
      },
    })));
    expect(stats?.requestInputTokens).toBe(7157311);
    expect(stats?.inputTokens).toBe(351854);
    expect(stats?.totalGeneratedTokens).toBe(33073);
    expect(stats?.cacheHitPercent).toBeCloseTo((6805457 / 7157311) * 100, 8);
    expect((stats?.cacheHitPercent ?? 0).toFixed(1)).toBe('95.1');

    const noInput = getLatestCompletedTurnStats(turn(assistant({
      tokens: { input: 0, output: 10, reasoning: 0, cache: { read: 0, write: 0 } },
    })));
    expect(noInput?.requestInputTokens).toBe(0);
    expect(noInput?.cacheHitPercent).toBeNull();

    const unknownCache = getLatestCompletedTurnStats(turn(assistant({
      tokens: { input: 100, output: 10, reasoning: 0 },
    })));
    expect(unknownCache?.requestInputTokens).toBeNull();
    expect(unknownCache?.cacheHitPercent).toBeNull();
  });

  test('preserves genuine zero usage, cache hits and cost', () => {
    const stats = getLatestCompletedTurnStats(turn(assistant({ tokens: { ...baseTokens(), output: 0 } })));
    expect(stats?.tokensPerSecond).toBe(0);
    expect(stats?.cost).toBe(0);
    expect(stats?.cacheHitPercent).toBe(0);
  });

  test('includes failed tools and chooses the earliest text or reasoning timestamp', () => {
    const failed: Part = { id: 'failed', sessionID: user.sessionID, messageID: 'a1', type: 'tool', tool: 'bash', callID: 'failed',
      state: { status: 'error', input: {}, error: 'failed', time: { start: 2500, end: 4000 } } };
    const reasoning: Part = { id: 'reasoning', sessionID: user.sessionID, messageID: 'a1', type: 'reasoning', text: '', time: { start: 1200 } };
    const stats = getLatestCompletedTurnStats(turn(assistant(), [text(1600), reasoning, tool(2000, 3000), failed]));
    expect(stats?.totalToolDurationMs).toBe(2000);
    expect(stats?.totalLlmDurationMs).toBe(2000);
    expect(stats?.avgTtftMs).toBe(200);
  });

  test('a part stamped at step creation is not a measured TTFT', () => {
    const stamped = getLatestCompletedTurnStats(turn(assistant(), [text(1000), tool(1000, 4000)]));
    expect(stamped?.avgTtftMs).toBeNull();
    expect(stamped?.stepsCount).toBe(1);

    const later = getLatestCompletedTurnStats(turn(assistant(), [text(1000), text(1800)]));
    expect(later?.avgTtftMs).toBe(800);
  });

  for (const [start, end] of [[0, 2000], [2000, 6000], [3000, 2000], [NaN, 3000]]) {
    test(`invalid tool interval ${start}..${end} omits duration-dependent metrics`, () => {
    const stats = getLatestCompletedTurnStats(turn(assistant(), [tool(start, end)]));
    expect(stats?.totalToolDurationMs).toBeNull();
    expect(stats?.totalLlmDurationMs).toBeNull();
    expect(stats?.tokensPerSecond).toBeNull();
    expect(stats?.outputTokens).toBe(100);
    });
  }

  test('unfinished tools and missing tool timing cannot produce a rate', () => {
    const unfinished: Part = { id: 'pending', sessionID: user.sessionID, messageID: 'a1', type: 'tool', tool: 'bash', callID: 'pending',
      state: { status: 'pending', input: {}, raw: '' } };
    const missing = tool(2000, 3000);
    if (missing.type !== 'tool') throw new Error('Expected tool fixture');
    Reflect.deleteProperty(missing.state, 'time');
    const unfinishedStats = getLatestCompletedTurnStats(turn(assistant(), [unfinished]));
    expect(unfinishedStats?.tokensPerSecond).toBeNull();
    expect(unfinishedStats?.totalToolDurationMs).toBeNull();
    const missingStats = getLatestCompletedTurnStats(turn(assistant(), [missing]));
    expect(missingStats?.tokensPerSecond).toBeNull();
    expect(missingStats?.totalToolDurationMs).toBeNull();
  });

  test('invalid step time does not silently remove that step from totals', () => {
    const stats = getLatestCompletedTurnStats([...turn(), { info: assistant({ id: 'a2', time: { created: 6000, completed: 5000 } }), parts: [] }]);
    expect(stats?.stepsCount).toBe(2);
    expect(stats?.totalGeneratedTokens).toBe(200);
    expect(stats?.totalLlmDurationMs).toBeNull();
    expect(stats?.tokensPerSecond).toBeNull();
  });

  test('hides a throughput the measured window cannot have produced', () => {
    // A tool that runs for all but 1 ms of its step (seen in real data) leaves
    // a residual LLM window that turns 100 tokens into 100,000 tok/s.
    const residual = turn(assistant({ time: { created: 1000, completed: 1560 } }), [tool(1000, 1559)]);
    expect(getLatestCompletedTurnStats(residual)?.tokensPerSecond).toBeNull();
    expect(getLatestCompletedTurnStats(residual)?.totalLlmDurationMs).toBe(1);

    const finalText = turn(assistant({ tokens: { ...baseTokens(), output: 400 } }),
      [{ ...text(1001), text: 'Final answer', time: { start: 1001, end: 1003 } }]);
    expect(getLatestCompletedTurnStats(finalText)?.responseTokensPerSecond).toBeNull();

    // A fast but possible rate still shows.
    const quick = turn(assistant({ time: { created: 1000, completed: 1100 }, tokens: { ...baseTokens(), output: 200 } }));
    expect(getLatestCompletedTurnStats(quick)?.tokensPerSecond).toBe(2000);
  });

  test('separates final text delivery from whole-turn throughput on the measured tool-heavy shape', () => {
    const records = turn(assistant({
      time: { created: 1000, completed: 38438 },
      tokens: { ...baseTokens(), output: 223 },
    }), [tool(19950, 38438)]);
    records.push({ info: assistant({ id: 'final', time: { created: 40000, completed: 45598 },
      tokens: { ...baseTokens(), output: 338 },
    }), parts: [{ ...text(42661), text: 'Final answer', time: { start: 42661, end: 45442 } }] });
    const stats = getLatestCompletedTurnStats(records);
    expect(Math.round(stats?.tokensPerSecond ?? 0)).toBe(23);
    expect(Math.round(stats?.responseTokensPerSecond ?? 0)).toBe(122);
  });

  test('measures the final text only, excluding reasoning tokens and their time', () => {
    const stats = getLatestCompletedTurnStats(turn(assistant({ tokens: { ...baseTokens(), output: 260, reasoning: 100 } }), [
      { id: 'reasoning', sessionID: user.sessionID, messageID: 'a1', type: 'reasoning', text: 'Thinking', time: { start: 1200, end: 2000 } },
      { ...text(2500), text: 'Final answer', time: { start: 2500, end: 4500 } },
    ]));
    expect(stats?.responseTokensPerSecond).toBe(130);
    expect(stats?.tokensPerSecond).toBe(65);
  });

  test('unions overlapping text intervals without mutating the authoritative parts', () => {
    const parts = [
      { ...text(2000), text: 'First', time: { start: 2000, end: 3500 } },
      { ...text(3000), text: 'Second', time: { start: 3000, end: 4000 } },
    ];
    const stats = getLatestCompletedTurnStats(turn(assistant(), parts));
    expect(stats?.responseTokensPerSecond).toBe(50);
    expect(parts[0].time.end).toBe(3500);
  });

  test('missing, partial or invalid response timing never falls back to whole-turn speed', () => {
    const invalidParts: Part[][] = [
      [], [{ ...text(2000), text: 'No end' }],
      [{ ...text(2000), text: 'Bad end', time: { start: 2000, end: 1000 } }],
      [{ ...text(2000), text: 'Late end', time: { start: 2000, end: 6000 } }],
      [{ ...text(2000), text: 'Zero span', time: { start: 2000, end: 2000 } }],
      [{ ...text(2000), text: 'Bad time', time: { start: NaN, end: 4000 } }],
      [{ ...text(2000), text: 'Tool preface', time: { start: 2000, end: 3000 } }, tool(3000, 4000)],
      [{ ...text(2000), text: 'Timed', time: { start: 2000, end: 3000 } }, { ...text(3000), text: 'Untimed' }],
    ];
    for (const parts of invalidParts) {
      const stats = getLatestCompletedTurnStats(turn(assistant(), parts));
      expect(stats?.responseTokensPerSecond).toBeNull();
      expect(stats?.tokensPerSecond !== null).toBe(true);
    }
  });

  test('hides response speed for text stamped with the step window on reload', () => {
    // Live, the text window is 2500 to 4500: 130 tok/s.
    const live = turn(assistant({ tokens: { ...baseTokens(), output: 260 } }), [
      { ...text(2500), text: 'Final answer', time: { start: 2500, end: 4500 } },
    ]);
    expect(getLatestCompletedTurnStats(live)?.responseTokensPerSecond).toBe(130);
    // Reloaded, stored text has no timing and takes the step's created and
    // completed, which would read 65 tok/s.
    const reloaded = turn(assistant({ tokens: { ...baseTokens(), output: 260 } }), [
      { ...text(1000), text: 'Final answer', time: { start: 1000, end: 5000 } },
    ]);
    const stats = getLatestCompletedTurnStats(reloaded);
    expect(stats?.responseTokensPerSecond).toBeNull();
    expect(stats?.tokensPerSecond).toBe(65);
  });

  test('response speed needs valid output usage and a successful final reply', () => {
    const parts = [{ ...text(2000), text: 'Final reply', time: { start: 2000, end: 4000 } }];
    const missingOutput = baseTokens();
    Reflect.deleteProperty(missingOutput, 'output');
    const missingUsage = assistant({ tokens: missingOutput });
    expect(getLatestCompletedTurnStats(turn(missingUsage, parts))?.responseTokensPerSecond).toBeNull();
    expect(getLatestCompletedTurnStats(turn(assistant({ error: { type: 'MessageAbortedError', message: 'Stopped' } }), parts))?.responseTokensPerSecond).toBeNull();
    expect(getLatestCompletedTurnStats(turn(assistant({ time: { created: NaN, completed: 5000 } }), parts))?.responseTokensPerSecond).toBeNull();
  });

  test('tracks toolCallsCount, first output across tool-only steps, and per-step generation windows', () => {
    const failedTool: Part = {
      id: 'failed-tool',
      sessionID: user.sessionID,
      messageID: 'a1',
      type: 'tool',
      tool: 'bash',
      callID: 'failed-tool',
      state: { status: 'error', input: {}, error: 'boom', time: { start: 2500, end: 3500 } },
    };
    const multiStep = [
      { info: user, parts: [] },
      {
        info: assistant({
          id: 'a1',
          time: { created: 1000, firstToken: 1500, responseCompleted: 2500, completed: 2500 },
          tokens: { input: 100, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
        }),
        parts: [tool(2500, 3500), failedTool],
      },
      {
        info: assistant({
          id: 'a2',
          time: { created: 4000, firstToken: 4500, completed: 6000 },
          tokens: { input: 100, output: 200, reasoning: 100, cache: { read: 0, write: 0 } },
        }),
        parts: [{ ...text(4500), text: 'done', time: { start: 4500, end: 6000 } }],
      },
    ];
    const multiStats = getLatestCompletedTurnStats(multiStep);
    expect(multiStats?.stepsCount).toBe(2);
    expect(multiStats?.toolCallsCount).toBe(2);
    expect(multiStats?.turnTtftMs).toBe(500);
    expect(multiStats?.totalGeneratedTokens).toBe(300);
    expect(multiStats?.tokensPerSecond).toBeCloseTo(300 / 3.5, 5);
    expect(multiStats?.generationTokensPerSecond).toBeCloseTo(100, 5);

    const partialTtft = [
      { info: user, parts: [] },
      {
        info: assistant({
          id: 'a1',
          time: { created: 1000, firstToken: 1400, completed: 3000 },
          tokens: { input: 100, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
        }),
        parts: [],
      },
      {
        info: assistant({
          id: 'a2',
          time: { created: 4000, completed: 6000 },
          tokens: { input: 100, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
        }),
        parts: [],
      },
    ];
    const partialStats = getLatestCompletedTurnStats(partialTtft);
    expect(partialStats?.turnTtftMs).toBe(400);
    expect(partialStats?.firstOutputSampleCount).toBe(1);
    expect(partialStats?.generationTokensPerSecond).toBeCloseTo(200 / 3.6, 5);
    expect(partialStats?.tokensPerSecond).toBe(50);

    const zeroToolStats = getLatestCompletedTurnStats(turn(assistant({ time: { created: 1000, completed: 5000 } })));
    expect(zeroToolStats?.toolCallsCount).toBe(0);
    expect(zeroToolStats?.turnTtftMs).toBeNull();
    expect(zeroToolStats?.generationTokensPerSecond).toBe(25);

    const noReasoningTokens = { input: 250, output: 120, cache: { read: 0, write: 0 } };
    const noReasoningStats = getLatestCompletedTurnStats(turn(assistant({
      time: { created: 1000, firstToken: 2000, completed: 5000 },
      tokens: noReasoningTokens,
    })));
    expect(noReasoningStats?.tokensPerSecond).toBe(30);
    expect(noReasoningStats?.effectiveGeneratedTokens).toBe(120);
    expect(noReasoningStats?.generationTokensPerSecond).toBe(40);

    const invalidReasoningStats = getLatestCompletedTurnStats(turn(assistant({
      time: { created: 1000, firstToken: 2000, completed: 5000 },
      tokens: { input: 250, output: 120, reasoning: -1, cache: { read: 0, write: 0 } },
    })));
    expect(invalidReasoningStats?.effectiveGeneratedTokens).toBeNull();
    expect(invalidReasoningStats?.generationTokensPerSecond).toBeNull();
    expect(invalidReasoningStats?.tokensPerSecond).toBeNull();
    expect(invalidReasoningStats?.totalLlmDurationMs).toBe(4000);
  });

  const noParts = () => undefined;

  test('uses the same completed step calculation while running and after settling', () => {
    const records: Array<{ info: AssistantMessage | UserMessage; parts: Part[] }> = [
      { info: user, parts: [] },
      {
        info: assistant({
          id: 'done',
          time: { created: 1000, firstToken: 2000, responseCompleted: 5000, completed: 5000 },
          tokens: { input: 100, output: 400, reasoning: 0, cache: { read: 0, write: 0 } },
        }),
        parts: [measuredTool('done-tool', 3000, 4000)],
      },
      {
        info: assistant({
          id: 'hidden',
          time: { created: 6000, firstToken: 7000, completed: 9000 },
          tokens: { input: 200, output: 500, reasoning: 450, cache: { read: 300, write: 50 } },
        }),
        parts: [{ id: 'hidden:r', sessionID: user.sessionID, messageID: 'hidden', type: 'reasoning', text: '', time: { start: 7000 } }],
      },
    ];
    const messages = records.map((record) => record.info);
    const partsById = new Map(records.map((record) => [record.info.id, record.parts]));
    const running = getRunningTurnTelemetry(messages, (id) => partsById.get(id));
    const settled = getLatestCompletedTurnStats(records);

    expect(running?.completed?.stepsCount).toBe(2);
    expect(running?.completed?.generationTokensPerSecond).toBeCloseTo(settled?.generationTokensPerSecond ?? NaN, 8);
    expect(running?.completed?.tokensPerSecond).toBeCloseTo(settled?.tokensPerSecond ?? NaN, 8);
    expect(running?.completed?.totalGeneratedTokens).toBe(900);
    expect(running?.completed?.reasoningTokens).toBe(450);
    expect(running?.completed?.requestInputTokens).toBe(650);
    expect(running?.completed?.outputTokens).toBe(900);
    expect(running?.completed?.cacheHitPercent).toBeCloseTo(settled?.cacheHitPercent ?? NaN, 8);
    expect(running?.completed?.firstOutputSampleCount).toBe(2);
    expect(running?.completed?.totalToolDurationMs).toBe(3000);
    expect(isSameRunningTurnTelemetry(running, getRunningTurnTelemetry(messages, (id) => partsById.get(id)))).toBe(true);

    partsById.set('done', [measuredTool('done-tool', 3000, 4000), measuredTool('late-tool', 700, 4500)]);
    const late = getRunningTurnTelemetry(messages, (id) => partsById.get(id));
    expect(late?.completed?.totalToolDurationMinMs).toBe(3000);
    expect(late?.completed?.totalToolDurationMaxMs).toBe(3700);
    expect(isSameRunningTurnTelemetry(running, late)).toBe(false);
  });

  test('hides the response speed while a completed step with reasoning is missing its parts', () => {
    const records: Array<{ info: AssistantMessage | UserMessage; parts: Part[] }> = [
      { info: user, parts: [] },
      {
        info: assistant({
          id: 'done',
          time: { created: 1000, firstToken: 10000, responseCompleted: 11000, completed: 11000 },
          tokens: { input: 100, output: 700, reasoning: 690, cache: { read: 0, write: 0 } },
        }),
        parts: [{ id: 'hidden:r', sessionID: user.sessionID, messageID: 'done', type: 'reasoning', text: 'r'.repeat(690), time: { start: 10000 } }],
      },
    ];
    const messages = records.map((record) => record.info);
    const partsById = new Map(records.map((record) => [record.info.id, record.parts]));
    const missingParts = getRunningTurnTelemetry(messages, () => undefined);
    expect(missingParts?.completed?.generationTokensPerSecond).toBeNull();
    expect(missingParts?.completed?.tokensPerSecond).not.toBeNull();
    const loaded = getRunningTurnTelemetry(messages, (id) => partsById.get(id));
    expect(loaded?.completed?.generationTokensPerSecond).toBeCloseTo(getLatestCompletedTurnStats(records)?.generationTokensPerSecond ?? NaN, 8);
  });

  test('a running turn ignores previous messages and never reads parts of the active step', () => {
    const records = turn(assistant({ id: 'previous', tokens: { input: 100, output: 900, reasoning: 0, cache: { read: 0, write: 0 } } }));
    const currentUser: UserMessage = { ...user, id: 'u2', time: { created: 6000 } };
    const active = assistant({ id: 'active', time: { created: 7000 }, tokens: undefined });
    const readIds: string[] = [];
    const running = getRunningTurnTelemetry(
      [...records.map((record) => record.info), currentUser, active],
      (id) => {
        readIds.push(id);
        return id === 'previous' ? [{ id: 'old', sessionID: user.sessionID, messageID: 'previous', type: 'reasoning', text: '', time: { start: 1000 } }] : undefined;
      },
    );
    expect(readIds).toEqual([]);
    expect(running?.completed).toBeNull();
    expect(running?.activeStepStartMs).toBe(7000);
    expect(running?.activeStepFirstTokenMs).toBeNull();
  });

  test('reads the step in flight from its start and first output stamps', () => {
    const messages = [
      user,
      assistant({ id: 'done', time: { created: 1000, firstToken: 2000, responseCompleted: 5000 },
        tokens: { input: 100, output: 400, reasoning: 0, cache: { read: 0, write: 0 } } }),
      assistant({ id: 'live', time: { created: 6000, firstToken: 7000 }, tokens: undefined }),
    ];
    const running = getRunningTurnTelemetry(messages, noParts);

    expect(running?.activeStepStartMs).toBe(6000);
    expect(running?.activeStepFirstTokenMs).toBe(7000);
    expect(running?.completed?.stepsCount).toBe(1);
    expect(running?.completed?.turnTtftMs).toBe(1000);
    expect(running?.completed?.generationTokensPerSecond).toBeCloseTo(400 / 3, 5);
  });

  test('a step that has not emitted anything reports no first output, and a turn waits on tools without a step', () => {
    const waitingOutput = getRunningTurnTelemetry([
      user,
      assistant({ id: 'live', time: { created: 1000 }, tokens: undefined }),
    ], noParts);
    expect(waitingOutput?.activeStepStartMs).toBe(1000);
    expect(waitingOutput?.activeStepFirstTokenMs).toBeNull();
    expect(waitingOutput?.completed).toBeNull();

    const waitingOnTools = getRunningTurnTelemetry([
      user,
      assistant({ id: 'step', time: { created: 1000, firstToken: 2000, responseCompleted: 5000 } }),
    ], noParts);
    expect(waitingOnTools?.activeStepStartMs).toBeNull();
    expect(waitingOnTools?.completed?.stepsCount).toBe(1);
    expect(waitingOnTools?.completed?.generationTokensPerSecond).toBeCloseTo(100 / 3, 5);
  });

  test('a prompt without an assistant step or without a user message has nothing to read', () => {
    expect(getRunningTurnTelemetry([], noParts)).toBeNull();
    expect(getRunningTurnTelemetry([assistant()], noParts)).toBeNull();
    expect(getRunningTurnTelemetry([user], noParts)).toEqual({ activeStepStartMs: null, activeStepFirstTokenMs: null, completed: null });
  });

  test('the running reading only changes when a rendered figure changes', () => {
    const messages = [user, assistant({ id: 'live', time: { created: 1000, firstToken: 2000 }, tokens: undefined })];
    const first = getRunningTurnTelemetry(messages, noParts);
    expect(isSameRunningTurnTelemetry(first, getRunningTurnTelemetry(messages, noParts))).toBe(true);
    expect(isSameRunningTurnTelemetry(first, getRunningTurnTelemetry([user, assistant({ id: 'live', time: { created: 1000, firstToken: 2100 }, tokens: undefined })], noParts))).toBe(false);
    expect(isSameRunningTurnTelemetry(null, first)).toBe(false);
    expect(isSameRunningTurnTelemetry(null, null)).toBe(true);
  });
});
