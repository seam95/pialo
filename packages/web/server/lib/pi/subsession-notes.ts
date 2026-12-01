import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import type { SubsessionContextUsage } from '@pialo/contracts';
import { z } from 'zod';

import { writeFileAtomicSync } from '../shared/atomic-write.js';
import { withFileLock } from '../shared/file-lock.js';
import { PiHostError } from './errors.js';

export const SUBSESSION_NOTES_DIR = 'subsession-notes';
export const SUBSESSION_NOTES_MAX = 32;
export const SUBSESSION_NOTE_EXCERPT_MAX = 400;

const SAFE_ID = /^[A-Za-z0-9._-]{1,128}$/;

const isDroppedControl = (code: number): boolean => (
  (code < 32 && code !== 9 && code !== 10)
  || code === 127
  || (code >= 128 && code <= 159)
  || code === 0x061C
  || code === 0x200B
  || code === 0x200C
  || code === 0x200D
  || code === 0x200E
  || code === 0x200F
  || code === 0x2028
  || code === 0x2029
  || (code >= 0x202A && code <= 0x202E)
  || code === 0x2060
  || (code >= 0x2066 && code <= 0x2069)
  || code === 0xFEFF
);

export type SubsessionTurnEnding = 'finished' | 'failed' | 'stopped' | 'lost';
export type SubsessionTurnOrigin = 'user' | 'agent';

export const subsessionContextUsageSchema = z.object({
  tokens: z.number().int().nonnegative(),
  contextWindow: z.number().int().positive(),
  percent: z.number().finite().min(0).max(100),
  compactAtTokens: z.number().int().positive().optional(),
  stale: z.boolean().optional(),
}).transform((raw): SubsessionContextUsage => {
  const usage: SubsessionContextUsage = {
    tokens: raw.tokens,
    contextWindow: raw.contextWindow,
    percent: raw.percent,
  };
  if (raw.compactAtTokens !== undefined) usage.compactAtTokens = raw.compactAtTokens;
  if (raw.stale !== undefined) usage.stale = raw.stale;
  return usage;
});

const noteSchema = z.object({
  version: z.literal(1),
  noteId: z.string().min(1).max(128),
  parentSessionId: z.string().regex(SAFE_ID),
  childSessionId: z.string().regex(SAFE_ID),
  title: z.string().min(1).max(200),
  ending: z.enum(['finished', 'failed', 'stopped', 'lost']),
  turnOrigin: z.enum(['user', 'agent']),
  excerpt: z.string().refine((value) => [...value].length <= SUBSESSION_NOTE_EXCERPT_MAX),
  totalChars: z.number().int().nonnegative(),
  createdAt: z.number(),
  name: z.string().max(64).optional(),
  worktreeBranch: z.string().max(512).optional(),
  waitsOnUser: z.boolean().optional(),
  wakeWhenDone: z.boolean().optional(),
  deliveredToContextAt: z.number().optional(),
  wakeConsumed: z.boolean().optional(),
  contextUsage: subsessionContextUsageSchema.optional(),
});

type NoteRecord = z.infer<typeof noteSchema>;

const documentSchema = z.object({ version: z.literal(1), notes: z.array(noteSchema) });

export type SubsessionNote = NoteRecord;

export interface NewSubsessionNote {
  parentSessionId: string;
  childSessionId: string;
  title: string;
  ending: SubsessionTurnEnding;
  turnOrigin: SubsessionTurnOrigin;
  text: string;
  name?: string | undefined;
  worktreeBranch?: string | undefined;
  waitsOnUser?: boolean | undefined;
  wakeWhenDone?: boolean | undefined;
  contextUsage?: SubsessionContextUsage | undefined;
}

export interface SubsessionNotesStore {
  append: (input: NewSubsessionNote) => Promise<SubsessionNote>;
  list: (parentSessionId: string) => Promise<SubsessionNote[]>;
  markDelivered: (parentSessionId: string, noteIds: readonly string[], at: number) => Promise<void>;
  markWakeConsumed: (parentSessionId: string, noteIds: readonly string[]) => Promise<void>;
  remove: (parentSessionId: string) => Promise<void>;
  removeChild: (parentSessionId: string, childSessionId: string) => Promise<boolean>;
  removeChildAcrossParents: (childSessionId: string) => Promise<string[]>;
}

