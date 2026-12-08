import fs from 'node:fs';
import path from 'node:path';

import { z } from 'zod';

import {
  validateVisualizationStatePayload,
  type VisualizationStateRecord,
  type VisualizationWidgetStatePayload,
  type WireJson,
} from '@pialo/contracts';

import { VISUALIZATION_ROOT_DIR, VISUALIZATION_SAFE_ID } from './store.js';
import { writeFileAtomicSync } from '../shared/atomic-write.js';
import { hasErrorCode } from '../shared/guards.js';

const STATE_FILE_VERSION = 1;
const STATE_KEY = /^[^:]+:\d+$/;

export type VisualizationStateErrorCode = 'invalid' | 'forbidden' | 'io';

export class VisualizationStateError extends Error {
  readonly code: VisualizationStateErrorCode;

  constructor(code: VisualizationStateErrorCode, message: string) {
    super(message);
    this.name = 'VisualizationStateError';
    this.code = code;
  }
}

export interface VisualizationPendingModelContext {
  entryId: string;
  refIndex: number;
  revision: number;
  modelContent: WireJson;
}

export interface VisualizationStateWrite {
  sessionId: string;
  entryId: string;
  refIndex: number;
  state: WireJson;
}

export interface VisualizationStateStoreOptions {
  dataDir: string;
  publish: (record: VisualizationStateRecord) => void;
  canWriteSession: (sessionId: string) => boolean | Promise<boolean>;
  log?: { warn: (message: string, error?: Error) => void } | undefined;
}

export interface VisualizationPendingModelContextBatch {
  items: VisualizationPendingModelContext[];
  omitted: number;
}

export interface VisualizationStateStore {
  listStates: (sessionId: string) => Promise<VisualizationStateRecord[]>;
  setState: (input: VisualizationStateWrite) => Promise<VisualizationStateRecord>;
  pendingModelContext: (
    sessionId: string,
    activeEntryIds: ReadonlySet<string>,
  ) => Promise<VisualizationPendingModelContextBatch>;
  markContextConsumed: (sessionId: string, consumedRevisions: ReadonlyMap<string, number>) => Promise<void>;
  cloneStatesForFork: (
    fromSessionId: string,
    toSessionId: string,
    entryIdRemap?: ReadonlyMap<string, string> | null,
  ) => Promise<void>;
  removeSession: (sessionId: string) => Promise<void>;
}

const PENDING_CONTEXT_MAX_BYTES = 32 * 1024;

const stateRecordSchema = z.object({
  entryId: z.string().min(1).max(256),
  refIndex: z.number().int().nonnegative(),
  state: z.custom<WireJson>(),
  revision: z.number().int().positive(),
  modelRevision: z.number().int().positive(),
  consumedRevision: z.number().int().nonnegative(),
  updatedAt: z.number().finite(),
});

const stateFileSchema = z.object({
  version: z.literal(STATE_FILE_VERSION),
  entries: z.record(z.string(), stateRecordSchema),
});

type StateFileEntry = z.infer<typeof stateRecordSchema>;

interface StoredStateEntry {
  entryId: string;
  refIndex: number;
  state: VisualizationWidgetStatePayload;
  revision: number;
  modelRevision: number;
  consumedRevision: number;
  updatedAt: number;
}

interface StateFile {
  version: typeof STATE_FILE_VERSION;
  entries: Record<string, StoredStateEntry>;
}

const emptyFile = (): StateFile => ({ version: STATE_FILE_VERSION, entries: {} });

const keyOf = (entryId: string, refIndex: number): string => `${entryId}:${refIndex}`;

const toRecord = (sessionId: string, entry: StoredStateEntry): VisualizationStateRecord => ({
  sessionId,
  entryId: entry.entryId,
  refIndex: entry.refIndex,
  state: entry.state,
  revision: entry.revision,
  updatedAt: entry.updatedAt,
});

const toStored = (entry: StateFileEntry, state: VisualizationWidgetStatePayload): StoredStateEntry => ({
  entryId: entry.entryId,
  refIndex: entry.refIndex,
  state,
  revision: entry.revision,
  modelRevision: entry.modelRevision,
  consumedRevision: entry.consumedRevision,
  updatedAt: entry.updatedAt,
});

