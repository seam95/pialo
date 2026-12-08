import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import type { WireJson } from '@pialo/contracts';

import { writeFileAtomicSync } from '../shared/atomic-write.js';
import { withFileLock } from '../shared/file-lock.js';
import { PiHostError } from './errors.js';

export const WAITS_GLOBAL_MAX = 200;
export const WAITS_PER_SESSION_MAX = 20;
export const WAIT_STATE_MAX_BYTES = 16 * 1024;

export type StoredWaitSource = 'timer' | 'script';
export type StoredWaitState = 'waiting' | 'waking' | 'paused';
export type StoredWaitOutcome = 'fired' | 'failed' | 'expired';

export interface StoredWaitWake {
  outcome: StoredWaitOutcome;
  summary: string;
  messageId: string | null;
  attempts: number;
}

export interface StoredSessionWait {
  id: string;
  sessionId: string;
  directory: string;
  source: StoredWaitSource;
  label: string;
  args: Record<string, WireJson>;
  state: StoredWaitState;
  startedAt: number;
  nextCheckAt: number;
  expiresAt?: number | undefined;
  wake?: StoredWaitWake | undefined;
}

export interface SessionWaitInput {
  sessionId: string;
  directory: string;
  source: StoredWaitSource;
  label: string;
  args?: Record<string, WireJson> | undefined;
  nextCheckAt: number;
  expiresAt?: number | undefined;
}

export interface SessionWaitsUpdate {
  state?: StoredWaitState | undefined;
  nextCheckAt?: number | undefined;
  wake?: StoredWaitWake | undefined;
  args?: Record<string, import('@pialo/contracts').WireJson> | undefined;
}

export interface SessionWaitsStore {
  load: () => void;
  list: () => StoredSessionWait[];
  listForSession: (sessionId: string) => StoredSessionWait[];
  revision: () => number;
  add: (input: SessionWaitInput) => Promise<StoredSessionWait>;
  update: (waitId: string, patch: SessionWaitsUpdate) => Promise<StoredSessionWait>;
  remove: (waitId: string) => Promise<boolean>;
  removeForSession: (sessionId: string) => Promise<void>;
  clearAll: () => Promise<void>;
}

const waitSchema = z.object({
  id: z.string().min(1).max(128),
  sessionId: z.string().min(1).max(256),
  directory: z.string().min(1).max(4096),
  source: z.enum(['timer', 'script']),
  label: z.string().max(200),
  args: z.record(z.string(), z.json()),
  state: z.enum(['waiting', 'waking', 'paused']),
  startedAt: z.number(),
  nextCheckAt: z.number(),
  expiresAt: z.number().optional(),
  wake: z.object({
    outcome: z.enum(['fired', 'failed', 'expired']),
    summary: z.string(),
    messageId: z.string().nullable(),
    attempts: z.number().int().nonnegative(),
  }).optional(),
});

const documentSchema = z.object({
  version: z.literal(1),
  revision: z.number().int().nonnegative(),
  waits: z.array(waitSchema.nullable().catch(null)),
});

interface WaitsDocument {
  version: 1;
  revision: number;
  waits: StoredSessionWait[];
}

