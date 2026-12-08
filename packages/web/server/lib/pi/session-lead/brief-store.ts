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

  const readText = async (target: string): Promise<string | null> => {
    try {
      const stats = await fs.lstat(target);
      if (stats.isSymbolicLink()) return null;
      return await fs.readFile(target, 'utf8');
    } catch {
      return null;
    }
  };

  const writeLocked = async (sessionId: string, write: () => BriefUpdateResult & { document?: string }): Promise<BriefUpdateResult & { path?: string }> => {
    if (!SAFE_ID.test(sessionId)) return { ok: false, error: 'Invalid session id.' };
    await fs.mkdir(leadsDir, { recursive: true });
    return withFileLock(`${briefPathOf(sessionId)}.lock`, () => {
      const result = write();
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
      const text = await readText(briefPathOf(sessionId));
      if (text === null || text.trim().length === 0) return null;
      return { text, chars: text.length };
    },
    readEntry: async (sessionId) => readText(entryPathOf(sessionId)),
    applyUpdate: async (sessionId, input) => {
      const current = (await readText(briefPathOf(sessionId))) ?? '';
      return writeLocked(sessionId, () => {
        const result = applyBriefUpdate({ ...input, current });
        return result.ok ? { ...result, document: result.document } : result;
      });
    },
    syncEntrySnapshot: async (sessionId) => {
      const text = await readText(briefPathOf(sessionId));
      if (text === null) return;
      await fs.mkdir(leadsDir, { recursive: true });
      const temporary = `${entryPathOf(sessionId)}.${process.pid}.tmp`;
      await fs.writeFile(temporary, text, { encoding: 'utf8', mode: 0o600 });
      await fs.rename(temporary, entryPathOf(sessionId));
    },
    remove: async (sessionId) => {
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
