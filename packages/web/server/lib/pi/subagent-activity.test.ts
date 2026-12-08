import { describe, expect, test } from 'vitest';

import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import type { AssistantMessage, AssistantMessageEvent, UserMessage } from '@earendil-works/pi-ai';
import type { WireSubagentSummary } from '@pialo/contracts';

import {
  applySubagentSessionEvent,
  createSubagentActivity,
  markSubagentRunning,
  pushActivityStep,
  snapshotSubagentActivity,
  type SubagentActivityTarget,
} from './subagent-activity.js';

const summary = (): WireSubagentSummary => ({
  childSessionId: 'child-1',
  executionId: 'exec-1',
  role: 'worker',
  description: 'fixture',
  status: 'queued',
  startedAt: 1_000,
});

const target = (): SubagentActivityTarget => ({
  summary: summary(),
  toolUses: 0,
  activeTools: new Map(),
  recentSteps: [],
  activity: createSubagentActivity(1_000),
});

const assistant = (overrides: Partial<AssistantMessage> = {}): AssistantMessage => ({
  role: 'assistant',
  content: [],
  // SAFETY: the api tag is opaque in these tests; only role, content and stopReason are read.
  api: 'fixture-completions',
  provider: 'fixture',
  model: 'child',
  usage: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
  stopReason: 'stop',
  timestamp: 1_000,
  ...overrides,
});

const user = (content: UserMessage['content']): UserMessage => ({ role: 'user', content, timestamp: 1_000 });

const update = (event: AssistantMessageEvent): AgentSessionEvent => ({
  type: 'message_update',
  message: assistant(),
  assistantMessageEvent: event,
});

const contextEditEvent = (): AgentSessionEvent => ({
  type: 'entry_appended',
  entry: { type: 'context_edit', id: 'e1', parentId: null, timestamp: '1970-01-01T00:00:00.001Z', targetId: 't1', replacement: null },
});