export function createSessionWaitsStore(dependencies: { dataDir: string; now?: (() => number) | undefined }): SessionWaitsStore {
  const now = dependencies.now ?? (() => Date.now());
  const file = path.join(dependencies.dataDir, 'session-waits.json');

  let document: WaitsDocument = { version: 1, revision: 0, waits: [] };
  let loadFailed = false;
  let writeChain: Promise<unknown> = Promise.resolve();

  const load = (): void => {
    let raw: string;
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch (error) {
      // SAFETY: fs read errors carry a Node errno code that distinguishes a missing file from an unreadable one.
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return;
      loadFailed = true;
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      try {
        fs.renameSync(file, `${file}.corrupt-${Date.now()}`);
      } catch {
        loadFailed = true;
      }
      return;
    }
    const validated = documentSchema.safeParse(parsed);
    if (!validated.success) {
      try {
        fs.renameSync(file, `${file}.corrupt-${Date.now()}`);
      } catch {
        loadFailed = true;
      }
      return;
    }
    document = {
      version: 1,
      revision: validated.data.revision,
      waits: validated.data.waits.filter((wait) => wait !== null),
    };
  };

  const persist = (next: WaitsDocument): void => {
    if (loadFailed) {
      throw new PiHostError('INTERNAL_ERROR', 'The session waits store is unreadable; refusing to overwrite it.');
    }
    fs.mkdirSync(dependencies.dataDir, { recursive: true, mode: 0o700 });
    writeFileAtomicSync(file, JSON.stringify(next), { mode: 0o600 });
  };

  const mutate = (apply: () => WaitsDocument | null): Promise<void> => {
    const next = writeChain.then(async () => {
      const updated = apply();
      if (updated === null) return;
      let committed: WaitsDocument | null = null;
      await withFileLock(`${file}.lock`, () => {
        persist(updated);
        committed = updated;
      }, { waitMs: 10_000 });
      if (committed !== null) document = committed;
    });
    writeChain = next.catch(() => undefined);
    return next;
  };

  const commitDocument = (apply: (current: WaitsDocument) => WaitsDocument | null): Promise<void> => mutate(() => apply(document));

  const capacityError = (sessionId: string, perSessionCount: number): PiHostError => {
    if (perSessionCount >= WAITS_PER_SESSION_MAX) {
      return new PiHostError('INVALID_PARAMS', `Session ${sessionId} already holds ${perSessionCount} of at most ${WAITS_PER_SESSION_MAX} waits.`);
    }
    return new PiHostError('INVALID_PARAMS', `At most ${WAITS_GLOBAL_MAX} waits can exist across all sessions.`);
  };

  load();

  return {
    load,
    list: () => [...document.waits],
    listForSession: (sessionId) => document.waits.filter((wait) => wait.sessionId === sessionId),
    revision: () => document.revision,
    add: async (input) => {
      const wait: StoredSessionWait = {
        id: `wait-${randomUUID()}`,
        sessionId: input.sessionId,
        directory: input.directory,
        source: input.source,
        label: input.label,
        args: input.args ?? {},
        state: 'waiting',
        startedAt: now(),
        nextCheckAt: input.nextCheckAt,
      };
      if (input.expiresAt !== undefined) wait.expiresAt = input.expiresAt;
      await commitDocument((current) => {
        const perSession = current.waits.filter((candidate) => candidate.sessionId === input.sessionId).length;
        if (current.waits.length >= WAITS_GLOBAL_MAX || perSession >= WAITS_PER_SESSION_MAX) {
          throw capacityError(input.sessionId, perSession);
        }
        return {
          version: 1,
          revision: current.revision + 1,
          waits: [...current.waits, wait],
        };
      });
      return wait;
    },
    update: async (waitId, patch) => {
      const existing = document.waits.find((wait) => wait.id === waitId);
      if (!existing) throw new PiHostError('SESSION_NOT_FOUND', `Unknown wait: ${waitId}`);
      let updated: StoredSessionWait | undefined;
      await commitDocument((current) => {
        let changed = false;
        const waits = current.waits.map((wait) => {
          if (wait.id !== waitId) return wait;
          const next: StoredSessionWait = { ...wait };
          if (patch.state !== undefined) {
            next.state = patch.state;
            changed = true;
          }
          if (patch.nextCheckAt !== undefined) {
            next.nextCheckAt = patch.nextCheckAt;
            changed = true;
          }
          if (patch.wake !== undefined) {
            next.wake = patch.wake;
            changed = true;
          }
          if (patch.args !== undefined) {
            next.args = patch.args;
            changed = true;
          }
          if (!changed) return wait;
          updated = next;
          return next;
        });
        if (!changed) return null;
        return { version: 1, revision: current.revision + 1, waits };
      });
      return updated ?? existing;
    },
    remove: async (waitId) => {
      let removed = false;
      await commitDocument((current) => {
        const waits = current.waits.filter((wait) => {
          if (wait.id !== waitId) return true;
          removed = true;
          return false;
        });
        if (!removed) return null;
        return { version: 1, revision: current.revision + 1, waits };
      });
      return removed;
    },
    removeForSession: async (sessionId) => {
      await commitDocument((current) => {
        const waits = current.waits.filter((wait) => wait.sessionId !== sessionId);
        if (waits.length === current.waits.length) return null;
        return { version: 1, revision: current.revision + 1, waits };
      });
    },
    clearAll: async () => {
      await commitDocument((current) => (
        current.waits.length === 0 ? null : { version: 1, revision: current.revision + 1, waits: [] }
      ));
    },
  };
}
