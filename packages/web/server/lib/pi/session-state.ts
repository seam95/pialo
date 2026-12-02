import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

import type {
  AgentSettlement,
  SessionCompletion,
  SessionDialogRequest,
  SessionInputState,
  SessionState,
  SessionStateRecord,
  WireJson,
} from '@pialo/contracts';

import { isRecord } from '../shared/object-guards.js';
import { writeFileAtomicSync } from '../shared/atomic-write.js';

const LIFECYCLE_FILE = 'session-lifecycle.json';
const RECEIPTS_FILE = 'session-receipts.json';

const lifecycleFileSchema = z.object({
  version: z.literal(1),
  records: z.array(
    z.object({
      sessionId: z.string(),
      directory: z.string(),
      projectId: z.string().optional(),
      state: z.custom<SessionState>(),
      lastActivityAt: z.number(),
    }),
  ),
});

const receiptsFileSchema = z.object({
  version: z.literal(1),
  receipts: z.record(z.string(), z.string()),
});

export interface DeriveSessionStateInputs {
  isStreaming: boolean;
  pendingMessageCount: number;
  lastSettlement: AgentSettlement | null;
  runId: string | null;
  cancelled: boolean;
  handledCompletionId: string | undefined;
  pendingDialog?: SessionDialogRequest | null;
  pendingToolCallId?: string | null;
  backgroundWork?: boolean;
}

function inputStateOf(inputs: DeriveSessionStateInputs): SessionInputState | null {
  if (inputs.pendingDialog) {
    return {
      interactionId: `dialog:${inputs.pendingDialog.id}`,
      kind: 'dialog',
      request: inputs.pendingDialog,
    };
  }
  if (inputs.pendingToolCallId) {
    return {
      interactionId: `tool:${inputs.pendingToolCallId}`,
      kind: 'tool-response',
      toolCallId: inputs.pendingToolCallId,
    };
  }
  return null;
}

export function completionFor(
  settlement: AgentSettlement,
  runId: string | null,
  cancelled: boolean,
): SessionCompletion {
  if (cancelled) return { completionId: `cancelled:${runId ?? 'unknown'}`, outcome: 'cancelled' };
  const completionId = `completion:${runId ?? 'unknown'}`;
  switch (settlement.stopReason) {
    case 'error':
      return { completionId, outcome: 'failed', failure: 'error' };
    case 'length':
      return { completionId, outcome: 'failed', failure: 'length' };
    case 'aborted':
    case 'pending':
    case 'deferred':
      return { completionId, outcome: 'interrupted' };
    default:
      return { completionId, outcome: 'succeeded' };
  }
}

export function deriveSessionState(inputs: DeriveSessionStateInputs): SessionState {
  const needsInput = inputStateOf(inputs);
  const backgroundWork = inputs.backgroundWork === true;
  if (inputs.isStreaming) {
    return {
      execution: 'running',
      runId: inputs.runId,
      needsInput,
      completion: null,
      completionUnread: false,
      queuedCount: inputs.pendingMessageCount,
      backgroundWork,
    };
  }
  const completion = inputs.lastSettlement
    ? completionFor(inputs.lastSettlement, inputs.runId, inputs.cancelled)
    : null;
  return {
    execution: 'idle',
    runId: inputs.runId,
    needsInput,
    completion,
    completionUnread:
      completion !== null
      && completion.outcome !== 'cancelled'
      && completion.completionId !== inputs.handledCompletionId,
    queuedCount: inputs.pendingMessageCount,
    backgroundWork,
  };
}

export interface SessionStateStoreOptions {
  dataDir: string;
  publish?: (record: SessionStateRecord) => void;
}

export interface SessionStateStore {
  initialize: () => void;
  get: (sessionId: string) => SessionStateRecord | undefined;
  list: (directory?: string) => SessionStateRecord[];
  record: (
    sessionId: string,
    directory: string,
    state: SessionState,
    projectId?: string,
  ) => SessionStateRecord;
  acknowledge: (sessionId: string, completionId: string) => SessionStateRecord | undefined;
  handledCompletionId: (sessionId: string) => string | undefined;
  remove: (sessionId: string) => void;
  relocateDirectory?: (sessionId: string, directory: string) => boolean;
  reset: () => void;
}

function readJson(filePath: string): WireJson | undefined {
  try {
    const source: WireJson = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return source;
  } catch {
    return undefined;
  }
}

