import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import type fsModule from 'node:fs/promises';
import path from 'node:path';
import { isRecord, isString } from '../shared/object-guards.js';

type LockHandle = Awaited<ReturnType<typeof fsModule.open>> & {
  stat?: () => Promise<{ dev?: number | bigint; ino?: number | bigint }>;
};
type LockFs = {
  mkdir: typeof fsModule.mkdir;
  open: (...args: Parameters<typeof fsModule.open>) => Promise<LockHandle>;
  stat: typeof fsModule.stat;
  unlink: typeof fsModule.unlink;
  readFile?: typeof fsModule.readFile;
};

export interface FileLockDependencies {
  fsPromises?: LockFs;
  waitMs?: number;
  staleMs?: number;
  pollMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const isErrorWithCode = (value: unknown): value is { code: string } => (
  isRecord(value) && 'code' in value && isString(value.code)
);

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const heldLocks = new AsyncLocalStorage<ReadonlySet<string>>();

const readOwnerToken = (raw: string): string | null => {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) && isString(parsed.token) && parsed.token.length > 0 ? parsed.token : null;
  } catch {
    return null;
  }
};

export const withFileLock = async <Result>(
  lockPath: string,
  task: () => Promise<Result>,
  {
    fsPromises,
    waitMs = 10_000,
    staleMs = 60_000,
    pollMs = 25,
    now = Date.now,
    sleep = defaultSleep,
  }: FileLockDependencies & { fsPromises: LockFs },
): Promise<Result> => {
  if (!fsPromises) throw new TypeError('File lock requires a filesystem');

  const canonicalLockPath = path.resolve(lockPath);
  const currentHeld = heldLocks.getStore();
  if (currentHeld?.has(canonicalLockPath)) {
    return await task();
  }

  const ownerToken = `${process.pid}-${now()}-${crypto.randomUUID()}`;
  const deadline = now() + waitMs;
  let staleReclaims = 0;
  let handle;
  for (;;) {
    try {
      handle = await fsPromises.open(lockPath, 'wx', 0o600);
      break;
    } catch (error) {
      if (!isErrorWithCode(error) || error.code !== 'EEXIST') throw error;
      const stats = await fsPromises.stat(lockPath).catch(() => null);
      if (stats && now() - stats.mtimeMs > staleMs && staleReclaims === 0) {
        const unlinked = await fsPromises.unlink(lockPath).then(() => true, () => false);
        staleReclaims += 1;
        if (unlinked) continue;
      }
      if (now() >= deadline) {
        throw new Error('Settings are busy in another process; retry in a moment');
      }
      await sleep(pollMs);
    }
  }

  let acquiredStat: { dev?: number | bigint; ino?: number | bigint } | null = null;
  try {
    await handle.writeFile(JSON.stringify({ pid: process.pid, token: ownerToken, at: now() }), 'utf8');
    if (handle.stat) {
      acquiredStat = await handle.stat().catch(() => null);
    }
    await handle.close().catch(() => undefined);
    const nextHeld = new Set(currentHeld);
    nextHeld.add(canonicalLockPath);
    return await heldLocks.run(nextHeld, task);
  } finally {
    await handle.close().catch(() => undefined);
    let ownsLock = true;
    const currentStats = await fsPromises.stat(lockPath).catch(() => null);
    if (!currentStats) {
      ownsLock = false;
    } else if (acquiredStat && (currentStats.dev !== acquiredStat.dev || currentStats.ino !== acquiredStat.ino)) {
      ownsLock = false;
    } else if (fsPromises.readFile) {
      const contents = await fsPromises.readFile(lockPath, 'utf8').catch(() => null);
      const diskToken = isString(contents) ? readOwnerToken(contents) : null;
      if (diskToken !== null && diskToken !== ownerToken) {
        ownsLock = false;
      }
    }
    if (ownsLock) {
      await fsPromises.unlink(lockPath).catch(() => undefined);
    }
  }
};

export const createSettingsLock = (
  settingsFilePath: string,
  fsPromises: LockFs,
) => {
  const lockDirectory = path.dirname(settingsFilePath);
  const lockPath = path.join(lockDirectory, '.settings-write.lock');
  return async <Result>(_filePath: string, task: () => Promise<Result>): Promise<Result> => {
    await fsPromises.mkdir(lockDirectory, { recursive: true, mode: 0o700 }).catch(() => undefined);
    return withFileLock(lockPath, task, { fsPromises });
  };
};
