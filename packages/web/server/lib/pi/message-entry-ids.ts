import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AgentSession, AgentSessionEvent, SessionEntry } from '@earendil-works/pi-coding-agent';

import type { VisualizationCaptureMessage } from '../visualize/store.js';

const capturedEntryIds = new WeakMap<AgentMessage, string>();
const observedManagers = new WeakSet<AgentSession['sessionManager']>();

export const appendedEntryIdOf = (message: AgentMessage): string | undefined => capturedEntryIds.get(message);

export function observeAppendedMessageEntryIds(manager: AgentSession['sessionManager']): void {
  if (observedManagers.has(manager)) return;
  observedManagers.add(manager);
  const appendMessage = manager.appendMessage.bind(manager);
  manager.appendMessage = (message) => {
    const entryId = appendMessage(message);
    capturedEntryIds.set(message, entryId);
    return entryId;
  };
}

export const assistantCaptureMessagesOf = (branch: readonly SessionEntry[]): VisualizationCaptureMessage[] => branch.flatMap(
  (entry) => (entry.type === 'message' && entry.message.role === 'assistant'
    ? [{ entryId: entry.id, content: entry.message.content }]
    : []),
);

export function turnEntryIdOf(
  manager: AgentSession['sessionManager'],
  event: AgentSessionEvent,
): string | undefined {
  return event.type === 'turn_end' ? persistedEntryIdOf(manager, event.message) : undefined;
}

export function persistedEntryIdOf(
  manager: AgentSession['sessionManager'],
  message: AgentMessage,
): string | undefined {
  const captured = appendedEntryIdOf(message);
  if (captured !== undefined) return captured;
  const branch = manager.getBranch();
  for (let index = branch.length - 1; index >= 0; index -= 1) {
    const entry = branch[index];
    if (entry !== undefined && entry.type === 'message' && entry.message === message) return entry.id;
  }
  return undefined;
}
