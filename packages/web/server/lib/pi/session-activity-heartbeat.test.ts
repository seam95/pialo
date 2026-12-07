import { describe, expect, test } from 'vitest';

import {
  ACTIVITY_PULSE_INTERVAL_MS,
  TOOL_PREVIEW_MAX_CHARS,
  applyActivityEvent,
  createActivityState,
  sanitizeToolPreview,
} from './session-activity.js';

const started = (toolCallId: string, args: Record<string, string>) => ({
  type: 'tool_execution_start' as const,
  toolCallId,
  toolName: 'bash',
  args,
});

describe('session activity heartbeat', () => {
  test('tracks turnStartedAt, activeTools lifecycle, and settled cleanup', () => {
    const state = createActivityState(1000);
    applyActivityEvent(state, { type: 'agent_start' }, 1000);
    expect(state.turnStartedAt).toBe(1000);

    applyActivityEvent(state, started('t1', { command: 'bun run migrate' }), 2000);
    const tool = state.activeTools.get('t1');
    expect(tool?.name).toBe('bash');
    expect(tool?.preview).toContain('bun run migrate');
    expect(tool?.startedAt).toBe(2000);
    expect(state.lastActivityAt).toBe(2000);

    applyActivityEvent(state, {
      type: 'tool_execution_end',
      toolCallId: 't1',
      toolName: 'bash',
      result: undefined,
      isError: false,
    }, 3000);
    expect(state.activeTools.has('t1')).toBe(false);

    applyActivityEvent(state, { type: 'agent_settled', terminal: null }, 4000);
    expect(state.turnStartedAt).toBeNull();
    expect(state.activeTools.size).toBe(0);
  });

  test('redacts sensitive argument values and truncates previews to 120 chars', () => {
    const preview = sanitizeToolPreview({
      command: 'curl -H "Authorization: Bearer supersecretvalue"',
      token: 'abc123',
    });
    expect(preview).not.toContain('abc123');
    expect(preview).not.toContain('supersecretvalue');
    expect(preview.length).toBeLessThanOrEqual(TOOL_PREVIEW_MAX_CHARS);

    const long = sanitizeToolPreview({ command: `x`.repeat(300) });
    expect(long.length).toBe(TOOL_PREVIEW_MAX_CHARS);
  });

  test('throttles tool_execution_update activity pulses to one per 5 seconds', () => {
    const state = createActivityState(1000);
    applyActivityEvent(state, { type: 'agent_start' }, 1000);
    applyActivityEvent(state, started('t1', { command: 'bun test' }), 2000);
    expect(state.lastActivityAt).toBe(2000);

    applyActivityEvent(state, {
      type: 'tool_execution_update',
      toolCallId: 't1',
      toolName: 'bash',
      args: {},
      partialResult: 'chunk',
    }, 4000);
    expect(state.lastActivityAt).toBe(2000);

    const afterWindow = 2000 + ACTIVITY_PULSE_INTERVAL_MS + 1;
    applyActivityEvent(state, {
      type: 'tool_execution_update',
      toolCallId: 't1',
      toolName: 'bash',
      args: {},
      partialResult: 'chunk',
    }, afterWindow);
    expect(state.lastActivityAt).toBe(afterWindow);
    expect(state.activeTools.get('t1')?.lastUpdateAt).toBe(afterWindow);
  });

  test('throttles assistant message_update deltas on the same pulse window', () => {
    const state = createActivityState(1000);
    applyActivityEvent(state, { type: 'agent_start' }, 1000);
    const assistantMessage = { role: 'assistant', content: [{ type: 'text', text: 'working' }] };
    applyActivityEvent(state, { type: 'message_update', message: assistantMessage, assistantMessageEvent: {} }, 1200);
    expect(state.lastActivityAt).toBe(1000);

    applyActivityEvent(state, { type: 'message_update', message: assistantMessage, assistantMessageEvent: {} }, 1000 + ACTIVITY_PULSE_INTERVAL_MS + 1);
    expect(state.lastActivityAt).toBe(1000 + ACTIVITY_PULSE_INTERVAL_MS + 1);
  });

  test('agent_settled resets the streaming pulse window for the next turn', () => {
    const state = createActivityState(1000);
    applyActivityEvent(state, { type: 'agent_start' }, 1000);
    const assistantMessage = { role: 'assistant', content: [{ type: 'text', text: 'working' }] };
    applyActivityEvent(state, { type: 'message_update', message: assistantMessage, assistantMessageEvent: {} }, 1000 + ACTIVITY_PULSE_INTERVAL_MS + 1);
    applyActivityEvent(state, { type: 'agent_settled', terminal: null }, 9000);
    expect(state.lastStreamingPulseAt).toBe(0);

    applyActivityEvent(state, { type: 'agent_start' }, 9500);
    applyActivityEvent(state, { type: 'message_update', message: assistantMessage, assistantMessageEvent: {} }, 9600);
    expect(state.lastActivityAt).toBe(9500);
  });
});