describe('subagent live activity', () => {
  test('markSubagentRunning moves a queued phase to waiting_for_model', () => {
    const active = target();
    expect(active.activity.phase).toBe('queued');
    markSubagentRunning(active.activity, 5_000);
    expect(active.activity.phase).toBe('waiting_for_model');
    expect(active.activity.lastActivityAt).toBe(5_000);
  });

  test('turn_start counts the turn and resets the running draft', () => {
    const active = target();
    active.activity.thinkingChars = 20;
    active.activity.textChars = 30;
    active.activity.textTail = 'partial draft';
    const outcome = applySubagentSessionEvent(active, { type: 'turn_start' }, { redactions: [] });
    expect(active.activity.turnCount).toBe(1);
    expect(active.activity.phase).toBe('waiting_for_model');
    expect(active.activity.thinkingChars).toBe(0);
    expect(active.activity.textChars).toBe(0);
    expect(active.activity.textTail).toBe('');
    expect(outcome.publish).toBe(false);
    expect(outcome.refreshEntries).toBe(false);
  });

  test('the initial prompt is not a steer while later user messages are', () => {
    const active = target();
    applySubagentSessionEvent(active, { type: 'message_start', message: user('map the fixture') }, { redactions: [] });
    expect(active.activity.sawInitialPrompt).toBe(true);
    expect(active.activity.lastSteerDeliveredAt).toBeUndefined();
    expect(active.activity.steps).toHaveLength(0);
    const outcome = applySubagentSessionEvent(
      active,
      { type: 'message_start', message: user('focus on /secret/root/handler') },
      { redactions: ['/secret/root'], now: () => 2_000 },
    );
    expect(active.activity.lastSteerDeliveredAt).toBe(2_000);
    expect(active.activity.steps.at(-1)?.text).toBe('steer: focus on <path>/handler');
    expect(outcome.publish).toBe(false);
    expect(outcome.refreshEntries).toBe(false);
  });

  test('a whitespace-only steer records the timestamp but adds no empty step', () => {
    const active = target();
    applySubagentSessionEvent(active, { type: 'message_start', message: user('map the fixture') }, { redactions: [] });
    applySubagentSessionEvent(
      active,
      { type: 'message_start', message: user('   \n\t  ') },
      { redactions: [], now: () => 2_500 },
    );
    applySubagentSessionEvent(
      active,
      { type: 'message_start', message: user([{ type: 'text', text: ' ' }]) },
      { redactions: [], now: () => 2_600 },
    );
    expect(active.activity.lastSteerDeliveredAt).toBe(2_600);
    expect(active.activity.steps).toHaveLength(0);
  });

  test('a steer delivered through text blocks is redacted and ordered after earlier steps', () => {
    const active = target();
    applySubagentSessionEvent(active, { type: 'message_start', message: user('map the fixture') }, { redactions: [] });
    applySubagentSessionEvent(
      active,
      { type: 'tool_execution_start', toolCallId: 't1', toolName: 'read', args: { path: 'a.ts' } },
      { redactions: [] },
    );
    applySubagentSessionEvent(
      active,
      { type: 'tool_execution_end', toolCallId: 't1', toolName: 'read', result: {}, isError: false },
      { redactions: [] },
    );
    applySubagentSessionEvent(
      active,
      { type: 'message_start', message: user([{ type: 'text', text: 'also check  /private/secret/root/notes' }]) },
      { redactions: ['/secret/root'] },
    );
    expect(active.activity.steps.at(-1)?.text).toBe('steer: also check /private<path>/notes');
    const steerIndex = active.activity.steps.findIndex((step) => step.text.startsWith('steer:'));
    const toolIndex = active.activity.steps.findIndex((step) => step.text.includes('read'));
    expect(steerIndex).toBeGreaterThan(toolIndex);
  });

  test('message_update tracks thinking, writing and tool-call phases without publishing', () => {
    const active = target();
    let outcome = applySubagentSessionEvent(
      active,
      update({ type: 'thinking_start', contentIndex: 0, partial: assistant() }),
      { redactions: [] },
    );
    expect(active.activity.phase).toBe('thinking');
    expect(active.activity.thinkingChars).toBe(0);
    expect(outcome.publish).toBe(false);
    expect(outcome.refreshEntries).toBe(false);
    applySubagentSessionEvent(
      active,
      update({ type: 'thinking_delta', contentIndex: 0, delta: 'abc', partial: assistant() }),
      { redactions: [] },
    );
    expect(active.activity.thinkingChars).toBe(3);
    outcome = applySubagentSessionEvent(active, update({ type: 'text_start', contentIndex: 1, partial: assistant() }), {
      redactions: [],
    });
    expect(active.activity.phase).toBe('writing');
    expect(outcome.publish).toBe(false);
    outcome = applySubagentSessionEvent(
      active,
      update({ type: 'text_delta', contentIndex: 1, delta: 'ok 👍🏻 done', partial: assistant() }),
      { redactions: [] },
    );
    expect(active.activity.textChars).toBe('ok 👍🏻 done'.length);
    expect(active.activity.textTail).toBe('ok 👍🏻 done');
    expect(active.activity.textTail.includes('\uFFFD')).toBe(false);
    expect(outcome.publish).toBe(false);
    outcome = applySubagentSessionEvent(
      active,
      update({ type: 'toolcall_start', contentIndex: 2, partial: assistant() }),
      { redactions: [] },
    );
    expect(active.activity.phase).toBe('calling_tool');
    expect(outcome.publish).toBe(false);
    applySubagentSessionEvent(
      active,
      update({ type: 'toolcall_delta', contentIndex: 2, delta: '{"path"', partial: assistant() }),
      { redactions: [] },
    );
    expect(active.activity.phase).toBe('calling_tool');
    outcome = applySubagentSessionEvent(active, update({ type: 'start', partial: assistant() }), { redactions: [] });
    expect(active.activity.phase).toBe('waiting_for_model');
    expect(outcome.publish).toBe(false);
  });

  test('a streamed tail cut through a surrogate pair drops the lone low surrogate', () => {
    const active = target();
    active.activity.textTail = '👍' + 'a'.repeat(238);
    applySubagentSessionEvent(active, update({ type: 'text_delta', contentIndex: 1, delta: 'b', partial: assistant() }), {
      redactions: [],
    });
    expect(active.activity.textTail.length).toBeLessThanOrEqual(240);
    const first = active.activity.textTail.charCodeAt(0);
    expect(first >= 0xdc00 && first <= 0xdfff).toBe(false);
    expect(active.activity.textTail.includes('\uFFFD')).toBe(false);
    expect(active.activity.textTail.endsWith('b')).toBe(true);
  });

  test('high-frequency stream events never publish', () => {
    const quiet = (event: AgentSessionEvent): void => {
      const active = target();
      const outcome = applySubagentSessionEvent(active, event, { redactions: [] });
      expect(outcome.publish).toBe(false);
      expect(outcome.refreshEntries).toBe(false);
    };
    quiet({ type: 'message_start', message: user('hello') });
    quiet({ type: 'message_start', message: assistant() });
    quiet(update({ type: 'start', partial: assistant() }));
    quiet(update({ type: 'thinking_start', contentIndex: 0, partial: assistant() }));
    quiet(update({ type: 'thinking_delta', contentIndex: 0, delta: 'x', partial: assistant() }));
    quiet(update({ type: 'text_start', contentIndex: 1, partial: assistant() }));
    quiet(update({ type: 'text_delta', contentIndex: 1, delta: 'x', partial: assistant() }));
    quiet(update({ type: 'toolcall_start', contentIndex: 2, partial: assistant() }));
    quiet(update({ type: 'toolcall_delta', contentIndex: 2, delta: '{}', partial: assistant() }));
    quiet({ type: 'tool_execution_update', toolCallId: 't1', toolName: 'read', args: {}, partialResult: null });
    quiet({ type: 'turn_start' });
    quiet({ type: 'compaction_start', reason: 'threshold' });
    quiet({ type: 'compaction_end', reason: 'threshold', result: undefined, aborted: false, willRetry: false });
    quiet({ type: 'auto_retry_start', attempt: 1, maxAttempts: 3, delayMs: 10, errorMessage: 'boom' });
    quiet({ type: 'auto_retry_end', success: true, attempt: 1 });
  });

  test('tool_execution_end counts the use, syncs the summary and returns to waiting', () => {
    const active = target();
    markSubagentRunning(active.activity);
    const start = applySubagentSessionEvent(
      active,
      { type: 'tool_execution_start', toolCallId: 't1', toolName: 'read', args: { path: 'a.ts' } },
      { redactions: [] },
    );
    expect(active.activity.phase).toBe('executing_tool');
    expect(start.publish).toBe(true);
    expect(start.refreshEntries).toBe(false);
    applySubagentSessionEvent(
      active,
      { type: 'tool_execution_update', toolCallId: 't1', toolName: 'read', args: {}, partialResult: null },
      { redactions: [] },
    );
    const outcome = applySubagentSessionEvent(
      active,
      { type: 'tool_execution_end', toolCallId: 't1', toolName: 'read', result: {}, isError: false },
      { redactions: [] },
    );
    expect(outcome.publish).toBe(true);
    expect(outcome.refreshEntries).toBe(false);
    expect(active.toolUses).toBe(1);
    expect(active.summary.toolUses).toBe(1);
    expect(active.activeTools.size).toBe(0);
    expect(active.activity.phase).toBe('waiting_for_model');
    expect(active.recentSteps.at(-1)).toBe('read: a.ts [ok]');
    expect(active.activity.steps.at(-1)?.text).toBe('read: a.ts [ok]');
    const failed = applySubagentSessionEvent(
      active,
      { type: 'tool_execution_start', toolCallId: 't2', toolName: 'grep', args: { pattern: 'x' } },
      { redactions: [] },
    );
    expect(failed.publish).toBe(true);
    applySubagentSessionEvent(
      active,
      { type: 'tool_execution_end', toolCallId: 't2', toolName: 'grep', result: {}, isError: true },
      { redactions: [] },
    );
    expect(active.recentSteps.at(-1)).toBe('grep: x [failed]');
  });

  test('retry and compaction phases enter and leave', () => {
    const active = target();
    applySubagentSessionEvent(
      active,
      { type: 'auto_retry_start', attempt: 1, maxAttempts: 3, delayMs: 10, errorMessage: 'boom' },
      { redactions: [] },
    );
    expect(active.activity.phase).toBe('retrying');
    expect(active.recentSteps.at(-1)).toContain('retry 1');
    applySubagentSessionEvent(active, { type: 'auto_retry_end', success: true, attempt: 1 }, { redactions: [] });
    expect(active.activity.phase).toBe('waiting_for_model');
    applySubagentSessionEvent(active, { type: 'compaction_start', reason: 'threshold' }, { redactions: [] });
    expect(active.activity.phase).toBe('compacting');
    expect(active.recentSteps.at(-1)).toContain('compaction');
    applySubagentSessionEvent(
      active,
      { type: 'compaction_end', reason: 'threshold', result: undefined, aborted: false, willRetry: false },
      { redactions: [] },
    );
    expect(active.activity.phase).toBe('waiting_for_model');
  });

  test('message_end records assistant previews and settles the activity', () => {
    const active = target();
    const ok = assistant({ content: [{ type: 'text', text: 'the handler is fine' }], stopReason: 'stop' });
    let outcome = applySubagentSessionEvent(active, { type: 'message_end', message: ok }, { redactions: [] });
    expect(active.recentSteps.at(-1)).toBe('assistant: the handler is fine');
    expect(outcome.publish).toBe(true);
    expect(outcome.refreshEntries).toBe(true);
    const failed = assistant({ stopReason: 'error', errorMessage: 'boom' });
    outcome = applySubagentSessionEvent(active, { type: 'message_end', message: failed }, { redactions: [] });
    expect(active.recentSteps).toHaveLength(1);
    expect(outcome.publish).toBe(true);
    const aborted = assistant({ stopReason: 'aborted' });
    applySubagentSessionEvent(active, { type: 'message_end', message: aborted }, { redactions: [] });
    expect(active.recentSteps).toHaveLength(1);
  });

  test('agent_settled flags settlement and a context edit refreshes entries', () => {
    const settled = target();
    const settledOutcome = applySubagentSessionEvent(settled, { type: 'agent_settled', aborted: false }, { redactions: [] });
    expect(settledOutcome.settled).toBe(true);
    expect(settledOutcome.publish).toBe(true);
    expect(settledOutcome.refreshEntries).toBe(true);
    const edited = target();
    const editOutcome = applySubagentSessionEvent(edited, contextEditEvent(), { redactions: [] });
    expect(editOutcome.publish).toBe(true);
    expect(editOutcome.refreshEntries).toBe(true);
    expect(edited.activity.phase).toBe('queued');
  });

  test('pushActivityStep keeps both step lists bounded in order', () => {
    const active = target();
    for (let index = 0; index < 35; index += 1) pushActivityStep(active, `step ${index}`, index + 1);
    expect(active.recentSteps).toHaveLength(30);
    expect(active.activity.steps).toHaveLength(30);
    expect(active.activity.steps[0]?.text).toBe('step 5');
    expect(active.activity.steps.at(-1)?.text).toBe('step 34');
  });

  test('snapshot exposes the preview and steer stamp only when present', () => {
    const active = target();
    const empty = snapshotSubagentActivity(active.activity, 5_000);
    expect(empty.phase).toBe('queued');
    expect(empty.idleMs).toBe(5_000 - active.activity.lastActivityAt);
    expect(empty.textPreview).toBeUndefined();
    expect(empty.lastSteerDeliveredAt).toBeUndefined();
    expect('textPreview' in empty).toBe(false);
    active.activity.textTail = '  draft text  ';
    active.activity.lastSteerDeliveredAt = 4_000;
    const full = snapshotSubagentActivity(active.activity, 5_000);
    expect(full.textPreview).toBe('draft text');
    expect(full.lastSteerDeliveredAt).toBe(4_000);
  });
});
