import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AgentSession, AgentSessionEvent, SessionEntry } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';

const ENTRY_TYPE = 'pialo:assistant-timing';

const FIRST_OUTPUT_EVENT_TYPES = new Set<string>([
  'text_start',
  'text_delta',
  'thinking_start',
  'thinking_delta',
  'toolcall_start',
  'toolcall_delta',
]);

const timingEntrySchema = z.object({
  timestamp: z.number(),
  firstTokenMs: z.number().finite().nonnegative(),
});

const capturedFirstTokenMs = new WeakMap<AgentMessage, number>();
const observedManagers = new WeakSet<AgentSession['sessionManager']>();

export function readAssistantTimingEntry(entry: SessionEntry | undefined, timestamp: number): number | undefined {
  if (entry?.type !== 'custom' || entry.customType !== ENTRY_TYPE) return undefined;
  const result = timingEntrySchema.safeParse(entry.data);
  return result.success && result.data.timestamp === timestamp ? result.data.firstTokenMs : undefined;
}

export const assistantFirstTokenMsOf = (message: AgentMessage): number | undefined => (
  message.role === 'assistant' ? capturedFirstTokenMs.get(message) : undefined
);

export function observeAssistantTiming(manager: AgentSession['sessionManager']): void {
  if (observedManagers.has(manager)) return;
  observedManagers.add(manager);
  const appendMessage = manager.appendMessage.bind(manager);
  manager.appendMessage = (message) => {
    const firstTokenMs = assistantFirstTokenMsOf(message);
    if (firstTokenMs !== undefined) {
      try {
        manager.appendCustomEntry(ENTRY_TYPE, { timestamp: message.timestamp, firstTokenMs });
      } catch (error) {
        console.warn('[pi] Could not save assistant timing metadata', error);
      }
    }
    return appendMessage(message);
  };
}

export interface AssistantTimingTracker {
  onEvent: (event: AgentSessionEvent) => void;
}

export function createAssistantTimingTracker(now: () => number = () => Date.now()): AssistantTimingTracker {
  let activeTimestamp: number | null = null;
  let activeFirstTokenMs: number | null = null;

  const clear = () => {
    activeTimestamp = null;
    activeFirstTokenMs = null;
  };

  return {
    onEvent: (event) => {
      if (event.type === 'agent_end' || event.type === 'agent_settled') {
        clear();
        return;
      }
      if (event.type === 'message_start') {
        if (event.message.role !== 'assistant') return;
        if (event.message.stopReason === 'pending') {
          activeTimestamp = event.message.timestamp;
          activeFirstTokenMs = null;
        } else {
          clear();
        }
        return;
      }
      if (event.type === 'message_update') {
        if (event.message.role !== 'assistant') return;
        if (activeTimestamp !== event.message.timestamp) {
          activeTimestamp = event.message.timestamp;
          activeFirstTokenMs = null;
        }
        if (activeFirstTokenMs === null && FIRST_OUTPUT_EVENT_TYPES.has(event.assistantMessageEvent.type)) {
          const elapsed = Math.round(now() - event.message.timestamp);
          if (Number.isFinite(elapsed) && elapsed >= 0) {
            activeFirstTokenMs = elapsed;
          }
        }
        return;
      }
      if (event.type === 'message_end' && event.message.role === 'assistant') {
        if (activeTimestamp === event.message.timestamp && activeFirstTokenMs !== null) {
          const durationMs = event.message.durationMs;
          const clamped = durationMs !== undefined && Number.isFinite(durationMs) && durationMs >= 0
            ? Math.min(activeFirstTokenMs, durationMs)
            : activeFirstTokenMs;
          capturedFirstTokenMs.set(event.message, clamped);
        }
        clear();
      }
    },
  };
}
