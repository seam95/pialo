import fs from 'node:fs';
import path from 'node:path';

import { createHash } from 'node:crypto';

import type { SkillSourcesStatus, WireJson } from '@pialo/contracts';
import { z } from 'zod';

import { writeFileAtomicSync } from '../shared/atomic-write.js';
import { isRecord } from '../shared/object-guards.js';
import { PiHostError } from './errors.js';

const STORE_VERSION = 1;
const STORE_FILE = 'skill-sources.json';
const MAX_ATTACHMENT_DEPTH = 32;
const MAX_HASH_BYTES = 64 * 1024 * 1024;

export interface SkillSourceRecord {
  kind: 'github';
  repository: string;
  ref: string;
  commit: string;
  repoPath: string;
  pluginName?: string | undefined;
  contentHash: string;
  importedAt: number;
  updatedAt: number;
}

export interface SkillSourcesSnapshot {
  status: SkillSourcesStatus;
  error?: string;
  user: Record<string, SkillSourceRecord>;
  projects: Record<string, Record<string, SkillSourceRecord>>;
}

export interface SkillSourcesStore {
  snapshot: () => SkillSourcesSnapshot;
  lookup: (id: string, directory: string | null) => SkillSourceRecord | undefined;
  entries: (directory: string | null) => Array<{ id: string; record: SkillSourceRecord }>;
  upsert: (input: { id: string; directory: string | null; record: SkillSourceRecord }) => Promise<void>;
  forget: (input: { id: string; directory: string | null }) => Promise<void>;
}

const sourceRecordSchema = z.object({
  kind: z.literal('github'),
  repository: z.string(),
  ref: z.string(),
  commit: z.string(),
  repoPath: z.string(),
  pluginName: z.string().optional(),
  contentHash: z.string(),
  importedAt: z.number(),
  updatedAt: z.number(),
});

const recordMapSchema = z.record(z.string(), sourceRecordSchema);

const storeDocumentSchema = z.object({
  version: z.literal(STORE_VERSION),
  user: recordMapSchema,
  projects: z.record(z.string(), recordMapSchema),
});

type StoreDocument = z.infer<typeof storeDocumentSchema>;

type LoadedStore =
  | { status: 'ok'; document: StoreDocument }
  | { status: 'unreadable'; error: string };

function normalizeDirectory(directory: string): string {
  try {
    return fs.realpathSync(directory);
  } catch {
    return path.resolve(directory);
  }
}

function emptyDocument(): StoreDocument {
  return { version: STORE_VERSION, user: {}, projects: {} };
}

function parseDocument(value: WireJson): StoreDocument | null {
  const parsed = storeDocumentSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function hashSkillDirectory(directory: string): string {
  const files: Array<{ relative: string; size: number }> = [];
  const walk = (current: string, depth: number): void => {
    if (depth > MAX_ATTACHMENT_DEPTH) return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
        continue;
      }
      if (entry.isFile()) {
        files.push({
          relative: path.relative(directory, full).split(path.sep).join('/'),
          size: fs.statSync(full).size,
        });
      }
    }
  };
  walk(directory, 0);
  files.sort((left, right) => left.relative.localeCompare(right.relative));
  const hash = createHash('sha256');
  let total = 0;
  for (const file of files) {
    total += file.size;
    if (total > MAX_HASH_BYTES) throw new Error('The skill directory is larger than 64 MiB');
    hash.update(file.relative);
    hash.update('\0');
    hash.update(fs.readFileSync(path.join(directory, ...file.relative.split('/'))));
    hash.update('\0');
  }
  return `sha256:${hash.digest('hex')}`;
}

export function createSkillSourcesStore(options: { dataDir: string }): SkillSourcesStore {
  const filePath = path.join(options.dataDir, STORE_FILE);
  let writeQueue: Promise<void> = Promise.resolve();

  const load = (): LoadedStore => {
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(filePath);
    } catch (error) {
      if (isRecord(error) && error.code === 'ENOENT') return { status: 'ok', document: emptyDocument() };
      return {
        status: 'unreadable',
        error: `The skill source records cannot be read: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    if (stat.isSymbolicLink()) {
      return { status: 'unreadable', error: 'The skill source records were replaced by a symbolic link.' };
    }
    if (!stat.isFile()) {
      return { status: 'unreadable', error: 'The skill source records are not a regular file.' };
    }
    let raw: string;
    try {
      raw = fs.readFileSync(filePath, 'utf8');
    } catch (error) {
      return {
        status: 'unreadable',
        error: `The skill source records cannot be read: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    let parsed: WireJson;
    try {
      // SAFETY: the file is JSON text; storeDocumentSchema validates the shape before any record is used.
      parsed = JSON.parse(raw) as WireJson;
    } catch {
      return { status: 'unreadable', error: 'The skill source records are not valid JSON.' };
    }
    const document = parseDocument(parsed);
    if (document === null) {
      return { status: 'unreadable', error: 'The skill source records use an unknown format.' };
    }
    return { status: 'ok', document };
  };

  const persist = (mutate: (document: StoreDocument) => void): Promise<void> => {
    const run = writeQueue.then(() => {
      const current = load();
      if (current.status === 'unreadable') {
        throw new PiHostError('INTERNAL_ERROR', `${current.error} Repair or remove the file to continue.`);
      }
      mutate(current.document);
      writeFileAtomicSync(filePath, `${JSON.stringify(current.document, null, 2)}\n`, { mode: 0o600 });
    });
    writeQueue = run.catch(() => undefined);
    return run;
  };

  const partitionKey = (directory: string | null): string | null => (
    directory === null ? null : normalizeDirectory(directory)
  );

  const lookup = (id: string, directory: string | null): SkillSourceRecord | undefined => {
    const loaded = load();
    if (loaded.status === 'unreadable') return undefined;
    const key = partitionKey(directory);
    if (key === null) return loaded.document.user[id];
    return loaded.document.projects[key]?.[id];
  };

  const entries = (directory: string | null): Array<{ id: string; record: SkillSourceRecord }> => {
    const loaded = load();
    if (loaded.status === 'unreadable') return [];
    const key = partitionKey(directory);
    const partition = key === null ? loaded.document.user : loaded.document.projects[key] ?? {};
    return Object.entries(partition).map(([id, record]) => ({ id, record }));
  };

  const snapshot = (): SkillSourcesSnapshot => {
    const loaded = load();
    if (loaded.status === 'unreadable') return { status: 'unreadable', error: loaded.error, user: {}, projects: {} };
    return {
      status: 'ok',
      user: { ...loaded.document.user },
      projects: Object.fromEntries(
        Object.entries(loaded.document.projects).map(([key, partition]) => [key, { ...partition }]),
      ),
    };
  };

  const upsert = (input: { id: string; directory: string | null; record: SkillSourceRecord }): Promise<void> => {
    const key = partitionKey(input.directory);
    return persist((document) => {
      if (key === null) {
        document.user[input.id] = input.record;
        return;
      }
      const partition = document.projects[key] ?? {};
      partition[input.id] = input.record;
      document.projects[key] = partition;
    });
  };

  const forget = (input: { id: string; directory: string | null }): Promise<void> => {
    const key = partitionKey(input.directory);
    return persist((document) => {
      if (key === null) {
        delete document.user[input.id];
        return;
      }
      const partition = document.projects[key];
      if (partition === undefined) return;
      delete partition[input.id];
      if (Object.keys(partition).length === 0) delete document.projects[key];
    });
  };

  return { snapshot, lookup, entries, upsert, forget };
}