export const createVisualizationStateStore = (options: VisualizationStateStoreOptions): VisualizationStateStore => {
  const log = options.log ?? {
    warn: (message: string, error?: Error) => console.warn(`[visualize] ${message}`, error ?? ''),
  };
  const stateRoot = path.join(options.dataDir, VISUALIZATION_ROOT_DIR, 'states');
  const queues = new Map<string, Promise<void>>();

  const stateFile = (sessionId: string): string => path.join(stateRoot, `${sessionId}.json`);

  const serialized = async <Value>(sessionId: string, work: () => Promise<Value>): Promise<Value> => {
    const previous = queues.get(sessionId) ?? Promise.resolve();
    const run = previous.then(work, work);
    const tail = run.then(() => undefined, () => undefined);
    queues.set(sessionId, tail);
    try {
      return await run;
    } finally {
      if (queues.get(sessionId) === tail) queues.delete(sessionId);
    }
  };

  const readStateFile = async (sessionId: string): Promise<StateFile> => {
    let raw: string;
    try {
      raw = await fs.promises.readFile(stateFile(sessionId), 'utf8');
    } catch (error) {
      if (hasErrorCode(error) && error.code === 'ENOENT') return emptyFile();
      throw new VisualizationStateError('io', `could not read the widget state of ${sessionId}`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      log.warn(`ignored an unreadable widget state file of ${sessionId}`);
      return emptyFile();
    }
    const result = stateFileSchema.safeParse(parsed);
    if (!result.success) {
      log.warn(`ignored a malformed widget state file of ${sessionId}`);
      return emptyFile();
    }
    const entries: Record<string, StoredStateEntry> = {};
    for (const [key, entry] of Object.entries(result.data.entries)) {
      if (!STATE_KEY.test(key) || key !== keyOf(entry.entryId, entry.refIndex)) continue;
      const state = validateVisualizationStatePayload(entry.state);
      if (!state.ok) {
        log.warn(`ignored a malformed widget state of ${sessionId} at ${key}`);
        continue;
      }
      entries[key] = toStored(entry, state.data);
    }
    return { version: STATE_FILE_VERSION, entries };
  };

  const writeStateFile = async (sessionId: string, file: StateFile): Promise<void> => {
    await fs.promises.mkdir(stateRoot, { recursive: true, mode: 0o700 });
    writeFileAtomicSync(stateFile(sessionId), JSON.stringify(file));
  };

  const listStates = async (sessionId: string): Promise<VisualizationStateRecord[]> => {
    if (!VISUALIZATION_SAFE_ID.test(sessionId)) return [];
    const file = await readStateFile(sessionId);
    return Object.values(file.entries)
      .map((entry) => toRecord(sessionId, entry))
      .sort((left, right) => left.revision - right.revision || left.entryId.localeCompare(right.entryId) || left.refIndex - right.refIndex);
  };

  const setState = async (input: VisualizationStateWrite): Promise<VisualizationStateRecord> => {
    if (!VISUALIZATION_SAFE_ID.test(input.sessionId)) {
      throw new VisualizationStateError('invalid', 'The session id is not a safe visualization id');
    }
    if (!VISUALIZATION_SAFE_ID.test(input.entryId)) {
      throw new VisualizationStateError('invalid', 'The entry id is not a safe visualization id');
    }
    if (!Number.isInteger(input.refIndex) || input.refIndex < 0) {
      throw new VisualizationStateError('invalid', 'The reference index must be a non-negative integer');
    }
    const validated = validateVisualizationStatePayload(input.state);
    if (!validated.ok) {
      throw new VisualizationStateError('invalid', validated.errors.join('; '));
    }
    const state: VisualizationWidgetStatePayload = validated.data;
    return serialized(input.sessionId, async () => {
      if (!(await options.canWriteSession(input.sessionId))) {
        throw new VisualizationStateError('forbidden', 'The session is read-only or no longer exists');
      }
      const file = await readStateFile(input.sessionId);
      const key = keyOf(input.entryId, input.refIndex);
      const previous = file.entries[key];
      const lastRevision = Object.values(file.entries).reduce((highest, item) => Math.max(highest, item.revision), 0);
      const revision = lastRevision + 1;
      const modelContentChanged = JSON.stringify(state.modelContent) !== JSON.stringify(previous?.state.modelContent ?? null);
      const entry: StoredStateEntry = {
        entryId: input.entryId,
        refIndex: input.refIndex,
        state,
        revision,
        modelRevision: modelContentChanged ? revision : (previous?.modelRevision ?? revision),
        consumedRevision: previous?.consumedRevision ?? 0,
        updatedAt: Date.now(),
      };
      file.entries[key] = entry;
      await writeStateFile(input.sessionId, file);
      const record = toRecord(input.sessionId, entry);
      options.publish(record);
      return record;
    });
  };

  const pendingModelContext = async (
    sessionId: string,
    activeEntryIds: ReadonlySet<string>,
  ): Promise<VisualizationPendingModelContextBatch> => {
    if (!VISUALIZATION_SAFE_ID.test(sessionId)) return { items: [], omitted: 0 };
    const file = await readStateFile(sessionId);
    const pending = Object.values(file.entries)
      .filter((entry) => activeEntryIds.has(entry.entryId)
        && entry.state.modelContent !== null
        && entry.modelRevision > entry.consumedRevision)
      .sort((left, right) => right.modelRevision - left.modelRevision);
    const encoder = new TextEncoder();
    const kept: typeof pending = [];
    let bytes = 0;
    for (const entry of pending) {
      const size = encoder.encode(JSON.stringify(entry.state.modelContent)).length;
      if (kept.length > 0 && bytes + size > PENDING_CONTEXT_MAX_BYTES) break;
      kept.push(entry);
      bytes += size;
    }
    return {
      items: kept
        .sort((left, right) => left.modelRevision - right.modelRevision)
        .map((entry) => ({
          entryId: entry.entryId,
          refIndex: entry.refIndex,
          revision: entry.modelRevision,
          modelContent: entry.state.modelContent,
        })),
      omitted: pending.length - kept.length,
    };
  };

  const markContextConsumed = async (
    sessionId: string,
    consumedRevisions: ReadonlyMap<string, number>,
  ): Promise<void> => {
    if (!VISUALIZATION_SAFE_ID.test(sessionId) || consumedRevisions.size === 0) return;
    await serialized(sessionId, async () => {
      const file = await readStateFile(sessionId);
      let changed = false;
      for (const [key, revision] of consumedRevisions) {
        const entry = file.entries[key];
        if (entry === undefined || revision <= entry.consumedRevision || revision > entry.modelRevision) continue;
        entry.consumedRevision = revision;
        changed = true;
      }
      if (changed) await writeStateFile(sessionId, file);
    });
  };

  const cloneStatesForFork = async (
    fromSessionId: string,
    toSessionId: string,
    entryIdRemap?: ReadonlyMap<string, string> | null,
  ): Promise<void> => {
    if (fromSessionId === toSessionId) return;
    if (!VISUALIZATION_SAFE_ID.test(fromSessionId) || !VISUALIZATION_SAFE_ID.test(toSessionId)) {
      throw new VisualizationStateError('invalid', 'A fork id is not a safe visualization id');
    }
    await serialized(toSessionId, async () => {
      const source = await readStateFile(fromSessionId);
      const target = await readStateFile(toSessionId);
      let changed = false;
      for (const entry of Object.values(source.entries)) {
        const entryId = entryIdRemap ? entryIdRemap.get(entry.entryId) : entry.entryId;
        if (entryId === undefined || !VISUALIZATION_SAFE_ID.test(entryId)) continue;
        target.entries[keyOf(entryId, entry.refIndex)] = {
          ...entry,
          entryId,
          consumedRevision: entry.modelRevision,
        };
        changed = true;
      }
      if (changed) await writeStateFile(toSessionId, target);
    });
  };

  const removeSession = async (sessionId: string): Promise<void> => {
    if (!VISUALIZATION_SAFE_ID.test(sessionId)) return;
    await serialized(sessionId, () => fs.promises.rm(stateFile(sessionId), { force: true }));
  };

  return {
    listStates,
    setState,
    pendingModelContext,
    markContextConsumed,
    cloneStatesForFork,
    removeSession,
  };
};
