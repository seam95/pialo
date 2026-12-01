import type fsModule from 'node:fs/promises';

type LockFs = Pick<typeof fsModule, 'mkdir' | 'open' | 'stat' | 'unlink'>;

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

  const deadline = now() + waitMs;
  let handle;
  for (;;) {
    try {
      handle = await fsPromises.open(lockPath, 'wx', 0o600);
      break;
    } catch (error) {
      if (!isErrorWithCode(error) || error.code !== 'EEXIST') throw error;
      const stats = await fsPromises.stat(lockPath).catch(() => null);
      if (stats && now() - stats.mtimeMs > staleMs) {
        await fsPromises.unlink(lockPath).catch(() => undefined);
        continue;
      }
      if (now() >= deadline) {
        throw new Error('Settings are busy in another process; retry in a moment');
      }
      await sleep(pollMs);
    }
  }

  try {
    await handle.writeFile(JSON.stringify({ pid: process.pid, at: now() }), 'utf8');
    return await task();
  } finally {
    await handle.close().catch(() => undefined);
    await fsPromises.unlink(lockPath).catch(() => undefined);
  }
};