export interface SubsessionNotesStoreOptions {
  dataDir: string;
  now?: () => number;
}

function cleanedExcerpt(raw: string): string {
  const stripped = [...raw]
    .filter((character) => !isDroppedControl(character.codePointAt(0) ?? 0))
    .join('');
  return stripped
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n\s*/g, ' ⏎ ')
    .trim()
    .replace(/</g, '‹')
    .replace(/>/g, '›')
    .replace(/"/g, "'");
}

export interface NoteExcerpt {
  excerpt: string;
  totalChars: number;
}

export function sanitizeNoteExcerpt(text: string): NoteExcerpt {
  const cleaned = cleanedExcerpt(text);
  const characters = [...cleaned];
  return {
    excerpt: characters.slice(0, SUBSESSION_NOTE_EXCERPT_MAX).join(''),
    totalChars: characters.length,
  };
}

function cleanedTitle(raw: string): string {
  const stripped = [...raw]
    .filter((character) => !isDroppedControl(character.codePointAt(0) ?? 0))
    .join('');
  return stripped.replace(/\s+/g, ' ').trim().slice(0, 200) || 'Session';
}

export function createSubsessionNotesStore(options: SubsessionNotesStoreOptions): SubsessionNotesStore {
  const now = options.now ?? (() => Date.now());
  const root = path.join(options.dataDir, SUBSESSION_NOTES_DIR);

  const fileOf = (parentSessionId: string): string => {
    if (!SAFE_ID.test(parentSessionId)) throw new PiHostError('INVALID_PARAMS', 'Invalid parent session id');
    return path.join(root, `${parentSessionId}.json`);
  };

  const verify = (file: string): boolean => {
    const parent = fs.lstatSync(root, { throwIfNoEntry: false });
    if (parent && (!parent.isDirectory() || parent.isSymbolicLink())) {
      throw new PiHostError('INTERNAL_ERROR', 'The subsession note store must be a directory');
    }
    const entry = fs.lstatSync(file, { throwIfNoEntry: false });
    if (entry && (!entry.isFile() || entry.isSymbolicLink())) {
      throw new PiHostError('INTERNAL_ERROR', 'A subsession note record must be a regular file');
    }
    return entry !== undefined;
  };

  const read = (file: string, parentSessionId: string): NoteRecord[] => {
    if (!verify(file)) return [];
    try {
      const parsed = documentSchema.safeParse(JSON.parse(fs.readFileSync(file, 'utf8')));
      if (!parsed.success) return [];
      return parsed.data.notes.filter((note) => note.parentSessionId === parentSessionId);
    } catch {
      return [];
    }
  };

  const write = (file: string, notes: NoteRecord[]): void => {
    verify(file);
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    fs.chmodSync(root, 0o700);
    writeFileAtomicSync(file, JSON.stringify({ version: 1, notes }), { mode: 0o600 });
  };

  const append = async (input: NewSubsessionNote): Promise<SubsessionNote> => {
    const file = fileOf(input.parentSessionId);
    return withFileLock(`${file}.lock`, async () => {
      const { excerpt, totalChars } = sanitizeNoteExcerpt(input.text);
      const record: NoteRecord = {
        version: 1,
        noteId: randomUUID(),
        parentSessionId: input.parentSessionId,
        childSessionId: input.childSessionId,
        title: cleanedTitle(input.title),
        ending: input.ending,
        turnOrigin: input.turnOrigin,
        excerpt,
        totalChars,
        createdAt: now(),
      };
      if (input.name !== undefined) record.name = input.name;
      if (input.worktreeBranch !== undefined) record.worktreeBranch = input.worktreeBranch;
      if (input.waitsOnUser !== undefined) record.waitsOnUser = input.waitsOnUser;
      if (input.wakeWhenDone !== undefined) record.wakeWhenDone = input.wakeWhenDone;
      if (input.contextUsage !== undefined) record.contextUsage = input.contextUsage;
      const parsed = noteSchema.safeParse(record);
      if (!parsed.success) throw new PiHostError('INVALID_PARAMS', 'The subsession note could not be recorded');
      const notes = [...read(file, input.parentSessionId), parsed.data].slice(-SUBSESSION_NOTES_MAX);
      write(file, notes);
      return parsed.data;
    }, { waitMs: 10_000 });
  };

  const list = async (parentSessionId: string): Promise<SubsessionNote[]> => {
    const file = fileOf(parentSessionId);
    return withFileLock(`${file}.lock`, async () => read(file, parentSessionId), { waitMs: 10_000 });
  };

  const mutate = async (
    parentSessionId: string,
    update: (notes: NoteRecord[]) => NoteRecord[],
  ): Promise<void> => {
    const file = fileOf(parentSessionId);
    await withFileLock(`${file}.lock`, async () => {
      const notes = read(file, parentSessionId);
      const next = update(notes);
      if (next === notes) return;
      write(file, next);
    }, { waitMs: 10_000 });
  };

  const markDelivered = async (parentSessionId: string, noteIds: readonly string[], at: number): Promise<void> => {
    const ids = new Set(noteIds);
    if (ids.size === 0) return;
    await mutate(parentSessionId, (notes) => {
      let changed = false;
      const next = notes.map((note) => {
        if (!ids.has(note.noteId) || note.deliveredToContextAt !== undefined) return note;
        changed = true;
        return { ...note, deliveredToContextAt: at };
      });
      return changed ? next : notes;
    });
  };

  const markWakeConsumed = async (parentSessionId: string, noteIds: readonly string[]): Promise<void> => {
    const ids = new Set(noteIds);
    if (ids.size === 0) return;
    await mutate(parentSessionId, (notes) => {
      let changed = false;
      const next = notes.map((note) => {
        if (!ids.has(note.noteId) || note.wakeConsumed === true) return note;
        changed = true;
        return { ...note, wakeConsumed: true };
      });
      return changed ? next : notes;
    });
  };

  const remove = async (parentSessionId: string): Promise<void> => {
    const file = fileOf(parentSessionId);
    await withFileLock(`${file}.lock`, async () => {
      fs.rmSync(file, { force: true });
    }, { waitMs: 10_000 });
  };

  const removeChild = async (parentSessionId: string, childSessionId: string): Promise<boolean> => {
    const file = fileOf(parentSessionId);
    return withFileLock(`${file}.lock`, async () => {
      const notes = read(file, parentSessionId);
      const next = notes.filter((note) => note.childSessionId !== childSessionId);
      if (next.length === notes.length) return false;
      if (next.length === 0) fs.rmSync(file, { force: true });
      else write(file, next);
      return true;
    }, { waitMs: 10_000 });
  };

  const removeChildAcrossParents = async (childSessionId: string): Promise<string[]> => {
    if (!SAFE_ID.test(childSessionId)) throw new PiHostError('INVALID_PARAMS', 'Invalid child session id');
    if (!fs.existsSync(root)) return [];
    let entries: string[];
    try {
      entries = fs.readdirSync(root);
    } catch {
      return [];
    }
    const affectedParents: string[] = [];
    for (const name of entries) {
      if (!name.endsWith('.json')) continue;
      const parentSessionId = name.slice(0, -'.json'.length);
      if (!SAFE_ID.test(parentSessionId)) continue;
      const file = path.join(root, name);
      let raw: string;
      try {
        raw = fs.readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      if (!raw.includes(childSessionId)) continue;
      if (await removeChild(parentSessionId, childSessionId)) {
        affectedParents.push(parentSessionId);
      }
    }
    return affectedParents;
  };

  return { append, list, markDelivered, markWakeConsumed, remove, removeChild, removeChildAcrossParents };
}
