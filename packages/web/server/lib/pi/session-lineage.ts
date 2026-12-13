import type { SessionEntry, SessionManager } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';

import type { SessionLineage } from '@pialo/contracts';

export const SESSION_LINEAGE_ENTRY_TYPE = 'pialo:session-lineage';

const SAFE_ID = /^[A-Za-z0-9._-]{1,128}$/;
const SOURCE_SUBAGENT_ID = z.string().min(1).max(256);

const lineSchema = z.object({
  type: z.string(),
  customType: z.string(),
  data: z.unknown(),
});

const startedBySchema = z.enum(['user_asked', 'offer', 'own_initiative', 'hand_off', 'promoted']);

const lineageSchema = z.object({
  version: z.literal(1),
  kind: z.literal('subsession'),
  parentSessionId: z.string().regex(SAFE_ID),
  sourceSubagentId: SOURCE_SUBAGENT_ID.optional(),
  wakeParentWhenDone: z.boolean().optional(),
  worktreeBranch: z.string().optional(),
  name: z.string().optional(),
  sharedCheckout: z.boolean().optional(),
  startedBy: startedBySchema.optional(),
  ownership: z.enum(['managed', 'collaborative']).optional(),
  depth: z.number().int().min(1).max(8).optional(),
});

const detachedSchema = z.object({
  version: z.literal(1),
  kind: z.literal('detached'),
  reason: z.enum(['user_fork', 'parent_deleted', 'parent_archived', 'user_takeover', 'handover_rollback']),
  parentSessionId: z.string().regex(SAFE_ID).optional(),
});

export type SessionLineageRecord =
  | { kind: 'subsession'; lineage: SessionLineage }
  | { kind: 'detached'; reason: DetachedLineageInput['reason'] };

interface LineageEntry {
  type: string;
  customType: string;
  data?: unknown;
}

function lineageRecordOf(entry: LineageEntry): SessionLineageRecord | null {
  if (entry.type !== 'custom' || entry.customType !== SESSION_LINEAGE_ENTRY_TYPE) return null;
  const detached = detachedSchema.safeParse(entry.data);
  if (detached.success) return { kind: 'detached', reason: detached.data.reason };
  const parsed = lineageSchema.safeParse(entry.data);
  if (!parsed.success) return null;
  const lineage: SessionLineage = {
    kind: 'subsession',
    parentSessionId: parsed.data.parentSessionId,
  };
  if (parsed.data.sourceSubagentId !== undefined) lineage.sourceSubagentId = parsed.data.sourceSubagentId;
  if (parsed.data.wakeParentWhenDone !== undefined) lineage.wakeParentWhenDone = parsed.data.wakeParentWhenDone;
  if (parsed.data.worktreeBranch !== undefined) lineage.worktreeBranch = parsed.data.worktreeBranch;
  if (parsed.data.name !== undefined) lineage.name = parsed.data.name;
  if (parsed.data.sharedCheckout !== undefined) lineage.sharedCheckout = parsed.data.sharedCheckout;
  if (parsed.data.startedBy !== undefined) lineage.startedBy = parsed.data.startedBy;
  if (parsed.data.ownership !== undefined) lineage.ownership = parsed.data.ownership;
  if (parsed.data.depth !== undefined) lineage.depth = parsed.data.depth;
  return { kind: 'subsession', lineage };
}

export function readSessionLineage(entries: readonly SessionEntry[]): SessionLineage | null {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry?.type !== 'custom') continue;
    const record = lineageRecordOf(entry);
    if (record?.kind === 'detached') return null;
    if (record?.kind === 'subsession') return record.lineage;
  }
  return null;
}

export function lineageOfManager(manager: Pick<SessionManager, 'getEntries'>): SessionLineage | null {
  return readSessionLineage(manager.getEntries());
}

export function hasAnySessionLineageHistory(manager: Pick<SessionManager, 'getEntries'>): boolean {
  let pendingSubsession = false;
  for (const entry of manager.getEntries()) {
    if (entry.type !== 'custom') continue;
    const record = lineageRecordOf(entry);
    if (record === null) continue;
    if (record.kind === 'subsession') {
      if (pendingSubsession) return true;
      pendingSubsession = true;
      continue;
    }
    if (record.reason === 'handover_rollback' && pendingSubsession) {
      pendingSubsession = false;
      continue;
    }
    if (record.reason !== 'handover_rollback') return true;
  }
  return pendingSubsession;
}

interface LineagePayload {
  version: 1;
  kind: 'subsession';
  parentSessionId: string;
  sourceSubagentId?: string;
  wakeParentWhenDone?: boolean;
  worktreeBranch?: string;
  name?: string;
  sharedCheckout?: boolean;
  startedBy?: 'user_asked' | 'offer' | 'own_initiative' | 'hand_off' | 'promoted';
  ownership?: 'managed' | 'collaborative';
  depth?: number;
}

export function appendSessionLineage(manager: Pick<SessionManager, 'appendCustomEntry' | 'getEntries'>, lineage: SessionLineage): void {
  if (lineageOfManager(manager)) return;
  const payload: LineagePayload = {
    version: 1,
    kind: 'subsession',
    parentSessionId: lineage.parentSessionId,
  };
  if (lineage.sourceSubagentId !== undefined) payload.sourceSubagentId = lineage.sourceSubagentId;
  if (lineage.wakeParentWhenDone !== undefined) payload.wakeParentWhenDone = lineage.wakeParentWhenDone;
  if (lineage.worktreeBranch !== undefined) payload.worktreeBranch = lineage.worktreeBranch;
  if (lineage.name !== undefined) payload.name = lineage.name;
  if (lineage.sharedCheckout !== undefined) payload.sharedCheckout = lineage.sharedCheckout;
  if (lineage.startedBy !== undefined) payload.startedBy = lineage.startedBy;
  if (lineage.ownership !== undefined) payload.ownership = lineage.ownership;
  if (lineage.depth !== undefined) payload.depth = lineage.depth;
  manager.appendCustomEntry(SESSION_LINEAGE_ENTRY_TYPE, payload);
}

export interface DetachedLineageInput {
  reason: 'user_fork' | 'parent_deleted' | 'parent_archived' | 'user_takeover' | 'handover_rollback';
  parentSessionId?: string | undefined;
}

interface DetachedLineagePayload {
  version: 1;
  kind: 'detached';
  reason: DetachedLineageInput['reason'];
  parentSessionId?: string;
}

export function appendDetachedSessionLineage(
  manager: Pick<SessionManager, 'appendCustomEntry'>,
  input: DetachedLineageInput,
): void {
  const payload: DetachedLineagePayload = {
    version: 1,
    kind: 'detached',
    reason: input.reason,
  };
  if (input.parentSessionId !== undefined) payload.parentSessionId = input.parentSessionId;
  manager.appendCustomEntry(SESSION_LINEAGE_ENTRY_TYPE, payload);
}

export function parseSessionLineageRecordLine(line: string): SessionLineageRecord | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  const parsed = lineSchema.safeParse(value);
  return parsed.success ? lineageRecordOf(parsed.data) : null;
}
