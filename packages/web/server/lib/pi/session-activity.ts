export interface ActiveToolSnapshot {
  toolCallId: string;
  name: string;
  preview: string;
  startedAt: number;
  lastUpdateAt: number;
}

export const ACTIVITY_PULSE_INTERVAL_MS = 5_000;
export const TOOL_PREVIEW_MAX_CHARS = 120;

const QUOTED_SENSITIVE_VALUE = /((?:token|secret|password|api[-_]?key|credential|authorization)"?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|(?:bearer\s+)?\S+(?:\s+\S+)?)/gi;
const CLI_FLAG_SENSITIVE_VALUE = /((?:--(?:token|secret|password|api[-_]?key|credential))[=\s])(?:"[^"]*"|'[^']*'|\S+)/gi;
const OPEN_ENDED_SENSITIVE_VALUE = /((?:authorization)\s*[:=]\s*)(?:bearer\s+)?[^"';]+/gi;

export function sanitizeSensitiveText(text: string, maxChars = Number.POSITIVE_INFINITY): string {
  let redacted = text.replace(QUOTED_SENSITIVE_VALUE, '$1[REDACTED]');
  redacted = redacted.replace(CLI_FLAG_SENSITIVE_VALUE, '$1[REDACTED]');
  redacted = redacted.replace(OPEN_ENDED_SENSITIVE_VALUE, '$1[REDACTED]');
  redacted = redacted.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
  return maxChars === Number.POSITIVE_INFINITY ? redacted : redacted.slice(0, maxChars);
}

export function sanitizeToolPreview<Input extends object>(input: Input | null | undefined, maxChars = TOOL_PREVIEW_MAX_CHARS): string {
  return sanitizeSensitiveText(JSON.stringify(input) ?? '', maxChars);
}

export interface SessionActivityState {
  turnStartedAt: number | null;
  lastActivityAt: number;
  lastStreamingPulseAt: number;
  activeTools: Map<string, ActiveToolSnapshot>;
  toolCallsThisTurn: number;
}

export interface ActivityStreamEvent {
  type: string;
  toolCallId?: string;
  toolName?: string;
  args?: object | null;
  partialResult?: unknown;
  result?: unknown;
  isError?: boolean;
  message?: unknown;
  assistantMessageEvent?: unknown;
  terminal?: unknown;
}

export function createActivityState(now: number): SessionActivityState {
  return { turnStartedAt: null, lastActivityAt: now, lastStreamingPulseAt: 0, activeTools: new Map(), toolCallsThisTurn: 0 };
}

export function applyActivityEvent(state: SessionActivityState, event: ActivityStreamEvent, now: number): void {
  switch (event.type) {
    case 'agent_start':
      state.turnStartedAt = now;
      state.lastActivityAt = now;
      state.lastStreamingPulseAt = now;
      state.toolCallsThisTurn = 0;
      return;
    case 'message_start':
    case 'message_end':
      state.lastActivityAt = now;
      return;
    case 'message_update': {
      if (now - state.lastStreamingPulseAt >= ACTIVITY_PULSE_INTERVAL_MS) {
        state.lastStreamingPulseAt = now;
        state.lastActivityAt = now;
      }
      return;
    }
    case 'tool_execution_start': {
      const { toolCallId } = event;
      if (toolCallId === undefined) return;
      state.activeTools.set(toolCallId, {
        toolCallId,
        name: event.toolName ?? '',
        preview: sanitizeToolPreview(event.args),
        startedAt: now,
        lastUpdateAt: now,
      });
      state.toolCallsThisTurn += 1;
      state.lastActivityAt = now;
      return;
    }
    case 'tool_execution_update': {
      const tool = event.toolCallId === undefined ? undefined : state.activeTools.get(event.toolCallId);
      if (tool) tool.lastUpdateAt = now;
      if (now - state.lastStreamingPulseAt >= ACTIVITY_PULSE_INTERVAL_MS) {
        state.lastStreamingPulseAt = now;
        state.lastActivityAt = now;
      }
      return;
    }
    case 'tool_execution_end':
      if (event.toolCallId !== undefined) state.activeTools.delete(event.toolCallId);
      state.lastActivityAt = now;
      return;
    case 'agent_settled':
      state.turnStartedAt = null;
      state.activeTools.clear();
      state.lastStreamingPulseAt = 0;
      state.toolCallsThisTurn = 0;
      state.lastActivityAt = now;
      return;
    default:
  }
}
