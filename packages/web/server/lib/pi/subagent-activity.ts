import type { AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import type { AssistantMessage, UserMessage } from '@earendil-works/pi-ai';
import type {
  SubagentActivityPhase,
  SubagentLiveActivity,
  SubagentProgressStep,
  WireSubagentSummary,
} from '@pialo/contracts';

import { toolPreviewOf } from './subagent-handback.js';
import { isString } from '../shared/object-guards.js';

const RECENT_STEP_LIMIT = 30;
const ASSISTANT_PREVIEW_CHARS = 240;

export interface SubagentActivityState {
  phase: SubagentActivityPhase;
  turnCount: number;
  lastActivityAt: number;
  thinkingChars: number;
  textChars: number;
  textTail: string;
  sawInitialPrompt: boolean;
  lastSteerDeliveredAt?: number | undefined;
  steps: SubagentProgressStep[];
}

export interface SubagentActivityTarget {
  summary: WireSubagentSummary;
  toolUses: number;
  activeTools: Map<string, { name: string; preview: string; startedAt: number }>;
  recentSteps: string[];
  activity: SubagentActivityState;
}

export interface SubagentEventOutcome {
  refreshEntries: boolean;
  publish: boolean;
  flushPending: boolean;
  settled: boolean;
}

type StreamContent = UserMessage['content'] | AssistantMessage['content'];

const QUIET: SubagentEventOutcome = { refreshEntries: false, publish: false, flushPending: false, settled: false };
const REFRESH_PUBLISH: SubagentEventOutcome = { refreshEntries: true, publish: true, flushPending: false, settled: false };

function textOf(content: StreamContent): string {
  if (isString(content)) return content.trim();
  return content
    .flatMap((block) => (block.type === 'text' && isString(block.text) ? [block.text] : []))
    .join(' ')
    .trim();
}

function redact(text: string, redactions: readonly string[]): string {
  let result = text.replace(/\s+/g, ' ');
  for (const redaction of redactions) {
    if (redaction.length > 1) result = result.split(redaction).join('<path>');
  }
  return result.trim();
}

function trimTail(tail: string): string {
  let sliced = tail.slice(-ASSISTANT_PREVIEW_CHARS);
  const code = sliced.charCodeAt(0);
  if (code >= 0xdc00 && code <= 0xdfff) sliced = sliced.slice(1);
  return sliced;
}

export function createSubagentActivity(startedAt: number): SubagentActivityState {
  return {
    phase: 'queued',
    turnCount: 0,
    lastActivityAt: startedAt,
    thinkingChars: 0,
    textChars: 0,
    textTail: '',
    sawInitialPrompt: false,
    lastSteerDeliveredAt: undefined,
    steps: [],
  };
}

export function markSubagentRunning(activity: SubagentActivityState, now: number = Date.now()): void {
  if (activity.phase === 'queued') activity.phase = 'waiting_for_model';
  activity.lastActivityAt = now;
}

export function pushActivityStep(target: SubagentActivityTarget, step: string, at: number = Date.now()): void {
  target.recentSteps.push(step);
  if (target.recentSteps.length > RECENT_STEP_LIMIT) {
    target.recentSteps.splice(0, target.recentSteps.length - RECENT_STEP_LIMIT);
  }
  target.activity.steps.push({ at, text: step });
  if (target.activity.steps.length > RECENT_STEP_LIMIT) {
    target.activity.steps.splice(0, target.activity.steps.length - RECENT_STEP_LIMIT);
  }
}

export function snapshotSubagentActivity(state: SubagentActivityState, now: number): SubagentLiveActivity {
  const preview = state.textTail.trim();
  const snapshot: SubagentLiveActivity = {
    phase: state.phase,
    turnCount: state.turnCount,
    lastActivityAt: state.lastActivityAt,
    idleMs: Math.max(0, now - state.lastActivityAt),
    thinkingChars: state.thinkingChars,
    textChars: state.textChars,
  };
  if (preview.length > 0) snapshot.textPreview = preview;
  if (state.lastSteerDeliveredAt !== undefined) snapshot.lastSteerDeliveredAt = state.lastSteerDeliveredAt;
  return snapshot;
}

export function applySubagentSessionEvent(
  target: SubagentActivityTarget,
  event: AgentSessionEvent,
  options: { redactions: readonly string[]; now?: () => number },
): SubagentEventOutcome {
  const now = options.now ?? Date.now;
  const { activity } = target;
  const stamp = now();
  switch (event.type) {
    case 'agent_start':
      activity.phase = 'waiting_for_model';
      activity.lastActivityAt = stamp;
      return { refreshEntries: false, publish: false, flushPending: true, settled: false };
    case 'turn_start':
      activity.turnCount += 1;
      activity.phase = 'waiting_for_model';
      activity.thinkingChars = 0;
      activity.textChars = 0;
      activity.textTail = '';
      activity.lastActivityAt = stamp;
      return QUIET;
    case 'message_start': {
      const { message } = event;
      if (message.role === 'user') {
        if (!activity.sawInitialPrompt) {
          activity.sawInitialPrompt = true;
        } else {
          activity.lastSteerDeliveredAt = stamp;
          const preview = redact(textOf(message.content), options.redactions).slice(0, ASSISTANT_PREVIEW_CHARS);
          if (preview.length > 0) pushActivityStep(target, `steer: ${preview}`, stamp);
        }
        activity.lastActivityAt = stamp;
        return QUIET;
      }
      if (message.role === 'assistant') {
        activity.phase = 'waiting_for_model';
        activity.lastActivityAt = stamp;
      }
      return QUIET;
    }
    case 'message_update': {
      activity.lastActivityAt = stamp;
      const stream = event.assistantMessageEvent;
      if (stream.type === 'start') activity.phase = 'waiting_for_model';
      else if (stream.type === 'thinking_start') activity.phase = 'thinking';
      else if (stream.type === 'thinking_delta') {
        activity.phase = 'thinking';
        activity.thinkingChars += stream.delta.length;
      } else if (stream.type === 'text_start') activity.phase = 'writing';
      else if (stream.type === 'text_delta') {
        activity.phase = 'writing';
        activity.textChars += stream.delta.length;
        activity.textTail = trimTail(activity.textTail + stream.delta);
      } else if (stream.type === 'toolcall_start' || stream.type === 'toolcall_delta') activity.phase = 'calling_tool';
      return QUIET;
    }
    case 'message_end': {
      const { message } = event;
      if (message.role === 'assistant' && message.stopReason !== 'error' && message.stopReason !== 'aborted') {
        const preview = textOf(message.content).slice(0, ASSISTANT_PREVIEW_CHARS);
        if (preview.length > 0) pushActivityStep(target, `assistant: ${preview}`, stamp);
      }
      activity.lastActivityAt = stamp;
      return REFRESH_PUBLISH;
    }
    case 'tool_execution_start':
      activity.phase = 'executing_tool';
      activity.lastActivityAt = stamp;
      target.activeTools.set(event.toolCallId, {
        name: event.toolName,
        preview: toolPreviewOf(event.args, options.redactions),
        startedAt: stamp,
      });
      return { refreshEntries: false, publish: true, flushPending: false, settled: false };
    case 'tool_execution_update':
      activity.lastActivityAt = stamp;
      return QUIET;
    case 'tool_execution_end': {
      const active = target.activeTools.get(event.toolCallId);
      target.activeTools.delete(event.toolCallId);
      target.toolUses += 1;
      target.summary.toolUses = target.toolUses;
      const preview = active?.preview ?? '';
      pushActivityStep(target, `${event.toolName}${preview ? `: ${preview}` : ''} [${event.isError ? 'failed' : 'ok'}]`, stamp);
      activity.lastActivityAt = stamp;
      if (target.activeTools.size === 0) activity.phase = 'waiting_for_model';
      return { refreshEntries: false, publish: true, flushPending: false, settled: false };
    }
    case 'auto_retry_start':
      activity.phase = 'retrying';
      activity.lastActivityAt = stamp;
      pushActivityStep(target, `retry ${event.attempt}: ${event.errorMessage}`, stamp);
      return QUIET;
    case 'auto_retry_end':
      activity.phase = 'waiting_for_model';
      activity.lastActivityAt = stamp;
      return QUIET;
    case 'compaction_start':
      activity.phase = 'compacting';
      activity.lastActivityAt = stamp;
      pushActivityStep(target, `compaction: ${event.reason}`, stamp);
      return QUIET;
    case 'compaction_end':
      activity.phase = 'waiting_for_model';
      activity.lastActivityAt = stamp;
      return QUIET;
    case 'entry_appended':
      if (event.entry.type === 'context_edit') return REFRESH_PUBLISH;
      return QUIET;
    case 'agent_settled':
      return { refreshEntries: true, publish: true, flushPending: false, settled: true };
    default:
      return QUIET;
  }
}
