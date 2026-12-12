import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import type { ToolResultMessage } from '@earendil-works/pi-ai';
import type {
  AgentSettlement,
  CompactionEndResult,
  PiEvent,
  WireAgentMessage,
  WireToolResultMessage,
} from '@pialo/contracts';

import { isWireRecord, type WireRecord } from './wire-frame-budget.js';
import type { ImageStore } from './image-store.js';
import { assistantFirstTokenMsOf } from './assistant-timing.js';
import { promptDisplayOf } from './prompt-display.js';

const ESCAPE = String.fromCharCode(27);
const ANSI = new RegExp(`${ESCAPE}\\[[0-9;?]*[ -/]*[@-~]`, 'g');

export function stripAnsi(value: string): string {
  return value.replace(ANSI, '');
}

function withoutDetailsStructured<Value>(record: Value): Value {
  if (!isWireRecord(record)) return record;
  const details = record.details;
  if (!isWireRecord(details) || !('structuredContent' in details)) return record;
  const nextDetails: WireRecord = { ...details };
  delete nextDetails.structuredContent;
  // SAFETY: the record is a JSON object and only one key was removed from its details.
  return { ...record, details: nextDetails } as Value;
}

function withoutNestedStructured(nestedCalls: WireRecord): WireRecord {
  const calls = nestedCalls.calls;
  if (!Array.isArray(calls)) return nestedCalls;
  let changed = false;
  const nextCalls = calls.map((call) => {
    if (!isWireRecord(call)) return call;
    let next: WireRecord = call;
    if ('result' in call) {
      const cleaned = stripStructuredContentFromResult(call.result);
      if (cleaned !== call.result) next = { ...next, result: cleaned };
    }
    const withDetails = withoutDetailsStructured(next);
    if (withDetails !== next || next !== call) changed = true;
    return withDetails;
  });
  if (!changed) return nestedCalls;
  return { ...nestedCalls, calls: nextCalls };
}

export function stripStructuredContentFromResult<Value>(value: Value): Value {
  if (!isWireRecord(value)) return value;
  let record: WireRecord = value;
  if ('structuredContent' in record) {
    record = { ...record };
    delete record.structuredContent;
  }
  record = withoutDetailsStructured(record);
  if (isWireRecord(record.nestedCalls)) {
    const nested = withoutNestedStructured(record.nestedCalls);
    if (nested !== record.nestedCalls) record = { ...record, nestedCalls: nested };
  }
  // SAFETY: stripping only removes keys; the value keeps the shape its caller projected.
  return record as Value;
}

export function stripStructuredContentFromMessage<Value>(value: Value): Value {
  if (!isWireRecord(value)) return value;
  let record: WireRecord = value;
  if ('structuredContent' in record) {
    record = { ...record };
    delete record.structuredContent;
  }
  record = withoutDetailsStructured(record);
  if (isWireRecord(record.nestedCalls)) {
    const nested = withoutNestedStructured(record.nestedCalls);
    if (nested !== record.nestedCalls) record = { ...record, nestedCalls: nested };
  }
  // SAFETY: stripping only removes keys; the value keeps the message shape its caller projected.
  return record as Value;
}

function wireMessage(message: AgentMessage): WireAgentMessage {
  const inputDisplay = promptDisplayOf(message);
  const firstTokenMs = assistantFirstTokenMsOf(message);
  let patched: AgentMessage | (AgentMessage & { inputDisplay?: ReturnType<typeof promptDisplayOf>; firstTokenMs?: number }) = message;
  if (inputDisplay !== undefined || firstTokenMs !== undefined) {
    const copy: AgentMessage & { inputDisplay?: ReturnType<typeof promptDisplayOf>; firstTokenMs?: number } = { ...message };
    if (inputDisplay !== undefined) copy.inputDisplay = inputDisplay;
    if (firstTokenMs !== undefined) copy.firstTokenMs = firstTokenMs;
    patched = copy;
  }
  // SAFETY: an agent message is the wire's message shape once structured content is removed.
  return stripStructuredContentFromMessage(patched) as WireAgentMessage;
}

function wireToolResult(message: ToolResultMessage): WireToolResultMessage {
  // SAFETY: a tool result is the wire's tool result shape once structured content is removed.
  return stripStructuredContentFromResult(message) as WireToolResultMessage;
}

function compactionEndEvent(
  event: Extract<AgentSessionEvent, { type: 'compaction_end' }>,
  entryId: string | undefined,
): PiEvent {
  const result: CompactionEndResult | undefined = event.result
    ? { tokensBefore: event.result.tokensBefore, summary: event.result.summary }
    : undefined;
  if (result && event.result?.estimatedTokensAfter !== undefined) {
    result.estimatedTokensAfter = event.result.estimatedTokensAfter;
  }
  const projected: Extract<PiEvent, { type: 'compaction_end' }> = {
    type: 'compaction_end',
    reason: event.reason,
    result,
    aborted: event.aborted,
    willRetry: event.willRetry,
  };
  if (event.errorMessage !== undefined) projected.errorMessage = event.errorMessage;
  if (!event.aborted && result !== undefined && entryId !== undefined) projected.entryId = entryId;
  return projected;
}

function allowlistedEvent(event: AgentSessionEvent, terminal: AgentSettlement | null, entryId: string | undefined): PiEvent {
  if (event.type === 'agent_settled') return { type: 'agent_settled', terminal };
  if (event.type === 'entry_appended') return { type: 'entry_appended', entryType: event.entry.type };
  if (event.type === 'compaction_end') return compactionEndEvent(event, entryId);
  if (event.type === 'tool_execution_end') {
    return { ...event, result: stripStructuredContentFromResult(event.result) };
  }
  if (event.type === 'tool_execution_update') {
    return { ...event, partialResult: stripStructuredContentFromResult(event.partialResult) };
  }
  if (event.type === 'queue_update') {
    return {
      type: 'queue_update',
      steering: event.steering,
      followUp: event.followUp,
      queueRevision: 0,
    };
  }
  if (event.type === 'session_info_changed') {
    return {
      type: 'session_info_changed',
      name: event.name === undefined ? undefined : stripAnsi(event.name),
    };
  }
  if (event.type === 'agent_end') {
    return { ...event, messages: event.messages.map(wireMessage) };
  }
  if (event.type === 'message_start' || event.type === 'message_update' || event.type === 'message_end') {
    return { ...event, message: wireMessage(event.message) };
  }
  if (event.type === 'turn_end') {
    const projected: Extract<PiEvent, { type: 'turn_end' }> = {
      ...event,
      message: wireMessage(event.message),
      toolResults: event.toolResults.map(wireToolResult),
    };
    if (entryId !== undefined) projected.entryId = entryId;
    return projected;
  }
  return event;
}

export function projectSessionEvent(
  event: AgentSessionEvent,
  terminal: AgentSettlement | null,
  sessionId: string,
  images: ImageStore,
  entryId?: string,
): PiEvent {
  return images.project(allowlistedEvent(event, terminal, entryId), sessionId);
}
