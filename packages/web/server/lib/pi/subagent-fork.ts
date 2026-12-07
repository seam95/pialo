import type { SessionManager } from '@earendil-works/pi-coding-agent';
import type { TranscriptMessage } from '@pialo/contracts';

import { displayTranscriptOf } from './session-disk.js';
import {
  SUBAGENT_FORK_ENTRY_TYPE,
  captureSessionForkSnapshot,
  writeSessionForkSnapshot,
  type SessionForkSnapshot,
  type SessionForkToolCall,
} from './session-fork-snapshot.js';

export { SUBAGENT_FORK_ENTRY_TYPE } from './session-fork-snapshot.js';
export const SUBAGENT_FORK_TOOL_RESULT = '[Forked subagent context] Parent tool call omitted in forked child; complete the delegated task in the next user message.';

export type SubagentForkToolCall = SessionForkToolCall;
export type SubagentForkSnapshot = SessionForkSnapshot;

export function captureSubagentFork(parent: Parameters<typeof captureSessionForkSnapshot>[0], toolCallId: string): SubagentForkSnapshot | null {
  return captureSessionForkSnapshot(parent, toolCallId);
}

export function writeSubagentFork(target: SessionManager, snapshot: SubagentForkSnapshot): Map<string, string> {
  return writeSessionForkSnapshot(target, snapshot, {
    toolResultText: SUBAGENT_FORK_TOOL_RESULT,
    boundary: {
      entryType: SUBAGENT_FORK_ENTRY_TYPE,
      data: (anchorId) => ({ version: 1, anchorId }),
    },
  });
}

export function displaySubagentTranscriptOf(manager: SessionManager): TranscriptMessage[] {
  const messages = displayTranscriptOf(manager);
  const entries = manager.getBranch();
  const boundary = entries.findIndex((entry) => entry.type === 'custom' && entry.customType === SUBAGENT_FORK_ENTRY_TYPE);
  if (boundary < 0) return messages;
  const visible = new Set(entries.slice(boundary + 1).map((entry) => entry.id));
  return messages.filter((message) => visible.has(message.entryId));
}
