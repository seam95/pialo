import { describe, expect, test } from 'vitest';

import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import { isRefImage, type AgentSettlement } from '@pialo/contracts';

import { projectSessionEvent, stripAnsi } from './event-projection.js';
import { createImageStore } from './image-store.js';
import { isWireRecord } from './wire-frame-budget.js';

const project = (event: AgentSessionEvent, terminal: AgentSettlement | null = null) =>
  projectSessionEvent(event, terminal, 'session-1', createImageStore());

const assistant = (
  content: AssistantMessage['content'] = [{ type: 'text', text: 'done' }],
): AssistantMessage => ({
  role: 'assistant',
  content,
  api: 'openai-responses',
  provider: 'openai',
  model: 'test-model',
  usage: {
    input: 1,
    output: 1,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 2,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
  stopReason: 'stop',
  timestamp: 1,
});

describe('projectSessionEvent', () => {
  test('settlement carries the terminal captured for the frame', () => {
    const projected = project({ type: 'agent_settled', aborted: false }, {
      stopReason: 'error',
      errorMessage: 'upstream failed',
    });
    expect(projected).toEqual({
      type: 'agent_settled',
      terminal: { stopReason: 'error', errorMessage: 'upstream failed' },
    });
  });

  test('entry_appended keeps only the entry type', () => {
    // SAFETY: the test event carries only the fields the projection reads.
    const projected = project({
      type: 'entry_appended',
      entry: { type: 'message', id: 'e1' },
    } as AgentSessionEvent);
    expect(projected).toEqual({ type: 'entry_appended', entryType: 'message' });
  });

  test('compaction_end keeps the summary the host wrote', () => {
    // SAFETY: the fixture result carries the fields the projection reads.
    const projected = project({
      type: 'compaction_end',
      reason: 'manual',
      result: { tokensBefore: 900, estimatedTokensAfter: 300, summary: 'long text' },
      aborted: false,
      willRetry: false,
    } as AgentSessionEvent);
    expect(projected).toEqual({
      type: 'compaction_end',
      reason: 'manual',
      result: { tokensBefore: 900, estimatedTokensAfter: 300, summary: 'long text' },
      aborted: false,
      willRetry: false,
    });
  });

  test('compaction_end attaches the persisted entry id only on completed compactions', () => {
    const completed = projectSessionEvent(
      // SAFETY: the fixture carries only the fields compaction_end projection reads.
      {
        type: 'compaction_end',
        reason: 'threshold',
        result: { tokensBefore: 900, estimatedTokensAfter: 300, summary: 'long text' },
        aborted: false,
        willRetry: false,
      } as AgentSessionEvent,
      null,
      'session-1',
      createImageStore(),
      'entry-compact',
    );
    expect(completed).toEqual({
      type: 'compaction_end',
      reason: 'threshold',
      result: { tokensBefore: 900, estimatedTokensAfter: 300, summary: 'long text' },
      aborted: false,
      willRetry: false,
      entryId: 'entry-compact',
    });

    const aborted = projectSessionEvent(
      // SAFETY: the fixture carries only the fields compaction_end projection reads.
      {
        type: 'compaction_end',
        reason: 'overflow',
        result: undefined,
        aborted: true,
        willRetry: false,
      } as AgentSessionEvent,
      null,
      'session-1',
      createImageStore(),
      'entry-compact',
    );
    expect('entryId' in aborted).toBe(false);
  });

  test('compaction_end without a result keeps result undefined', () => {
    // SAFETY: the fixture carries the fields the projection reads.
    const projected = project({
      type: 'compaction_end',
      reason: 'overflow',
      result: undefined,
      aborted: true,
      willRetry: false,
    } as AgentSessionEvent);
    expect(projected).toEqual({
      type: 'compaction_end',
      reason: 'overflow',
      result: undefined,
      aborted: true,
      willRetry: false,
    });
  });

  test('tool results lose structured content but keep text', () => {
    const projected = project({
      type: 'tool_execution_end',
      toolCallId: 'call-1',
      toolName: 'read',
      result: { content: [{ type: 'text', text: 'body' }], structuredContent: { huge: true } },
      isError: false,
    });
    expect(projected.type).toBe('tool_execution_end');
    expect(projected).toMatchObject({
      result: { content: [{ type: 'text', text: 'body' }] },
    });
  });

  test('tool results lose both structured content copies and keep the details the UI reads', () => {
    const projected = project({
      type: 'tool_execution_end',
      toolCallId: 'call-1',
      toolName: 'stage7_huge',
      result: {
        content: [{ type: 'text', text: 'body' }],
        structuredContent: { marker: 'A' },
        details: { kind: 'payload', commandId: 'bg-1', structuredContent: { marker: 'B' } },
      },
      isError: false,
    });
    expect(projected.type).toBe('tool_execution_end');
    if (projected.type !== 'tool_execution_end') throw new Error('expected tool_execution_end');
    const result = projected.result;
    if (!isWireRecord(result)) throw new Error('expected a tool result object');
    expect(result).not.toHaveProperty('structuredContent');
    expect(result.details).toEqual({ kind: 'payload', commandId: 'bg-1' });
    expect(result.content).toEqual([{ type: 'text', text: 'body' }]);
  });

  test('streamed tool updates lose structured content as well', () => {
    const projected = project({
      type: 'tool_execution_update',
      toolCallId: 'call-1',
      toolName: 'stage7_huge',
      args: {},
      partialResult: {
        content: [{ type: 'text', text: 'partial' }],
        structuredContent: { marker: 'A' },
        details: { kind: 'payload', structuredContent: { marker: 'B' } },
      },
    });
    expect(projected.type).toBe('tool_execution_update');
    if (projected.type !== 'tool_execution_update') throw new Error('expected tool_execution_update');
    const result = projected.partialResult;
    if (!isWireRecord(result)) throw new Error('expected a partial result object');
    expect(result).not.toHaveProperty('structuredContent');
    expect(result.details).toEqual({ kind: 'payload' });
  });

  test('tool result messages and nested calls lose structured content but keep pairing', () => {
    const toolResultMessage = Object.assign({
      role: 'toolResult' as const,
      toolCallId: 'call-9',
      toolName: 'stage7_huge',
      content: [{ type: 'text' as const, text: 'body' }],
      details: { kind: 'payload', structuredContent: { marker: 'B' } },
      isError: false,
      timestamp: 1,
    }, {
      nestedCalls: {
        complete: true,
        calls: [{
          id: 'call-9/1',
          name: 'read',
          arguments: { path: '/tmp/a' },
          status: 'ok' as const,
          result: { content: [], structuredContent: { marker: 'C' }, details: { structuredContent: { marker: 'D' } } },
        }],
      },
    });
    const projected = project({ type: 'message_end', message: toolResultMessage });
    expect(projected.type).toBe('message_end');
    if (projected.type !== 'message_end') throw new Error('expected message_end');
    expect(projected.message).toMatchObject({ role: 'toolResult', toolCallId: 'call-9' });
    const message = projected.message;
    if (!isWireRecord(message)) throw new Error('expected a message object');
    expect(message).not.toHaveProperty('structuredContent');
    expect(message.details).toEqual({ kind: 'payload' });
    const nested = message.nestedCalls;
    if (!isWireRecord(nested) || !Array.isArray(nested.calls)) throw new Error('expected nested calls');
    const call = nested.calls[0];
    if (!isWireRecord(call)) throw new Error('expected a nested call');
    expect(call.arguments).toEqual({ path: '/tmp/a' });
    expect(call.result).toEqual({ content: [], details: {} });
  });

  test('turn_end strips both the message and every tool result', () => {
    const projected = project({
      type: 'turn_end',
      message: assistant(),
      toolResults: [{
        role: 'toolResult',
        toolCallId: 'call-3',
        toolName: 'stage7_huge',
        content: [{ type: 'text', text: 'body' }],
        details: { kind: 'payload', structuredContent: { marker: 'B' } },
        isError: false,
        timestamp: 1,
      }],
    });
    expect(projected.type).toBe('turn_end');
    if (projected.type !== 'turn_end') throw new Error('expected turn_end');
    expect(projected.toolResults[0]?.toolCallId).toBe('call-3');
    expect(projected.toolResults[0]?.details).toEqual({ kind: 'payload' });
  });

  test('turn_end carries the assistant entry id the host resolved, and nothing when it has none', () => {
    const withEntry = projectSessionEvent(
      {
        type: 'turn_end',
        message: assistant(),
        toolResults: [{
          role: 'toolResult',
          toolCallId: 'call-4',
          toolName: 'read',
          content: [{ type: 'text', text: 'body' }],
          isError: false,
          timestamp: 1,
        }],
      },
      null,
      'session-1',
      createImageStore(),
      'entry-assistant',
    );
    expect(withEntry.type === 'turn_end' && withEntry.entryId).toBe('entry-assistant');

    const withoutEntry = project({ type: 'turn_end', message: assistant(), toolResults: [] });
    expect(withoutEntry.type === 'turn_end' && withoutEntry.entryId).toBeUndefined();
  });

  test('an entry id on a turn never attaches to any other event', () => {
    const projected = projectSessionEvent(
      { type: 'message_end', message: assistant() },
      null,
      'session-1',
      createImageStore(),
      'entry-assistant',
    );
    expect('entryId' in projected).toBe(false);
  });

  test('session names lose ANSI sequences', () => {
    expect(stripAnsi('\u001b[31mred\u001b[0m text')).toBe('red text');
    const projected = project({ type: 'session_info_changed', name: '\u001b[1mTitle\u001b[0m' });
    expect(projected).toEqual({ type: 'session_info_changed', name: 'Title' });
  });

  test('images in message events become refs', () => {
    const projected = project({
      type: 'message_start',
      message: {
        role: 'user',
        content: [
          {
            type: 'image',
            mimeType: 'image/png',
            data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
          },
        ],
        timestamp: 1,
      },
    });
    expect(projected.type).toBe('message_start');
    if (projected.type !== 'message_start' || !('content' in projected.message)) {
      throw new Error('expected a message with content');
    }
    const content = projected.message.content;
    if (!Array.isArray(content)) throw new Error('expected content blocks');
    const first = content[0];
    if (!first || first.type !== 'image') throw new Error('expected an image block');
    expect(isRefImage(first)).toBe(true);
  });

  test('agent_end maps every message to the wire form and strips structured content', () => {
    const projected = project({
      type: 'agent_end',
      messages: [
        assistant(),
        {
          role: 'toolResult',
          toolCallId: 'call-4',
          toolName: 'stage7_huge',
          content: [{ type: 'text', text: 'body' }],
          details: { kind: 'payload', structuredContent: { marker: 'B' } },
          isError: false,
          timestamp: 1,
        },
      ],
      willRetry: false,
    });
    expect(projected.type).toBe('agent_end');
    if (projected.type !== 'agent_end') throw new Error('expected agent_end');
    expect(projected.messages[0]).toMatchObject({ role: 'assistant' });
    expect(projected.messages[1]).toMatchObject({ role: 'toolResult', toolCallId: 'call-4' });
    const toolResult = projected.messages[1];
    if (!isWireRecord(toolResult)) throw new Error('expected a tool result message');
    expect(toolResult.details).toEqual({ kind: 'payload' });
    expect(projected.willRetry).toBe(false);
  });
});
