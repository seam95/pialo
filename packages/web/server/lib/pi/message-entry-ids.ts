import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AgentSession, AgentSessionEvent, SessionEntry } from '@earendil-works/pi-coding-agent';

import type { VisualizationCaptureMessage } from '../visualize/store.js';

interface CapturedCompaction {
  entryId: string;
  summary: string;
}

const capturedEntryIds = new WeakMap<AgentSession['sessionManager'], WeakMap<AgentMessage, string>>();
const capturedCompactions = new WeakMap<AgentSession['sessionManager'], CapturedCompaction>();
const observedManagers = new WeakSet<AgentSession['sessionManager']>();

export const appendedEntryIdOf = (
  manager: AgentSession['sessionManager'],
  message: AgentMessage,
): string | undefined => capturedEntryIds.get(manager)?.get(message);

export function observeAppendedMessageEntryIds(manager: AgentSession['sessionManager']): void {
  if (observedManagers.has(manager)) return;
  observedManagers.add(manager);
  const ids = new WeakMap<AgentMessage, string>();
  capturedEntryIds.set(manager, ids);
  const appendMessage = manager.appendMessage.bind(manager);
  manager.appendMessage = (message) => {
    const entryId = appendMessage(message);
    ids.set(message, entryId);
    return entryId;
  };
  const appendCompaction = manager.appendCompaction.bind(manager);
  manager.appendCompaction = (summary, firstKeptEntryId, tokensBefore, details, fromHook, usage) => {
    const entryId = appendCompaction(summary, firstKeptEntryId, tokensBefore, details, fromHook, usage);
    capturedCompactions.set(manager, { entryId, summary });
    return entryId;
  };
}

export const assistantCaptureMessagesOf = (branch: readonly SessionEntry[]): VisualizationCaptureMessage[] => branch.flatMap(
  (entry) => (entry.type === 'message' && entry.message.role === 'assistant'
    ? [{ entryId: entry.id, content: entry.message.content }]
    : []),
);

function persistedCompactionEntryIdOf(
  manager: AgentSession['sessionManager'],
  summary: string,
): string | undefined {
  const captured = capturedCompactions.get(manager);
  if (captured !== undefined && captured.summary === summary) {
    capturedCompactions.delete(manager);
    return captured.entryId;
  }
  const branch = manager.getBranch();
  for (let index = branch.length - 1; index >= 0; index -= 1) {
    const entry = branch[index];
    if (entry?.type !== 'compaction') continue;
    return entry.summary === summary ? entry.id : undefined;
  }
  return undefined;
}

export function turnEntryIdOf(
  manager: AgentSession['sessionManager'],
  event: AgentSessionEvent,
): string | undefined {
  if (event.type === 'turn_end') return persistedEntryIdOf(manager, event.message);
  if (event.type === 'compaction_end' && !event.aborted && event.result !== undefined) {
    return persistedCompactionEntryIdOf(manager, event.result.summary);
  }
  return undefined;
}

export function persistedEntryIdOf(
  manager: AgentSession['sessionManager'],
  message: AgentMessage,
): string | undefined {
  const captured = appendedEntryIdOf(manager, message);
  if (captured !== undefined) return captured;
  const branch = manager.getBranch();
  for (let index = branch.length - 1; index >= 0; index -= 1) {
    const entry = branch[index];
    if (entry !== undefined && entry.type === 'message' && entry.message === message) return entry.id;
  }
  return undefined;
}
