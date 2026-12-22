import type { SessionEntry, SessionManager } from '@earendil-works/pi-coding-agent';
import type { WireJson } from '@pialo/contracts';

import type { VisualizationForkPort } from '../visualize/store.js';
import { danglingToolCallsInTail } from './session-repair.js';

export const SUBAGENT_FORK_ENTRY_TYPE = 'pialo:subagent-fork';

export const SUBSESSION_FORK_ENTRY_TYPE = 'pialo:subsession-fork';

export const SUBSESSION_FORK_TOOL_RESULT = '[Forked session context] The parent tool call was omitted in this session; continue with the task in the first user message.';

export interface SessionForkToolCall {
  id: string;
  name: string;
}

export interface SessionForkSnapshot {
  parentSessionId: string;
  anchorId: string;
  entries: SessionEntry[];
  toolCalls: SessionForkToolCall[];
}

export interface CopyBranchEntriesOptions {
  skipSessionInfo?: boolean;
  skipUsage?: boolean;
  skipBranchSummary?: boolean;
}

export interface SessionForkSnapshotWriteOptions {
  skipSessionInfo?: boolean;
  toolResultText: string;
  boundary?: {
    entryType: string;
    data: (remappedAnchorId: string | null) => WireJson;
  };
}

type ReadableParent = Pick<SessionManager, 'getEntries' | 'getBranch' | 'getSessionId'>;

function anchorOf(parent: ReadableParent, toolCallId: string): SessionEntry | undefined {
  return parent.getBranch().find((entry) => entry.type === 'message'
    && entry.message.role === 'assistant'
    && entry.message.content.some((block) => block.type === 'toolCall' && block.id === toolCallId));
}

export function captureSessionForkSnapshot(
  parent: ReadableParent,
  toolCallId: string | null,
): SessionForkSnapshot | null {
  if (toolCallId === null) {
    const entries = parent.getBranch();
    const last = entries[entries.length - 1];
    if (!last) return null;
    const messages = entries.flatMap((entry) => (entry.type === 'message' ? [entry.message] : []));
    const toolCalls = danglingToolCallsInTail(messages).map((call) => ({
      id: call.toolCallId,
      name: call.toolName,
    }));
    return { parentSessionId: parent.getSessionId(), anchorId: last.id, entries, toolCalls };
  }
  const anchor = anchorOf(parent, toolCallId);
  if (!anchor || anchor.type !== 'message' || anchor.message.role !== 'assistant') return null;
  const entries = parent.getBranch(anchor.id);
  if (entries.length === 0) return null;
  const toolCalls = anchor.message.content.flatMap((block) => (
    block.type === 'toolCall' ? [{ id: block.id, name: block.name }] : []
  ));
  return { parentSessionId: parent.getSessionId(), anchorId: anchor.id, entries, toolCalls };
}

