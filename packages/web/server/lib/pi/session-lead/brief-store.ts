import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

import { withFileLock } from '../../shared/file-lock.js';
import { writeFileAtomicSync } from '../../shared/atomic-write.js';
import { applyBriefUpdate, type BriefUpdateInput, type BriefUpdateResult, parseBriefDocument } from './brief-document.js';

export interface LeadBriefStore {
  briefPathOf: (sessionId: string) => string;
  entryPathOf: (sessionId: string) => string;
  read: (sessionId: string) => Promise<{ text: string; chars: number } | null>;
  readEntry: (sessionId: string) => Promise<string | null>;
  applyUpdate: (sessionId: string, input: Omit<BriefUpdateInput, 'current'>) => Promise<BriefUpdateResult & { path?: string }>;
  syncEntrySnapshot: (sessionId: string) => Promise<void>;
  remove: (sessionId: string) => Promise<void>;
}

const SAFE_ID = /^[A-Za-z0-9._-]{1,128}$/;

export function createLeadBriefStore({ dataDir }: { dataDir: string }): LeadBriefStore {
  const leadsDir = path.join(dataDir, 'leads');
  const briefPathOf = (sessionId: string): string => path.join(leadsDir, `${sessionId}.md`);
  const entryPathOf = (sessionId: string): string => path.join(leadsDir, `${sessionId}.entry.md`);

  class BriefReadError extends Error {}

  const assertSafeId = (sessionId: string): void => {
    if (!SAFE_ID.test(sessionId)) throw new BriefReadError('Invalid session id.');
  };

  const readRealFile = async (target: string): Promise<string> => {
    const stats = await fs.lstat(target);
    if (stats.isSymbolicLink()) throw new BriefReadError('The brief file is a symbolic link.');
    return await fs.readFile(target, 'utf8');
  };

  const readText = async (sessionId: string, suffix: string): Promise<string | null> => {
    assertSafeId(sessionId);
    try {
      return await readRealFile(path.join(leadsDir, `${sessionId}${suffix}`));
    } catch (error) {
      // SAFETY: fs read errors carry a Node errno code that distinguishes a missing file from an unreadable one.
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
      if (error instanceof BriefReadError) throw error;
      throw new BriefReadError(`The brief file could not be read: ${String(error)}`);
    }
  };

  const writeLocked = async (sessionId: string, write: () => Promise<BriefUpdateResult & { document?: string }> | BriefUpdateResult & { document?: string }): Promise<BriefUpdateResult & { path?: string }> => {
    assertSafeId(sessionId);
    await fs.mkdir(leadsDir, { recursive: true, mode: 0o700 });
    return withFileLock(`${briefPathOf(sessionId)}.lock`, async () => {
      const result = await write();
      if (result.ok && result.document !== undefined) {
        writeFileAtomicSync(briefPathOf(sessionId), result.document, { mode: 0o600 });
        return { ...result, path: briefPathOf(sessionId) };
      }
      return result;
    });
  };

  return {
    briefPathOf,
    entryPathOf,
    read: async (sessionId) => {
      const text = await readText(sessionId, '.md');
      if (text === null || text.trim().length === 0) return null;
      return { text, chars: text.length };
    },
    readEntry: async (sessionId) => readText(sessionId, '.entry.md'),
    applyUpdate: async (sessionId, input) => {
      assertSafeId(sessionId);
      return writeLocked(sessionId, async () => {
        let current = '';
        try {
          current = await readRealFile(briefPathOf(sessionId));
        } catch (error) {
          // SAFETY: fs read errors carry a Node errno code that distinguishes a missing file from an unreadable one.
          if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error;
        }
        const result = applyBriefUpdate({ ...input, current });
        return result.ok ? { ...result, document: result.document } : result;
      });
    },
    syncEntrySnapshot: async (sessionId) => {
      assertSafeId(sessionId);
      const text = await readText(sessionId, '.md');
      if (text === null) return;
      await withFileLock(`${briefPathOf(sessionId)}.lock`, () => {
        fsSync.mkdirSync(leadsDir, { recursive: true, mode: 0o700 });
        writeFileAtomicSync(entryPathOf(sessionId), text, { mode: 0o600 });
      });
    },
    remove: async (sessionId) => {
      assertSafeId(sessionId);
      for (const target of [briefPathOf(sessionId), entryPathOf(sessionId), `${briefPathOf(sessionId)}.lock`]) {
        await fs.rm(target, { force: true }).catch(() => undefined);
      }
      try {
        if (fsSync.readdirSync(leadsDir).length === 0) await fs.rmdir(leadsDir);
      } catch {
        void 0;
      }
    },
  };
}

export const briefStrandIds = (text: string): string[] => parseBriefDocument(text).strands.map((strand) => strand.id);
