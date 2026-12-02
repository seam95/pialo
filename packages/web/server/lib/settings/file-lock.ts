import crypto from 'node:crypto';
import type fsModule from 'node:fs/promises';

type LockFs = Pick<typeof fsModule, 'mkdir' | 'open' | 'stat' | 'unlink'> & Partial<Pick<typeof fsModule, 'readFile'>>;

export interface FileLockDependencies {
  fsPromises?: LockFs;
  waitMs?: number;
  staleMs?: number;
  pollMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const isErrorWithCode = (value: unknown): value is { code: string } => (
  value !== null && typeof value === 'object' && 'code' in value && typeof value.code === 'string'
);

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const readOwnerToken = (raw: string): string | null => {
  try {
    const parsed = JSON.parse(raw) as { token?: unknown };
    return typeof parsed?.token === 'string' && parsed.token.length > 0 ? parsed.token : null;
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
    if (typeof (handle as { stat?: unknown }).stat === 'function') {
      acquiredStat = await handle.stat().catch(() => null);
    }
    await handle.close().catch(() => undefined);
    return await task();
  } finally {
    await handle.close().catch(() => undefined);
    let ownsLock = true;
    const currentStats = await fsPromises.stat(lockPath).catch(() => null);
    if (!currentStats) {
      ownsLock = false;
    } else if (acquiredStat && (currentStats.dev !== acquiredStat.dev || currentStats.ino !== acquiredStat.ino)) {
      ownsLock = false;
    } else if (typeof fsPromises.readFile === 'function') {
      const contents = await fsPromises.readFile(lockPath, 'utf8').catch(() => null);
      const diskToken = contents === null ? null : readOwnerToken(contents);
      if (diskToken !== null && diskToken !== ownerToken) {
        ownsLock = false;
      }
    }
    if (ownsLock) {
      await fsPromises.unlink(lockPath).catch(() => undefined);
    }
  }
};