export function createSessionStateStore(options: SessionStateStoreOptions): SessionStateStore {
  const lifecyclePath = path.join(options.dataDir, LIFECYCLE_FILE);
  const receiptsPath = path.join(options.dataDir, RECEIPTS_FILE);
  const records = new Map<string, SessionStateRecord>();
  const receipts = new Map<string, string>();

  const persistLifecycle = () => {
    writeFileAtomicSync(
      lifecyclePath,
      `${JSON.stringify({ version: 1, records: [...records.values()] }, null, 2)}\n`,
      { mode: 0o600 },
    );
  };

  const persistReceipts = () => {
    writeFileAtomicSync(
      receiptsPath,
      `${JSON.stringify({ version: 1, receipts: Object.fromEntries(receipts) }, null, 2)}\n`,
      { mode: 0o600 },
    );
  };

  const publish = (record: SessionStateRecord) => {
    options.publish?.(record);
  };

  const initialize = (): void => {
    records.clear();
    receipts.clear();
    let normalized = false;
    const lifecycle = lifecycleFileSchema.safeParse(readJson(lifecyclePath));
    if (lifecycle.success) {
      for (const parsed of lifecycle.data.records) {
        const wasLive = parsed.state.execution === 'running' || parsed.state.needsInput !== null;
        const state: SessionState = wasLive
          ? {
              ...parsed.state,
              execution: 'idle',
              needsInput: null,
              completion: null,
              completionUnread: false,
              backgroundWork: false,
            }
          : parsed.state.backgroundWork
            ? { ...parsed.state, backgroundWork: false }
            : parsed.state;
        if (state !== parsed.state) normalized = true;
        const next: SessionStateRecord = parsed.projectId === undefined
          ? {
              sessionId: parsed.sessionId,
              directory: parsed.directory,
              state,
              lastActivityAt: parsed.lastActivityAt,
            }
          : {
              sessionId: parsed.sessionId,
              directory: parsed.directory,
              projectId: parsed.projectId,
              state,
              lastActivityAt: parsed.lastActivityAt,
            };
        records.set(next.sessionId, next);
      }
    }
    if (normalized) persistLifecycle();
    const receiptFile = receiptsFileSchema.safeParse(readJson(receiptsPath));
    if (receiptFile.success) {
      for (const [sessionId, completionId] of Object.entries(receiptFile.data.receipts)) {
        receipts.set(sessionId, completionId);
      }
    }
  };

  const record = (
    sessionId: string,
    directory: string,
    state: SessionState,
    projectId?: string,
  ): SessionStateRecord => {
    const now = Date.now();
    const next: SessionStateRecord = { sessionId, directory, state, lastActivityAt: now };
    if (projectId !== undefined) next.projectId = projectId;
    const previousStart = records.get(sessionId)?.turnStartedAt;
    if (state.execution === 'running') next.turnStartedAt = previousStart ?? now;
    else if (state.backgroundWork && previousStart !== undefined) next.turnStartedAt = previousStart;
    records.set(sessionId, next);
    persistLifecycle();
    publish(next);
    return next;
  };

  const acknowledge = (sessionId: string, completionId: string): SessionStateRecord | undefined => {
    const existing = records.get(sessionId);
    if (!existing) return undefined;
    if (existing.state.completion?.completionId !== completionId) return existing;
    receipts.set(sessionId, completionId);
    const next: SessionStateRecord = {
      ...existing,
      state: { ...existing.state, completionUnread: false },
      lastActivityAt: Date.now(),
    };
    records.set(sessionId, next);
    persistReceipts();
    persistLifecycle();
    publish(next);
    return next;
  };

  return {
    initialize,
    get: (sessionId) => records.get(sessionId),
    list: (directory) =>
      [...records.values()].filter(
        (entry) => directory === undefined || entry.directory === directory,
      ),
    record,
    acknowledge,
    handledCompletionId: (sessionId) => receipts.get(sessionId),
    remove: (sessionId) => {
      if (records.delete(sessionId)) persistLifecycle();
      if (receipts.delete(sessionId)) persistReceipts();
    },
    relocateDirectory: (sessionId: string, directory: string) => {
      const existing = records.get(sessionId);
      if (!existing || existing.directory === directory) return false;
      const next: SessionStateRecord = { ...existing, directory };
      records.set(sessionId, next);
      persistLifecycle();
      publish(next);
      return true;
    },
    reset: () => {
      records.clear();
      receipts.clear();
    },
  };
}

export function isSessionStateRecord(value: unknown): value is SessionStateRecord {
  return isRecord(value)
    && typeof value.sessionId === 'string'
    && typeof value.directory === 'string'
    && isRecord(value.state);
}

export const SESSION_STATE_FILES = { lifecycle: LIFECYCLE_FILE, receipts: RECEIPTS_FILE };
