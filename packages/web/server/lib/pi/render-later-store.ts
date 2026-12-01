import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

import type { LaterRenderPage } from '@pialo/contracts';

import { isRecord } from '../shared/guards.js';

const FILE_VERSION = 1;
export const MAX_RETAINED_DELIVERED = 200;

const answerSchema = z.union([
  z.object({ answered: z.literal(true), summary: z.string(), data: z.json() }),
  z.object({ answered: z.literal(false), reason: z.literal('declined') }),
  z.object({ answered: z.literal(false), reason: z.literal('ui-not-drawn'), errors: z.array(z.string()) }),
]);

const pageSchema = z.object({
  sessionId: z.string().min(1),
  callId: z.string().min(1),
  directory: z.string(),
  title: z.string(),
  status: z.enum(['waiting', 'answered', 'declined', 'not-drawn']),
  delivered: z.boolean(),
  answer: answerSchema.optional(),
  createdAt: z.number().finite().nonnegative(),
  updatedAt: z.number().finite().nonnegative(),
});

const storedFileSchema = z.object({ version: z.literal(FILE_VERSION), pages: z.array(z.unknown()) });

export interface RenderLaterStore {
  load: () => Promise<void>;
  list: (sessionId?: string) => LaterRenderPage[];
  get: (sessionId: string, callId: string) => LaterRenderPage | undefined;
  upsert: (page: LaterRenderPage) => Promise<void>;
  claim: (
    sessionId: string,
    callId: string,
    answer: LaterRenderPage['answer'],
    status: LaterRenderPage['status'],
    updatedAt: number,
  ) => Promise<LaterRenderPage>;
  removeSession: (sessionId: string) => Promise<LaterRenderPage[]>;
  relocateSessionDirectory: (sessionId: string, directory: string) => Promise<LaterRenderPage[]>;
}

const pageKey = (sessionId: string, callId: string) => `${sessionId}\u0000${callId}`;

const byAge = (left: LaterRenderPage, right: LaterRenderPage) => left.updatedAt - right.updatedAt;

export function createRenderLaterStore(filePath: string, warn: (...args: string[]) => void = (...args) => console.warn(...args)): RenderLaterStore {
  const pages = new Map<string, LaterRenderPage>();
  let loaded = false;
  let loadPromise: Promise<void> | null = null;
  let writeChain: Promise<void> = Promise.resolve();

  const readFile = async (): Promise<void> => {
    let raw: string;
    try {
      raw = await fs.readFile(filePath, 'utf8');
    } catch (error) {
      if (isRecord(error) && error.code === 'ENOENT') return;
      throw error;
    }
    let parsed: z.infer<typeof storedFileSchema> | null = null;
    try {
      const stored = storedFileSchema.safeParse(JSON.parse(raw));
      parsed = stored.success ? stored.data : null;
    } catch {
      parsed = null;
    }
    if (parsed === null) {
      const backup = `${filePath}.corrupt-${Date.now()}`;
      await fs.rename(filePath, backup).catch(() => undefined);
      warn(`[render-later] unreadable store moved to ${backup}`);
      return;
    }
    for (const value of parsed.pages) {
      const page = pageSchema.safeParse(value);
      if (page.success) {
        // SAFETY: the page schema checks every field a LaterRenderPage carries.
        const stored = page.data as LaterRenderPage;
        pages.set(pageKey(stored.sessionId, stored.callId), stored);
      }
    }
  };

  const load = (): Promise<void> => {
    if (loaded) return Promise.resolve();
    if (!loadPromise) {
      loadPromise = readFile()
        .then(() => {
          loaded = true;
        })
        .catch((error) => {
          loadPromise = null;
          throw error;
        });
    }
    return loadPromise;
  };

  const pruneLocked = (): void => {
    const delivered = [...pages.values()].filter((page) => page.delivered).sort(byAge);
    for (const page of delivered.slice(0, Math.max(delivered.length - MAX_RETAINED_DELIVERED, 0))) {
      pages.delete(pageKey(page.sessionId, page.callId));
    }
  };

  const writeLocked = async (): Promise<void> => {
    const directory = path.dirname(filePath);
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(directory, `.${path.basename(filePath)}.${process.pid}.${crypto.randomUUID()}.tmp`);
    const body = JSON.stringify({ version: FILE_VERSION, pages: [...pages.values()] });
    try {
      const handle = await fs.open(temporary, 'wx', 0o600);
      try {
        await handle.writeFile(body, 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fs.rename(temporary, filePath);
    } catch (error) {
      await fs.rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  };

  const withWrite = <Result>(operation: () => Promise<Result>): Promise<Result> => {
    const run = writeChain.then(async () => {
      await load();
      return operation();
    });
    writeChain = run.then(() => undefined, () => undefined);
    return run;
  };

  return {
    load,
    list: (sessionId) => [...pages.values()]
      .filter((page) => sessionId === undefined || page.sessionId === sessionId)
      .sort(byAge),
    get: (sessionId, callId) => pages.get(pageKey(sessionId, callId)),
    upsert: (page) => withWrite(async () => {
      pages.set(pageKey(page.sessionId, page.callId), page);
      pruneLocked();
      await writeLocked();
    }),
    claim: (sessionId, callId, answer, status, updatedAt) => withWrite(async () => {
      const existing = pages.get(pageKey(sessionId, callId));
      if (!existing) throw new Error('This page is not waiting for an answer');
      if (existing.delivered) throw new Error('This page already reached the agent');
      if (existing.status !== 'waiting') return existing;
      const claimed: LaterRenderPage = answer === undefined
        ? { ...existing, status, updatedAt }
        : { ...existing, status, answer, updatedAt };
      pages.set(pageKey(sessionId, callId), claimed);
      await writeLocked();
      return claimed;
    }),
    removeSession: (sessionId) => withWrite(async () => {
      const removed = [...pages.values()].filter((page) => page.sessionId === sessionId);
      if (removed.length === 0) return removed;
      for (const page of removed) pages.delete(pageKey(page.sessionId, page.callId));
      await writeLocked();
      return removed;
    }),
    relocateSessionDirectory: (sessionId, directory) => withWrite(async () => {
      const updated = [...pages.values()]
        .filter((page) => page.sessionId === sessionId)
        .map((page) => ({ ...page, directory }));
      if (updated.length === 0) return updated;
      for (const page of updated) pages.set(pageKey(page.sessionId, page.callId), page);
      await writeLocked();
      return updated;
    }),
  };
}