function copyEntry(
  target: SessionManager,
  entry: SessionEntry,
  remap: Map<string, string>,
  options: CopyBranchEntriesOptions,
): void {
  switch (entry.type) {
    case 'message':
      if (entry.message.role === 'branchSummary' || entry.message.role === 'compactionSummary') return;
      remap.set(entry.id, target.appendMessage(entry.message));
      return;
    case 'usage':
      if (options.skipUsage !== false) return;
      remap.set(entry.id, target.appendUsage(entry.kind, entry.provider, entry.model, entry.usage, entry.note).id);
      return;
    case 'custom':
      if (entry.customType === SUBSESSION_FORK_ENTRY_TYPE
        || entry.customType === 'pialo:session-lineage'
        || entry.customType === 'pialo:delegation-config'
        || entry.customType === 'pialo:subsession-notified'
        || entry.customType.startsWith('pialo:plan-')
        || entry.customType.startsWith('pialo:subagent')) return;
      remap.set(entry.id, target.appendCustomEntry(entry.customType, entry.data));
      return;
    case 'custom_message':
      remap.set(entry.id, target.appendCustomMessageEntry(entry.customType, entry.content, entry.display, entry.details));
      return;
    case 'model_change':
      remap.set(entry.id, target.appendModelChange(entry.provider, entry.modelId));
      return;
    case 'thinking_level_change':
      remap.set(entry.id, target.appendThinkingLevelChange(entry.thinkingLevel));
      return;
    case 'branch_summary': {
      if (options.skipBranchSummary) return;
      remap.set(entry.id, target.branchWithSummary(
        target.getLeafId(),
        entry.summary,
        entry.details,
        entry.fromHook,
        entry.usage,
      ));
      return;
    }
    case 'compaction': {
      const firstKept = entry.firstKeptEntryId ? remap.get(entry.firstKeptEntryId) ?? null : null;
      remap.set(entry.id, target.appendCompaction(
        entry.summary,
        firstKept,
        entry.tokensBefore,
        entry.details,
        entry.fromHook,
        entry.usage,
      ));
      return;
    }
    case 'context_edit': {
      const targetId = remap.get(entry.targetId);
      if (targetId !== undefined) remap.set(entry.id, target.appendContextEdit(targetId, entry.replacement));
      return;
    }
    case 'label': {
      const targetId = remap.get(entry.targetId);
      if (targetId !== undefined) remap.set(entry.id, target.appendLabelChange(targetId, entry.label));
      return;
    }
    case 'session_info':
      if (!options.skipSessionInfo && entry.name !== undefined) remap.set(entry.id, target.appendSessionInfo(entry.name));
      return;
    default:
      return;
  }
}

export function copySessionBranchEntries(
  target: SessionManager,
  entries: readonly SessionEntry[],
  options: CopyBranchEntriesOptions = {},
): Map<string, string> {
  const remap = new Map<string, string>();
  for (const entry of entries) {
    copyEntry(target, entry, remap, options);
  }
  return remap;
}

export function appendSubsessionForkBoundary(
  manager: Pick<SessionManager, 'appendCustomEntry'>,
): void {
  manager.appendCustomEntry(SUBSESSION_FORK_ENTRY_TYPE, { version: 1, anchorId: null });
}

export function writeSubsessionForkSnapshot(
  target: SessionManager,
  snapshot: SessionForkSnapshot,
): Map<string, string> {
  return writeSessionForkSnapshot(target, snapshot, {
    skipSessionInfo: true,
    toolResultText: SUBSESSION_FORK_TOOL_RESULT,
    boundary: {
      entryType: SUBSESSION_FORK_ENTRY_TYPE,
      data: (anchorId) => ({ version: 1, anchorId }),
    },
  });
}

export function writeSessionForkSnapshot(
  target: SessionManager,
  snapshot: SessionForkSnapshot,
  options: SessionForkSnapshotWriteOptions,
): Map<string, string> {
  const remap = copySessionBranchEntries(target, snapshot.entries, {
    skipSessionInfo: options.skipSessionInfo === true,
  });
  const timestamp = Date.now();
  for (const call of snapshot.toolCalls) {
    target.appendMessage({
      role: 'toolResult',
      toolCallId: call.id,
      toolName: call.name,
      content: [{ type: 'text', text: options.toolResultText }],
      isError: false,
      timestamp,
    });
  }
  if (options.boundary) {
    target.appendCustomEntry(
      options.boundary.entryType,
      options.boundary.data(remap.get(snapshot.anchorId) ?? null),
    );
  }
  return remap;
}

export const cloneForkVisualizations = async (
  visualizations: VisualizationForkPort,
  parentSessionId: string,
  sessionId: string,
  entryIdRemap: ReadonlyMap<string, string>,
): Promise<void> => {
  await visualizations.cloneSnapshotsForFork(parentSessionId, sessionId, entryIdRemap)
    .catch((error: Error) => console.warn(`[pi] could not clone the visualizations of ${sessionId}`, error));
  await visualizations.cloneStatesForFork(parentSessionId, sessionId, entryIdRemap)
    .catch((error: Error) => console.warn(`[pi] could not clone the widget state of ${sessionId}`, error));
};
